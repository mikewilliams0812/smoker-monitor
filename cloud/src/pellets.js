// Pellets: how many pounds a cook burns, what it cost, and when the hopper will run dry.
//
// Why it is built this way (owner's ask, 2026-12-02): on overnight cooks he wants to know when to set an alarm to get up
// and refill, learned from his own cooks, by set temperature, outside temperature and wind. Also pounds and cost per cook.
//
// - The AUGER is the main measure. The Pi's link counts the seconds the auger motor is on (pi/smokebook_pifire.py,
//   AugerClock) and sends a running total. Seconds x grams per second = pounds fed. It is smooth and does not care how
//   the pellets are piled. Grams per second is set by one weigh test (prime into a bowl, weigh it).
// - The LEVEL SENSOR (VL53L0X in the hopper, via PiFire's /api/hopper) reads one spot on a lumpy pile, so it is noisy.
//   It is used for two things only: how much is left, and spotting a refill (the level jumps up).
// - WEATHER comes from Open-Meteo (free, no key) for the owner's location, every 30 minutes while a cook or the grill is
//   on. Its hourly forecast lets an overnight prediction see the night getting colder.
// - The BURN MODEL is lb/hr = a + b*(set - outside) + c*(set - outside)*wind/10, fit at the end of every cook from
//   30-minute steady windows, pulled toward a starting guess so the first cooks do not swing it wildly.
// - Signals-only cooks (no PiFire) have no auger data. They teach nothing, but still get a pounds/cost estimate from the model.
// - Nothing here touches the fire. It only reads and predicts.
const PELLET_SCHEMA = [
  // One row every 5 minutes (and on every mode change) while a PiFire link reports. auger_s is the site's running total.
  'CREATE TABLE IF NOT EXISTS pellet_log(ts INTEGER PRIMARY KEY, auger_s REAL, level REAL, setpoint INTEGER, mode TEXT, lid INTEGER)',
  'CREATE TABLE IF NOT EXISTS pellet_fills(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, lb REAL, level_before REAL, level_after REAL, source TEXT NOT NULL, brand TEXT)',
  'CREATE TABLE IF NOT EXISTS weather(ts INTEGER PRIMARY KEY, temp_f REAL, wind_mph REAL, gust_mph REAL, humidity REAL)',
  // The per-cook pellet record: pounds, cost, conditions, the steady windows the model learns from. JSON in data.
  'CREATE TABLE IF NOT EXISTS cook_pellets(cook_id INTEGER PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)',
];
const G_PER_LB = 453.592;
const PELLET_DEFAULTS = { hopper_lb: 8, bag_lb: 20, bag_price: null, brand: '', gps: null, level_points: [], location: '', lat: null, lon: null, place: '', alarm: true, alarm_lead_min: 60 };
// Starting guess for a small pellet grill: about 1.5 lb/hr at 225 on a 50° calm day, 1.1 lb/hr at 180 on a 70° day.
const PELLET_PRIOR = [0.35, 0.0065, 0.0008];
const PELLET_PRIOR_HOURS = 4;          // the starting guess counts as this many hours of real cooking
const SMOKE_MODE_TEMP = 170;           // PiFire Smoke mode has no set temperature; it runs about here
const DEFAULT_OUTSIDE = 60;            // used only when no weather is known
const WINDOW_MIN = 30, AFTER_START_MIN = 20, LOG_EVERY_MIN = 5;
const CUP_LB = 0.33;                   // one level US cup of pellets, in pounds
const REFILL_RESERVE = 0.1;            // plan a refill when the hopper gets down to 10%
const STARTUP_LB_GUESS = 0.4;

