// Replay engine: turns one saved cook into "what the app showed at time T".
// It hands back the same shape as /api/state, so the dashboard and the phone draw a past cook with the very
// same code that draws a live one. The cook is read from the server once; scrubbing reads nothing more.
window.SmokeReplay = (() => {
  const tstr = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  // The server's own math (estimates, pull-by plan, smoker stats), pasted in by the build.
  /* REPLAY_PURE */
  let F = null, rowT = [], S = {}, pitRows = [], at = 0;
  const FRESH = 300000;
  // index of the last entry at or before t, or -1
  const idx = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= t) lo = m + 1; else hi = m; } return lo - 1; };
  const key = (d, c) => d + '/' + c;
  const valAt = (d, c, t) => { const s = S[key(d, c)]; if (!s) return null; const i = idx(s.t, t); return i < 0 ? null : { value: s.v[i], ts: s.t[i] }; };

  // Which probes a piece was using at time t. A probe it used earlier (past_probes) counts until its replacement
  // started reading, or until another piece that holds that probe now went on. After that the channel is someone else's meat.
  function pastEnd(p, x) {
    if (x._end != null) return x._end;
    const k = key(x.device_id, x.channel); let end = p.pulled_at || Infinity;
    if (p.probes.some(q => key(q.device_id, q.channel) === k)) return x._end = end;
    for (const q of p.probes) { const s = S[key(q.device_id, q.channel)]; if (s && s.t.length) end = Math.min(end, s.t[0]); }
    for (const o of F.pieces) if (o !== p && o.probes.some(q => key(q.device_id, q.channel) === k)) end = Math.min(end, o.on_at || F.start);
    return x._end = end;
  }
  function probesAt(p, t) {
    const seen = new Set(), out = [];
    for (const x of p.probes) { seen.add(key(x.device_id, x.channel)); out.push(x); }
    for (const x of p.past_probes || []) { const k = key(x.device_id, x.channel); if (!seen.has(k) && t < pastEnd(p, x)) { seen.add(k); out.push(x); } }
    return out;
  }
  function tempAt(p, t) {
    const spots = probesAt(p, t).map(x => { const r = valAt(x.device_id, x.channel, t); return { ...x, value: r ? r.value : null, ts: r ? r.ts : 0 }; });
    const readings = spots.filter(s => s.value != null), fresh = readings.filter(s => t - s.ts < FRESH), stale = fresh.length === 0;
    const sorted = (stale ? readings : fresh).sort((a, b) => a.value - b.value), low = sorted[0], high = sorted.at(-1);
    return { spots, low, high, spread: low ? high.value - low.value : null, stale, readingCount: sorted.length, readingTs: Math.max(0, ...sorted.map(s => s.ts)) };
  }
  // Walk each piece through its cook once, the way the server did live, so the stall and the done-time guess can be shown for any moment.
  function prep() {
    const gap = Math.max(120000, 3 * Math.ceil((F.end - F.start) / 4000));
    for (const p of F.pieces) {
      const on = p.on_at || F.start, off = p.pulled_at || F.end;
      // Every moment any of its probes read, now or earlier, so a probe swapped mid-cook does not cut the line short.
      const all = [...p.probes, ...(p.past_probes || [])], src = all.length ? all.map(x => x.device_id === F.primaryId && F.rows.length ? rowT : (S[key(x.device_id, x.channel)]?.t || [])) : [rowT];
      const grid = src.length === 1 ? src[0] : [...new Set(src.flat())].sort((x, y) => x - y);
      const H = [], ST = []; let s = {}, w0 = 0;
      for (const t of grid) {
        if (t < on || t > off) continue;
        const x = tempAt(p, t); if (!x.low || x.stale) continue;
        if (H.length && t - H.at(-1).ts > gap) w0 = H.length;
        H.push({ ts: t, value: x.low.value });
        while (H[w0].ts < t - 7200000) w0++;
        s = stallStep(s, p, t, x.low.value, trend(H.slice(w0), 30)); ST.push(s);
      }
      p._h = H; p._ht = H.map(h => h.ts); p._s = ST;
      const prof = F.cutProfiles?.[p.cut];
      if (prof && prof.stall_min_h != null && prof.stall_max_h != null) p.stallHours = [prof.stall_min_h, prof.stall_max_h];
    }
  }
  function pieceAt(p, t, cook) {
    const x = tempAt(p, t), i = idx(p._ht, t), s = i < 0 ? {} : p._s[i];
    let j = i; while (j > 0 && p._ht[j - 1] >= t - 7200000 && p._ht[j] - p._ht[j - 1] <= 600000) j--;
    const hist = i < 0 ? [] : p._h.slice(j, i + 1);
    const q = { ...p, ...x, probes: probesAt(p, t), wrapped_at: p.wrapped_at && p.wrapped_at <= t ? p.wrapped_at : null,
      pulled_at: p.pulled_at && p.pulled_at <= t ? p.pulled_at : null };
    if (!q.pulled_at) q.pulled_temp = null;
    delete q._h; delete q._ht; delete q._s;
    const e = finishEstimate(q, cook, s, hist, t), plan = planBack(q.name, e, cook, q.planned_rest, q.target, t);
    if (plan) e.plan = plan; q.estimate = e; return q;
  }

  async function load(id) {
    // Three places a cook can come from: this site's own log, a friend's site (f<friend>-<uid>) or this site's public copy (p-<uid>).
    const fr = /^f(\d+)-([0-9a-f]{24})$/.exec(String(id)), pu = /^p-([0-9a-f]{24})$/.exec(String(id));
    const from = fr ? '/api/feed/replay?friend=' + fr[1] + '&uid=' + fr[2] : pu ? '/api/public/replay/' + pu[1] : '/api/replay/' + encodeURIComponent(id);
    // A private link (s-<token>): the PIN was typed on the public page and is remembered on this device.
    const sl = /^s-([0-9a-f]{24})$/.exec(String(id));
    let pin = ''; if (sl) try { pin = localStorage.getItem('sb_share_' + sl[1]) || ''; } catch (e) {}
    const d = sl ? await fetch('/api/public/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: sl[1], pin, view: 'replay' }) }).then(r => r.json())
      : await fetch(from, { cache: 'no-store' }).then(r => r.json());
    if (sl && d && d.pin) { location.replace('/public#s-' + sl[1]); await new Promise(() => {}); }
    if (!d || d.error || !d.cook) throw d || {};
    F = d; rowT = d.rows.map(r => Date.parse(r[0])); S = {};
    const put = (dev, ch, t, v) => { const s = S[key(dev, ch)] ??= { t: [], v: [] }; s.t.push(t); s.v.push(v); };
    d.rows.forEach((r, i) => { for (let n = 1; n <= 4; n++) if (r[n] != null) put(d.primaryId, n, rowT[i], r[n]); });
    for (const [dev, ch, t, v] of d.samples) if (dev !== d.primaryId || !d.rows.length) put(dev, ch, t, v);
    pitRows = d.rows.map((r, i) => ({ ts: rowT[i], c1: r[1] }));
    prep(); at = d.end; return api;
  }
  // Every moment worth jumping to: notes, setting changes, wraps, pulls, the start and the end.
  function marks() {
    const out = [];
    for (const n of F.notes) if (n.t >= F.start && n.source !== 'setpoint') out.push({ t: n.t, kind: 'note', text: n.text });
    for (const p of F.setpoints) out.push({ t: p.t, kind: 'set', text: 'Smoker set to ' + Math.round(p.temp) + '°' });
    for (const p of F.pieces) {
      if (p.wrapped_at) out.push({ t: p.wrapped_at, kind: 'wrap', text: p.name + ' wrapped' });
      if (p.pulled_at) out.push({ t: p.pulled_at, kind: 'pull', text: p.name + ' pulled' + (p.pulled_temp != null ? ' at ' + Math.round(p.pulled_temp) + '°' : '') });
    }
    return out.filter(m => m.t >= F.start && m.t <= F.end).sort((a, b) => a.t - b.t);
  }
  // The pit line for the timeline bar, thinned to a few hundred points.
  function pitLine(max = 320) {
    const src = pitRows.filter(r => r.c1 != null), step = Math.max(1, Math.ceil(src.length / max));
    return src.filter((_, i) => i % step === 0 || i === src.length - 1).map(r => [r.ts, r.c1]);
  }
  function state(t = at) {
    t = Math.max(F.start, Math.min(F.end, t)); at = t;
    const n = idx(rowT, t) + 1, rows = F.rows.slice(0, n), last = n ? F.rows[n - 1] : null;
    const cook = { ...F.cook, ended_at: null, replay: true };
    const devs = F.devices.filter(d => d.id === F.primaryId || Object.keys(S).some(k => k.startsWith(d.id + '/'))).map(d => {
      const vals = {}, times = {};
      for (let c = 1; c <= 4; c++) { const r = valAt(d.id, c, t); if (r || d.id === F.primaryId) { vals[c] = r && t - r.ts < 3 * FRESH ? r.value : null; times[c] = r ? r.ts : 0; } }
      return { ...d, vals, times, ts: Math.max(0, ...Object.values(times)), battery: null, wifi: null };
    });
    const others = devs.filter(d => d.id !== F.primaryId && (d.signals || Object.keys(d.vals).length > 1)).map(d => {
      const hist = {};
      for (const c of Object.keys(d.vals)) { const s = S[key(d.id, c)], m = idx(s.t, t) + 1; hist[c] = s.t.slice(0, m).map((x, i) => [x, s.v[i]]); }
      return { ...d, hist };
    });
    const setpoints = F.setpoints.filter(p => p.t <= t);
    let stats = null;
    try { stats = setpoints.length ? setpointStats(pitRows.slice(0, n), setpoints.map(p => ({ id: p.id, ts: p.t, temp: p.temp })), t) : null; } catch (e) {}
    return { replay: { at: t, start: F.start, end: F.end, id: F.cook.id }, rowT: rowT.slice(0, n),
      devices: devs, primaryId: F.primaryId, others, spotChecks: [], primaryLabel: F.primaryLabel, pit: F.pit,
      pieces: F.pieces.filter(p => (p.on_at || F.start) <= t).map(p => pieceAt(p, t, cook)),
      settings: F.settings, rows, notes: F.notes.filter(x => x.t <= t), events: F.events.filter(x => x.t <= t),
      latest: last ? { ts: rowT[n - 1], 1: last[1], 2: last[2], 3: last[3], 4: last[4] } : null,
      alarms: {}, warn: {}, silencedUntil: 0, alarmsOff: null, pieceAlarmsOff: {}, cook, endPrompt: false,
      setpoints, setpointStats: stats, questions: [], cutProfiles: F.cutProfiles, staleDevices: [], smoker: F.smoker,
      grill: null, phoneLayout: null, status: null, pushover: true, ntfyTopic: null, pinRequired: F.pinRequired };
  }
  // The whole cook as lines for one graph: the pit, then each piece (its coolest probe, from on the smoker to pulled).
  const thin = (pts, max) => { if (pts.length <= max) return pts; const step = pts.length / max; return Array.from({ length: max }, (_, i) => pts[Math.floor(i * step)]).concat([pts[pts.length - 1]]); };
  function lines(max = 600) {
    const out = [], pit = F.pit && S[key(F.pit.device_id, F.pit.channel)];
    const pitPts = pit ? pit.t.map((t, i) => [t, pit.v[i]]) : pitRows.filter(r => r.c1 != null).map(r => [r.ts, r.c1]);
    if (pitPts.length > 1) out.push({ kind: 'pit', name: 'Pit', pts: thin(pitPts, max) });
    F.pieces.forEach((p, i) => { if (p._h.length > 1) out.push({ kind: 'piece', id: p.id, index: i, name: p.name, target: p.target, pts: thin(p._h.map(h => [h.ts, h.value]), max) }); });
    if (!F.pieces.length) for (let c = 2; c <= 4; c++) { const x = S[key(F.primaryId, c)]; if (x && x.t.length > 1) out.push({ kind: 'probe', name: F.settings?.ch?.[c]?.name || 'Probe ' + c, index: c - 2, pts: thin(x.t.map((t, i) => [t, x.v[i]]), max) }); }
    return out;
  }
  // The cook in numbers, for the "What happened" page. Only things the readings can back up.
  function facts() {
    // The pit numbers skip the warm-up (the first 45 minutes, or a quarter of a short cook), so "low" is not the cold start.
    const warm = F.start + Math.min(45 * 60000, (F.end - F.start) / 4);
    const pit = (lines(100000).find(l => l.kind === 'pit') || { pts: [] }).pts.filter(p => p[0] >= warm).map(p => p[1]);
    const avg = pit.length ? pit.reduce((a, b) => a + b, 0) / pit.length : null;
    const set = F.setpoints, alarms = F.events.filter(e => /^Alarm:/.test(e.text)).length;
    return { start: F.start, end: F.end, duration: F.end - F.start, pitAvg: avg, pitLow: pit.length ? Math.min(...pit) : null, pitHigh: pit.length ? Math.max(...pit) : null,
      settings: [...new Set(set.map(p => Math.round(p.temp)))], settingChanges: Math.max(0, set.length - 1), alarms, notes: F.notes.filter(n => n.source !== 'setpoint' && n.t >= F.start).length,
      pieces: F.pieces.map((p, i) => {
        const on = p.on_at || F.start, off = p.pulled_at || F.end, st = p._s.length ? p._s[p._s.length - 1] : {};
        const at = t => { const k = idx(p._ht, t); return k < 0 ? null : p._h[k].value; };
        return { id: p.id, index: i, name: p.name, cut: p.cut, weight_lb: p.weight_lb ?? null, target: p.target, on, off, time: off - on, pulled: !!p.pulled_at,
          pulledTemp: p.pulled_temp ?? (p.pulled_at ? at(p.pulled_at) : null), peak: p._h.length ? Math.max(...p._h.map(h => h.value)) : null,
          wrappedAt: p.wrapped_at || null, wrappedTemp: p.wrapped_at ? at(p.wrapped_at) : null, wrapMethod: p.wrap_method || null,
          stall: st.start ? { start: st.start, temp: st.startTemp, end: st.end || null, duration: st.duration || (st.end ? st.end - st.start : null) } : null };
      }) };
  }
  // Step to the moment before or after the one showing.
  function jump(dir) { const m = marks().map(x => x.t), all = [F.start, ...m, F.end]; const next = dir > 0 ? all.find(x => x > at + 30000) : [...all].reverse().find(x => x < at - 30000); return next ?? at; }
  const api = { load, state, lines, facts, seek(t) { at = Math.max(F.start, Math.min(F.end, t)); }, marks, pitLine, jump, tstr, get at() { return at; }, get cook() { return F.cook; }, get start() { return F.start; }, get end() { return F.end; }, get data() { return F; }, get shared() { return F.shared || null; },
    addNote(n) { F.notes.push(n); F.notes.sort((a, b) => a.t - b.t); }, setCook(c) { Object.assign(F.cook, c); },
    setPiece(id, c) { const p = F.pieces.find(x => x.id === id); if (p) Object.assign(p, c); } };
  return api;
})();
