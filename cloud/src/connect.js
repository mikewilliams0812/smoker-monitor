// The Connect box: thermometer brands with their own cloud account (MEATER, FireBoard).
// The owner signs in once on the Thermometers page. The password is used for that one sign-in and thrown away.
// The sign-in token the brand hands back is stored encrypted (AES-GCM) with the VAULT_KEY secret, and is never
// sent to a browser, a log or Claude. Each account rides on a "source" row, so its probes join the device list
// the same way a pushed thermometer does.
const CONNECT_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS connections(id INTEGER PRIMARY KEY, brand TEXT NOT NULL, label TEXT NOT NULL, source_id INTEGER NOT NULL UNIQUE, secret TEXT NOT NULL, created_at INTEGER NOT NULL, last_ok INTEGER, last_try INTEGER, last_error TEXT)',
];
const CONNECT_BRANDS = { meater: 'MEATER', fireboard: 'FireBoard' };
const CONNECT_MAX = 4, CONNECT_RETRY_MS = 5 * 60000, CONNECT_STALE_MS = 5 * 60000;
const CONNECT_AGENT = 'SmokeBook/1 (self-hosted cook monitor)';   // FireBoard refuses calls without a User-Agent

const vaultReady = env => typeof env.VAULT_KEY === 'string' && env.VAULT_KEY.length >= 16;
async function vaultKey(env) {
  if (!vaultReady(env)) throw Error('Set the one-time lock first: add a secret named VAULT_KEY (16 or more characters) to the Worker in Cloudflare.');
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('smoke-book-vault:' + env.VAULT_KEY));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
async function vaultLock(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + '.' + b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await vaultKey(env), new TextEncoder().encode(text)));
}
async function vaultUnlock(env, secret) {
  const [iv, data] = String(secret).split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await vaultKey(env), unb64(data)));
}