// ---------- pure math (tested on its own) ----------
const r1 = v => v == null ? null : Math.round(v * 10) / 10, r2 = v => v == null ? null : Math.round(v * 100) / 100;
const pelletFeatures = (sp, out, wind) => { const d = Math.max(0, sp - (out ?? DEFAULT_OUTSIDE)); return [1, d, d * (wind || 0) / 10]; };
const pelletRate = (beta, sp, out, wind) => Math.max(0.15, pelletFeatures(sp, out, wind).reduce((s, x, i) => s + x * beta[i], 0));
// Hopper level % to pounds. Points from weigh tests ([pct, lb]) win; otherwise a straight line from empty to full.
function levelToLb(cfg, pct) {
  if (pct == null) return null;
  const pts = [[0, 0], ...(cfg.level_points || []).slice().sort((a, b) => a[0] - b[0])];
  if (!(cfg.level_points || []).some(p => p[0] >= 99)) pts.push([100, cfg.hopper_lb]);
  for (let i = 1; i < pts.length; i++) if (pct <= pts[i][0]) { const [a, la] = pts[i - 1], [b, lb] = pts[i]; return la + (lb - la) * (b === a ? 0 : (pct - a) / (b - a)); }
  return pts.at(-1)[1];
}
const median = xs => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };
function solve3(A, b) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((row, i) => row[3] / M[i][i]);
}
// Fit the burn model. windows: [{hours, lb, sp, out, wind}]. The starting guess enters as pretend windows over a grid of
// conditions, so with no data the answer is the guess, and real hours slowly take over.
function fitPelletModel(windows) {
  const grid = [];
  for (const sp of [180, 225, 275]) for (const out of [20, 50, 80]) for (const wind of [0, 15]) grid.push({ sp, out, wind, hours: PELLET_PRIOR_HOURS / 18, lb: null });
  const all = [...grid.map(g => ({ ...g, y: pelletRate(PELLET_PRIOR, g.sp, g.out, g.wind) })), ...windows.filter(w => w.hours > 0).map(w => ({ ...w, y: w.lb / w.hours }))];
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const w of all) { const x = pelletFeatures(w.sp, w.out, w.wind); for (let i = 0; i < 3; i++) { b[i] += w.hours * x[i] * w.y; for (let j = 0; j < 3; j++) A[i][j] += w.hours * x[i] * x[j]; } }
  const beta = solve3(A, b) || PELLET_PRIOR.slice();
  const real = windows.filter(w => w.hours > 0), hours = real.reduce((s, w) => s + w.hours, 0);
  let err = null;
  if (hours >= 1) {
    const meanY = real.reduce((s, w) => s + w.lb, 0) / hours;
    const mse = real.reduce((s, w) => s + w.hours * (w.lb / w.hours - pelletRate(beta, w.sp, w.out, w.wind)) ** 2, 0) / hours;
    err = meanY > 0 ? Math.sqrt(mse) / meanY : null;
  }
  return { beta: beta.map(v => Math.round(v * 1e5) / 1e5), hours: r1(hours), windows: real.length, rel_err: err == null ? null : r2(err) };
}
// Cut a cook's pellet_log rows into steady windows: Hold or Smoke, same setting, 20+ minutes after lighting, no gap over 10 min.
function pelletWindows(rows, weatherAt) {
  const out = []; let start = null, lastStartup = -Infinity;
  const steady = r => r.mode === 'Hold' || r.mode === 'Smoke';
  const spOf = r => r.mode === 'Smoke' ? SMOKE_MODE_TEMP : r.setpoint;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.mode === 'Startup' || r.mode === 'Reignite') lastStartup = r.ts;
    const ok = steady(r) && spOf(r) && r.ts - lastStartup >= AFTER_START_MIN * 60e3 && r.auger_s != null;
    const prev = rows[i - 1];
    if (!ok || !start || spOf(r) !== spOf(start) || (prev && r.ts - prev.ts > 10 * 60e3)) { start = ok ? r : null; if (!ok) continue; }
    if (r.ts - start.ts >= WINDOW_MIN * 60e3) {
      const mid = (r.ts + start.ts) / 2, w = weatherAt(mid);
      const lid = rows.slice(rows.indexOf(start), i + 1).some(x => x.lid);
      out.push({ t: Math.round(mid), hours: (r.ts - start.ts) / 3600e3, auger_s: Math.max(0, r.auger_s - start.auger_s), sp: spOf(r), out: w?.temp_f ?? null, wind: w?.wind_mph ?? null, lid: lid ? 1 : 0 });
      start = r;
    }
  }
  return out;
}
// Run the hopper forward from now. Returns when it is empty at the expected, fast and slow burn.
// rateAt(t) gives lb/hr at time t (model, weather forecast and today's correction already applied).
function runOut(lbLeft, now, rateAt, u, maxH = 36) {
  const step = 15 * 60e3, res = {};
  for (const [k, f] of [['empty_at', 1], ['empty_early', 1 + u], ['empty_late', Math.max(0.3, 1 - u)]]) {
    let left = lbLeft, t = now;
    while (left > 0 && t - now < maxH * 3600e3) { const lb = rateAt(t) * f * step / 3600e3; if (lb >= left) { t += step * left / lb; left = 0; break; } left -= lb; t += step; }
    res[k] = left > 0 ? null : Math.round(t);
  }
  return res;
}
// ---------- end pure math ----------

// ---------- storage ----------
async function pelletBook(env) {
  const b = await kvGet(env, 'pellets', null) || {};
  return { cfg: { ...PELLET_DEFAULTS, ...(b.cfg || {}) }, live: b.live || {}, model: b.model || null };
}
const savePelletBook = (env, b) => kvSet(env, 'pellets', b);
const gramsPerSec = (b, g) => b.cfg.gps || b.live.pifire_gps || 0.3;
const gpsSource = b => b.cfg.gps ? 'weigh test' : b.live.pifire_gps ? 'PiFire setting (not weighed yet)' : 'default guess (not weighed yet)';
const modelBeta = b => b.model?.beta || PELLET_PRIOR;
const pricePerLb = cfg => cfg.bag_price && cfg.bag_lb ? cfg.bag_price / cfg.bag_lb : null;
async function weatherRowsBetween(env, from, to) {
  return (await env.DB.prepare('SELECT * FROM weather WHERE ts BETWEEN ? AND ? ORDER BY ts').bind(from - 3600e3, to + 3600e3).all()).results;
}
const nearest = (rows, t, within = 90 * 60e3) => { let best = null; for (const r of rows) if (Math.abs(r.ts - t) <= within && (!best || Math.abs(r.ts - t) < Math.abs(best.ts - t))) best = r; return best; };

