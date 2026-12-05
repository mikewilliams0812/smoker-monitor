// Smoker control: running a PiFire grill controller from Smoke Book and from Claude.
//
// How it travels. Smoke Book cannot reach into a house, and PiFire's own API has no password, so nothing here ever
// calls the grill. A small program on the grill's Pi (pi/smokebook_pifire.py, "the link") talks to PiFire on the Pi
// itself and calls OUT to this site, using the PiFire thermometer address (/ingest/<token>) as its only credential:
//   - POST /ingest/<token>            readings + grill state, about once a minute (sources.js saves them)
//   - GET  /ingest/<token>/commands   every 15 seconds: "anything for me?" (two small reads, no writes when idle)
// A change asked for here waits in one kv row (`grillControl`) and rides back on the link's next call.
// The link does it on PiFire, reads PiFire back to check, and reports the result with its next reading.
//
// The owner's rules (2026-11-29), and where each one lives:
//   1. Claude may change fire settings on its own judgment, no asking. Every change that lands is written into the
//      cook log as a note with who asked and why (commandNote).
//   2. Starting the grill from away takes one "are you sure" (`confirmed` in requestGrill; the pages ask it themselves).
//   3. If the Pi loses this site, the grill holds its last setting. Nothing here can change that: PiFire keeps
//      running on its own, and a change the link did not pick up within 5 minutes is dropped so it cannot land late.
//   4. PiFire's own over-temperature Error stays as the hard stop. Smoke Book adds a phone alarm when PiFire reports
//      Error, when the grill probe itself reads at or over PiFire's max, when PiFire goes quiet with a fire on,
//      and when a fire mode drops to Stop or Monitor that nothing from here asked for (grillWatch, GRILL_IDLE).
//   5. No other limits. No allowed range beyond "is this a temperature", no per-mode rules here.
//      The link refuses only what would be a different action than the one asked (a set temp on a grill that is off
//      would feed pellets with no fire; that is a start, and a start needs the confirmation).
const GRILL_CMD_TTL_MS = 5 * 60000;        // a change not picked up (or not answered) in this long is closed
const GRILL_LINK_FRESH_MS = 5 * 60000;     // the link counts as reachable if it called in this recently
const GRILL_KEEP = 10;                     // finished changes kept for the pages and for Claude
const GRILL_BY = { web: 'from Smoke Book', claude: 'by Claude' };
// pi_off turns the Pi itself off (PiFire /api/cmd/shutdown), the same as the knob's Power Menu > Shutdown. Owner asked for it
// (2026-12-03) so the card is not mid-write when he flips the grill's switch. It takes one yes, like start.
const GRILL_ACTIONS = ['start', 'set_temp', 'smoke', 'shutdown', 'stop', 'relight', 'prime', 'smoke_plus', 'p_mode', 'pi_off'];
const GRILL_RUNNING = ['Startup', 'Reignite', 'Smoke', 'Hold', 'Recipe'];   // PiFire modes with a fire going or coming
// "The grill dropped out of cooking" (owner, 2026-12-04). PiFire never resumes a cook: after the Pi restarts (power
// blip, watchdog, a crash) it comes back in Stop, or in Monitor when its boot_to_monitor setting is on, with the auger
// and fan off, and the fire quietly dies. From here that looks like a fire mode turning into an idle one with no change
// from Smoke Book behind it. That rings the phone. A person pressing Stop at the grill's own knob looks the same and
// rings too; that is on purpose, the words say both. Past GRILL_DROP_ALARM_MS since the report before (the link was
// silent that long) the fire is long dead and the pit and no-signal alarms have already rung, so it goes back to a plain note.
const GRILL_IDLE = ['Stop', 'Monitor'];
const GRILL_DROP_ALARM_MS = 3 * 3600000;
const grillDropText = (was, now) => `Grill: went from ${was} to ${now === 'Stop' ? 'off' : now} and nothing from Smoke Book asked for it. If nobody did that at the grill, the Pi restarted. PiFire does not pick a cook back up: the auger and fan are off. Start the grill again.`;

