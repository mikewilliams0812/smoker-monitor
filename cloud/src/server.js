// Smoke Book — Cloudflare Worker (server side)
// Every minute: read the Signals from the ThermoWorks Cloud API, save to D1, check alarms, alert the phone.
// Also serves the dashboard (/), the cook log page (/log), a JSON API (/api/*) and a Claude connector (/mcp/<token>).
//
// Bindings (Cloudflare dashboard > Worker > Settings):
//   DB               D1 database (required)
//   TW_API_KEY       secret: ThermoWorks API key, starts with twk_ (required)
//   PUSHOVER_USER    secret: Pushover user key (optional, recommended: rings through silent)
//   PUSHOVER_TOKEN   secret: Pushover app token (optional)
//   PUSHOVER_SOUND   variable: name of a sound for alarms, e.g. a loud custom sound uploaded at pushover.net/sounds (optional, default 'persistent')
//   NTFY_TOPIC       variable: ntfy topic name (optional, free backup alerts)
//   VAULT_KEY        secret: any long random text; locks the sign-in tokens saved by the Connect box (optional)
//   ADMIN_PIN        secret: PIN needed to change settings or add notes from the website (optional)
//   MCP_TOKEN        secret: long random text; the Claude connector URL is /mcp/<MCP_TOKEN> (optional)
//   DEVICE_ID        variable: ThermoWorks device id to watch (optional; default = the Signals)
//   TIMEZONE         variable: e.g. America/New_York (optional; default America/Chicago)

const TW = 'https://api.cloud.thermoworks.com/v1';
const DEFAULTS = {
  ch: {
    1: { name: 'Pit', role: 'pit', on: true, hardLow: 180, low: 225, high: 290, hardHigh: 325, target: null },
    2: { name: 'Meat 1', role: 'meat', on: true, hardLow: null, low: null, high: null, hardHigh: 195, target: 203 },
    3: { name: 'Meat 2', role: 'meat', on: true, hardLow: null, low: null, high: null, hardHigh: 195, target: 203 },
    4: { name: 'Meat 3', role: 'meat', on: true, hardLow: null, low: null, high: null, hardHigh: 195, target: 203 },
  },
  sustainMin: 10, staleMin: 10, flameout: true, v4: true,
};
const SCHEMA = [...PIECE_SCHEMA,...PHASE2_SCHEMA,...SETPOINT_SCHEMA,...SOURCE_SCHEMA,...PELLET_SCHEMA,...PIBACKUP_SCHEMA,...CONNECT_SCHEMA,...RECIPE_SCHEMA,...BRIDGE_SCHEMA,
  'CREATE TABLE IF NOT EXISTS piece_stalls(piece_id INTEGER NOT NULL,started_at INTEGER NOT NULL,start_temp REAL,ended_at INTEGER,end_temp REAL,duration_ms INTEGER,PRIMARY KEY(piece_id,started_at))',
  'CREATE TABLE IF NOT EXISTS cooks(id INTEGER PRIMARY KEY,title TEXT NOT NULL,started_at INTEGER NOT NULL,ended_at INTEGER,eat_at INTEGER,notes TEXT,rating INTEGER CHECK(rating BETWEEN 1 AND 5),outcome TEXT)',
  'CREATE UNIQUE INDEX IF NOT EXISTS cooks_one_active ON cooks((1)) WHERE ended_at IS NULL',
  'CREATE TABLE IF NOT EXISTS readings (ts INTEGER PRIMARY KEY, c1 REAL, c2 REAL, c3 REAL, c4 REAL, alarms TEXT)',
  'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, text TEXT NOT NULL, source TEXT)',
  'CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, text TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)',
  // Without these, every page refresh read the whole table (Cloudflare bills by rows read).
  'CREATE INDEX IF NOT EXISTS notes_ts ON notes(ts)',
  'CREATE INDEX IF NOT EXISTS events_ts ON events(ts)',
  'CREATE INDEX IF NOT EXISTS samples_device_time ON samples(device_id,ts)',
];
// ---------- remembered rows ----------
// Graph history is read on every refresh of every open page. Reading 12 hours of it each time used up
// Cloudflare's free daily allowance during a long cook. So the worker keeps what it already read in memory
// and only asks the database for the newest few minutes. A fresh worker (or a new start time) reads it all once.
const ROW_OVERLAP = 5 * 60e3;   // re-read the last 5 minutes, in case a late reading landed out of order
const rowCaches = new WeakMap();
async function liveRows(env, key, from, fetchSince) {
  let m = rowCaches.get(env.DB); if (!m) rowCaches.set(env.DB, m = new Map());
  const c = m.get(key), now = Date.now();
  if (!c || c.from > from || !c.rows.length || c.at > now || now - c.at > 30 * 60e3) {
    const rows = await fetchSince(from); m.set(key, { from, rows, at: now }); return rows;
  }
  const since = Math.max(from, c.rows[c.rows.length - 1].ts - ROW_OVERLAP);
  const fresh = await fetchSince(since);
  let i = 0; while (i < c.rows.length && c.rows[i].ts <= from) i++;
  let j = c.rows.length; while (j > i && c.rows[j - 1].ts > since) j--;
  const rows = c.rows.slice(i, j).concat(fresh);
  m.set(key, { from, rows, at: now }); if (m.size > 40) m.delete(m.keys().next().value);
  return rows;
}
// Notes and alarm history are sent on every refresh but change rarely. A trigger counts every change to each table
// in kv ('rev/notes', 'rev/events'). A refresh reads that one number and reuses what this worker already read while
// it is unchanged. If the triggers could not be made, every refresh reads the table as before.
const REV_SCHEMA = ['notes', 'events'].flatMap(t => ['INSERT', 'UPDATE', 'DELETE'].map(op =>
  `CREATE TRIGGER IF NOT EXISTS rev_${t}_${op.toLowerCase()} AFTER ${op} ON ${t} BEGIN INSERT OR REPLACE INTO kv(k,v) VALUES('rev/${t}',COALESCE((SELECT CAST(v AS INTEGER) FROM kv WHERE k='rev/${t}'),0)+1); END`));
const revReady = new WeakMap();
async function revRows(env, table, from, read) {
  if (!revReady.get(env.DB)) return read(from);
  let m = rowCaches.get(env.DB); if (!m) rowCaches.set(env.DB, m = new Map());
  const rev = await kvGet(env, 'rev/' + table, 0), c = m.get('rev/' + table);
  if (c && c.rev === rev && c.from <= from) return c.rows.filter(r => r.ts > from);
  const rows = await read(from); m.set('rev/' + table, { rev, from, rows }); return rows;
}
const readyDatabases=new WeakMap();
async function ensureSchema(env) {
  if(!readyDatabases.has(env.DB)){
    const ready=env.DB.batch(SCHEMA.map(q=>env.DB.prepare(q))).then(()=>migratePhase2(env).catch(e=>console.log('Phase 2 migration failed; alarms keep running',e))).then(()=>env.DB.batch(REV_SCHEMA.map(q=>env.DB.prepare(q))).then(()=>{revReady.set(env.DB,true)},e=>console.log('Change counters not made; notes are read in full',e))).catch(error=>{readyDatabases.delete(env.DB);throw error;});
    readyDatabases.set(env.DB,ready);
  }
  await readyDatabases.get(env.DB);
}
async function kvGet(env, k, d) { const r = await env.DB.prepare('SELECT v FROM kv WHERE k=?').bind(k).first(); return r ? JSON.parse(r.v) : d; }
async function kvSet(env, k, v) { if (k === 'smokers') smokerMemo = null; await env.DB.prepare('INSERT INTO kv (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, JSON.stringify(v)).run(); }
async function getSettings(env) { const s = await kvGet(env, 'settings', null); return s && s.ch ? s : JSON.parse(JSON.stringify(DEFAULTS)); }
async function logEvent(env, text, ts = Date.now()) { await env.DB.prepare('INSERT INTO events (ts,text) VALUES (?,?)').bind(ts, String(text).slice(0, 500)).run(); }
let TZ = 'America/Chicago'; // set the TIMEZONE variable to change
const tstr = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });

