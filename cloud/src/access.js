// The public front page and the device lock.
// Off by default. When the owner turns the public page on (and a PIN is set in Cloudflare as ADMIN_PIN):
//  - a visitor who has not unlocked this device sees only the public page: public recipes, nothing else;
//  - the lock on that page asks for the PIN once, then this device goes straight into the app every time;
//  - the app keeps a "Public view" link to look at the page the way a visitor sees it.
// Thermometer senders (/ingest/<token>) and the Claude connector (/mcp/<token>) have their own tokens and are never locked.
const DEVICE_COOKIE = 'sb_dev';
const DEVICE_DAYS = 400;
const UNLOCK_TRIES = 5;                 // wrong PINs in a row before a wait
const UNLOCK_WAITS = [5, 30, 360];      // minutes: first wait, second, every one after that
const accessCache = new WeakMap();      // per database: {at, access, secret}, so the lock costs no extra reads on most requests

async function accessState(env) {
  const hit = accessCache.get(env.DB);
  if (hit && Date.now() - hit.at < 60000) return hit;
  const s = { at: Date.now(), access: await kvGet(env, 'access', { public: false }), secret: await kvGet(env, 'deviceSecret', null) };
  accessCache.set(env.DB, s);
  return s;
}
async function setAccess(env, on) {
  if (on && !env.ADMIN_PIN) throw Error('Set a PIN first. Add ADMIN_PIN as a secret in Cloudflare, then turn this on.');
  const access = { public: !!on };
  await kvSet(env, 'access', access); accessCache.delete(env.DB);
  await logEvent(env, on ? 'Public page turned on' : 'Public page turned off');
  return access;
}
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
function sameText(a, b) { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; }
async function deviceSign(env, id) {
  let { secret } = await accessState(env);
  if (!secret) { secret = hex(crypto.getRandomValues(new Uint8Array(32))); await kvSet(env, 'deviceSecret', secret); accessCache.delete(env.DB); }
  // The PIN is part of the key, so changing the PIN signs every device out.
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret + ':' + env.ADMIN_PIN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(id)));
}
async function deviceOk(req, env) {
  if (!env.ADMIN_PIN) return false;
  const m = new RegExp('(?:^|;\\s*)' + DEVICE_COOKIE + '=([0-9a-f]{32})\\.([0-9a-f]{64})').exec(req.headers.get('cookie') || '');
  if (!m || !(await accessState(env)).secret) return false;
  return sameText(m[2], await deviceSign(env, m[1]));
}
const deviceCookie = (req, value, days) => `${DEVICE_COOKIE}=${value}; Path=/; Max-Age=${days * 86400}; HttpOnly; SameSite=Lax${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;
// Check a PIN typed on the public page. Five wrong tries in a row start a wait that grows.
async function unlockDevice(req, env, pin) {
  if (!env.ADMIN_PIN) return json({ error: 'No PIN is set for this Smoke Book.' }, 400);
  const now = Date.now(), t = await kvGet(env, 'unlockTries', {});
  if (t.until && now < t.until) return json({ error: 'Too many wrong tries. Try again at ' + tstr(t.until) + '.', wait_until: t.until }, 429);
  if (!sameText(pin ?? '', env.ADMIN_PIN)) {
    const n = (t.n || 0) + 1, level = t.level || 0;
    if (n >= UNLOCK_TRIES) {
      const until = now + UNLOCK_WAITS[Math.min(level, UNLOCK_WAITS.length - 1)] * 60000;
      await kvSet(env, 'unlockTries', { n: 0, level: level + 1, until });
      await logEvent(env, 'Five wrong PIN tries on the public page. Unlocking waits until ' + tstr(until));
      return json({ error: 'Too many wrong tries. Try again at ' + tstr(until) + '.', wait_until: until }, 429);
    }
    await kvSet(env, 'unlockTries', { n, level, until: null });
    return json({ error: 'That PIN did not work.', tries_left: UNLOCK_TRIES - n }, 401);
  }
  if (t.n || t.level) await kvSet(env, 'unlockTries', {});
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const res = json({ ok: true });
  res.headers.append('set-cookie', deviceCookie(req, id + '.' + await deviceSign(env, id), DEVICE_DAYS));
  return res;
}
function lockDevice(req) { const res = json({ ok: true }); res.headers.append('set-cookie', deviceCookie(req, '', 0)); return res; }
// Runs before every request. Returns a response when the visitor may not have what they asked for, otherwise null.
const ACCESS_OPEN = new Set(['/public', '/api/unlock', '/api/lock', '/manifest.webmanifest', '/icon.svg', '/logo.svg']);
const ACCESS_PAGES = new Set(['/index.html', '/phone', '/cooks', '/log', '/thermometers', '/smokers', '/cookbook', '/feed']);
async function accessGate(req, env, p) {
  if (!env.ADMIN_PIN || ACCESS_OPEN.has(p) || p.startsWith('/mcp/') || p.startsWith('/ingest/') || p.startsWith('/recipe-photo/') || p.startsWith('/profile-photo/') || p.startsWith('/bridge/') || p.startsWith('/api/public')) return null;
  await ensureSchema(env);
  if (!(await accessState(env)).access.public) return null;
  if (sameText(req.headers.get('x-pin') ?? '', env.ADMIN_PIN) || await deviceOk(req, env)) return null;
  // A public cook opened in the full Past Cook view: the page itself is let through. It can read only /api/public/replay.
  if ((p === '/' || p === '/phone') && /[?&]cook=[ps]-[0-9a-f]{24}(&|$)/.test(new URL(req.url).search)) return null;
  if (p === '/') return new Response(PUBLIC_HTML, { headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-store' } });
  if (ACCESS_PAGES.has(p)) return new Response(null, { status: 302, headers: { location: '/', 'cache-control': 'no-store' } });
  return json({ error: 'This Smoke Book is locked. Open it and enter the PIN.', locked: true }, 401);
}
// What the public page may read: public recipes only, by their random uid. No cook ids, no devices, no dial settings.
async function publicBook(req, env) {
  const s = await accessState(env);
  const me = await myProfile(env, new URL(req.url).origin);
  return { name: me.name, profile: { bio: me.bio, place: me.place, cooker: me.cooker, photo: me.photo, avatar: me.avatar, stats: me.public_stats ? me.stats : null }, lock: !!env.ADMIN_PIN, on: !!s.access.public, unlocked: await deviceOk(req, env),
    recipes: (await listRecipes(env, { visibility: 'public' })).map(({ id, visibility, origin, ...r }) => r),
    cooks: (await sharedItems(env, ['public'], 40)).filter(i => i.kind === 'cook').map(({ uid, title, at, data }) => ({ uid, title, at, ...data })) };
}
async function publicRecipe(env, uid) {
  const row = await env.DB.prepare("SELECT id FROM recipes WHERE uid=? AND visibility='public'").bind(String(uid)).first();
  return row ? recipePublicBody(env, row.id) : null;
}
// A recipe as a visitor sees it: the page of the book, with no database ids and no dial settings.
async function recipePublicBody(env, id) {
  const r = await getRecipe(env, id);
  if (!r) return null;
  // The graph of the newest cook behind it, thinned to one point every 10 minutes: temperatures only.
  let graph = null;
  const c = r.cooks.find(x => x.ended_at);
  if (c) {
    const rows = (await env.DB.prepare('SELECT MIN(ts) AS ts,c1,c2,c3,c4 FROM readings WHERE ts BETWEEN ? AND ? GROUP BY CAST((ts-?)/600000 AS INTEGER) ORDER BY ts LIMIT 400').bind(c.started_at, c.ended_at, c.started_at).all()).results;
    if (rows.length > 2) graph = { title: c.title, rows };
  }
  return { uid: r.uid, title: r.title, photo: r.photo, version: r.version, recipe: r.recipe, card: r.card,
    cooks: r.cooks.map(x => ({ title: x.title, started_at: x.started_at, ended_at: x.ended_at, rating: x.rating })), graph, updated_at: r.updated_at };
}