// ---------- pure helpers (tested on their own) ----------
// One line for the cook log. `c` is a finished command; `g` the grill state after it.
function commandNote(c) {
  const who = GRILL_BY[c.by] || GRILL_BY.web, why = c.reason ? ` (${c.reason})` : '';
  const t = c.temp != null ? Math.round(c.temp) : null;
  const what = {
    start: t ? `started ${who}, going to ${t}°` : `started ${who}, going to Smoke`,
    set_temp: c.deferred ? `will go to ${t}° after startup, set ${who}` : `set to ${t}° ${who}`,
    smoke: `Smoke mode ${who}`,
    shutdown: `shutdown started ${who}`,
    stop: `stopped ${who}, everything off`,
    relight: `relight started ${who}`,
    prime: `primed ${c.grams} g of pellets ${who}`,
    smoke_plus: `Smoke Plus ${c.on ? 'on' : 'off'} ${who}`,
    p_mode: `P-mode ${c.value} ${who}`,
    pi_off: `Pi turned off ${who}. Turn it back on with the grill's switch`,
  }[c.action];
  // A calibrated grill probe: the number PiFire was given differs from the one asked for (probecal.js grillCal).
  const sent = c.send != null && t != null && Math.round(c.send) !== t ? `. Sent ${Math.round(c.send)}° to PiFire, because its grill probe reads ${Math.abs(t - Math.round(c.send))}° ${c.send < t ? 'low' : 'high'}` : '';
  return `Grill: ${what}${why}${sent}`;
}
// What changed at the grill between two reports that no command from here explains.
// Returns [{kind:'note'|'event'|'alarm', text}]. `explained` is true when a change from here just landed that
// asked for exactly the state the grill is in now (grillExplains), so it already has its note.
function grillExplains(c, g, now) {
  if (c.status !== 'done' || now - c.done_at > 2 * 60000) return false;
  const m = g.mode;
  return { set_temp: m === 'Hold' && g.setpoint != null && Math.abs(g.setpoint - c.temp) <= 1, start: ['Startup', 'Prime'].includes(m), smoke: m === 'Smoke', shutdown: ['Shutdown', 'Stop'].includes(m),
    stop: m === 'Stop', relight: m === 'Reignite', prime: m === 'Prime' }[c.action] || false;
}
function grillChanges(prev, g, explained) {
  const out = [];
  if (!prev || !g.mode) return out;
  const was = prev.mode, now = g.mode, sp = g.setpoint;
  // How long since the report before this one. Reports with no times (the tests of this function alone) count as recent.
  const recent = !(prev.at && g.at) || g.at - prev.at <= GRILL_DROP_ALARM_MS;
  if (now === 'Error' && was !== 'Error') {
    out.push({ kind: 'alarm', text: `Grill: PiFire stopped with an error${g.error ? ' (' + g.error + ')' : ''}. Auger, fan and igniter are off.` });
    return out;
  }
  // The link is up but PiFire itself stopped answering. With a fire going, that needs a person.
  if (now === 'No answer') { if (was !== now) out.push({ kind: GRILL_RUNNING.includes(was) ? 'alarm' : 'event', text: `Grill: PiFire stopped answering on the Pi${GRILL_RUNNING.includes(was) ? ' while the fire was on (' + was + '). Check the grill.' : ''}` }); return out; }
  if (was === 'No answer') {
    out.push({ kind: 'event', text: `Grill: PiFire is answering again (${now})` });
    // It went quiet with a fire on and came back idle: that is a restart that lost the cook (quiet_from, grillWatch).
    if (GRILL_RUNNING.includes(prev.quiet_from) && GRILL_IDLE.includes(now) && !explained && recent) out.push({ kind: 'alarm', title: 'Grill stopped cooking', text: grillDropText(prev.quiet_from, now) });
    return out;
  }
  if (was && now !== was) {
    // What PiFire does on its own.
    if (['Startup', 'Reignite'].includes(was) && ['Smoke', 'Hold'].includes(now)) out.push({ kind: 'event', text: `Grill: ${was === 'Startup' ? 'startup' : 'relight'} finished, now ${now === 'Hold' && sp ? 'holding ' + sp + '°' : 'in Smoke mode'}` });
    else if (was === 'Shutdown' && now === 'Stop') out.push({ kind: 'event', text: 'Grill: shutdown finished, the grill is off' });
    else if (was === 'Prime') out.push({ kind: 'event', text: `Grill: priming finished, now ${now}` });
    else if (now === 'Reignite') out.push({ kind: 'note', text: 'Grill: the fire dropped, PiFire is relighting it' });
    // A fire mode straight to idle that nothing from here explains (see GRILL_IDLE above).
    else if (GRILL_RUNNING.includes(was) && GRILL_IDLE.includes(now) && !explained && recent) out.push({ kind: 'alarm', title: 'Grill stopped cooking', text: grillDropText(was, now) });
    // Anything else was a person at the grill's own screen and buttons.
    else if (!explained) out.push({ kind: 'note', text: `Grill: ${{ Startup: 'started', Shutdown: 'shutdown started', Stop: 'stopped', Smoke: 'Smoke mode', Hold: sp ? 'set to ' + sp + '°' : 'Hold mode', Prime: 'priming pellets', Monitor: 'Monitor mode', Manual: 'Manual mode', Recipe: 'running a PiFire recipe' }[now] || now} at the grill` });
  } else if (now === 'Hold' && sp && prev.setpoint && sp !== prev.setpoint && !explained) {
    out.push({ kind: 'note', text: `Grill: set to ${sp}° at the grill` });
  }
  return out;
}
// What the link said about the controller, cleaned. Anything it did not send stays null.
function cleanGrillStatus(g, toF) {
  const num = (v, lo, hi) => v == null || v === '' || !Number.isFinite(+v) || +v < lo || +v > hi ? null : +v;
  const o = g.outputs && typeof g.outputs === 'object' ? g.outputs : null;
  const temp = v => { const n = num(v, -100, 1500); return n == null ? null : Math.round(toF(n)); };
  return {
    controller: g.controller === 'pifire' ? 'pifire' : null,
    // can_control: a full link (PiFire). can_set: a simple helper that can only change the set temperature, like
    // the Green Mountain script in THERMOMETERS.md. It gets one change at a time as `command` and answers with `command_result`.
    can_control: g.can_control === true || g.can_set === true,
    set_only: g.can_control !== true && g.can_set === true,
    smoke_plus: typeof g.smoke_plus === 'boolean' ? g.smoke_plus : null,
    p_mode: num(g.p_mode, 0, 9),
    lid_open: typeof g.lid_open === 'boolean' ? g.lid_open : null,
    outputs: o ? { fan: !!o.fan, auger: !!o.auger, igniter: !!o.igniter } : null,
    error: typeof g.error === 'string' && g.error.trim() ? g.error.trim().slice(0, 160) : null,
    grill_temp: temp(g.grill_temp),
    max_temp: temp(g.max_temp),
    after_start: temp(g.after_start),
    startup_left: num(g.startup_left, 0, 3600),
    version: typeof g.version === 'string' ? g.version.slice(0, 24) : null,
  };
}