// Sign in once. Returns the token, or throws a plain sentence. Never echoes what was typed.
async function connectLogin(brand, email, password) {
  const name = CONNECT_BRANDS[brand];
  let res;
  try {
    res = brand === 'meater'
      ? await fetch('https://public-api.cloud.meater.com/v1/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
      : await fetch('https://fireboard.io/api/rest-auth/login/', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': CONNECT_AGENT }, body: JSON.stringify({ username: email, password }) });
  } catch (e) { throw Error(`Could not reach ${name}. Try again in a minute.`); }
  if (res.status === 429) throw Error(`${name} says too many tries. Wait five minutes and try again.`);
  const body = await res.json().catch(() => null);
  const token = brand === 'meater' ? body?.data?.token : body?.key;
  if (!res.ok || typeof token !== 'string' || !token) throw Error(`${name} did not accept that email and password.`);
  return token;
}

// One read of the account. Returns bodies in the same shape a pushed thermometer sends (see THERMOMETERS.md).
async function connectRead(brand, token, now) {
  const name = CONNECT_BRANDS[brand];
  const res = brand === 'meater'
    ? await fetch('https://public-api.cloud.meater.com/v1/devices', { headers: { authorization: 'Bearer ' + token } })
    : await fetch('https://fireboard.io/api/v1/devices.json', { headers: { authorization: 'Token ' + token, 'user-agent': CONNECT_AGENT } });
  if (res.status === 401 || res.status === 403) throw Error(`${name} signed this connection out. Remove it and connect again.`);
  if (res.status === 429) throw Error(`${name} asked Smoke Book to slow down. It will try again in five minutes.`);
  if (!res.ok) throw Error(`${name} answered with an error (${res.status}). It will try again in five minutes.`);
  const body = await res.json().catch(() => null);
  if (brand === 'meater') {
    // Temperatures are Celsius. A probe only reports while the MEATER app or Block is online.
    const list = Array.isArray(body?.data?.devices) ? body.data.devices : [];
    return list.slice(0, 4).map((d, i) => {
      const at = Number(d.updated_at) * 1000;
      if (!Number.isFinite(at) || now - at > CONNECT_STALE_MS) return null;
      const cook = d.cook && typeof d.cook.name === 'string' && d.cook.name.trim();
      return { device: 'probe-' + String(d.id || i + 1).slice(-6), name: cook ? 'MEATER · ' + cook : 'MEATER probe ' + (i + 1), units: 'C', time: Math.min(at, now),
        probes: [{ channel: 1, name: 'Ambient', value: d.temperature?.ambient }, { channel: 2, name: 'Meat', value: d.temperature?.internal }] };
    }).filter(Boolean);
  }
  // FireBoard: latest_temps only holds readings under a minute old. degreetype 1 is Celsius, 2 is Fahrenheit.
  const list = Array.isArray(body) ? body : [];
  return list.slice(0, 4).map((d, i) => {
    const labels = {};
    for (const c of Array.isArray(d.channels) ? d.channels : []) if (c && c.channel != null && typeof c.channel_label === 'string') labels[c.channel] = c.channel_label;
    const probes = (Array.isArray(d.latest_temps) ? d.latest_temps : []).filter(t => t && Number.isFinite(Number(t.temp)))
      .map(t => ({ channel: Number(t.channel), name: labels[t.channel], value: t.degreetype === 1 ? Number(t.temp) * 9 / 5 + 32 : Number(t.temp) }));
    if (!probes.length) return null;
    return { device: 'fb-' + String(d.hardware_id || d.uuid || d.UUID || d.id || i + 1).slice(-6), name: String(d.title || 'FireBoard').slice(0, 40), units: 'F', probes };
  }).filter(Boolean);
}

async function listConnections(env) {
  return (await env.DB.prepare('SELECT id,brand,label,source_id,created_at,last_ok,last_try,last_error FROM connections ORDER BY id').all()).results;
}
async function createConnection(env, brand, label, email, password) {
  const name = CONNECT_BRANDS[brand];
  if (!name) throw Error('Unknown brand. Use meater or fireboard.');
  await vaultKey(env);   // refuse before anything is sent anywhere
  email = String(email || '').trim(); password = String(password || '');
  if (!email || !password || email.length > 200 || password.length > 200) throw Error(`Type the email and password for your ${name} account.`);
  if ((await listConnections(env)).length >= CONNECT_MAX) throw Error(`That is the limit of ${CONNECT_MAX} accounts. Remove one first.`);
  const token = await connectLogin(brand, email, password);
  const src = await createSource(env, brand, String(label || '').trim() || name);
  const r = await env.DB.prepare('INSERT INTO connections(brand,label,source_id,secret,created_at) VALUES(?,?,?,?,?)').bind(brand, src.label, src.id, await vaultLock(env, token), Date.now()).run();
  const first = await pollConnection(env, { id: r.meta.last_row_id, brand, source_id: src.id, secret: await env.DB.prepare('SELECT secret FROM connections WHERE id=?').bind(r.meta.last_row_id).first().then(x => x.secret) });
  return { ok: true, id: r.meta.last_row_id, brand, label: src.label, devices: first.devices, note: first.error || (first.devices ? null : `Signed in. No ${name} probe is online right now. It shows up within a minute once one is.`) };
}
async function pollConnection(env, c) {
  const now = Date.now();
  try {
    const bodies = await connectRead(c.brand, await vaultUnlock(env, c.secret), now);
    const s = await env.DB.prepare('SELECT * FROM sources WHERE id=?').bind(c.source_id).first();
    if (s) for (const body of bodies) await ingestBody(env, s, body, now);
    await env.DB.prepare('UPDATE connections SET last_ok=?,last_try=?,last_error=NULL WHERE id=?').bind(now, now, c.id).run();
    return { devices: bodies.length };
  } catch (e) {
    const text = /^(MEATER|FireBoard) /.test(e.message) ? e.message : `Could not read ${CONNECT_BRANDS[c.brand]}. It will try again in five minutes.`;
    await env.DB.prepare('UPDATE connections SET last_try=?,last_error=? WHERE id=?').bind(now, text, c.id).run();
    return { devices: 0, error: text };
  }
}
// Called once a minute. After a failure a connection rests for five minutes, so a brand is never hammered.
async function pollConnections(env) {
  if (!vaultReady(env)) return;
  const rows = (await env.DB.prepare('SELECT * FROM connections ORDER BY id').all()).results, now = Date.now();
  for (const c of rows) {
    if (c.last_error && c.last_try && now - c.last_try < CONNECT_RETRY_MS) continue;
    await pollConnection(env, c);
  }
}