// ---------- ThermoWorks ----------
async function pollThermoWorks(env) {
  const health = await readDevices(env);
  const d = await primaryDevice(env,health.devices);
  await kvSet(env,'status',{ at:health.at, error:health.error, ok:!health.error, device:d?.name, battery:d?.battery, wifi:d?.wifi });
  if (health.error) return null;
  await saveSamples(env,health.devices);
  if (!d?.ts) return null;
  const pit=await pitProbe(env,health.devices), pd=health.devices.find(x=>x.id===pit?.device_id);
  const primary={...d,ts:Math.max(d.ts,pd?.times[pit?.channel]||0),vals:{...d.vals,1:pd?.vals[pit?.channel]??null}};
  const last = await env.DB.prepare('SELECT MAX(ts) AS t FROM readings').first();
  return primary.ts > (last?.t || 0) ? primary : null;
}

async function connectionRules(env,S) {
  const service = await kvGet(env,'deviceHealth',{devices:[],failures:0});
  const cook = await activeCook(env);
  const pieces=await getPieces(env,cook?.id), assignedPit=await kvGet(env,'pitProbe',null);
  const assigned=pieces.flatMap(p=>p.probes.map(probe=>probe.device_id));
  if(assignedPit || assigned.length){const pit=await pitProbe(env,service.devices);if(pit)assigned.push(pit.device_id);}
  const ids=assigned.length?[...new Set(assigned)]:[(await primaryDevice(env,service.devices))?.id].filter(Boolean);
  const memory = await kvGet(env,'healthMemory',{});
  const result = healthRules(cook,service.devices,ids,service,memory,S,Date.now());
  for (const message of result.recovered) await logEvent(env,message);
  await kvSet(env,'healthMemory',memory);
  await kvSet(env,'staleDevices',result.stale);
  return result;
}

// ---------- alarms ----------
async function recent(env, mins) {
  const { results } = await env.DB.prepare('SELECT * FROM readings WHERE ts >= ? ORDER BY ts').bind(Date.now() - mins * 60e3).all();
  return results;
}
function keepFire(rows, limits) {
  const latest = rows.at(-1);
  if (latest?.c1 == null) return true;
  if ((limits.low != null || limits.high != null) &&
      latest.c1 >= (limits.low ?? -Infinity) && latest.c1 <= (limits.high ?? Infinity)) return false;

  const tail = rows.slice(-4);
  if (tail.length === 4 && tail.every((r,i) => r.c1 != null && (!i || r.c1 > tail[i-1].c1))) return false;

  // Compare telemetry timestamps so a missed poll cannot shorten the window.
  const cutoff = latest.ts - 10 * 60000;
  const before = rows.findLast(r => r.ts <= cutoff && r.c1 != null);
  if (!before) return true;
  let reference = before.c1;
  if (before.ts !== cutoff) {
    const after = rows.find(r => r.ts > cutoff && r.c1 != null);
    if (!after || after.ts - before.ts > 2 * 60000) return true;
    reference += (after.c1 - before.c1) * (cutoff - before.ts) / (after.ts - before.ts);
  }
  return latest.c1 - reference < -5;
}
function flameOut(rows, c) {
  const now = Date.now(); const s = rows.filter(r => r.c1 != null && r.ts >= now - 12 * 60e3); if (s.length < 6) return null;
  const v = s[s.length - 1].c1; const ref = s.find(r => r.ts >= now - 10 * 60e3); if (!ref || now - ref.ts < 8 * 60e3) return null;
  const drop = ref.c1 - v, last = s.slice(-4);
  const falling = last.every((p, i) => !i || p.c1 <= last[i - 1].c1 + 1) && last[0].c1 - last[last.length - 1].c1 >= 3;
  if (drop >= 30 && falling && v < (c.low ?? 225) + 15) return `Pit dropped ${drop.toFixed(0)}° in 10 min and is still falling (now ${v.toFixed(0)}°). The fire may be going out: check the firepot and pellets.`;
  return null;
}
async function evaluate(env, S) {
  const now = Date.now(); const st = await kvGet(env, 'alarmState', { since: {}, hard: {}, alarms: {}, warn: {} });
  const rows = await recent(env, 15); const last = rows[rows.length - 1];
  const next = {}, warn = {}, lim = S.sustainMin * 60e3;
  const health = await connectionRules(env,S);
  Object.assign(next,health.alarms); Object.assign(warn,health.warnings);
  const active=await activeCook(env), pieces=await getPieces(env,active?.id);
  const devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;
  [1, 2, 3, 4].forEach(n => {
    if(n!==1 && pieces.some(p=>p.probes.length))return;
    const c = S.ch[n], k = 'ch' + n, v = last ? last['c' + n] : null;
    if (!c.on) { delete st.since[k + 'hi']; delete st.since[k + 'lo']; return; }
    if (v == null) return;
    const H = 3, was = st.hard[k];
    const hh = c.hardHigh != null && (v >= c.hardHigh || (was === 'hi' && v > c.hardHigh - H));
    const hl = c.hardLow != null && (v <= c.hardLow || (was === 'lo' && v < c.hardLow + H));
    st.hard[k] = hh ? 'hi' : hl ? 'lo' : null;
    if (hh) next[k] = c.role === 'meat' ? `${c.name} is ${v.toFixed(0)}°. Time to start probing for tenderness.` : `${c.name} is ${v.toFixed(0)}°, over ${c.hardHigh}°`;
    else if (hl) next[k] = `${c.name} is ${v.toFixed(0)}°, under ${c.hardLow}°`;
    const hi = c.high != null && v >= c.high, lo = c.low != null && v <= c.low;
    if (hi) st.since[k + 'hi'] = st.since[k + 'hi'] || now; else delete st.since[k + 'hi'];
    if (lo) st.since[k + 'lo'] = st.since[k + 'lo'] || now; else delete st.since[k + 'lo'];
    if (!next[k]) {
      if (hi) { const m = (now - st.since[k + 'hi']) / 60e3; if (m * 60e3 >= lim) next[k] = `${c.name} has been over ${c.high}° for ${Math.round(m)} min (now ${v.toFixed(0)}°)`; else warn[k] = `Running hot: over ${c.high}° for ${Math.floor(m)} of ${S.sustainMin} min`; }
      if (lo) { const m = (now - st.since[k + 'lo']) / 60e3; if (m * 60e3 >= lim) next[k] = `${c.name} has been under ${c.low}° for ${Math.round(m)} min (now ${v.toFixed(0)}°)`; else warn[k] = `Running cool: under ${c.low}° for ${Math.floor(m)} of ${S.sustainMin} min`; }
    }
  });
  if (S.flameout && S.ch[1].on) {
    if (st.alarms?.fire) {
      if (keepFire(rows,S.ch[1])) next.fire=st.alarms.fire;
    } else {
      const warning=flameOut(rows,S.ch[1]);
      if (warning) next.fire=warning;
    }
  }
  const pOff=await kvGet(env,'pieceAlarmsOff',{});
  for(const p of pieces){
    if(pOff[p.id])continue;
    const reading=pieceTemperature(p.probes,devices,now);
    if(reading.stale)continue;
    for(const [kind,limit,msg] of [['tender',p.probe_tender_start,'Start probing for tenderness.'],['target',p.target,'The target has been reached.']]){
      if(reading.low.value>=limit)next['piece/'+p.id+'/'+kind]=p.name+' reached '+limit+'°. '+msg;
    }
  }
  // lid-open guess: pit falls 25°+ between two readings while nothing else alarms
  if (rows.length >= 2) { const a = rows[rows.length - 2], b = rows[rows.length - 1]; if (a.c1 != null && b.c1 != null && a.c1 - b.c1 >= 25 && b.ts - a.ts <= 150e3) { const lastLid = await kvGet(env, 'lastLid', 0); if (now - lastLid > 10 * 60e3) { await logEvent(env, `Pit dropped ${(a.c1 - b.c1).toFixed(0)}° in a minute (${a.c1.toFixed(0)}° → ${b.c1.toFixed(0)}°). Lid open?`, b.ts); await kvSet(env, 'lastLid', now); } } }

  const prev = st.alarms || {}; const receipts = await kvGet(env, 'receipts', {}); const silencedUntil = await kvGet(env, 'silencedUntil', 0);
  const stored = await kvGet(env, 'alarmsOff', null);
  if (stored && stored.until != null && stored.until <= now) { await kvSet(env, 'alarmsOff', null); await logEvent(env, 'All alarms back on (timer ended)'); }
  const off = await alarmsOff(env, now);
  const quiet = silencedUntil > now || !!off; const lastPush = await kvGet(env, 'lastPush', {});
  for (const k of Object.keys(next)) if (!prev[k]) { await logEvent(env, 'Alarm: ' + next[k]); if (!quiet) { receipts[k] = await notify(env, 'Alarm', next[k], (k.startsWith('piece/') || k.startsWith('ch') && S.ch[k.slice(2)].role === 'meat') ? 'probe' : 'alarm'); lastPush[k] = now; } }
  for (const k of Object.keys(prev)) if (!next[k]) { if ((k === 'fire' && next.ch1) || k.startsWith('signal/') || k==='service') { await cancelReceipt(env, receipts[k]); delete receipts[k]; continue; } await logEvent(env, 'Cleared: ' + prev[k]); await cancelReceipt(env, receipts[k]); delete receipts[k]; delete lastPush[k]; await notify(env, 'Back in range', prev[k].split(' (now')[0] + ' — cleared', 'clear'); }
  if (!quiet) for (const k of Object.keys(next)) if (k !== 'service' && prev[k] && (!lastPush[k] || now - lastPush[k] > 5 * 60e3)) { lastPush[k] = now; await notify(env, 'Alarm', next[k], 'repeat'); if (!receipts[k] && silencedUntil && silencedUntil <= now) receipts[k] = await notify(env, 'Alarm', next[k], 'alarm'); }
  st.alarms = next; st.warn = warn;
  await kvSet(env, 'alarmState', st); await kvSet(env, 'receipts', receipts); await kvSet(env, 'lastPush', lastPush);
  return next;
}
// kind: alarm (Pushover emergency, repeats until acknowledged), probe, repeat (ntfy only), clear, test, status
async function notify(env, title, message, kind, verify=false) {
  title = 'Smoke Book · ' + title;
  let receipt = null;
  if (env.NTFY_TOPIC) {
    const pr = { alarm: 5, repeat: 5, test: 5, probe: 4, clear: 3, status: 2 }[kind] || 3;
    try { const response=await fetch('https://ntfy.sh/', { method: 'POST', body: JSON.stringify({ topic: env.NTFY_TOPIC, title, message, priority: pr, tags: [kind === 'clear' ? 'white_check_mark' : kind === 'status' ? 'fire' : 'rotating_light'] }) }); if(verify && !response.ok)throw Error(); } catch (e) {if(verify)throw e;}
  }
  if (env.PUSHOVER_USER && env.PUSHOVER_TOKEN && kind !== 'repeat') {
    const f = new FormData(); f.append('token', env.PUSHOVER_TOKEN); f.append('user', env.PUSHOVER_USER); f.append('title', title); f.append('message', message);
    // Alarms, meat-probe alarms and tests all go out as emergency: loud long sound, repeats every 30 s until acknowledged.
    const pr = { alarm: 2, probe: 2, test: 2, clear: 0, status: -1 }[kind] ?? 0; f.append('priority', pr);
    if (pr === 2) { f.append('retry', '30'); f.append('expire', kind === 'test' ? '300' : '3600'); f.append('sound', env.PUSHOVER_SOUND || 'persistent'); }
    try { const r = await fetch('https://api.pushover.net/1/messages.json', { method: 'POST', body: f }); const j = await r.json(); if(verify && (!r.ok||j.status!==1))throw Error(); receipt = j.receipt || null; } catch (e) {if(verify)throw e;}
  }
  return receipt;
}
async function cancelReceipt(env, receipt) {
  if (!receipt || !env.PUSHOVER_TOKEN) return;
  const f = new FormData(); f.append('token', env.PUSHOVER_TOKEN);
  try { await fetch(`https://api.pushover.net/1/receipts/${receipt}/cancel.json`, { method: 'POST', body: f }); } catch (e) {}
}
async function silence(env, mins = 10) {
  await kvSet(env, 'silencedUntil', Date.now() + mins * 60e3);
  const receipts = await kvGet(env, 'receipts', {}); for (const k of Object.keys(receipts)) await cancelReceipt(env, receipts[k]);
  await kvSet(env, 'receipts', {}); await logEvent(env, `Alarms silenced for ${mins} min`);
}