// ---------- storage ----------
async function grillControlBook(env) {
  const b = await kvGet(env, 'grillControl', null);
  return { seq: b?.seq || 0, commands: Array.isArray(b?.commands) ? b.commands : [] };
}
const grillOpen = c => c.status === 'waiting' || c.status === 'sent';
function grillTrim(book) {
  const open = book.commands.filter(grillOpen), done = book.commands.filter(c => !grillOpen(c)).slice(-GRILL_KEEP);
  book.commands = [...done, ...open].sort((a, b) => a.id - b.id);
}
// Close anything that sat too long. Returns true when something changed.
async function grillExpire(env, book, label, now) {
  let changed = false;
  for (const c of book.commands) {
    if (c.status === 'waiting' && now - c.asked_at > GRILL_CMD_TTL_MS) { c.status = 'expired'; c.done_at = now; changed = true; await logEvent(env, `Grill: "${grillWords(c)}" was dropped. ${label} did not check in within 5 minutes, so the grill kept its last setting.`); }
    else if (c.status === 'sent' && now - c.sent_at > GRILL_CMD_TTL_MS) { c.status = 'unconfirmed'; c.done_at = now; changed = true; await logEvent(env, `Grill: ${label} picked up "${grillWords(c)}" but never said how it went. Check the grill.`); }
  }
  return changed;
}
const grillWords = c => ({ start: 'start the grill' + (c.temp ? ' at ' + c.temp + '°' : ''), set_temp: 'set ' + c.temp + '°', smoke: 'Smoke mode', shutdown: 'shut down', stop: 'stop', relight: 'relight', prime: 'prime ' + c.grams + ' g', smoke_plus: 'Smoke Plus ' + (c.on ? 'on' : 'off'), p_mode: 'P-mode ' + c.value, pi_off: 'turn off the Pi' }[c.action] || c.action);