// Called from ingestBody for every PiFire report (sources.js). One kv write; a pellet_log row every 5 minutes.
async function pelletIngest(env, g, raw, now) {
  if (raw.auger_s == null && g.pellets == null) return;
  const b = await pelletBook(env), L = b.live;
  // The link's auger seconds start at 0 each time it starts. Keep a total that only goes up.
  const s = Number(raw.auger_s), boot = String(raw.auger_boot || '');
  if (Number.isFinite(s) && s >= 0) {
    if (L.boot === boot && s >= (L.raw_s || 0)) L.total_s = (L.total_s || 0) + s - (L.raw_s || 0);
    else L.total_s = (L.total_s || 0) + s;
    L.boot = boot; L.raw_s = s;
  }
  const pg = Number(raw.auger_gps); if (Number.isFinite(pg) && pg > 0 && pg < 20) L.pifire_gps = pg;
  // Recent auger totals (90 min) for "how fast is it burning right now".
  const steady = g.mode === 'Hold' || g.mode === 'Smoke';
  if (!steady || L.steady_sp !== (g.setpoint || g.mode)) { L.steady_since = steady ? now : null; L.steady_sp = steady ? (g.setpoint || g.mode) : null; }
  L.recent = [...(L.recent || []).filter(x => x[0] > now - 90 * 60e3), [now, L.total_s || 0]];
  // Level: smooth over 10 minutes, and a jump of 15 points or more is a refill.
  let fill = null;
  if (g.pellets != null) {
    L.levels = [...(L.levels || []).filter(x => x[0] > now - 40 * 60e3), [now, g.pellets]];
    const sm = median(L.levels.filter(x => x[0] > now - 10 * 60e3).map(x => x[1]));
    L.level = sm; L.level_at = now;
    if (L.lvl_low == null || sm < L.lvl_low) L.lvl_low = sm;
    if (sm >= L.lvl_low + 15) {
      const before = L.lvl_low, lb = levelToLb(b.cfg, sm) - levelToLb(b.cfg, before);
      fill = { ts: now, lb: r1(lb), level_before: before, level_after: sm };
      L.lvl_low = sm; L.fill = { at: now, lb: levelToLb(b.cfg, sm), total_s: L.total_s || 0 }; L.alarm_for = null;
    }
  }
  const lastLog = L.log_at || 0, modeChanged = L.log_mode !== g.mode;
  if (now - lastLog >= LOG_EVERY_MIN * 60e3 - 5e3 || modeChanged || fill) {
    await env.DB.prepare('INSERT OR REPLACE INTO pellet_log(ts,auger_s,level,setpoint,mode,lid) VALUES(?,?,?,?,?,?)')
      .bind(now, L.total_s ?? null, L.level ?? null, g.setpoint ?? null, g.mode ?? null, g.lid_open ? 1 : 0).run();
    L.log_at = now; L.log_mode = g.mode;
  }
  await savePelletBook(env, b);
  if (fill) {
    await env.DB.prepare('INSERT INTO pellet_fills(ts,lb,level_before,level_after,source,brand) VALUES(?,?,?,?,?,?)').bind(fill.ts, fill.lb, fill.level_before, fill.level_after, 'sensor', b.cfg.brand || null).run();
    await logEvent(env, `Hopper refilled: about ${fill.lb} lb (${Math.round(fill.level_before)}% → ${Math.round(fill.level_after)}%)`, now);
  }
}
// The cook (or Claude) says pellets went in. Without a level sensor this is how "pounds left" is known.
async function logPelletFill(env, a = {}) {
  const b = await pelletBook(env), now = a.time ? parseTime(a.time) : Date.now();
  const left = (await pelletLeft(env, b, now)).lb;
  // cups (2026-12-03, owner: "weight is not sustainable... maybe cups?"): a level US cup of pellets is about a third
  // of a pound (40 lb per cubic foot). Close enough for pounds left; the auger count does the exact part.
  let lb = a.full ? b.cfg.hopper_lb - (left ?? 0) : a.cups != null ? Number(a.cups) * CUP_LB : Number(a.lb);
  if (!(lb > 0 && lb <= 100)) throw Error('Say how much went in: cups, pounds (lb), or full: true for a full hopper.');
  if (a.brand) b.cfg.brand = String(a.brand).trim().slice(0, 60);
  const after = a.full ? b.cfg.hopper_lb : Math.min(b.cfg.hopper_lb * 1.2, (left ?? 0) + lb);
  b.live.fill = { at: now, lb: after, total_s: b.live.total_s || 0 }; b.live.alarm_for = null;
  if (b.live.level != null) b.live.lvl_low = b.live.level;
  await savePelletBook(env, b);
  await env.DB.prepare('INSERT INTO pellet_fills(ts,lb,level_before,level_after,source,brand) VALUES(?,?,?,?,?,?)').bind(now, r1(lb), null, null, a.source || 'cook', b.cfg.brand || null).run();
  await env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(now, a.full ? `Filled the hopper (about ${r1(lb)} lb${b.cfg.brand ? ', ' + b.cfg.brand : ''})` : `Added ${r1(lb)} lb of pellets${b.cfg.brand ? ' (' + b.cfg.brand + ')' : ''}`, a.source || 'cook').run();
  return { ok: true, added_lb: r1(lb), lb_left_now: r1(after) };
}
// How many pounds are in the hopper. Sensor first (fresh in the last 10 min); else the last fill minus what burned since.
async function pelletLeft(env, b, now = Date.now(), weatherRows = null) {
  const L = b.live;
  if (L.level != null && now - (L.level_at || 0) < 10 * 60e3) return { lb: levelToLb(b.cfg, L.level), source: 'sensor', level: L.level };
  if (L.fill && now - L.fill.at < 2 * 864e5) {
    let burned;
    if ((L.total_s || 0) > L.fill.total_s || await grillLinked(env)) burned = ((L.total_s || 0) - L.fill.total_s) * gramsPerSec(b) / G_PER_LB;
    else burned = await modelBurn(env, b, L.fill.at, now, weatherRows);
    return { lb: Math.max(0, L.fill.lb - burned), source: 'last fill', filled_at: L.fill.at };
  }
  return { lb: null, source: null };
}
async function grillLinked(env) { const g = await kvGet(env, 'grill', null); return !!(g && g.controller === 'pifire' && Date.now() - g.at < 15 * 60e3); }
// Pounds the model says burned between two times, from the dial settings and the weather. For Signals-only cooks.
async function modelBurn(env, b, from, to, weatherRows = null) {
  const sps = await listSetpoints(env, from - 7 * 864e5, to), w = weatherRows || await weatherRowsBetween(env, from, to);
  let lb = 0;
  for (let t = from; t < to; t += 10 * 60e3) {
    const sp = sps.filter(p => p.ts <= t).at(-1)?.temp; if (!sp) continue;
    const wr = nearest(w, t); lb += pelletRate(modelBeta(b), sp, wr?.temp_f, wr?.wind_mph) * Math.min(10 * 60e3, to - t) / 3600e3;
  }
  return lb;
}
// Today's correction: how the last hour really burned against what the model expected, held to 0.6x - 1.6x.
function todayFactor(b, sp, w, now) {
  const L = b.live, rec = (L.recent || []).filter(x => x[0] >= (L.steady_since || Infinity));
  if (!L.steady_since || now - L.steady_since < 45 * 60e3 || rec.length < 2) return { factor: 1, measured: null };
  const a = rec.find(x => x[0] >= now - 60 * 60e3) || rec[0], z = rec.at(-1), h = (z[0] - a[0]) / 3600e3;
  if (h < 0.5) return { factor: 1, measured: null };
  const measured = (z[1] - a[1]) * gramsPerSec(b) / G_PER_LB / h, model = pelletRate(modelBeta(b), sp, w?.temp_f, w?.wind_mph);
  return { factor: Math.min(1.6, Math.max(0.6, measured / model)), measured: r2(measured) };
}
// The live picture for the pages and Claude. Pure reads: kv pellets, kv weatherNow, kv grill.
async function pelletView(env, now = Date.now()) {
  const b = await pelletBook(env), g = await kvGet(env, 'grill', null), wn = await kvGet(env, 'weatherNow', null);
  const linked = g && g.controller === 'pifire' && now - g.at < 15 * 60e3;
  if (!linked && !b.live.fill && b.live.level == null) return { tracking: false, cfg: pelletCfgView(b) };
  const left = await pelletLeft(env, b, now);
  const lastSp = linked ? (g.mode === 'Smoke' ? SMOKE_MODE_TEMP : g.setpoint) : (await listSetpoints(env, now - 2 * 864e5, now)).at(-1)?.temp;
  const running = linked ? ['Hold', 'Smoke', 'Startup', 'Reignite'].includes(g.mode) : !!(await activeCook(env));
  const wNow = wn && now - wn.at < 3 * 3600e3 ? wn : null;
  const tf = lastSp ? todayFactor(b, lastSp, wNow, now) : { factor: 1, measured: null };
  const out = { tracking: true, lb_left: r1(left.lb), level: left.level ?? (b.live.level != null ? Math.round(b.live.level) : null), left_from: left.source,
    hopper_lb: b.cfg.hopper_lb, setpoint: lastSp ?? null, running, burning_lb_hr: tf.measured, weather: wNow ? { temp_f: wNow.temp_f, wind_mph: wNow.wind_mph, at: wNow.at, place: b.cfg.place || null } : null, cfg: pelletCfgView(b) };
  if (left.lb == null || !lastSp || !running) return out;
  const rateAt = t => { const h = wNow?.hourly?.length ? nearest(wNow.hourly.map(x => ({ ts: x[0], temp_f: x[1], wind_mph: x[2] })), t, 3 * 3600e3) : null; const w = h || wNow; return pelletRate(modelBeta(b), lastSp, w?.temp_f, w?.wind_mph) * tf.factor; };
  const u = Math.min(0.4, Math.max(0.12, (b.model?.rel_err ?? 0.3) * (tf.measured ? 0.8 : 1)));
  const ro = runOut(left.lb, now, rateAt, u);
  out.rate_lb_hr = r2(rateAt(now)); out.window_pct = Math.round(u * 100);
  Object.assign(out, ro);
  out.refill_by = ro.empty_early ? ro.empty_early - 30 * 60e3 : null;
  out.alarm_at = ro.empty_early && b.cfg.alarm ? ro.empty_early - b.cfg.alarm_lead_min * 60e3 : null;
  out.learned_from = b.model ? `${b.model.hours} hours of cooking` : 'a starting guess (no cooks learned yet)';
  out.words = ro.empty_at ? `Hopper empty about ${tstr(ro.empty_at)} (${tstr(ro.empty_early)} to ${ro.empty_late ? tstr(ro.empty_late) : 'later'}). Refill by ${tstr(out.refill_by)}.` : 'More than a day and a half of pellets at this setting.';
  return out;
}
const pelletCfgView = b => ({ hopper_lb: b.cfg.hopper_lb, bag_lb: b.cfg.bag_lb, bag_price: b.cfg.bag_price, price_per_lb: r2(pricePerLb(b.cfg)), brand: b.cfg.brand || null,
  grams_per_sec: r2(gramsPerSec(b)), grams_per_sec_from: gpsSource(b), level_points: b.cfg.level_points, location_set: b.cfg.lat != null, place: b.cfg.place || null, alarm: b.cfg.alarm, alarm_lead_min: b.cfg.alarm_lead_min });