// ---------- alarm switch ----------
// alarmsOff: null when alarms are on, or {at, until}; until null means "until turned back on".
// While off, alarms are still logged, but nothing rings: no phone push, no siren on the site.
async function alarmsOff(env,now=Date.now()){const a=await kvGet(env,'alarmsOff',null);return a&&(a.until==null||a.until>now)?a:null;}
async function setAlarmsOff(env,off,minutes){
  if(!off){await kvSet(env,'alarmsOff',null);await logEvent(env,'All alarms turned back on');return {ok:true,on:true};}
  const m=minutes==null||minutes===''?null:+minutes;
  if(m!=null&&!(m>=1&&m<=7*24*60))throw Error('Choose 1 minute to 7 days, or leave minutes empty for "until I turn them back on".');
  const a={at:Date.now(),until:m==null?null:Date.now()+m*60e3};
  await kvSet(env,'alarmsOff',a);
  const receipts=await kvGet(env,'receipts',{});for(const k of Object.keys(receipts))await cancelReceipt(env,receipts[k]);await kvSet(env,'receipts',{});
  await logEvent(env,a.until?`All alarms turned off until ${tstr(a.until)}`:'All alarms turned off until turned back on');
  return {ok:true,on:false,...a};
}
async function setPieceAlarm(env,id,on){
  const cook=await activeCook(env), p=(await getPieces(env,cook?.id)).find(x=>x.id===id);
  if(!p)throw Error('Piece not found.');
  const off=await kvGet(env,'pieceAlarmsOff',{});if(on)delete off[id];else off[id]=true;await kvSet(env,'pieceAlarmsOff',off);
  await logEvent(env,`${p.name}: alarms ${on?'on':'off'}`);
  return {ok:true,piece_id:id,on};
}
async function setChannelAlarm(env,n,on){
  if(![1,2,3,4].includes(n))throw Error('Channel must be 1 to 4.');
  const S=await getSettings(env);S.ch[n].on=!!on;await kvSet(env,'settings',S);
  await logEvent(env,`${S.ch[n].name}: alarms ${on?'on':'off'}`);
  return {ok:true,channel:n,on:!!on};
}
async function alarmSwitch(env){
  const S=await getSettings(env), off=await alarmsOff(env), pOff=await kvGet(env,'pieceAlarmsOff',{});
  return {all_on:!off,off_until:off?(off.until?new Date(off.until).toISOString():'until turned back on'):null,off_until_local:off?.until?tstr(off.until):null,
    channels_off:[1,2,3,4].filter(n=>!S.ch[n].on),pieces_off:Object.keys(pOff).map(Number)};
}