// A change asked for on the site (by 'web') or by Claude (by 'claude').
async function requestGrill(env, a = {}, by = 'web') {
  const g = await kvGet(env, 'grill', null), now = Date.now();
  const action = String(a.action || '');
  if (!GRILL_ACTIONS.includes(action)) throw Error('Unknown action. Use one of: ' + GRILL_ACTIONS.join(', ') + '.');
  if (!g || !g.can_control) throw Error('No grill controller is linked for control. Smoker control needs PiFire with the Smoke Book link running on its Pi (see pi/README.md).');
  const age = now - g.at;
  if (age > GRILL_LINK_FRESH_MS) throw Error(`The grill's Pi has not checked in for ${Math.round(age / 60000)} minutes, so a change cannot reach it. The grill is holding its last setting (${g.mode || 'unknown'}${g.setpoint ? ', ' + g.setpoint + '°' : ''}).`);
  if (g.set_only && action !== 'set_temp') throw Error('This grill\'s helper can only change the set temperature.');
  const c = { action, by: GRILL_BY[by] ? by : 'web', source_id: g.source_id, asked_at: now, status: 'waiting', from_mode: g.mode ?? null, from_temp: g.setpoint ?? null };
  if (typeof a.reason === 'string' && a.reason.trim()) c.reason = a.reason.trim().slice(0, 140);
  const temp = v => { const t = Math.round(+v); if (!Number.isFinite(t) || t < 100 || t > 600) throw Error('Give the temperature in °F, for example 225.'); return t; };
  if (action === 'set_temp') c.temp = temp(a.temp);
  if (action === 'start') {
    if (a.temp != null && a.temp !== '') c.temp = temp(a.temp);
    // Rule 2: lighting a fire from away takes one yes from the cook.
    if (a.confirmed !== true) return { ok: false, needs_confirmation: true, error: `Starting the grill lights a fire with nobody standing there. Ask the cook once: "Start the grill${c.temp ? ' at ' + c.temp + '°' : ''}? Pellets in, lid closed, nothing on or against it?" Then send this again with confirmed: true.` };
  }
  // The grill probe reads off by a known amount: send PiFire the raw number that reads as what was asked.
  if (c.temp != null && g.controller === 'pifire') { const pts = await grillCal(env, g.source_id); if (pts) { const raw = Math.round(calInverse(pts, c.temp)); if (raw !== c.temp && raw >= 100 && raw <= 600) c.send = raw; } }
  if (action === 'pi_off' && a.confirmed !== true) return { ok: false, needs_confirmation: true, error: 'Turning off the Pi means Smoke Book and Claude cannot reach the grill until someone flips its switch off and on. Ask the cook once, then send this again with confirmed: true.' };
  if (action === 'prime') { c.grams = Math.round(+a.grams); if (!Number.isFinite(c.grams) || c.grams < 1 || c.grams > 500) throw Error('Give the prime amount in grams, 1 to 500.'); }
  if (action === 'smoke_plus') { if (typeof a.on !== 'boolean') throw Error('Say on: true or on: false.'); c.on = a.on; }
  if (action === 'p_mode') { c.value = Math.round(+a.value); if (!Number.isInteger(c.value) || c.value < 0 || c.value > 9) throw Error('P-mode is a number from 0 to 9.'); }
  const book = await grillControlBook(env);
  await grillExpire(env, book, g.label, now);
  // A newer ask of the same kind replaces one still waiting: only the last word should reach the grill.
  book.commands = book.commands.filter(x => !(x.status === 'waiting' && x.action === action));
  c.id = ++book.seq;
  book.commands.push(c); grillTrim(book);
  await kvSet(env, 'grillControl', book);
  return { ok: true, command: c, note: 'The grill picks this up within about 15 seconds and reports back. get_grill shows the result.' };
}
// Asked by Claude: wait a little for the grill's answer so the reply can say what happened.
async function requestGrillAndWait(env, a, by, waitMs = 0) {
  const out = await requestGrill(env, a, by);
  if (!out.ok || !waitMs) return out;
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await new Promise(r => setTimeout(r, 2500));
    const c = (await grillControlBook(env)).commands.find(x => x.id === out.command.id);
    if (c && !grillOpen(c)) return { ok: c.status === 'done', command: c, grill: await grillState(env), ...(c.status === 'done' ? { note: 'The grill confirmed it. A cook note was written.' } : { error: c.error || 'The grill did not confirm the change (' + c.status + ').' }) };
  }
  return { ...out, pending: true, note: 'The grill has not answered yet. Call get_grill in a few seconds for the result.' };
}
// The link asks "anything for me?". Hands over what is waiting, oldest first.
async function grillPickup(env, s, now = Date.now()) {
  const book = await grillControlBook(env);
  let changed = await grillExpire(env, book, s.label, now);
  const out = [];
  for (const c of book.commands) if (c.status === 'waiting' && c.source_id === s.id) {
    c.status = 'sent'; c.sent_at = now; changed = true;
    out.push({ id: c.id, action: c.action, ...(c.temp != null ? { temp: c.send ?? c.temp } : {}), ...(c.grams != null ? { grams: c.grams } : {}), ...(c.on != null ? { on: c.on } : {}), ...(c.value != null ? { value: c.value } : {}) });
  }
  if (changed) { grillTrim(book); await kvSet(env, 'grillControl', book); }
  return out;
}
// The link's report on changes it was handed. Each one that landed becomes a cook note (rule 1).
async function grillResults(env, s, results, now) {
  if (!Array.isArray(results) || !results.length) return false;
  const book = await grillControlBook(env);
  let landed = false, changed = false;
  for (const r of results.slice(0, 10)) {
    const c = book.commands.find(x => x.id === Number(r?.id) && x.source_id === s.id);
    // A late answer still counts, so the log says what really happened at the grill.
    if (!c || !['sent', 'unconfirmed'].includes(c.status)) continue;
    changed = true; c.done_at = now;
    if (r.ok === true) {
      c.status = 'done'; landed = true; delete c.error;
      if (r.deferred === true) c.deferred = true;
      const extra = typeof r.note === 'string' && r.note.trim() ? '. ' + r.note.trim().slice(0, 120) : '';
      await env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(now, (commandNote(c) + extra).slice(0, 500), 'setpoint').run();
    } else {
      c.status = 'failed'; c.error = String(r.error || 'The grill did not take the change.').slice(0, 200);
      await logEvent(env, `Grill: "${grillWords(c)}" (${GRILL_BY[c.by]}) did not happen. ${c.error}`);
    }
  }
  if (changed) { grillTrim(book); await kvSet(env, 'grillControl', book); }
  return landed;
}
// Called on every report from the link, with the grill state before and after.
// Writes what happened at the grill itself into the cook log, and rings the phone on an Error, an over-max reading,
// PiFire going quiet with a fire on, or a fire mode dropping to idle that nobody asked for.
async function grillWatch(env, prev, g, landed, now) {
  const moved = !!prev && (prev.mode !== g.mode || prev.setpoint !== g.setpoint);
  const explained = moved && (await grillControlBook(env)).commands.some(c => grillExplains(c, g, now));
  for (const ch of grillChanges(prev, g, explained)) {
    if (ch.kind === 'event') await logEvent(env, ch.text, now);
    else await env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(now, ch.text, 'grill').run();
    // Rule 4. Sent even while alarms are switched off: it means the fire controller itself gave up.
    if (ch.kind === 'alarm') { await logEvent(env, 'ALARM: ' + ch.text, now); await notify(env, ch.title || 'Grill error', ch.text, 'alarm'); }
  }
  // Remember which mode PiFire was in when it went quiet, for as long as it stays quiet (read by grillChanges).
  g.quiet_from = g.mode === 'No answer' ? (prev?.mode === 'No answer' ? prev.quiet_from || null : prev?.mode || null) : null;
  // PiFire should have stopped at its max already. If the probe says we are there and it has not, say so, at most every 30 minutes.
  g.hot_alarm_at = prev?.hot_alarm_at || 0;
  if (g.max_temp && g.grill_temp != null && g.grill_temp >= g.max_temp && g.mode !== 'Error' && now - g.hot_alarm_at > 30 * 60000) {
    g.hot_alarm_at = now;
    const text = `Grill: PiFire reads ${g.grill_temp}°, at or over its ${g.max_temp}° maximum, and has not stopped itself.`;
    await logEvent(env, 'ALARM: ' + text, now); await notify(env, 'Grill too hot', text, 'alarm');
  }
}
// The last few changes, for the pages and for Claude. One small read, and only when a controller is linked.
async function grillControlView(env, g) {
  if (!g?.can_control) return null;
  const book = await grillControlBook(env), now = Date.now();
  return { online: now - g.at < GRILL_LINK_FRESH_MS, minutes_old: Math.round((now - g.at) / 60000),
    commands: book.commands.filter(c => c.source_id === g.source_id).slice(-5).map(c => ({ id: c.id, action: c.action, words: grillWords(c), by: c.by, reason: c.reason || null, status: c.status, error: c.error || null, asked_at: c.asked_at, done_at: c.done_at || null })) };
}

