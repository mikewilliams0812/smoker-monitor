// Probe calibration for thermometers that send their own readings (PiFire's probes above all).
//
// Why (owner, 2026-12-02): PiFire's food probes run through a resistor and a profile, so they can read a few degrees
// off. The owner wants the usual check: ice water for the low point, boiling water for the high point. PiFire has no
// per-probe offset (only its "tuner" page, which the owner never opens), so Smoke Book corrects the readings itself,
// as they arrive, before they are saved, graphed or alarmed on. The raw reading is kept beside it.
// - One point (ice only) = a straight offset. Two points (ice and boil) = a line through both.
// - Boiling is not 212° everywhere. With a location set, the boiling point comes from the air pressure right now
//   (Open-Meteo surface pressure), about 211° at 600 ft. Otherwise it assumes 212° and says so.
// - The grill probe (CH 1) can be corrected too. Since 9.25 that also steers the fire: requestGrill sends PiFire the raw
//   number (calInverse) that makes the real pit land on the setting asked for. A knob change at the grill can't be
//   adjusted; it only shows corrected. Step 'reference' takes a point from a trusted probe beside it (crosscheck.js).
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
// The other way: the raw reading that will show as `shown`. Used to send PiFire a set temperature in its own terms.
function calInverse(points, shown) {
  if (shown == null || !points?.length) return shown;
  if (points.length === 1) return Math.round((shown - points[0][1] + points[0][0]) * 10) / 10;
  const [[r1, t1], [r2, t2]] = points.slice().sort((a, b) => a[0] - b[0]);
  if (t2 === t1) return shown;
  return Math.round((r1 + (shown - t1) * (r2 - r1) / (t2 - t1)) * 10) / 10;
}
// Add one known point to a probe's calibration. A new point replaces one within 20° of it; two are kept.
function calMerge(points, raw, truth) {
  return [...(points || []).filter(p => Math.abs(p[1] - truth) > 20), [Math.round(raw * 10) / 10, truth]].slice(-2);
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
  if (!['ice', 'boil', 'reference'].includes(a.step)) return { error: 'step is ice, boil, reference, clear or list.' };
  if (a.step === 'reference' && !(Number.isFinite(+a.true_f) && a.true_f !== null && a.true_f !== '')) return { error: 'reference needs true_f: what a trusted thermometer (Signals) read at the same spot.' };
  const raw = a.reading != null ? +a.reading : (d.raw?.[n] ?? d.vals[n]);
  if (Date.now() - (d.times?.[n] || 0) > 3 * 60e3 && a.reading == null) return { error: 'That probe has not reported in the last 3 minutes. Wait for a fresh reading.' };
  let truth = ICE_F, how = 'ice water';
  if (a.step === 'reference') { truth = Math.round(+a.true_f * 10) / 10; how = a.how ? String(a.how).slice(0, 80) : 'a trusted thermometer beside it'; }
  if (a.step === 'boil') {
    if (a.true_f != null) { truth = +a.true_f; how = 'boiling water (given)'; }
    else {
      const cfg = (await pelletBook(env)).cfg; truth = 212; how = 'boiling water, assumed 212° (no location set)';
      if (cfg.lat != null) { try { const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${cfg.lat}&longitude=${cfg.lon}&current=surface_pressure`)).json(); const p = j.current?.surface_pressure; if (p) { truth = boilingF(p); how = `boiling water, ${truth}° at ${Math.round(p)} hPa here right now`; } } catch (e) {} }
    }
  }
  const c = book[key] || { points: [] };
  c.points = calMerge(c.points, raw, truth); c.at = Date.now();
  book[key] = c; await kvSet(env, 'probeCal', book);
  const label = d.names?.[n] || 'Probe ' + n;
  await logEvent(env, `${label}: calibrated ${a.step === 'reference' ? 'against' : 'in'} ${how} (read ${raw}°, true ${truth}°)`);
  // The smoker this thermometer belongs to keeps it in its own history (Smokers page).
  try { const b = await smokerBook(env), sm = b.list.find(x => x.device_id === d.id); if (sm) await smokerLogAdd(env, sm.id, `${label} calibrated ${a.step === 'reference' ? 'against' : 'in'} ${how}: read ${raw}°, true ${truth}°`); } catch (e) {}
  const after = calApply(c.points, raw);
  return { ok: true, probe: label, step: a.step, read: raw, true_f: truth, how, points: c.points, now_shows: after,
    next: c.points.length < 2 ? (a.step === 'ice' ? 'Now boiling water: rolling boil, probe tip in the water, not touching the pot. Wait 30 seconds, then step boil.' : 'Now ice water: a glass packed with ice, topped with water, stirred. Wait 30 seconds, then step ice.') : 'Done. Both points are set.',
    note: n === '1' && d.kind === 'pifire' ? 'This is the grill probe. Smoke Book shows the corrected number, and from now on a set temperature sent from Smoke Book or Claude is turned into PiFire\'s own terms, so the grill really runs at what was asked. A temperature set with the knob at the grill is not adjusted.' : null };
}
// The grill probe's calibration for a PiFire link (its pushed device, channel 1), or null.
// Why (owner, 2026-12-02, decision 3 of the PiFire-first plan): PiFire runs the fire on its own raw reading. If the
// grill probe reads 8° low, "225" on PiFire is really 233. So a set temperature from Smoke Book or Claude is sent as
// the raw number that will read as the asked-for temperature, and PiFire's reported set temperature is shown corrected.
async function grillCal(env, sourceId) {
  if (sourceId == null) return null;
  const book = await probeCalBook(env);
  for (const [k, c] of Object.entries(book)) {
    const [id, ch] = k.split('|');
    if (ch === '1' && (id === 'push:' + sourceId || id.startsWith('push:' + sourceId + ':')) && c.points?.length) return c.points;
  }
  return null;
}
const PROBECAL_TOOLS = [
  { name: 'calibrate_probe', description: 'Calibrate a probe on a thermometer that sends its own readings (PiFire\'s probes). Walk the cook through it: (1) ice water: a glass packed with ice, topped up with water, stirred, probe tip in the middle for 30 seconds, then step ice; (2) boiling water: rolling boil, tip in the water not touching the pot, 30 seconds, then step boil (the true boiling point comes from the local air pressure when a location is set). Uses the probe\'s latest raw reading unless reading is given. step reference adds a point from a trusted thermometer read at the same spot (true_f; reading = this probe\'s raw reading, default its latest): this is how the grill probe (RTD) is calibrated, against a Signals probe clipped beside it (cross_check does the averaging and can apply it for you). step list shows probes and their calibration; step clear removes it. From then on every reading from that probe is corrected before it is saved, graphed or alarmed on.', inputSchema: { type: 'object', properties: { step: { type: 'string', enum: ['list', 'ice', 'boil', 'reference', 'clear'] }, device_id: { type: 'string' }, channel: { type: 'integer' }, reading: { type: 'number' }, true_f: { type: 'number' } }, required: ['step'] } },
];