// ---------- the minute job ----------
async function tick(env) {
  await ensureSchema(env);
  const S = await getSettings(env);
  try { await pollConnections(env); } catch (e) { console.log('Connected accounts failed; the rest keeps running', e); }
  const r = await pollThermoWorks(env);
  if (r) await env.DB.prepare('INSERT OR IGNORE INTO readings (ts,c1,c2,c3,c4) VALUES (?,?,?,?,?)').bind(r.ts, r.vals[1] ?? null, r.vals[2] ?? null, r.vals[3] ?? null, r.vals[4] ?? null).run();
  const devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;
  const pit=await pitProbe(env,devices), d=devices.find(d=>d.id===pit?.device_id);
  await checkCook(env,{ts:d?.times[pit?.channel],value:d?.vals[pit?.channel]});
  await updateEstimates(env,await activeCook(env),devices);
  const alarms = await evaluate(env, S);
  // Questions are a nice-to-have: never let them stop the alarm bookkeeping below.
  // Pellets: weather while cooking, and the refill alarm. Never let it stop the rest of the minute job.
  try { await pelletTick(env); } catch (e) { console.log('Pellets failed', e); }
  // Signals cross-check (crosscheck.js): every 10 minutes while pairs are set and a cook runs.
  try { await crossCheckTick(env); } catch (e) { console.log('Cross-check failed', e); }
  try { await askQuestions(env,await activeCook(env),S,d?.id,!!(alarms.ch1||alarms.fire)); } catch (e) { console.log('Questions failed', e); }
  if (r) await env.DB.prepare('UPDATE readings SET alarms=? WHERE ts=?').bind(Object.values(alarms).join(' | '), r.ts).run();
  // hourly status to the phone, quiet
  const lastStatus = await kvGet(env, 'lastStatus', 0);
  if (r && Date.now() - lastStatus > 3600e3) { await kvSet(env, 'lastStatus', Date.now()); await notify(env, 'Hourly check-in', [1, 2, 3, 4].map(n => `${S.ch[n].name} ${r.vals[n] ?? '—'}°`).join(', '), 'status'); }
  // keep 60 days
  if (Math.random() < 0.01) for (const table of ['readings','samples']) await env.DB.prepare(`DELETE FROM ${table} WHERE ts < ? AND NOT EXISTS (SELECT 1 FROM cooks WHERE ${table}.ts >= started_at AND (ended_at IS NULL OR ${table}.ts <= ended_at))`).bind(Date.now() - 60 * 864e5).run();
}

// ---------- API ----------
async function state(env, since) {
  await ensureSchema(env);
  const S = await getSettings(env); S.health=healthLimits(S);
  const { results: rows } = await env.DB.prepare('SELECT * FROM readings WHERE ts > ? ORDER BY ts LIMIT 5000').bind(since).all();
  const notes = await revRows(env, 'notes', Date.now() - 4 * 864e5, async from => (await env.DB.prepare('SELECT id, ts, text, source FROM notes WHERE ts > ? ORDER BY ts').bind(from).all()).results);
  const events = await revRows(env, 'events', Date.now() - 4 * 864e5, async from => (await env.DB.prepare('SELECT id, ts, text FROM events WHERE ts > ? ORDER BY ts').bind(from).all()).results);
  const latest = await env.DB.prepare('SELECT * FROM readings ORDER BY ts DESC LIMIT 1').first();
  const st = await kvGet(env, 'alarmState', { alarms: {}, warn: {} });
  const cook=await activeCook(env), devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;
  const pieces=(await getPieces(env,cook?.id)).map(p=>({...p,...pieceTemperature(p.probes,devices,Date.now())}));
  for (const p of pieces) p.estimate=(await kvGet(env,'estimate/'+p.id,{})).estimate;
  const primaryId=(await primaryDevice(env,devices))?.id;
  const od=await otherDevices(env,devices,primaryId,cook);
  // Thermometers reporting in the last hour that are not in this cook: the "Add a thermometer" list.
  const shown=new Set([primaryId,...od.tabs.map(d=>d.id),...od.spot.map(d=>d.id)]);
  const addable=devices.filter(d=>!shown.has(d.id)&&d.ts>Date.now()-3600e3).map(d=>({id:d.id,name:d.name||'Thermometer',signals:!!d.signals,probes:Object.keys(d.vals||{}).length}));
  return {devices,primaryId,others:od.tabs,spotChecks:od.spot,addable,primaryLabel:od.primaryLabel,pieces,pit:await pitProbe(env,devices),
    settings: S, rows: rows.map(r => [new Date(r.ts).toISOString(), r.c1, r.c2, r.c3, r.c4, r.alarms || '']),
    notes: notes.map(n => ({ id: n.id, t: n.ts, text: n.text, source: n.source })), events: events.map(e => ({ id: e.id, t: e.ts, text: e.text })),
    latest: latest ? { ts: latest.ts, 1: latest.c1, 2: latest.c2, 3: latest.c3, 4: latest.c4 } : null,
    alarms: st.alarms || {}, warn: st.warn || {}, silencedUntil: await kvGet(env, 'silencedUntil', 0), alarmsOff: await alarmsOff(env), pieceAlarmsOff: await kvGet(env,'pieceAlarmsOff',{}),
    cook, endPrompt: await kvGet(env,'endPrompt',false), setpoints: (await listSetpoints(env,Date.now()-4*864e5)).map(p=>({id:p.id,t:p.ts,temp:p.temp,source:p.source})), setpointStats: cook?await cookSetpointStats(env,cook):null, questions: await listQuestions(env,cook?.id,'open'), cutProfiles: await cutProfiles(env),
    staleDevices: await kvGet(env,'staleDevices',[]),
    smoker: smokerView(await smokerBook(env)),
    friendsBadge: await friendBadge(env),
    // The recipe this cook was started from, so the dashboard can offer the way back to it. One row, only while cooking.
    cookRecipe: cook ? await env.DB.prepare('SELECT r.id,r.title FROM recipe_cooks rc JOIN recipes r ON r.id=rc.recipe_id WHERE rc.cook_id=?').bind(cook.id).first() : null,
    grill: await grillState(env), pellets: await pelletView(env), crossCheck: (await crossBook(env)).pairs.length ? await crossCheckView(env) : null, phoneLayout: await kvGet(env,'phoneLayout',null),
    status: await kvGet(env, 'status', null), pushover: !!(env.PUSHOVER_USER && env.PUSHOVER_TOKEN), ntfyTopic: env.NTFY_TOPIC || null, pinRequired: !!env.ADMIN_PIN,
  };
}
// The phone home screen: which tiles show, in what order and size. One layout for the whole site, so every phone matches.
const TILE_SIZES = ['S', 'M', 'W', 'L'];
async function savePhoneLayout(env, layout) {
  if (!layout || !Array.isArray(layout.tiles)) throw Error('Send {layout:{tiles:[{k,s}]}}.');
  const key = k => typeof k === 'string' && k.length > 0 && k.length <= 80;
  const tiles = layout.tiles.filter(t => t && key(t.k) && TILE_SIZES.includes(t.s)).slice(0, 40).map(t => ({ k: t.k, s: t.s }));
  const removed = (Array.isArray(layout.removed) ? layout.removed : []).filter(key).slice(0, 40);
  const clean = { v: 1, tiles, removed, at: Date.now() };
  await kvSet(env, 'phoneLayout', clean);
  return { ok: true, layout: clean };
}
// Cloudflare's free database stops answering once the day's row-read allowance is used up. It starts again at midnight UTC.
// Say that plainly, with the time, instead of passing on a raw database error.
function dbLimit(e, now = Date.now()) {
  if (!/D1_ERROR[\s\S]*(limit|exceeded)|daily row read limit/i.test(String(e?.message || e))) return null;
  const d = new Date(now), resetAt = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return { error: `The database is at its daily limit. It resets at ${tstr(resetAt)}. Until then nothing new is recorded and alarms are paused. Saved cooks are safe.`, limit: true, resetAt };
}
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
function pinOk(req, env) { return !env.ADMIN_PIN || req.headers.get('x-pin') === env.ADMIN_PIN; }
function cleanSettings(body, S) {
  [1, 2, 3, 4].forEach(n => { const c = body && body.ch && body.ch[n]; if (!c) return; const o = S.ch[n];
    if (typeof c.name === 'string' && c.name.trim()) o.name = c.name.trim().slice(0, 40);
    if (typeof c.on === 'boolean') o.on = c.on;
    ['hardLow', 'low', 'high', 'hardHigh', 'target'].forEach(k => { if (k in c) o[k] = c[k] == null || c[k] === '' || isNaN(+c[k]) ? null : +c[k]; }); });
  if (body && typeof body.flameout === 'boolean') S.flameout = body.flameout;
  ['sustainMin', 'staleMin'].forEach(k => { if (body && +body[k] > 0) S[k] = +body[k]; });
  if(body?.health){const limits=healthLimits(S);
    for(const [k,lo,hi] of [['battery',1,100],['wifi',-120,-1],['weakMin',1,120],['lostWarn',1,120],['apiFailures',1,60]]){
      const n=body.health[k];if(Number.isInteger(n)&&n>=lo&&n<=hi)limits[k]=n;
    }S.health=limits;
  }
  return S;
}