// ---------- Claude connector ----------
const GRILL_TOOLS = [
  { name: 'get_grill', description: 'The grill controller (PiFire) as last reported by the Pi at the grill: mode (Stop, Startup, Smoke, Hold, Shutdown, Reignite, Error), set temperature, grill probe, pellets %, Smoke Plus, P-mode, fan/auger/igniter, whether the Pi is reachable, and the last few changes with how each went. Changes made on the grill\'s own screen and buttons show here too. Returns linked:false when no controller is linked.', inputSchema: { type: 'object', properties: {} } },
  { name: 'set_grill_temp', description: 'Change the grill\'s set temperature (PiFire Hold mode), in °F. You may do this on your own judgment during a cook, without asking first: check get_status and get_grill, make the change, then tell the cook what you did and why. Always pass reason; the change is written into the cook log as a note with it. Only works while the fire is running (during startup the new temperature is applied when startup finishes). The answer says whether the grill confirmed it.', inputSchema: { type: 'object', properties: { temp: { type: 'number', description: '°F' }, reason: { type: 'string', description: 'Short, plain words. Goes in the cook note.' } }, required: ['temp', 'reason'] } },
  { name: 'grill_command', description: 'Other fire controls on the PiFire grill. action: smoke (Smoke mode, lowest fire), shutdown (normal cool-down: fan runs, then off), stop (everything off right now; also clears a PiFire Error), relight (PiFire Reignite cycle when the fire went out), prime (feed `grams` of pellets into the firepot; only while the grill is off), smoke_plus (`on` true/false), p_mode (`value` 0-9, the Smoke-mode auger pause), pi_off (turn the Pi itself off so the grill switch can be flipped safely; only while the grill is off; needs confirmed: true after the cook says yes, because nothing can reach the grill until the switch is cycled). Like set_grill_temp: your own judgment, no asking first, always pass reason, and tell the cook afterwards. To light the grill use start_grill.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['smoke', 'shutdown', 'stop', 'relight', 'prime', 'smoke_plus', 'p_mode', 'pi_off'] }, confirmed: { type: 'boolean' }, grams: { type: 'integer' }, on: { type: 'boolean' }, value: { type: 'integer' }, reason: { type: 'string' } }, required: ['action', 'reason'] } },
  { name: 'start_grill', description: 'Light the grill from away (PiFire Startup). This is the one control that needs the cook\'s yes first, every time: ask once, in one line, whether pellets are in, the lid is closed and nothing is on or against the grill. Pass confirmed: true only after they say yes in this conversation. temp (°F) is where it goes after startup; leave it out for Smoke mode.', inputSchema: { type: 'object', properties: { temp: { type: 'number' }, confirmed: { type: 'boolean' }, reason: { type: 'string' } }, required: ['confirmed'] } },
];
async function grillTool(env, name, a = {}) {
  const wait = env.GRILL_WAIT_MS == null ? 25000 : +env.GRILL_WAIT_MS;
  try {
    if (name === 'get_grill') { const g = await grillState(env, true); return g ? { linked: true, ...g } : { linked: false, note: 'No grill controller has reported in. Smoker control needs PiFire with the Smoke Book link on its Pi.' }; }
    if (name === 'set_grill_temp') return await requestGrillAndWait(env, { action: 'set_temp', temp: a.temp, reason: a.reason }, 'claude', wait);
    if (name === 'start_grill') return await requestGrillAndWait(env, { action: 'start', temp: a.temp, confirmed: a.confirmed, reason: a.reason }, 'claude', wait);
    if (name === 'grill_command') { if (a.action === 'start' || a.action === 'set_temp') return { error: 'Use start_grill or set_grill_temp for that.' }; return await requestGrillAndWait(env, a, 'claude', wait); }
  } catch (e) { return { error: e.message }; }
  return { error: 'unknown tool ' + name };
}
