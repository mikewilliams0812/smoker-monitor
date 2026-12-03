// Signals cross-check: a trusted probe beside a PiFire probe, to calibrate PiFire's grill probe (RTD) and food probes.
//
// Why (owner, 2026-12-02): for the first few cooks on PiFire he clips a Signals probe (already checked in ice and boiling
// water) beside the grill probe, and puts another one in the meat beside a PiFire probe. Ice and boil can't reach the
// grill probe (it is fixed in the barrel and reads up to 500°+), so a probe beside it at cooking temperature is the
// way to find its offset. Smoke Book lines the two up minute by minute and keeps only steady stretches.
//
// - A pair is {probe, ref}: probe = the one being checked (PiFire), ref = the trusted one (Signals). diff = probe - ref,
//   so a minus number means PiFire reads low.
// - Steady only: from 20 minutes after the cook starts, 20 minutes after each setting change, and away from moments
//   when the trusted probe jumped (lid open, a probe moved). Readings are matched within 90 seconds.
// - Worked out every 10 minutes during a cook (kv crossCheckNow, one small row read on refresh), and saved at the end
//   of each cook (kv crossCheckLog, last 20). It never changes anything: `apply` adds a calibration point, and Claude
//   runs it only after the cook agrees.
// - Done when the last 3 cooks agree within 5°.
const XC_SETTLE_MIN = 20, XC_MATCH_MS = 90e3, XC_JUMP = 6, XC_MIN_N = 20, XC_DONE_SPREAD = 5;