// ---------- Claude connector (MCP over HTTP) ----------
const TOOLS = [...EXTRA_TOOLS,...RECIPE_TOOLS,...GRILL_TOOLS,...PELLET_TOOLS,...PROBECAL_TOOLS,...CROSSCHECK_TOOLS,
  { name: 'get_status', description: 'Current smoker temperatures for all 4 channels (names, latest reading, time of reading), active alarms, warnings, alarm limits, and recent pit average and per-channel rate of rise (°F/hr).', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_readings', description: 'Minute-by-minute readings between two times. Returns rows of [ISO time, ch1, ch2, ch3, ch4, alarms]. Defaults to the last 3 hours. Use to analyze the cook, find events, or build a log.', inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'ISO time, default 3 hours ago' }, to: { type: 'string', description: 'ISO time, default now' }, every_minutes: { type: 'number', description: 'Return one row every N minutes (default 1)' } } } },
  { name: 'add_note', description: 'Add a time-stamped note to the cook log. It shows as a numbered pin on the graph and in the log. Use for anything the cook tells you: lid opened, flipped the meat, moved a probe, added pellets, changed the smoker setting, spritzed, wrapped, pulled, etc. Set time when the event happened earlier than now.', inputSchema: { type: 'object', properties: { text: { type: 'string' }, time: { type: 'string', description: 'ISO time or HH:MM (local time today). Default now.' } }, required: ['text'] } },
  { name: 'get_log', description: 'The cook log: notes plus monitor events (alarms, cleared alarms, lid-open guesses, setting changes) for the last N hours, oldest first.', inputSchema: { type: 'object', properties: { hours: { type: 'number', description: 'Default 24' } } } },
  { name: 'edit_note', description: 'Change or delete a note by id (from get_log). Pass text to change it, or delete: true to remove it.', inputSchema: { type: 'object', properties: { id: { type: 'number' }, text: { type: 'string' }, time: { type: 'string' }, delete: { type: 'boolean' } }, required: ['id'] } },
  { name: 'update_settings', description: 'Rename probes or change alarm limits. ch is keyed 1-4; each may include name, on, hardLow, low, high, hardHigh, target (all °F). Pit low/high alarm only after sustainMin minutes; hardLow/hardHigh alarm right away; for meat, hardHigh is the "start probing" alert and target is the finish temp used for estimates.', inputSchema: { type: 'object', properties: { ch: { type: 'object' }, sustainMin: { type: 'number' }, flameout: { type: 'boolean' } } } },
  { name: 'set_alarms', description: 'Turn alarms on or off. With no piece_id or channel it is the main switch for every alarm (phone and site): on false with minutes turns them off for that long, with no minutes until they are turned back on. piece_id turns one piece\'s alarms on or off; channel (1-4) does the same for a smoker channel. Always tell the cook what is now off.', inputSchema: { type: 'object', properties: { on: { type: 'boolean' }, minutes: { type: 'number' }, piece_id: { type: 'integer' }, channel: { type: 'integer' } }, required: ['on'] } },
  { name: 'silence_alarms', description: 'Silence active alarms (stops the phone emergency repeat) for N minutes, default 10.', inputSchema: { type: 'object', properties: { minutes: { type: 'number' } } } },
];
function parseTime(s) {
  if (!s) return Date.now();
  const m = /^(\d{1,2}):(\d{2})\s*(am|pm)?$/i.exec(String(s).trim());
  if (m) { let h = +m[1]; if (m[3]) { h = h % 12 + (/pm/i.test(m[3]) ? 12 : 0); } const now = new Date(); const local = new Date(now.toLocaleString('en-US', { timeZone: TZ })); const off = now - local; const d = new Date(local); d.setHours(h, +m[2], 0, 0); let t = d.getTime() + off; if (t > Date.now() + 60e3) t -= 864e5; return t; }
  const t = Date.parse(s); return isNaN(t) ? Date.now() : t;
}
async function callTool(env, name, a = {}) {
  await ensureSchema(env); const S = await getSettings(env);
  if(EXTRA_TOOLS.some(t=>t.name===name))return phaseTool(env,name,a);
  if(GRILL_TOOLS.some(t=>t.name===name))return grillTool(env,name,a);
  if(PELLET_TOOLS.some(t=>t.name===name))return pelletTool(env,name,a);
  if(name==='calibrate_probe'){try{return await calibrateProbe(env,a);}catch(e){return {error:e.message};}}
  if(CROSSCHECK_TOOLS.some(t=>t.name===name))return crossTool(env,name,a);
  if(RECIPE_TOOLS.some(t=>t.name===name)){try{return await recipeTool(env,name,a);}catch(e){return {error:e.message};}}
  if (name === 'get_status') {
    const rows = await recent(env, 125); const last = rows[rows.length - 1]; const st = await kvGet(env, 'alarmState', { alarms: {}, warn: {} });
    const rate = (n, mins) => { const s = rows.filter(r => r['c' + n] != null && r.ts >= Date.now() - mins * 60e3); if (s.length < 2) return null; const x = s[0], y = s[s.length - 1]; return +((y['c' + n] - x['c' + n]) / ((y.ts - x.ts) / 3600e3)).toFixed(1); };
    const pit10 = rows.filter(r => r.c1 != null && r.ts >= Date.now() - 10 * 60e3).map(r => r.c1); const pit60 = rows.filter(r => r.c1 != null && r.ts >= Date.now() - 60 * 60e3).map(r => r.c1);
    const av = xs => xs.length ? +(xs.reduce((p, q) => p + q, 0) / xs.length).toFixed(0) : null;
    return { now: new Date().toISOString(), lastReading: last ? new Date(last.ts).toISOString() : null, channels: [1, 2, 3, 4].map(n => ({ ch: n, name: S.ch[n].name, role: S.ch[n].role, value: last ? last['c' + n] : null, ratePerHour30m: rate(n, 30), ratePerHour2h: rate(n, 120), limits: S.ch[n] })), pitAvg10m: av(pit10), pitAvg60m: av(pit60), smokerSetting: await (async()=>{const sp=(await listSetpoints(env,Date.now())).at(-1);return sp?{id:sp.id,temp:sp.temp,since:new Date(sp.ts).toISOString(),local:tstr(sp.ts)}:null;})(), alarms: st.alarms, warnings: st.warn, silencedUntil: await kvGet(env, 'silencedUntil', 0) || null, alarmSwitch: await alarmSwitch(env), grill: await grillState(env), api: await kvGet(env, 'status', null), thermometers: await (async()=>{const devs=(await kvGet(env,'deviceHealth',{devices:[]})).devices, pid=(await primaryDevice(env,devs))?.id, labels=await deviceLabels(env), now=Date.now();
      const inCook=new Set(await addedDevices(env,await activeCook(env)));
      return devs.filter(d=>d.id===pid||d.ts>now-864e5).map(d=>({device_id:d.id,label:labels[d.id]||(d.id===pid?'Smoker':d.name),main:d.id===pid,in_cook:d.id===pid||inCook.has(d.id),source:d.pushed?(SOURCE_KINDS[d.kind]||'push'):'ThermoWorks Cloud',spot_check:isSpotCheck(d),battery:d.battery??null,wifi:d.wifi??null,channels:Object.fromEntries(Object.entries(d.vals).map(([n,v])=>[n,{value:v,minutes_old:d.times[n]?Math.round((now-d.times[n])/60000):null}]))}));})() };
  }
  if (name === 'get_readings') {
    const from = a.from ? parseTime(a.from) : Date.now() - 3 * 3600e3, to = a.to ? parseTime(a.to) : Date.now(), every = Math.max(1, +a.every_minutes || 1);
    const { results } = await env.DB.prepare('SELECT * FROM readings WHERE ts BETWEEN ? AND ? ORDER BY ts').bind(from, to).all();
    let lastT = 0; const rows = []; for (const r of results) { if (r.ts - lastT >= every * 60e3 - 5e3) { rows.push([new Date(r.ts).toISOString(), r.c1, r.c2, r.c3, r.c4, r.alarms || '']); lastT = r.ts; } }
    return { channels: [1, 2, 3, 4].map(n => S.ch[n].name), rows: rows.slice(-1500) };
  }
  if (name === 'add_note') { const t = parseTime(a.time); const text = String(a.text || '').trim().slice(0, 500); if (!text) return { error: 'text is empty' }; const r = await env.DB.prepare('INSERT INTO notes (ts,text,source) VALUES (?,?,?)').bind(t, text, 'claude').run(); return { ok: true, id: r.meta.last_row_id, time: new Date(t).toISOString(), local: tstr(t) }; }
  if (name === 'get_log') {
    const since = Date.now() - (+a.hours || 24) * 3600e3;
    const { results: notes } = await env.DB.prepare('SELECT id, ts, text FROM notes WHERE ts > ? ORDER BY ts').bind(since).all();
    const { results: events } = await env.DB.prepare('SELECT ts, text FROM events WHERE ts > ? ORDER BY ts').bind(since).all();
    return { entries: [...notes.map(n => ({ type: 'note', id: n.id, time: new Date(n.ts).toISOString(), local: tstr(n.ts), text: n.text })), ...events.map(e => ({ type: 'event', time: new Date(e.ts).toISOString(), local: tstr(e.ts), text: e.text }))].sort((x, y) => x.time < y.time ? -1 : 1) };
  }
  if (name === 'edit_note') {
    if (a.delete) { await env.DB.prepare('DELETE FROM notes WHERE id=?').bind(a.id).run(); return { ok: true, deleted: a.id }; }
    if (a.text) await env.DB.prepare('UPDATE notes SET text=? WHERE id=?').bind(String(a.text).slice(0, 500), a.id).run();
    if (a.time) await env.DB.prepare('UPDATE notes SET ts=? WHERE id=?').bind(parseTime(a.time), a.id).run();
    return { ok: true, id: a.id };
  }
  if (name === 'update_settings') { const S2 = cleanSettings(a, S); await kvSet(env, 'settings', S2); await logEvent(env, 'Settings changed by Claude'); return { ok: true, settings: S2 }; }
  if (name === 'set_alarms') {
    try {
      if (a.piece_id != null) await setPieceAlarm(env, Number(a.piece_id), !!a.on);
      else if (a.channel != null) await setChannelAlarm(env, Number(a.channel), !!a.on);
      else await setAlarmsOff(env, !a.on, a.minutes);
    } catch (e) { return { error: e.message }; }
    return { ok: true, alarms: await alarmSwitch(env) };
  }
  if (name === 'silence_alarms') { await silence(env, Math.min(120, +a.minutes || 10)); return { ok: true }; }
  return { error: 'unknown tool ' + name };
}
async function mcp(req, env) {
  if (req.method === 'GET') return new Response('Smoke Book MCP endpoint. Add this URL as a custom connector in Claude.', { status: 405, headers: { Allow: 'POST' } });
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  let msg; try { msg = await req.json(); } catch (e) { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  const handle = async m => {
    if (m.id === undefined || m.id === null) return null; // notification
    const ok = result => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return ok({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'smoker-monitor', version: '1.0.0' }, instructions: 'Live data and cook log for the smoker. The smoker\'s own thermometer (PiFire on a PiFire grill, otherwise Signals) runs the dashboard; other thermometers (Signals, DOT) are in a cook only once added (cook_thermometers). When the cook mentions anything they did (opened the lid, flipped, moved a probe, added pellets, changed the setting), log it with add_note so it shows on the graph. Pellets going in: log_pellet_fill. While a Signals cross-check is set (cross_check), mention its numbers in cook updates. After a cook summary, run calibration_check and cross_check view. Times use the TIMEZONE setting (default US Central).' });
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools: TOOLS });
    if (m.method === 'tools/call') { try { const out = await callTool(env, m.params.name, m.params.arguments || {}); return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], isError: !!out.error }); } catch (e) { return ok({ content: [{ type: 'text', text: 'Error: ' + (dbLimit(e)?.error || e.message) }], isError: true }); } }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } };
  };
  if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(handle))).filter(Boolean); return out.length ? json(out) : new Response(null, { status: 202 }); }
  const out = await handle(msg); return out ? json(out) : new Response(null, { status: 202 });
}

