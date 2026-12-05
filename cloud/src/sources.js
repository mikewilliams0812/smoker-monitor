// Thermometers that send their own readings ("push" sources): PiFire, Home Assistant, an ESP32, a script.
// Each source gets a private address, /ingest/<token>. Only a hash of the token is stored.
// Pushed thermometers join the same device list as ThermoWorks ones, so tabs, pieces, estimates and alarms just work.
const SOURCE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS sources(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen INTEGER, readings INTEGER NOT NULL DEFAULT 0)',
];
const SOURCE_KINDS = { pifire: 'PiFire', homeassistant: 'Home Assistant', other: 'Thermometer', meater: 'MEATER', fireboard: 'FireBoard' };
const PUSH_MAX_CHANNELS = 8, PUSH_MIN_GAP_MS = 5000;

async function tokenHash(token) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token))));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function listSources(env) {
  return (await env.DB.prepare('SELECT id,kind,label,created_at,last_seen,readings FROM sources ORDER BY id').all()).results;
}
async function createSource(env, kind, label) {
  if (!SOURCE_KINDS[kind]) throw Error('Unknown kind. Use pifire, homeassistant or other.');
  const name = String(label || '').trim().slice(0, 40) || SOURCE_KINDS[kind];
  if ((await listSources(env)).length >= 12) throw Error('That is the limit of 12. Remove one you no longer use first.');
  const token = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
  const r = await env.DB.prepare('INSERT INTO sources(kind,label,token_hash,created_at) VALUES(?,?,?,?)').bind(kind, name, await tokenHash(token), Date.now()).run();
  await logEvent(env, `Thermometer address created: ${name}`);
  // The token is shown once. It is never stored or returned again.
  return { ok: true, id: r.meta.last_row_id, kind, label: name, token, path: '/ingest/' + token };
}
async function deleteSource(env, id) {
  const s = await env.DB.prepare('SELECT id,label FROM sources WHERE id=?').bind(id).first();
  if (!s) throw Error('That thermometer address was not found.');
  const cook = await activeCook(env), prefix = 'push:' + s.id;
  const mine = d => d === prefix || String(d).startsWith(prefix + ':');
  if (cook && (await getPieces(env, cook.id)).some(p => !p.pulled_at && p.probes.some(x => mine(x.device_id)))) throw Error('A piece in the cook that is running uses this thermometer. Move its probes first.');
  await env.DB.prepare('DELETE FROM sources WHERE id=?').bind(id).run();
  await env.DB.prepare('DELETE FROM connections WHERE source_id=?').bind(id).run();   // a connected account goes with it, token and all
  const pushed = await kvGet(env, 'pushDevices', {});
  for (const k of Object.keys(pushed)) if (mine(k)) delete pushed[k];
  await kvSet(env, 'pushDevices', pushed);
  const health = await kvGet(env, 'deviceHealth', { devices: [], failures: 0 });
  health.devices = health.devices.filter(d => !mine(d.id));
  await kvSet(env, 'deviceHealth', health);
  const grill = await kvGet(env, 'grill', null);
  if (grill?.source_id === s.id) await kvSet(env, 'grill', null);
  // Changes waiting for this grill go with it.
  const book = await grillControlBook(env);
  if (book.commands.some(c => c.source_id === s.id)) { book.commands = book.commands.filter(c => c.source_id !== s.id); await kvSet(env, 'grillControl', book); }
  await logEvent(env, `Thermometer address removed: ${s.label}`);
  return { ok: true };
}