// ---------- pure math (tested on its own) ----------
// probe, ref: [[ts, value], ...] sorted. quiet: [[from, to], ...] stretches to leave out.
function crossDiffs(probe, ref, quiet = []) {
  const out = [], bad = new Set();
  // A jump on the trusted probe (lid, a moved probe): leave out 5 minutes either side.
  for (let i = 2; i < ref.length; i++) if (Math.abs(ref[i][1] - ref[i - 2][1]) > XC_JUMP) bad.add(ref[i][0]);
  const jumps = [...bad];
  const skip = t => quiet.some(([a, b]) => t >= a && t < b) || jumps.some(j => Math.abs(t - j) < 5 * 60e3);
  let j = 0;
  for (const [t, v] of probe) {
    if (v == null || skip(t)) continue;
    while (j + 1 < ref.length && Math.abs(ref[j + 1][0] - t) <= Math.abs(ref[j][0] - t)) j++;
    const r = ref[j];
    if (!r || r[1] == null || Math.abs(r[0] - t) > XC_MATCH_MS) continue;
    out.push([t, v, r[1]]);
  }
  return out;
}
const xcMedian = xs => { const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const xcPct = (xs, p) => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
function crossStats(rows) {
  if (rows.length < XC_MIN_N) return { n: rows.length, enough: false };
  const d = rows.map(r => r[1] - r[2]), r1 = x => Math.round(x * 10) / 10;
  return { n: rows.length, enough: true, minutes: rows.length, diff: r1(xcMedian(d)), diff_low: r1(xcPct(d, 0.1)), diff_high: r1(xcPct(d, 0.9)),
    level: r1(xcMedian(rows.map(r => r[1]))), ref_level: r1(xcMedian(rows.map(r => r[2]))) };
}
// The last few cooks' answers for one pair: settled when the last 3 agree within XC_DONE_SPREAD.
function crossSettled(diffs) {
  const last = diffs.slice(-3);
  if (last.length < 3) return { settled: false, cooks: last.length };
  const spread = Math.max(...last) - Math.min(...last);
  return { settled: spread <= XC_DONE_SPREAD, cooks: 3, spread: Math.round(spread * 10) / 10, diff: Math.round(xcMedian(last) * 10) / 10 };
}
// ---------- end pure math ----------

async function crossBook(env) { const b = await kvGet(env, 'crossCheck', null); return b && Array.isArray(b.pairs) ? b : { seq: 0, pairs: [] }; }
const xcKey = p => p.device_id + '|' + p.channel;
async function crossSeries(env, p, from, to) {
  return (await env.DB.prepare('SELECT ts,value FROM samples WHERE device_id=? AND channel=? AND ts BETWEEN ? AND ? AND value IS NOT NULL ORDER BY ts LIMIT 6000').bind(p.device_id, p.channel, from, to).all()).results.map(r => [r.ts, r.value]);
}
async function crossCheckRun(env, cook, to = Date.now()) {
  const b = await crossBook(env); if (!b.pairs.length || !cook) return null;
  const from = cook.started_at, end = cook.ended_at ?? to;
  const quiet = [[from, from + XC_SETTLE_MIN * 60e3], ...(await listSetpoints(env, from, end)).map(s => [s.ts, s.ts + XC_SETTLE_MIN * 60e3])];
  const results = [];
  for (const p of b.pairs) {
    const rows = crossDiffs(await crossSeries(env, p.probe, from, end), await crossSeries(env, p.ref, from, end), quiet);
    results.push({ id: p.id, label: p.label, probe: p.probe, ref: p.ref, ...crossStats(rows) });
  }
  return { cook_id: cook.id, title: cook.title, at: to, results };
}
// Every 10 minutes during a cook with pairs set. Called from the minute job.
async function crossCheckTick(env) {
  const b = await crossBook(env); if (!b.pairs.length) return;
  const cook = await activeCook(env); if (!cook) return;
  const now = await kvGet(env, 'crossCheckNow', null);
  if (now && now.cook_id === cook.id && Date.now() - now.at < 10 * 60e3) return;
  await kvSet(env, 'crossCheckNow', await crossCheckRun(env, cook));
}
async function crossCheckEndCook(env, cook) {
  const b = await crossBook(env); if (!b.pairs.length) return;
  const r = await crossCheckRun(env, cook, cook.ended_at); if (!r) return;
  const log = (await kvGet(env, 'crossCheckLog', [])).filter(x => x.cook_id !== cook.id);
  log.push(r); await kvSet(env, 'crossCheckLog', log.slice(-20));
  await kvSet(env, 'crossCheckNow', null);
}
// What the pages and Claude see: each pair, this cook so far, its last cooks, and whether it has settled.
async function crossCheckView(env) {
  const b = await crossBook(env), now = await kvGet(env, 'crossCheckNow', null), log = await kvGet(env, 'crossCheckLog', []);
  const labels = await deviceLabels(env), devs = (await kvGet(env, 'deviceHealth', { devices: [] })).devices;
  const nm = id => labels[id] || devs.find(d => d.id === id)?.name || id;
  return { pairs: b.pairs.map(p => {
    const past = log.map(x => ({ cook_id: x.cook_id, title: x.title, at: x.at, ...(x.results.find(r => r.id === p.id) || {}) })).filter(x => x.enough);
    return { ...p, probe_label: nm(p.probe.device_id), ref_label: nm(p.ref.device_id),
      this_cook: now?.results?.find(r => r.id === p.id) || null, past: past.slice(-6), ...crossSettled(past.map(x => x.diff)) };
  }), updated: now?.at || null };
}
async function crossCheck(env, a = {}) {
  const b = await crossBook(env), act = a.action || 'view';
  const devices = (await kvGet(env, 'deviceHealth', { devices: [] })).devices;
  const probeOk = p => p && typeof p.device_id === 'string' && Number.isInteger(+p.channel) && devices.some(d => d.id === p.device_id && Object.hasOwn(d.vals || {}, +p.channel));
  if (act === 'view') return crossCheckView(env);
  if (act === 'pair') {
    if (!probeOk(a.probe) || !probeOk(a.ref)) throw Error('Both probes must be reporting. Pass probe and ref as {device_id, channel}.');
    if (xcKey(a.probe) === xcKey(a.ref)) throw Error('Pick two different probes.');
    const probe = { device_id: a.probe.device_id, channel: +a.probe.channel }, ref = { device_id: a.ref.device_id, channel: +a.ref.channel };
    b.pairs = b.pairs.filter(p => xcKey(p.probe) !== xcKey(probe));
    b.pairs.push({ id: ++b.seq, probe, ref, label: String(a.label || (probe.channel === 1 ? 'Grill probe' : 'Probe ' + probe.channel)).slice(0, 40), since: Date.now() });
    await kvSet(env, 'crossCheck', b);
    // The trusted thermometer has to be in the cook to be seen, so it is added (pieces.js).
    const cook = await activeCook(env), ids = await addedDevices(env, cook), primary = (await primaryDevice(env, devices))?.id;
    if (ref.device_id !== primary && !ids.includes(ref.device_id)) await setAddedDevices(env, cook, [...ids, ref.device_id]);
    await kvSet(env, 'crossCheckNow', null);
    return crossCheckView(env);
  }
  if (act === 'unpair') { b.pairs = b.pairs.filter(p => p.id !== +a.id); await kvSet(env, 'crossCheck', b); return crossCheckView(env); }
  if (act === 'clear') { await kvSet(env, 'crossCheck', { seq: b.seq, pairs: [] }); await kvSet(env, 'crossCheckNow', null); return { ok: true, cleared: true }; }
  if (act === 'apply') {
    const v = await crossCheckView(env), p = v.pairs.find(x => x.id === +a.id);
    if (!p) throw Error('That pair was not found.');
    const runs = [...p.past, ...(p.this_cook?.enough ? [p.this_cook] : [])].slice(-3);
    if (!runs.length) throw Error('Not enough steady readings yet. It needs about 20 steady minutes.');
    const level = xcMedian(runs.map(r => r.level)), diff = xcMedian(runs.map(r => r.diff));
    const cal = await probeCalBook(env), pts = cal[xcKey(p.probe)]?.points;
    // Samples are already corrected by any earlier calibration, so turn the level back into the probe's raw terms.
    const raw = pts ? calInverse(pts, level) : level, truth = Math.round((level - diff) * 10) / 10;
    const out = await calibrateProbe(env, { step: 'reference', device_id: p.probe.device_id, channel: p.probe.channel, reading: raw, true_f: truth,
      how: `${p.ref_label} beside it, ${runs.reduce((s, r) => s + r.n, 0)} steady minutes over ${runs.length} cook${runs.length === 1 ? '' : 's'}` });
    await kvSet(env, 'crossCheckNow', null);
    return { ...out, from: { cooks: runs.length, median_diff: diff, at_level: level } };
  }
  throw Error('action is view, pair, unpair, apply or clear.');
}
const CROSSCHECK_TOOLS = [
  { name: 'cross_check', description: 'The Signals cross-check, for the first cooks on PiFire: a trusted probe (Signals, already checked in ice and boiling water) beside a PiFire probe, to find how far PiFire reads off. The grill probe (RTD) can only be calibrated this way. action pair: probe = the PiFire one {device_id, channel} (channel 1 = grill probe), ref = the Signals one beside it, label; this also adds the Signals to the cook. action view: each pair\'s difference this cook (diff = PiFire minus Signals, minus = PiFire reads low; steady stretches only) and the last cooks, and settled true once 3 cooks agree within 5°. action apply (id): adds a calibration point from the last 3 cooks; only after the cook agrees. unpair (id), clear. Tell the cook where to clip the probes: grill probe pair = Signals pit clip within an inch of the RTD at grate height; meat pair = same piece, same depth.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['view', 'pair', 'unpair', 'apply', 'clear'] }, id: { type: 'integer' }, label: { type: 'string' }, probe: { type: 'object', properties: { device_id: { type: 'string' }, channel: { type: 'integer' } } }, ref: { type: 'object', properties: { device_id: { type: 'string' }, channel: { type: 'integer' } } } } } },
  { name: 'cook_thermometers', description: 'Which thermometers are in this cook. The smoker\'s own thermometer (PiFire on the Tailgater) is always in. Others (Signals, a DOT) show on the dashboard and can hold pieces only once added. action list (default) shows the smoker\'s thermometer, the ones in this cook and the ones reporting that could be added; add / remove with device_id. Added ones stay until the cook ends ("Cook again" brings them back). Readings are saved for every thermometer all the time, so one added late shows its whole history.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'add', 'remove'] }, device_id: { type: 'string' } } } },
];
async function crossTool(env, name, a) {
  try { return name === 'cross_check' ? await crossCheck(env, a) : await cookThermometers(env, a); } catch (e) { return { error: e.message }; }
}
