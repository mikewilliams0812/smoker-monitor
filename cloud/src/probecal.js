// Probe calibration for thermometers that send their own readings (PiFire's probes above all).
//
// Why (owner, 2026-12-02): PiFire's food probes run through a resistor and a profile, so they can read a few degrees
// off. The owner wants the usual check: ice water for the low point, boiling water for the high point. PiFire has no
// per-probe offset (only its "tuner" page, which the owner never opens), so Smoke Book corrects the readings itself,
// as they arrive, before they are saved, graphed or alarmed on. The raw reading is kept beside it.
// - One point (ice only) = a straight offset. Two points (ice and boil) = a line through both.
// - Boiling is not 212° everywhere. With a location set, the boiling point comes from the air pressure right now
//   (Open-Meteo surface pressure), about 211° at 600 ft. Otherwise it assumes 212° and says so.
// - The grill probe can be corrected too, but that only changes what Smoke Book shows: PiFire still runs the fire on
//   its own reading. Say so when it is done.
const ICE_F = 32;

// ---------- pure math ----------
// points: [[raw, true], ...]. Returns the corrected reading.
function calApply(points, raw) {
  if (raw == null || !points?.length) return raw;
  if (points.length === 1) return Math.round((raw + points[0][1] - points[0][0]) * 10) / 10;
  const [[r1, t1], [r2, t2]] = points.slice().sort((a, b) => a[0] - b[0]);
  if (r2 === r1) return raw;
  return Math.round((t1 + (raw - r1) * (t2 - t1) / (r2 - r1)) * 10) / 10;
}
// Water's boiling point (°F) at a surface pressure in hPa (Clausius-Clapeyron, L/R = 4895 K).
function boilingF(hpa) {
  if (!(hpa > 500 && hpa < 1100)) return 212;
  const k = 1 / (1 / 373.15 - Math.log(hpa / 1013.25) / 4895);
  return Math.round(((k - 273.15) * 9 / 5 + 32) * 10) / 10;
}
// ---------- end pure math ----------

async function probeCalBook(env) { return await kvGet(env, 'probeCal', null) || {}; }
// Called by ingestBody with the device id and its fresh readings. Returns corrected readings and the raw ones.
function calCorrect(book, id, vals) {
  const out = {}, raw = {};
  for (const [n, v] of Object.entries(vals)) { raw[n] = v; const c = book[id + '|' + n]; out[n] = c ? calApply(c.points, v) : v; }
  return { vals: out, raw };
}
async function calibrateProbe(env, a = {}) {
  const pushed = await kvGet(env, 'pushDevices', {}), book = await probeCalBook(env);
  const list = Object.values(pushed);
  if (a.step === 'list' || !a.step) return { probes: list.flatMap(d => Object.keys(d.vals || {}).map(n => ({ device_id: d.id, device: d.name, channel: +n, name: d.names?.[n] || null,
    raw: d.raw?.[n] ?? d.vals[n], shown: d.vals[n], calibration: book[d.id + '|' + n] || null }))) };
  const d = pushed[a.device_id] || (list.length === 1 ? list[0] : null);
  if (!d) return { error: 'Which thermometer? Pass device_id (step list shows them).' };
  const n = String(a.channel ?? ''), key = d.id + '|' + n;
  if (!(n in (d.vals || {}))) return { error: 'That probe has no reading. Is it plugged in?' };
  if (a.step === 'clear') { delete book[key]; await kvSet(env, 'probeCal', book); await logEvent(env, `${d.names?.[n] || 'Probe ' + n}: calibration cleared`); return { ok: true, cleared: key }; }
  if (!['ice', 'boil'].includes(a.step)) return { error: 'step is ice, boil, clear or list.' };
  const raw = a.reading != null ? +a.reading : (d.raw?.[n] ?? d.vals[n]);
  if (Date.now() - (d.times?.[n] || 0) > 3 * 60e3 && a.reading == null) return { error: 'That probe has not reported in the last 3 minutes. Wait for a fresh reading.' };
  let truth = ICE_F, how = 'ice water';
  if (a.step === 'boil') {
    if (a.true_f != null) { truth = +a.true_f; how = 'boiling water (given)'; }
    else {
      const cfg = (await pelletBook(env)).cfg; truth = 212; how = 'boiling water, assumed 212° (no location set)';
      if (cfg.lat != null) { try { const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${cfg.lat}&longitude=${cfg.lon}&current=surface_pressure`)).json(); const p = j.current?.surface_pressure; if (p) { truth = boilingF(p); how = `boiling water, ${truth}° at ${Math.round(p)} hPa here right now`; } } catch (e) {} }
    }
  }
  const c = book[key] || { points: [] };
  c.points = [...c.points.filter(p => Math.abs(p[1] - truth) > 20), [Math.round(raw * 10) / 10, truth]].slice(-2); c.at = Date.now();
  book[key] = c; await kvSet(env, 'probeCal', book);
  const label = d.names?.[n] || 'Probe ' + n;
  await logEvent(env, `${label}: calibrated in ${how} (read ${raw}°, true ${truth}°)`);
  const after = calApply(c.points, raw);
  return { ok: true, probe: label, step: a.step, read: raw, true_f: truth, how, points: c.points, now_shows: after,
    next: c.points.length < 2 ? (a.step === 'ice' ? 'Now boiling water: rolling boil, probe tip in the water, not touching the pot. Wait 30 seconds, then step boil.' : 'Now ice water: a glass packed with ice, topped with water, stirred. Wait 30 seconds, then step ice.') : 'Done. Both points are set.',
    note: n === '1' && d.kind === 'pifire' ? 'This is the grill probe: Smoke Book now shows the corrected number, but PiFire still runs the fire on its own reading.' : null };
}
const PROBECAL_TOOLS = [
  { name: 'calibrate_probe', description: 'Calibrate a probe on a thermometer that sends its own readings (PiFire\'s probes). Walk the cook through it: (1) ice water: a glass packed with ice, topped up with water, stirred, probe tip in the middle for 30 seconds, then step ice; (2) boiling water: rolling boil, tip in the water not touching the pot, 30 seconds, then step boil (the true boiling point comes from the local air pressure when a location is set). Uses the probe\'s latest raw reading unless reading is given. step list shows probes and their calibration; step clear removes it. From then on every reading from that probe is corrected before it is saved, graphed or alarmed on.', inputSchema: { type: 'object', properties: { step: { type: 'string', enum: ['list', 'ice', 'boil', 'clear'] }, device_id: { type: 'string' }, channel: { type: 'integer' }, reading: { type: 'number' }, true_f: { type: 'number' } }, required: ['step'] } },
];