// Accepts probes as a list ([{channel, value, name}]) or a map ({"1": 231.5}).
function pushProbes(body) {
  const toF = /^c/i.test(String(body.units || 'F')) ? v => v * 9 / 5 + 32 : v => v;
  const raw = Array.isArray(body.probes) ? body.probes.map((p, i) => [p?.channel ?? i + 1, p?.value, p?.name])
    : body.probes && typeof body.probes === 'object' ? Object.entries(body.probes).map(([n, v]) => [n, v && typeof v === 'object' ? v.value : v, v?.name]) : [];
  const vals = {}, names = {};
  for (const [n, v, name] of raw) {
    const ch = Number(n);
    if (!Number.isInteger(ch) || ch < 1 || ch > PUSH_MAX_CHANNELS) continue;
    const f = v == null || v === '' ? null : toF(Number(v));
    vals[ch] = f == null || !Number.isFinite(f) || f < -100 || f > 1500 ? null : Math.round(f * 10) / 10;
    if (typeof name === 'string' && name.trim()) names[ch] = name.trim().slice(0, 40);
  }
  return { vals, names, toF };
}
async function ingest(env, token, body) {
  if (!/^[0-9a-f]{48}$/.test(token || '')) return { status: 404, error: 'Not found' };
  const s = await env.DB.prepare('SELECT * FROM sources WHERE token_hash=?').bind(await tokenHash(token)).first();
  if (!s) return { status: 404, error: 'Not found' };
  if (!body || typeof body !== 'object') return { status: 400, error: 'Send JSON, for example {"probes":{"1":231.5,"2":150}}' };
  const now = Date.now();
  // A grill controller's report on changes it was handed (grillcontrol.js) is taken first and never skipped as "too soon":
  // the link sends it right after acting, and the cook log must say what happened at the grill.
  const results = Array.isArray(body.command_results) ? body.command_results : body.command_result && typeof body.command_result === 'object' ? [body.command_result] : [];
  const landed = await grillResults(env, s, results, now);
  const told = results.length > 0;
  if (!told && s.last_seen && now - s.last_seen < PUSH_MIN_GAP_MS) return { status: 200, ok: true, skipped: 'Too soon after the last one. Send at most every 5 seconds; every 30 to 60 is plenty.' };
  const out = await ingestBody(env, s, body, now, landed);
  if (out.status === 200) await env.DB.prepare('UPDATE sources SET last_seen=?, readings=readings+1 WHERE id=?').bind(now, s.id).run();
  if (told) out.results_ok = true;
  // Anything waiting for this grill rides back on the answer.
  if (out.status === 200 && body.grill?.can_control === true) out.commands = await grillPickup(env, s, now);
  // A set-temperature-only helper gets the one waiting change in the older, simpler shape.
  else if (out.status === 200 && body.grill?.can_set === true) { const c = (await grillPickup(env, s, now)).find(x => x.action === 'set_temp'); if (c) out.command = { id: c.id, setpoint: c.temp, units: 'F' }; }
  return out;
}
// "Anything for me?" from a grill controller's link, between readings. Two small reads; it writes only when it hands something over.
async function ingestCommands(env, token) {
  if (!/^[0-9a-f]{48}$/.test(token || '')) return { status: 404, error: 'Not found' };
  const s = await env.DB.prepare('SELECT id,label FROM sources WHERE token_hash=?').bind(await tokenHash(token)).first();
  if (!s) return { status: 404, error: 'Not found' };
  return { status: 200, ok: true, commands: await grillPickup(env, s) };
}
// One set of readings for a source that is already known: from its address, or from a connected account.
async function ingestBody(env, s, body, now, landed = false) {
  let ts = body.time == null ? now : typeof body.time === 'number' ? body.time : Date.parse(body.time);
  if (!Number.isFinite(ts) || ts > now + 60000 || ts < now - 10 * 60000) ts = now;
  const { vals, names, toF } = pushProbes(body);
  const g = body.grill && typeof body.grill === 'object' ? body.grill : null;
  if (!Object.keys(vals).length && !g) return { status: 400, error: 'No probes found. Send {"probes":{"1":231.5}} with channels 1 to ' + PUSH_MAX_CHANNELS + '.' };
  const out = { status: 200, ok: true, probes: Object.keys(vals).length };
  if (Object.keys(vals).length) {
    const sub = String(body.device || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
    const id = 'push:' + s.id + (sub ? ':' + sub : '');
    const pushed = await kvGet(env, 'pushDevices', {});
    if (!pushed[id] && Object.keys(pushed).filter(k => k === 'push:' + s.id || k.startsWith('push:' + s.id + ':')).length >= 4) return { status: 400, error: 'One address can carry up to 4 devices.' };
    const prev = pushed[id] || { vals: {}, times: {}, names: {} };
    // Ice/boil calibration (probecal.js) corrects each reading before anything sees it. The raw one is kept beside it.
    const cal = calCorrect(await probeCalBook(env), id, vals);
    const times = { ...prev.times };
    for (const n of Object.keys(vals)) times[n] = ts;
    const num = (v, lo, hi) => Number.isFinite(+v) && v !== null && v !== '' && +v >= lo && +v <= hi ? +v : undefined;
    const snap = { id, name: String(body.name || '').trim().slice(0, 40) || s.label, signals: false, pushed: true, source_id: s.id, kind: s.kind,
      vals: { ...prev.vals, ...cal.vals }, raw: { ...(prev.raw || {}), ...cal.raw }, times, names: { ...prev.names, ...names }, ts: Math.max(0, ...Object.values(times)),
      battery: num(body.battery, 0, 100) ?? prev.battery, wifi: num(body.wifi, -130, 0) ?? prev.wifi };
    pushed[id] = snap;
    await kvSet(env, 'pushDevices', pushed);
    await saveSamples(env, [{ id, vals: cal.vals, times: Object.fromEntries(Object.keys(vals).map(n => [n, ts])) }]);
    out.device_id = id;
  }
  if (g) {
    const prev = await kvGet(env, 'grill', null);
    const sp = g.setpoint == null || g.setpoint === '' ? null : toF(Number(g.setpoint));
    const pellets = g.pellets == null || g.pellets === '' ? null : Number(g.pellets);
    const grill = { source_id: s.id, label: s.label, at: ts,
      setpoint: Number.isFinite(sp) && sp >= 100 && sp <= 700 ? Math.round(sp) : null,
      mode: typeof g.mode === 'string' ? g.mode.trim().slice(0, 24) : null,
      pellets: Number.isFinite(pellets) && pellets >= 0 && pellets <= 100 ? Math.round(pellets) : null,
      // A PiFire link says more: whether it takes changes, Smoke Plus, P-mode, outputs, an error (grillcontrol.js).
      ...cleanGrillStatus(g, toF) };
    // PiFire's set temperature is in its own probe's terms. With the grill probe calibrated, show it corrected
    // (probecal.js grillCal), so 217 on PiFire reads as the 225 the grill is really holding.
    if (grill.controller === 'pifire' && grill.setpoint != null) { const pts = await grillCal(env, s.id); if (pts) { grill.setpoint_raw = grill.setpoint; grill.setpoint = Math.round(calApply(pts, grill.setpoint)); if (grill.after_start != null) grill.after_start = Math.round(calApply(pts, grill.after_start)); } }
    // What changed at the grill itself goes in the cook log; a PiFire Error rings the phone.
    if (grill.controller === 'pifire') { try { await grillWatch(env, prev?.source_id === s.id ? prev : null, grill, landed, now); } catch (e) { console.log('Grill watch failed', e); } }
    await kvSet(env, 'grill', grill);
    // The smoker's own PiFire lighting up starts a cook straight away, instead of after 10 minutes over 150°
    // (the temperature rule in cooks.js stays as the backup). Only for the smoker in use, and only from off.
    if (grill.controller === 'pifire' && grill.mode === 'Startup' && prev && prev.mode !== 'Startup' && prev.mode !== 'Reignite') {
      try { const sm = activeSmoker(await smokerBook(env)); if (sm.device_id && (sm.device_id === 'push:' + s.id || sm.device_id.startsWith('push:' + s.id + ':')) && !(await activeCook(env))) await startCook(env, 'Untitled cook', null, true); } catch (e) { console.log('Cook start from PiFire failed', e); }
    }
    // Auger seconds and hopper level feed pellet tracking (pellets.js). It must never stop a reading being saved.
    if (grill.controller === 'pifire') { try { await pelletIngest(env, grill, g, ts); } catch (e) { console.log('Pellet tracking failed', e); } }
    // A set temperature reported by the grill itself is logged like one the cook typed, once per change.
    if (grill.setpoint && grill.setpoint !== prev?.setpoint) {
      const last = (await listSetpoints(env, Date.now())).at(-1);
      if (!last || last.temp !== grill.setpoint) { try { await setSmokerTemp(env, grill.setpoint, ts, 'device'); } catch (e) {} }
    }
    out.grill = true;
  }
  return out;
}
// Called from readDevices: pushed thermometers ride along after the ThermoWorks ones.
async function withPushedDevices(env, devices) {
  const pushed = Object.values(await kvGet(env, 'pushDevices', {}));
  if (!pushed.length) return devices.filter(d => !d.pushed);
  return [...devices.filter(d => !d.pushed), ...pushed];
}
// A read-only sender's grill is hidden after 15 minutes of silence. A controller's stays for a day, marked as not
// reachable, because "the Pi went quiet, the grill is holding 225°" is exactly what the cook needs to see.
async function grillState(env) {
  const g = await kvGet(env, 'grill', null);
  if (!g) return null;
  const age = Date.now() - g.at;
  if (age >= (g.can_control ? 864e5 : 15 * 60000)) return null;
  const { hot_alarm_at, quiet_from, ...rest } = g;
  return { ...rest, minutes_old: Math.round(age / 60000), control: await grillControlView(env, g) };
}
// Everything the Thermometers page needs. Never includes a token.
async function thermometerOverview(env) {
  const health = await kvGet(env, 'deviceHealth', { devices: [], failures: 0 });
  const devices = health.devices, primary = (await primaryDevice(env, devices))?.id, labels = await deviceLabels(env), now = Date.now();
  const status = await kvGet(env, 'status', null);
  return {
    thermoworks: { key_set: !!env.TW_API_KEY, ok: !!env.TW_API_KEY && !health.error, error: env.TW_API_KEY ? health.error || null : null,
      checked_at: health.at || null, devices: devices.filter(d => !d.pushed).length },
    devices: devices.filter(d => d.id === primary || d.ts > now - 864e5 || d.pushed).map(d => ({
      id: d.id, label: labels[d.id] || (d.id === primary ? 'Smoker' : d.name), name: d.name, main: d.id === primary,
      source: d.pushed ? (SOURCE_KINDS[d.kind] || 'Thermometer') : 'ThermoWorks Cloud', source_id: d.source_id ?? null,
      battery: d.battery ?? null, wifi: d.wifi ?? null, live: !!d.ts && now - d.ts < 5 * 60000, last_seen: d.ts || null,
      probes: Object.keys(d.vals).map(Number).sort((a, b) => a - b).map(n => ({ channel: n, name: d.names?.[n] || null, value: d.vals[n], minutes_old: d.times[n] ? Math.round((now - d.times[n]) / 60000) : null })) })),
    sources: await listSources(env), grill: await grillState(env), status_at: status?.at || null,
    vault: vaultReady(env), connections: await listConnections(env),
  };
}