// Every minute (from tick): weather while cooking, and the "get up and refill" alarm.
async function pelletTick(env, now = Date.now()) {
  const b = await pelletBook(env), cook = await activeCook(env), g = await kvGet(env, 'grill', null);
  const grillOn = g && g.controller === 'pifire' && now - g.at < 15 * 60e3 && !['Stop', 'Error', 'No answer'].includes(g.mode);
  if (!cook && !grillOn) return;
  if (b.cfg.lat != null) {
    const wn = await kvGet(env, 'weatherNow', null);
    if (!wn || now - wn.at >= 30 * 60e3 - 5e3) { try { await fetchWeather(env, b.cfg, now); } catch (e) { console.log('Weather failed; pellets carry on without it', e); } }
  }
  if (!b.cfg.alarm) return;
  const v = await pelletView(env, now);
  if (!v.alarm_at || now < v.alarm_at || b.live.alarm_for === (b.live.fill?.at || 'start')) return;
  b.live.alarm_for = b.live.fill?.at || 'start'; await savePelletBook(env, b);
  const msg = `About ${v.lb_left} lb left. ${v.words}`;
  await logEvent(env, 'Pellets: ' + msg, now);
  if (!(await alarmsOff(env, now)) && (await kvGet(env, 'silencedUntil', 0)) <= now) await notify(env, 'Refill pellets', msg, 'alarm');
}
async function fetchWeather(env, cfg, now = Date.now()) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${cfg.lat}&longitude=${cfg.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_gusts_10m&hourly=temperature_2m,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&timeformat=unixtime&forecast_hours=48`;
  const j = await (await fetch(u)).json(), c = j.current;
  if (!c || c.temperature_2m == null) throw Error('Open-Meteo gave no current weather');
  const h = j.hourly || {}, hourly = (h.time || []).map((t, i) => [t * 1000, h.temperature_2m?.[i], h.wind_speed_10m?.[i]]).filter(x => x[1] != null);
  const w = { at: now, temp_f: r1(c.temperature_2m), wind_mph: r1(c.wind_speed_10m), gust_mph: r1(c.wind_gusts_10m), humidity: c.relative_humidity_2m ?? null, hourly };
  await env.DB.prepare('INSERT OR REPLACE INTO weather(ts,temp_f,wind_mph,gust_mph,humidity) VALUES(?,?,?,?,?)').bind(now, w.temp_f, w.wind_mph, w.gust_mph, w.humidity).run();
  await kvSet(env, 'weatherNow', w);
  return w;
}
// A US ZIP (looked up once on zippopotam.us) or "lat,lon". Stored in the database only; never in the code.
async function resolveLocation(loc) {
  const s = String(loc || '').trim();
  const ll = /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(s);
  if (ll) return { lat: +ll[1], lon: +ll[2], place: `${(+ll[1]).toFixed(2)}, ${(+ll[2]).toFixed(2)}` };
  if (/^\d{5}$/.test(s)) {
    const r = await fetch('https://api.zippopotam.us/us/' + s); if (!r.ok) throw Error('That ZIP code was not found.');
    const p = (await r.json()).places?.[0]; if (!p) throw Error('That ZIP code was not found.');
    return { lat: +p.latitude, lon: +p.longitude, place: `${p['place name']}, ${p['state abbreviation']}` };
  }
  throw Error('Use a 5-digit US ZIP code, or latitude,longitude.');
}
async function updatePelletSettings(env, a = {}) {
  const b = await pelletBook(env), c = b.cfg;
  const num = (k, lo, hi) => { if (a[k] === undefined) return; if (a[k] === null || a[k] === '') { c[k] = PELLET_DEFAULTS[k]; return; } const n = +a[k]; if (!(n >= lo && n <= hi)) throw Error(`${k} must be ${lo} to ${hi}.`); c[k] = n; };
  num('hopper_lb', 1, 100); num('bag_lb', 1, 100); num('bag_price', 0, 500); num('alarm_lead_min', 10, 240);
  if (a.grams_per_sec !== undefined) { if (a.grams_per_sec === null) c.gps = null; else { const n = +a.grams_per_sec; if (!(n > 0 && n < 20)) throw Error('grams_per_sec must be above 0 and under 20.'); c.gps = n; } }
  // The weigh test: PiFire primed for some seconds; the bowl weighed this much.
  if (a.prime_test) {
    const w = +a.prime_test.weighed_g; let secs = +a.prime_test.seconds;
    if (!(secs > 0) && +a.prime_test.asked_g > 0) secs = +a.prime_test.asked_g / (b.live.pifire_gps || 0.3);
    if (!(w > 0 && secs > 0)) throw Error('prime_test needs weighed_g and either seconds or asked_g.');
    c.gps = r2(w / secs);
  }
  if (a.level_point) { const p = +a.level_point.pct, lb = +a.level_point.lb; if (!(p >= 0 && p <= 100 && lb >= 0 && lb <= 100)) throw Error('level_point needs pct 0-100 and lb.'); c.level_points = [...(c.level_points || []).filter(x => Math.abs(x[0] - p) > 2), [p, lb]].sort((x, y) => x[0] - y[0]).slice(-12); }
  if (a.clear_level_points) c.level_points = [];
  if (typeof a.brand === 'string') c.brand = a.brand.trim().slice(0, 60);
  if (typeof a.alarm === 'boolean') c.alarm = a.alarm;
  if (a.location !== undefined) { if (!a.location) Object.assign(c, { location: '', lat: null, lon: null, place: '' }); else Object.assign(c, { location: String(a.location).trim().slice(0, 40) }, await resolveLocation(a.location)); }
  await savePelletBook(env, b);
  return { ok: true, settings: pelletCfgView(b) };
}

// ---------- end of a cook: the record, and the model learns ----------
async function pelletCookRecord(env, cook, b) {
  const end = cook.ended_at || Date.now();
  const rows = (await env.DB.prepare('SELECT * FROM pellet_log WHERE ts BETWEEN ? AND ? ORDER BY ts').bind(cook.started_at - 30 * 60e3, end).all()).results;
  const w = await weatherRowsBetween(env, cook.started_at, end), fills = (await env.DB.prepare('SELECT * FROM pellet_fills WHERE ts BETWEEN ? AND ? ORDER BY ts').bind(cook.started_at, end).all()).results;
  const lids = (await env.DB.prepare("SELECT COUNT(*) n FROM events WHERE ts BETWEEN ? AND ? AND text LIKE '%Lid open?%'").bind(cook.started_at, end).first())?.n || 0;
  const gps = gramsPerSec(b), lbOf = s => s * gps / G_PER_LB;
  const inCook = rows.filter(r => r.ts >= cook.started_at);
  const rec = { cook_id: cook.id, hours: r1((end - cook.started_at) / 3600e3), brand: b.cfg.brand || null, price_per_lb: r2(pricePerLb(b.cfg)), lid_opens: lids,
    fills: fills.length, filled_lb: r1(fills.reduce((s, f) => s + (f.lb || 0), 0)),
    weather: w.length ? { avg_temp_f: r1(w.reduce((s, x) => s + x.temp_f, 0) / w.length), low_f: Math.min(...w.map(x => x.temp_f)), avg_wind_mph: r1(w.reduce((s, x) => s + (x.wind_mph || 0), 0) / w.length) } : null };
  if (inCook.length >= 2 && inCook.at(-1).auger_s != null && inCook[0].auger_s != null) {
    const first = rows[0], last = inCook.at(-1);
    let startS = 0; for (let i = 1; i < rows.length; i++) if (['Startup', 'Reignite'].includes(rows[i - 1].mode)) startS += Math.max(0, rows[i].auger_s - rows[i - 1].auger_s);
    rec.method = 'auger'; rec.lb = r2(lbOf(last.auger_s - first.auger_s)); rec.startup_lb = r2(lbOf(startS)); rec.auger_s = Math.round(last.auger_s - first.auger_s);
    rec.windows = pelletWindows(rows, t => nearest(w, t)).map(x => [x.t, r2(x.hours), Math.round(x.auger_s), x.sp, x.out, x.wind, x.lid]);
    const lv = inCook.filter(r => r.level != null);
    if (lv.length >= 2) { rec.level_start = lv[0].level; rec.level_end = lv.at(-1).level; rec.sensor_lb = r2(levelToLb(b.cfg, lv[0].level) + fills.filter(f => f.source === 'sensor').reduce((s, f) => s + (f.lb || 0), 0) - levelToLb(b.cfg, lv.at(-1).level)); }
    // What the model would have said for the steady part, before it learns from this cook. The calibration check reads it.
    const steady = rec.windows.filter(x => !x[6]);
    if (steady.length) { rec.steady_actual_lb = r2(steady.reduce((s, x) => s + lbOf(x[2]), 0)); rec.steady_predicted_lb = r2(steady.reduce((s, x) => s + pelletRate(modelBeta(b), x[3], x[4], x[5]) * x[1], 0)); }
  } else {
    // Signals-only (or the link was off): no auger, so the model estimates from the dial settings and the weather.
    rec.method = 'estimate'; rec.lb = r2(await modelBurn(env, b, cook.started_at, end, w)); rec.windows = [];
  }
  rec.cost = rec.price_per_lb != null && rec.lb != null ? r2(rec.lb * rec.price_per_lb) : null;
  return rec;
}
async function pelletEndCook(env, cook) {
  const b = await pelletBook(env), last = (b.live.recent || []).at(-1);
  // Close the log at the end of the cook with the latest total, so the last few minutes are counted.
  if (last && (cook.ended_at || Date.now()) - last[0] < 10 * 60e3 && last[0] > (b.live.log_at || 0))
    await env.DB.prepare('INSERT OR REPLACE INTO pellet_log(ts,auger_s,level,setpoint,mode,lid) VALUES(?,?,?,?,?,?)').bind(last[0], last[1], b.live.level ?? null, null, b.live.log_mode ?? null, 0).run();
  const rec = await pelletCookRecord(env, cook, b);
  await env.DB.prepare('INSERT OR REPLACE INTO cook_pellets(cook_id,data,at) VALUES(?,?,?)').bind(cook.id, JSON.stringify(rec), Date.now()).run();
  await refitPellets(env, b);
  if (rec.lb) await logEvent(env, `Pellets this cook: ${rec.lb} lb${rec.method === 'estimate' ? ' (estimated, no auger data)' : ''}${rec.cost != null ? ', about $' + rec.cost.toFixed(2) : ''}`);
  return rec;
}
// Learn from the last 40 auger-measured cooks. Lid-open windows are left out: they burn extra for a reason the model can't see.
async function refitPellets(env, b = null) {
  b = b || await pelletBook(env);
  const recs = (await env.DB.prepare('SELECT data FROM cook_pellets ORDER BY at DESC LIMIT 40').all()).results.map(r => JSON.parse(r.data)).filter(r => r.method === 'auger');
  const gps = gramsPerSec(b);
  const windows = recs.flatMap(r => (r.windows || []).filter(x => !x[6]).map(x => ({ hours: x[1], lb: x[2] * gps / G_PER_LB, sp: x[3], out: x[4], wind: x[5] })));
  const starts = recs.map(r => r.startup_lb).filter(v => v > 0);
  b.model = { ...fitPelletModel(windows), cooks: recs.length, startup_lb: starts.length ? r2(starts.reduce((s, v) => s + v, 0) / starts.length) : null, fitted_at: Date.now(), gps };
  await savePelletBook(env, b);
  return b.model;
}

// ---------- planning ahead ("I'm going to bed") ----------
async function planPellets(env, a = {}) {
  const b = await pelletBook(env), now = Date.now();
  const from = a.start ? parseTime(a.start) : now, to = a.end ? parseTime(a.end) : from + (+a.hours || 0) * 3600e3;
  const sp = +a.setpoint; if (!(sp >= 100 && sp <= 600)) throw Error('Give the setpoint (°F).');
  if (!(to > from) || to - from > 48 * 3600e3) throw Error('Give an end time or hours, up to 48 hours.');
  let wn = await kvGet(env, 'weatherNow', null);
  if (b.cfg.lat != null && (!wn || now - wn.at > 3 * 3600e3)) { try { wn = await fetchWeather(env, b.cfg, now); } catch (e) {} }
  const hourly = (wn?.hourly || []).map(x => ({ ts: x[0], temp_f: x[1], wind_mph: x[2] }));
  const wAt = t => a.outside_f != null ? { temp_f: +a.outside_f, wind_mph: +(a.wind_mph || 0) } : nearest(hourly, t, 3 * 3600e3) || (wn ? { temp_f: wn.temp_f, wind_mph: wn.wind_mph } : null);
  const startLb = a.start_lb != null ? +a.start_lb : from - now < 3600e3 ? (await pelletLeft(env, b, now)).lb ?? b.cfg.hopper_lb : b.cfg.hopper_lb;
  let left = startLb;
  const cold = !!a.lighting; let total = 0, refills = [], t = from, coldest = null, windiest = 0;
  if (cold) { const s = b.model?.startup_lb || STARTUP_LB_GUESS; left -= s; total += s; }
  const reserve = b.cfg.hopper_lb * REFILL_RESERVE, u = Math.min(0.4, Math.max(0.12, b.model?.rel_err ?? 0.3)), step = 15 * 60e3;
  while (t < to) {
    const w = wAt(t), lb = pelletRate(modelBeta(b), sp, w?.temp_f, w?.wind_mph) * Math.min(step, to - t) / 3600e3;
    if (w?.temp_f != null) coldest = coldest == null ? w.temp_f : Math.min(coldest, w.temp_f); windiest = Math.max(windiest, w?.wind_mph || 0);
    // Refill when the fast-burn case would reach the reserve. That is the time to set the alarm for.
    if (left - lb * (1 + u) <= reserve) { refills.push({ at: t, local: tstr(t), add_lb: r1(b.cfg.hopper_lb - left) }); left = b.cfg.hopper_lb; }
    left -= lb; total += lb; t += step;
  }
  const ppl = pricePerLb(b.cfg);
  return { setpoint: sp, from_local: tstr(from), to_local: tstr(to), hours: r1((to - from) / 3600e3), lb_needed: r1(total), lb_range: [r1(total * (1 - u)), r1(total * (1 + u))],
    start_lb: r1(startLb), hopper_lb: b.cfg.hopper_lb, refills,
    alarms: refills.map(r => r.local), cost: ppl ? r2(total * ppl) : null, bags: b.cfg.bag_lb ? r2(total / b.cfg.bag_lb) : null,
    weather_used: a.outside_f != null ? 'what you gave' : hourly.length ? 'forecast' : wn ? 'current weather' : `none (assumed ${DEFAULT_OUTSIDE}°, calm)`, coldest_f: coldest, windiest_mph: r1(windiest),
    learned_from: b.model ? `${b.model.hours} hours over ${b.model.cooks} cooks` : 'a starting guess (no cooks learned yet)', grams_per_sec_from: gpsSource(b) };
}

// ---------- the calibration check (Claude runs it after every cook summary) ----------
async function calibrationCheck(env) {
  const b = await pelletBook(env), model = b.model || await refitPellets(env, b), beta = modelBeta(b);
  const recs = (await env.DB.prepare('SELECT cook_id,data FROM cook_pellets ORDER BY at DESC LIMIT 12').all()).results.map(r => JSON.parse(r.data));
  const titles = Object.fromEntries((await env.DB.prepare('SELECT id,title FROM cooks ORDER BY started_at DESC LIMIT 40').all()).results.map(c => [c.id, c.title]));
  const todo = [];
  if (!b.cfg.gps) todo.push('Grams per second is not weighed. Test: grill off, put a bowl under the firepot, prime 100 g (grill_command prime), weigh what came out, then pellet_settings prime_test {asked_g:100, weighed_g:<weight>}. Every pound figure scales with this.');
  if (!(b.cfg.level_points || []).length && b.live.level != null) todo.push('The level sensor reads %, not pounds. Test: run the hopper low, add a weighed amount, wait 2 minutes, then pellet_settings level_point {pct:<what it reads>, lb:<pounds in the hopper>}. Repeat once near full.');
  if (b.cfg.lat == null) todo.push('No location, so the model cannot see outside temperature or wind. pellet_settings location: "<ZIP>".');
  const cals = await probeCalBook(env), unCal = Object.values(await kvGet(env, 'pushDevices', {})).filter(d => d.kind === 'pifire').flatMap(d => Object.keys(d.vals || {}).filter(n => n !== '1' && !cals[d.id + '|' + n]?.points?.length).map(n => d.names?.[n] || 'Probe ' + n));
  if (unCal.length) todo.push(`Meat probes not calibrated: ${unCal.join(', ')}. Ice water then boiling water, with calibrate_probe. Recheck every few months or after a probe is dropped or kinked.`);
  if (b.cfg.bag_price == null) todo.push('No bag price, so no cost. pellet_settings bag_price and bag_lb.');
  // Model misses on the steady part of each cook, before that cook was learned.
  const misses = recs.filter(r => r.steady_actual_lb && r.steady_predicted_lb).map(r => ({ cook_id: r.cook_id, title: titles[r.cook_id] || null, actual_lb: r.steady_actual_lb, predicted_lb: r.steady_predicted_lb, miss_pct: Math.round((r.steady_predicted_lb / r.steady_actual_lb - 1) * 100) }));
  // Auger vs sensor: if they disagree the same way cook after cook, grams per second (or the level map) is off.
  const cross = recs.filter(r => r.sensor_lb > 0.5 && r.lb > 0.5).map(r => ({ cook_id: r.cook_id, auger_lb: r.lb, sensor_lb: r.sensor_lb, ratio: r2(r.sensor_lb / r.lb) }));
  const ratio = cross.length >= 2 ? median(cross.map(x => x.ratio)) : null;
  if (ratio && Math.abs(ratio - 1) > 0.15) todo.push(`The sensor says ${Math.round(Math.abs(ratio - 1) * 100)}% ${ratio > 1 ? 'more' : 'less'} burned than the auger count (median of ${cross.length} cooks). Either grams per second should be about ${r2(gramsPerSec(b) * ratio)}, or the level map is off. Redo the weigh test that has not been done.`);
  // Brands: each one's average miss against the model.
  const byBrand = {};
  for (const r of recs) if (r.brand && r.steady_actual_lb && r.steady_predicted_lb) (byBrand[r.brand] ||= []).push(r.steady_actual_lb / r.steady_predicted_lb);
  const brands = Object.entries(byBrand).map(([brand, xs]) => ({ brand, cooks: xs.length, burns_vs_model_pct: Math.round((xs.reduce((s, x) => s + x, 0) / xs.length - 1) * 100) }));
  const sample = [[180, 70, 0], [225, 50, 0], [225, 20, 10], [250, 35, 15]].map(([sp, out, wind]) => ({ set: sp, outside_f: out, wind_mph: wind, lb_per_hr: r2(pelletRate(beta, sp, out, wind)) }));
  const lidWindows = recs.flatMap(r => (r.windows || []).filter(x => x[6]));
  return {
    pellets: { grams_per_sec: r2(gramsPerSec(b)), grams_per_sec_from: gpsSource(b), level_points: b.cfg.level_points, hopper_lb: b.cfg.hopper_lb,
      model: { learned_from: `${model.hours || 0} hours, ${model.windows || 0} steady half-hours, ${model.cooks || 0} cooks`, typical_miss_pct: model.rel_err != null ? Math.round(model.rel_err * 100) : null,
        startup_lb: model.startup_lb, ten_mph_wind_adds_pct: Math.round((pelletRate(beta, 225, 50, 10) / pelletRate(beta, 225, 50, 0) - 1) * 100), lb_per_hr_examples: sample },
      recent_cooks: recs.map(r => ({ cook_id: r.cook_id, title: titles[r.cook_id] || null, lb: r.lb, method: r.method, cost: r.cost, hours: r.hours, brand: r.brand, weather: r.weather, lid_opens: r.lid_opens, fills: r.fills })),
      model_misses: misses, auger_vs_sensor: cross, brands, lid_open_halfhours_left_out: lidWindows.length },
    smoker: smokerView(await smokerBook(env)),
    probes: (await calibrateProbe(env, { step: 'list' })).probes.map(p => ({ probe: p.name || p.device + ' ' + p.channel, raw: p.raw, shown: p.shown, calibrated: p.calibration ? p.calibration.points.length + ' point(s), ' + new Date(p.calibration.at).toISOString().slice(0, 10) : 'not calibrated' })),
    weather: { location_set: b.cfg.lat != null, place: b.cfg.place || null, last: (await kvGet(env, 'weatherNow', null))?.at || null },
    cross_check: await (async () => { try { const v = await crossCheckView(env); return v.pairs.length ? v.pairs.map(p => ({ label: p.label, this_cook: p.this_cook?.enough ? p.this_cook.diff : null, last_cooks: p.past.map(x => x.diff), settled: p.settled })) : 'No Signals cross-check set. For the first PiFire cooks, suggest one (cross_check pair).'; } catch (e) { return null; } })(),
    to_do: todo,
    how_to_use: 'Tell the cook in plain words what changed since last time, what the misses mean, and the to_do items. Use update_smoker for dial offsets and pellet_settings for pellet numbers only after the cook agrees. A miss that is the same sign cook after cook is a calibration problem; a one-off miss usually has a reason in the cook log (lid, wind, a new bag).',
  };
}

const PELLET_TOOLS = [
  { name: 'get_pellets', description: 'Pellets right now: pounds left in the hopper (from the level sensor, or the last fill minus what burned), burn rate, when the hopper will be empty (expected time and a window), the time to refill by, when the refill alarm will ring, outside weather, and the pellet settings. Use for any "how long will my pellets last" question.', inputSchema: { type: 'object', properties: {} } },
  { name: 'plan_pellets', description: 'Plan pellets for a cook ahead of time, for example an overnight cook: pounds needed, when to refill (set alarms for these times), cost. setpoint °F; start (ISO or HH:MM, default now); end or hours; start_lb (default: what is in the hopper now, or a full hopper for a later cook); lighting true to add the startup burn; outside_f and wind_mph to override the forecast.', inputSchema: { type: 'object', properties: { setpoint: { type: 'number' }, start: { type: 'string' }, end: { type: 'string' }, hours: { type: 'number' }, start_lb: { type: 'number' }, lighting: { type: 'boolean' }, outside_f: { type: 'number' }, wind_mph: { type: 'number' } }, required: ['setpoint'] } },
  { name: 'log_pellet_fill', description: 'Record pellets going into the hopper: cups (a level cup is about a third of a pound), lb, or full: true. Use whenever the cook says they added or topped up pellets (instead of a plain add_note; it adds the note too). brand: a new bag\'s brand and wood. time for an earlier fill.', inputSchema: { type: 'object', properties: { cups: { type: 'number' }, lb: { type: 'number' }, full: { type: 'boolean' }, brand: { type: 'string' }, time: { type: 'string' } } } },
  { name: 'pellet_settings', description: 'Pellet settings. hopper_lb (Tailgater about 8), bag_lb and bag_price (for cost), brand (the bag in the hopper now), location (US ZIP or "lat,lon"; for outside temperature and wind), alarm (refill alarm on/off), alarm_lead_min (how long before empty it rings, default 60). Calibration: prime_test {asked_g or seconds, weighed_g} sets grams per second from a weigh test; grams_per_sec sets it directly; level_point {pct, lb} maps a sensor reading to weighed pounds; clear_level_points.', inputSchema: { type: 'object', properties: { hopper_lb: { type: 'number' }, bag_lb: { type: 'number' }, bag_price: { type: 'number' }, brand: { type: 'string' }, location: { type: 'string' }, alarm: { type: 'boolean' }, alarm_lead_min: { type: 'number' }, grams_per_sec: { type: ['number', 'null'] }, prime_test: { type: 'object', properties: { asked_g: { type: 'number' }, seconds: { type: 'number' }, weighed_g: { type: 'number' } } }, level_point: { type: 'object', properties: { pct: { type: 'number' }, lb: { type: 'number' } } }, clear_level_points: { type: 'boolean' } } } },
  { name: 'calibration_check', description: 'The system calibration check. Run it after every cook summary, and whenever the cook asks to calibrate. Reviews pellet burn (model misses by cook, auger count vs level sensor, brands, wind), grams per second, the level map, startup burn, and how each dial setting really runs on the smoker. Returns findings and a to_do list of tests or settings still missing. Explain the results plainly; change settings only after the cook agrees.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_pellet_history', description: 'Pellets per cook: pounds, cost, hours, brand, weather, lid opens, refills, measured by auger or estimated. limit default 20.', inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } } },
];
async function pelletTool(env, name, a = {}) {
  try {
    if (name === 'get_pellets') return await pelletView(env);
    if (name === 'plan_pellets') return await planPellets(env, a);
    if (name === 'log_pellet_fill') return await logPelletFill(env, { ...a, source: 'claude' });
    if (name === 'pellet_settings') return await updatePelletSettings(env, a);
    if (name === 'calibration_check') return await calibrationCheck(env);
    if (name === 'get_pellet_history') {
      const rows = (await env.DB.prepare('SELECT cp.cook_id,cp.data,c.title,c.started_at FROM cook_pellets cp LEFT JOIN cooks c ON c.id=cp.cook_id ORDER BY cp.at DESC LIMIT ?').bind(Math.min(100, +a.limit || 20)).all()).results;
      return rows.map(r => { const { windows, ...d } = JSON.parse(r.data); return { title: r.title, started_local: r.started_at ? new Date(r.started_at).toLocaleString('en-US', { timeZone: TZ }) : null, ...d }; });
    }
  } catch (e) { return { error: e.message }; }
  return { error: 'unknown tool ' + name };
}