export default {
  async scheduled(event, env, ctx) { if (env.TIMEZONE) TZ = env.TIMEZONE; ctx.waitUntil(tick(env)); },
  async fetch(req, env, ctx) {
    if (env.TIMEZONE) TZ = env.TIMEZONE;
    const url = new URL(req.url); const p = url.pathname;
    try {
      const blocked = await accessGate(req, env, p); if (blocked) return blocked;
      if (p === '/public') return new Response(PUBLIC_HTML, { headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-store' } });
      if (p === '/api/public') { await ensureSchema(env); return json(await publicBook(req, env)); }
      if (p.startsWith('/api/public/recipes/')) { await ensureSchema(env); const r = await publicRecipe(env, p.slice(20)); return json(r || { error: 'That recipe is not public.' }, r ? 200 : 404); }
      if (p === '/api/public/share' && req.method === 'POST') { await ensureSchema(env); const b = await req.json().catch(() => ({})); const o = await openShareLink(env, String(b.token || ''), b.pin, b.view); return json(o.body, o.status); }
      if (p.startsWith('/api/public/replay/')) { await ensureSchema(env); const c = await publicReplay(env, p.slice(19)); return json(c || { error: 'That cook is not public.' }, c ? 200 : 404); }
      if (p.startsWith('/api/public/cooks/')) { await ensureSchema(env); const c = await sharedCook(env, p.slice(18), ['public'], 'detail'); return json(c || { error: 'That cook is not public.' }, c ? 200 : 404); }
      if (p.startsWith('/bridge/')) return bridgeRoute(req, env, url, ctx);
      if (p === '/api/unlock' && req.method === 'POST') { await ensureSchema(env); return unlockDevice(req, env, (await req.json().catch(() => ({}))).pin); }
      if (p === '/api/lock' && req.method === 'POST') return lockDevice(req);
      if (p === '/api/access' && req.method === 'GET') { await ensureSchema(env); return json({ public: !!(await accessState(env)).access.public, pin_set: !!env.ADMIN_PIN, unlocked: await deviceOk(req, env) }); }
      if (p === '/' || p === '/index.html') return new Response(PAGE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      if (p === '/log') return new Response(LOG_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      if (p === '/manifest.webmanifest') return new Response(JSON.stringify({ name: 'Smoke Book', short_name: 'Smoke Book', start_url: '/', display: 'standalone', background_color: '#233321', theme_color: '#233321', icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }] }), { headers: { 'content-type': 'application/manifest+json' } });
      if (p === '/icon.svg') return new Response(ICON_SVG, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=86400' } });
      if (p === '/logo.svg') return new Response(LOGO_SVG, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=86400' } });
      if (p.startsWith('/mcp/')) { if (!env.MCP_TOKEN || p !== '/mcp/' + env.MCP_TOKEN) return new Response('Not found', { status: 404 }); return mcp(req, env); }
      if (p === '/phone') return new Response(PHONE_HTML,{headers:{'content-type':'text/html;charset=utf-8','cache-control':'no-store'}});
      if (p === '/smokers') return new Response(SMOKERS_HTML,{headers:{'content-type':'text/html;charset=utf-8','cache-control':'no-store'}});
      if (p === '/api/smokers/page' && req.method === 'GET') { await ensureSchema(env); try { return json(await smokerPage(env,url.searchParams.get('id'))); } catch(e) { return json({error:e.message},400); } }
      if (p === '/thermometers') return new Response(THERMOMETERS_HTML,{headers:{'content-type':'text/html;charset=utf-8','cache-control':'no-store'}});
      if (p === '/api/thermometers' && req.method === 'GET') { await ensureSchema(env); return json(await thermometerOverview(env)); }
      // Card backup from the PiFire Pi (pibackup.js): POST saves one, GET hands the newest to pi/restore-settings.sh.
      if (/^\/ingest\/[0-9a-f]+\/backup$/.test(p)) { await ensureSchema(env); const tok = p.split('/')[2]; const { status, ...rest } = req.method === 'POST' ? await ingestBackup(env, tok, await req.json().catch(() => null)) : await latestBackup(env, tok); return json(rest, status); }
      if (p === '/api/pibackup/download' && req.method === 'GET') { await ensureSchema(env); return (await backupDownload(env, url.searchParams.get('id'))) || json({ error: 'That backup was not found.' }, 404); }
      if (/^\/ingest\/[0-9a-f]+\/commands$/.test(p) && req.method === 'GET') { await ensureSchema(env); const { status, ...rest } = await ingestCommands(env, p.split('/')[2]); return json(rest, status); }
      if (p.startsWith('/ingest/')) {
        if (req.method !== 'POST') return json({ error: 'Send readings here with POST.' }, 405);
        await ensureSchema(env);
        const r = await ingest(env, p.slice(8), await req.json().catch(() => null));
        const { status, ...rest } = r; return json(rest, status);
      }
      if (p === '/cookbook') return new Response(COOKBOOK_HTML,{headers:{'content-type':'text/html;charset=utf-8','cache-control':'no-store'}});
      if (p.startsWith('/profile-photo/')) { await ensureSchema(env); return (await profilePhoto(env,p.slice(15))) || new Response('Not found',{status:404}); }
      if (p.startsWith('/recipe-photo/')) { await ensureSchema(env); return (await recipePhoto(env,p.slice(14))) || new Response('Not found',{status:404}); }
      if (req.method === 'GET' && (p === '/api/recipes' || /^\/api\/recipes\/\d+$/.test(p))) {
        await ensureSchema(env);
        if (p === '/api/recipes') return json({recipes:await listRecipes(env),profile:await cookbookProfile(env)});
        const v=url.searchParams.get('version');
        const data=await getRecipe(env,Number(p.split('/').pop()),v?Number(v):null); return json(data || {error:'That recipe was not found.'},data?200:404);
      }
      if (p === '/feed') return new Response(FEED_HTML,{headers:{'content-type':'text/html;charset=utf-8','cache-control':'no-store'}});
      if (p === '/api/feed' && req.method === 'GET') { await ensureSchema(env); return json(await feedView(env, url.origin)); }
      if (p === '/api/profile' && req.method === 'GET') { await ensureSchema(env); return json(await myProfile(env, url.origin)); }
      if (p === '/api/feed/replay' && req.method === 'GET') { await ensureSchema(env); try { return json(await feedReplay(env, Number(url.searchParams.get('friend')), url.searchParams.get('uid'))); } catch (e) { if (dbLimit(e)) throw e; return json({ error: e.message }, 400); } }
      if (p === '/api/share' && req.method === 'GET') { await ensureSchema(env); try { return json(await shareState(env, url.searchParams.get('kind'), Number(url.searchParams.get('id')))); } catch (e) { if (dbLimit(e)) throw e; return json({ error: e.message }, 400); } }
      if (p === '/api/feed/badge' && req.method === 'GET') { await ensureSchema(env); return json({ badge: await friendBadge(env) }); }
      if (p === '/cooks') return new Response(COOKS_HTML,{headers:{'content-type':'text/html;charset=utf-8'}});
      if (p === '/api/cooks' || /^\/api\/cooks\/\d+$/.test(p)) {
        await ensureSchema(env);
        if (p === '/api/cooks') return json((await env.DB.prepare('SELECT * FROM cooks ORDER BY started_at DESC').all()).results);
        let minutes;
        try { minutes=archiveMinutes(url.searchParams.get('every_minutes'),1); } catch(e) { return json({error:e.message},400); }
        const data=await cookArchive(env,Number(p.split('/').pop()),minutes); return json(data || {},data?200:404);
      }
      if (/^\/api\/replay\/\d+$/.test(p)) { await ensureSchema(env); const d=await replayData(env,Number(p.split('/').pop())); return json(d||{error:'That cook was not found.'},d?200:404); }
      if (p === '/api/state') return json(await state(env, +url.searchParams.get('since') || Date.now() - 2 * 864e5));
      if (p === '/api/run' && req.method === 'POST') { if (!pinOk(req, env) && !(await deviceOk(req, env))) return json({ error: 'pin' }, 401); await tick(env); return json({ ok: true }); }
      if (req.method === 'POST' && p.startsWith('/api/')) {
        if (!pinOk(req, env) && !(await deviceOk(req, env))) return json({ error: 'pin' }, 401);
        await ensureSchema(env); const body = await req.json().catch(() => ({}));
        // One small "something new" note to each friend when something is first shared. It runs after the answer is sent.
        const tell = text => { const job = announceShare(env, text).catch(() => null); if (ctx && ctx.waitUntil) ctx.waitUntil(job); };
        if (p === '/api/access') { try {
          const res = json(await setAccess(env, !!body.public));
          // Whoever turns the public page on stays in: this device is remembered right away.
          if (body.public && !(await deviceOk(req, env))) { const id = hex(crypto.getRandomValues(new Uint8Array(16))); res.headers.append('set-cookie', deviceCookie(req, id + '.' + await deviceSign(env, id), DEVICE_DAYS)); }
          return res;
        } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pieces') return json(await savePieces(env,await activeCook(env),body.pieces,body.pit));
        if (p === '/api/cook/start') return json(await startCook(env,body.title,body.eat_at,false,body.started_at ?? null));
        if(p==='/api/cook/edit'){
          const eat=body.eat_at;
          if(!String(body.title||'').trim() || eat!=null&&!Number.isFinite(eat))return json({error:'Choose a name and valid eating time.'},400);
          await env.DB.prepare('UPDATE cooks SET title=?,eat_at=?,notes=? WHERE id=? AND ended_at IS NULL').bind(String(body.title).trim().slice(0,120),eat??null,String(body.notes||'').slice(0,2000),body.id).run();
          return json(await activeCook(env));
        }
        if (p === '/api/questions/answer') { try { return json(await answerQuestion(env,body.id,body.answer)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/questions/dismiss') { try { return json(await dismissQuestion(env,body.id)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pieces/probe') { try { return json(await assignProbe(env,await activeCook(env),body)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pieces/pulled') { try { return json(await markPulled(env,await activeCook(env),body.id,body.time?parseTime(body.time):null)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pieces/seasoning') { try { return json(await setPieceSeasoning(env,Number(body.id),body.seasoning)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/cook/served') { try { return json(await markServed(env,await activeCook(env))); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pieces/wrapped') { try { return json(await markWrapped(env,await activeCook(env),body.id,body.method??null)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/cut-profiles') { try { return json(await updateCutProfile(env,body.cut,body.fields||{})); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/setpoint') { try { return json(await setSmokerTemp(env,body.temp,body.time?parseTime(body.time):Date.now(),'web')); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/grill/command') { try { const out = await requestGrill(env,body,'web'); return json(out, out.ok ? 200 : 409); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pellets/fill') { try { return json(await logPelletFill(env,{...body,source:'web'})); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pellets/settings') { try { return json(await updatePelletSettings(env,body)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/pellets/plan') { try { return json(await planPellets(env,body)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/smokers') { try { return json(await updateSmokers(env,body)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/cook/thermometers') { try { return json(await cookThermometers(env,body)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/crosscheck') { try { return json(await crossCheck(env,body)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/probecal') { const out = await calibrateProbe(env,body); return json(out, out.error ? 400 : 200); }
        if (p === '/api/sources') { try { return json(await createSource(env,body.kind,body.label)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/connections') { try { return json(await createConnection(env,body.brand,body.label,body.email,body.password)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/sources/delete') { try { return json(await deleteSource(env,Number(body.id))); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/device-label') { try { return json(await setDeviceLabel(env,body.id,body.label)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/setpoint/delete') { try { return json(await deleteSetpoint(env,body.id)); } catch(e) { return json({error:e.message},400); } }
        if (p.startsWith('/api/recipes')) { try {
          if (p === '/api/recipes') { const saved=await saveRecipe(env,{id:body.id??null,recipe:body.recipe,changed:body.changed,visibility:body.visibility,cook_id:body.cook_id??null}); if(saved.visibility&&saved.visibility!=='private')tell('shared '+(body.id==null?'a recipe: ':'a new version of ')+saved.title); return json(saved); }
          if (p === '/api/recipes/from-cook') return json(await recipeFromCook(env,Number(body.cook??url.searchParams.get('cook')),{fresh:!!body.fresh}));
          if (p === '/api/recipes/link') return json(await linkRecipeCook(env,Number(body.id),Number(body.cook)));
          if (p === '/api/recipes/visibility') { const was=(await env.DB.prepare('SELECT visibility FROM recipes WHERE id=?').bind(Number(body.id)).first())?.visibility; const out=await setRecipeVisibility(env,Number(body.id),body.visibility); if(was==='private'&&out.visibility!=='private')tell('shared a recipe: '+out.title); return json(out); }
          if (p === '/api/recipes/delete') return json(await deleteRecipe(env,Number(body.id)));
          if (p === '/api/recipes/cook') return json(await cookRecipe(env,Number(body.id),body.eat_at??null));
          if (p === '/api/recipes/photo') return json(await saveRecipePhoto(env,Number(body.id),body.data));
          if (p === '/api/recipes/profile') return json(await cookbookProfile(env,{name:body.name}));
        } catch(e) { if (dbLimit(e)) throw e; return json({error:e.message},400); } }
        if (p.startsWith('/api/feed/') || p.startsWith('/api/friends/') || p.startsWith('/api/ideas') || p.startsWith('/api/profile') || p === '/api/cooks/share' || p.startsWith('/api/share/')) { try {
          if (p === '/api/share/link') return json(await createShareLink(env,body.kind,Number(body.id)));
          if (p === '/api/share/link/remove') return json(await removeShareLink(env,body.kind,Number(body.id)));
          if (p === '/api/feed/refresh') return json(await refreshFeed(env,url.origin));
          if (p === '/api/feed/item') return json(await feedItem(env,Number(body.friend),body.kind,body.uid));
          if (p === '/api/feed/save') return json(await saveFromFriend(env,Number(body.friend),body.uid));
          if (p === '/api/feed/like') return json(await likeItem(env,url.origin,Number(body.friend),body.kind,body.uid,body.on));
          if (p === '/api/feed/comment') return json(await commentItem(env,url.origin,ctx,Number(body.friend),body.kind,body.uid,body.text,body.parent));
          if (p === '/api/feed/comment/delete') return json(await deleteComment(env,url.origin,Number(body.friend),body.kind,body.uid,body.comment));
          if (p === '/api/profile') { await saveProfile(env,body); return json(await myProfile(env,url.origin)); }
          if (p === '/api/profile/photo') { if (body.remove) await removeProfilePhoto(env); else await saveProfilePhoto(env,body.data); return json(await myProfile(env,url.origin)); }
          if (p === '/api/friends/invite') return json(await inviteFriend(env,url.origin,body.name));
          if (p === '/api/friends/accept') return json(await acceptInvite(env,url.origin,body.code));
          if (p === '/api/friends/remove') return json(await removeFriend(env,Number(body.id)));
          if (p === '/api/cooks/share') { const was=(await env.DB.prepare('SELECT visibility FROM cook_shares WHERE cook_id=?').bind(Number(body.id)).first())?.visibility||'private'; const out=await setCookShare(env,Number(body.id),body.visibility,body.detail); if(was==='private'&&out.visibility!=='private')tell('shared a cook: '+out.title); return json(out); }
          if (p === '/api/ideas') { const was=body.id==null?'private':(await env.DB.prepare('SELECT visibility FROM ideas WHERE id=?').bind(Number(body.id)).first())?.visibility; const out=await saveIdea(env,{id:body.id==null?null:Number(body.id),text:body.text,visibility:body.visibility}); if(was==='private'&&out.visibility==='friends')tell('shared an idea for Smoke Book'); return json(out); }
          if (p === '/api/ideas/delete') { await env.DB.prepare('DELETE FROM ideas WHERE id=?').bind(Number(body.id)).run(); return json({ok:true}); }
        } catch(e) { if (dbLimit(e)) throw e; return json({error:e.message},400); } }
        if (p === '/api/cook/end') { const was=(await env.DB.prepare('SELECT ended_at FROM cooks WHERE id=?').bind(Number(body.id)).first()); const out=await endCook(env,body.id,body.rating,body.outcome); if (was && was.ended_at==null) { const t=await autoShareCook(env,Number(body.id)).catch(()=>null); if (t) tell('finished a cook: '+t); } return json(out); }
        if (p === '/api/notes') { const text = String(body.text || '').trim().slice(0, 500); if (!text) return json({ error: 'empty' }, 400); await env.DB.prepare('INSERT INTO notes (ts,text,source) VALUES (?,?,?)').bind(body.t ? +body.t : Date.now(), text, 'web').run(); return json({ ok: true }); }
        if (p === '/api/import') { // bring in a cook logged by the Chrome extension
          let n = 0;
          for (const r of (body.rows || []).slice(0, 5000)) { const t = Date.parse(r[0]); if (!t) continue; await env.DB.prepare('INSERT OR IGNORE INTO readings (ts,c1,c2,c3,c4,alarms) VALUES (?,?,?,?,?,?)').bind(t, r[1] ?? null, r[2] ?? null, r[3] ?? null, r[4] ?? null, r[5] || '').run(); n++; }
          for (const m of (body.notes || []).slice(0, 500)) if (m && m.t && m.text) await env.DB.prepare('INSERT INTO notes (ts,text,source) VALUES (?,?,?)').bind(+m.t, String(m.text).slice(0, 500), 'import').run();
          for (const e of (body.events || []).slice(0, 1000)) if (e && e.t && e.text) await logEvent(env, e.text, +e.t);
          return json({ ok: true, rows: n });
        }
        if (p === '/api/events') { await logEvent(env, String(body.text || '').slice(0, 300)); return json({ ok: true }); }
        if (p === '/api/settings') { const S = cleanSettings(body, await getSettings(env)); await kvSet(env, 'settings', S); return json({ ok: true }); }
        if (p === '/api/silence') { await silence(env, 10); return json({ ok: true }); }
        if (p === '/api/cooks/after') { try { return json(await saveAfterCook(env, body)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/cooks/again') { try { return json(await cookAgain(env, Number(body.id))); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/cooks/delete') { try { return json(await deleteCook(env, Number(body.id))); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/layout') { try { return json(await savePhoneLayout(env, body.layout)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/alarms') { try { return json(await setAlarmsOff(env, !!body.off, body.minutes)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/alarms/piece') { try { return json(await setPieceAlarm(env, Number(body.id), !!body.on)); } catch(e) { return json({error:e.message},400); } }
        if (p === '/api/test' && body.channel) {
          const channel=body.channel;
          if(!['ntfy','pushover'].includes(channel))return json({error:'Unknown channel'},400);
          if(channel==='ntfy'?!env.NTFY_TOPIC:!(env.PUSHOVER_USER && env.PUSHOVER_TOKEN))return json({error:'This channel is not set up.'},400);
          try {await notify(channel==='ntfy'?{NTFY_TOPIC:env.NTFY_TOPIC}:{PUSHOVER_USER:env.PUSHOVER_USER,PUSHOVER_TOKEN:env.PUSHOVER_TOKEN,PUSHOVER_SOUND:env.PUSHOVER_SOUND},'Test alarm','Smoke Book test.','test',true);}
          catch {return json({error:'The phone service did not accept the test.'},502);}
          return json({ok:true});
        }
        if (p === '/api/test') { await notify(env, 'Test alarm', 'Smoke Book test. Phone alerts are working.', 'test'); await logEvent(env, 'Test alarm sent'); return json({ ok: true }); }
      }
      return new Response('Not found', { status: 404 });
    } catch (e) { const lim = dbLimit(e); return lim ? json(lim, 503) : json({ error: e.message }, 500); }
  },
};
