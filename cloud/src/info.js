// Info bubbles: the small "i" beside a heading. Tap it for two or three plain sentences on how the
// feature works and why it matters for the cook. Every bubble's words live here, in one list.
// A page draws one with smokeInfo('key'). The build pastes this file into every page.
(function () {
  const INFO = {
    // ---- the live cook ----
    pit: ['Pit temperature', 'The air temperature at the grate, next to the meat. That is what cooks the food. It is often different from the number on the smoker\'s own display or dial.'],
    pitAvg: ['10-minute average', 'A pellet grill swings up and down all the time. The meat follows the average, not each swing, so this is the number to judge the fire by.'],
    inRange: ['In the safe zone', 'How much of the time the pit stayed between your low and high pit limits. Short trips outside are normal. A low number means the fire is struggling, or the setting is wrong for the day.'],
    heat: ['Smoker heat setting', 'What the dial is set to. Log every change. Smoke Book compares the setting with what the pit probe really reads, so you learn how your smoker runs at each setting.'],
    runsHot: ['How steady it holds', 'Plus or minus is how far the pit swings around the temperature it is set to. Runs hot or cool is the average gap. Both are measured from this smoker\'s own cooks, leaving out the first 20 minutes after each change.'],
    piece: ['Pieces and probes', 'A piece is one piece of meat and the probes in it. With two probes in the same piece, Smoke Book goes by the cooler one. That is the thickest part, and it finishes last.'],
    doneWindow: ['When it will be done', 'A window, not a promise. It comes from how fast the meat is climbing right now and tightens as the cook goes on. During a stall there is no single best guess.'],
    stall: ['The stall', 'Somewhere around 150 to 170° a big cut stops climbing, sometimes for hours. Moisture leaving the surface cools the meat as fast as the pit heats it. It is normal and it ends on its own. Wrapping shortens it.'],
    probing: ['Target and probe-tender', 'The target is a guide, not the finish line. Once the meat reaches the start-probing temperature, push a probe into the thickest part. When it slides in like soft butter, it is done. For brisket and pork butt that is usually near 203°.'],
    pullBy: ['Pull by and the rest', 'Pull by is your eating time minus the planned rest. Finishing early is fine. Wrapped in a warm cooler, a big cut holds for hours. Keep it above 140°, the food-safe line.'],
    eatTime: ['Eating time', 'The whole cook is planned backward from this. Smoke Book works out when each piece has to come off so it can rest, and tells you if you are early or running late.'],
    wrapped: ['Wrapped', 'Logs the time and the meat temperature when you wrapped. Wrapping gets through the stall faster but softens the bark. A foil boat under the meat protects the bottom and leaves the bark on top alone.'],
    pulled: ['Pulled', 'Logs the moment the meat came off, with its temperature. The finish estimate stops there, and the cook summary can show how long it really rested before you ate.'],
    graph: ['Reading the graph', 'Numbered pins are your notes. The dashed line is the finish temperature, and the stepped line is the smoker setting. The left slider zooms the temperature. The right slider sets how much time shows.'],
    notes: ['Notes', 'Write down what you did: opened the lid, spritzed, added pellets. Each note lands on the graph at its time, so later you can see what that change did to the cook.'],
    noteAbout: ['What a note is about', 'A note about one piece shows on that piece\'s graph. A grill note shows on the grill graph. A whole-cook note shows on every graph. The time decides where it lands.'],
    alarmSwitch: ['Turning alarms off', 'This turns every alarm off, for a set time or until you turn them back on. Alarms are still written in the log, but nothing rings here and no phone alert goes out.'],
    questions: ['What happened here?', 'Smoke Book saw a sudden change, like a lid opening or a spike, with no note near it. Your answer becomes a note at that moment. Skipping one is fine.'],
    cookLog: ['Cook log', 'Everything in time order: notes, alarms, setting changes and events. The cook summary and the AI review are written from this record.'],
    tiles: ['Home tiles', 'Each tile is one thing: the grill, a piece, a probe, an action. Press and hold a tile to move it, resize it or remove it. The layout is saved for every phone that opens this Smoke Book.'],
    addThermo: ['Adding a thermometer', 'The smoker\'s own probes are always here. Add Signals or another thermometer when you want more spots. It stays in this cook until the cook ends, and its earlier readings show too, because they are always saved.'],
    smokersPage: ['Your smokers', 'Everything about each smoker that lasts beyond one cook: how it really runs at each setting, its probes and calibration, pellets, upkeep, the build and its history.'],
    smokerThermo: ['The smoker\'s thermometer', 'The thermometer that reads this smoker\'s pit and runs the dashboard. PiFire on a PiFire grill, Signals on one without. Other thermometers can still be added to any cook.'],
    crossCheck: ['Signals cross-check', 'A trusted Signals probe beside a PiFire probe, for the first few cooks. Only steady stretches count: no lid opens, nothing in the first 20 minutes after a change. Once three cooks agree within 5°, the offset can be applied.'],
    cardBackup: ['Card backup', 'The Pi sends PiFire\'s settings and pellet list here when they change, and once a day. If the memory card dies: flash the card image you saved, then run the restore command on the Pi. It puts these settings back.'],
    upkeep: ['Upkeep', 'Counted in hours the smoker cooked since the job was last done. The hours are a starting point you can change. Tap Done when you do it.'],
    // ---- settings ----
    setPit: ['Pit alarms', 'A pellet grill swings 30° or more on its own, and the meat follows the average. So this alarm waits before it rings. The "right away" limits are for a fire that is out or running away.'],
    control: ['Target temperature', 'Turn the dial, tap minus or plus, or pick 180, 225 or 250. Nothing reaches the fire until you press Set or Start. With PiFire the change gets to the grill in about 15 seconds and goes in the cook log.'],
    cookMode: ['Temperature or Smoke', 'Temperature holds the pit at the target you set. Use it for 180 and 225. Smoke has no target: the auger runs 15 seconds on and about a minute off, like the Smoke spot on the old dial, for a low smoky fire. Good for early smoke, jerky or cheese.'],
    smokePlus: ['Smoke Plus', 'Pulses the fan 5 seconds on and 5 off so the fire smolders and makes more smoke. It only works while the pit is between 160 and 220, in Smoke or once the target is reached. So it helps at 180 and does nothing at 225. PiFire holds those limits.'],
    piOff: ['Turn off the Pi', 'Only while the grill is off. Same as Power Menu > Shutdown on the knob. It sends a last card backup, then the Pi powers down so the memory card is not in the middle of a write when you flip the switch. Flip the switch off and on to start it again.'],
    relight: ['Relight and Shut down', 'Relight runs the lighting cycle again when the fire has gone out. Shut down stops feeding pellets and keeps the fan on for a few minutes to burn off what is in the firepot, then turns everything off. Use Shut down every time.'],
    prime: ['Prime', 'Feeds a small amount of pellets into the firepot while the grill is off. Use it after the auger tube was emptied or the hopper ran dry, so the next start has pellets to light.'],
    panelGraph: ['The last hour', 'The orange line is the pit. The dashed blue line is the target. A pellet fire feeds in bursts, so small waves around the target are normal. A line that keeps falling means the fire is dying or the pellets ran out.'],
    panelProbes: ['Meat probes', 'The probes plugged into the smoker. Assign tells Smoke Book what food a probe is in, so it gets a target and a finish estimate. Unassigned probes still show their temperature.'],
    hopper: ['Pellet hopper', 'How full the hopper is and how many pounds are left. Burn rate is measured from the auger over the last hour. Refill by is the safe time to top it up, before the earliest it could run empty.'],
    probeCal: ['Probes and calibration', 'Each meat probe is checked in ice water and boiling water, and the correction is saved for that jack. The grill probe cannot go in water, so it is checked against Signals below.'],
    thisSmoker: ['This smoker', 'Cooks and hours on this smoker. New cooks go on the one marked as in use. Removing a smoker keeps its past cooks.'],
    buildNotes: ['Hardware and build', 'Your own notes on how it is built: grill model, controller board, wiring pins, parts and where they came from. Claude reads these when helping with the smoker.'],
    smokerHistory: ['History', 'Everything done to this smoker in time order: cooks, upkeep jobs, calibrations and anything you add yourself, like a new part fitted.'],
    pellets: ['Pellets and run out', 'The grill counts pellets by how long the auger runs, so there is nothing to weigh day to day. Tap Filled it or type the cups you added. The run out time uses past cooks, the set temperature and the outside cold and wind.'],
    fireOut: ['Fire going out', 'A pit that drops 30° or more in 10 minutes and keeps falling usually means the fire is dying or the pellets ran out. This warns you before the low alarm would.'],
    signal: ['Signal, battery and Wi-Fi', 'If the thermometer stops reporting, no temperature alarm can ring. These warn you when the signal, the battery or the Wi-Fi is the real problem.'],
    setPhone: ['Phone alerts', 'Pushover can ring through silent mode and Sleep focus, and it repeats until you answer. ntfy is a free backup that may not ring through silent. Send a test before an overnight cook.'],
    setProbe: ['Probe limits', '"Alarm right away" is for emergencies. On a meat probe, the "above" number is your reminder to start probing. The finish temperature only feeds the estimate. It does not ring.'],
    setMeat: ['Cut profiles', 'Starting numbers for each cut: target, when to start probing, how long the stall usually runs and how long to rest. They fill in a new piece and shape its finish estimate.'],
    // ---- past cooks ----
    pastCooks: ['Past cooks', 'Every cook saves itself as it goes. Open one to see it the way it was that day: the graph, your notes, the numbers and your review.'],
    pastCook: ['A past cook', 'Overview is the cook at a glance. Replay shows the screen exactly as it was at any moment. Recipe lists the steps the cook followed, so you can repeat it.'],
    timeline: ['Timeline', 'Drag to any moment and the page shows what you saw then. The dots are notes, setting changes, wraps and pulls. A note you add now lands at the moment showing.'],
    review: ['My review', 'Rate it and write one thing to change. "Next time" shows up when you cook this again, so the lesson is in front of you when it counts.'],
    aiReview: ['AI review', 'Your AI chat can read the whole cook: every reading, note and setting change. It writes what went well, what went wrong and what to change. Copy the line here into your chat to get one.'],
    // ---- cookbook ----
    cookbook: ['Cookbook', 'A cook is what happened. A recipe is how to do it again. Build one from a finished cook and the steps, temperatures and times fill in from what you really did.'],
    steps: ['Steps', '"Cook at" is the real temperature at the grate, not a dial number. "Meat" is the inside temperature that tells you to move on. "From the cook" is what really happened at that step.'],
    seasoning: ['Seasoning', 'Brine: salt ahead of time, for flavor all the way through. Binder: a thin coat, like mustard, so the rub sticks. Injection: moisture inside a thick cut. Spritz: keeps the surface from drying, but every lid opening adds time.'],
    versions: ['Versions', 'Saving a change makes a new version, with a line on what changed and why. Old versions stay. Each cook remembers which version it followed.'],
    visibility: ['Who can see it', '"Only you" keeps it private. "Shared with friends" sends it to connected friends the next time they press Refresh. "Public" puts it on your public page for anyone with the address.'],
    publicPage: ['Your public page', 'Only what you mark Public shows there. Visitors never see a cook in progress, your thermometers, your notes or your dial settings.'],
    // ---- friends ----
    friends: ['Friends', 'Each person runs their own Smoke Book. Nothing updates by itself. New posts, smoke rings and comments come in when you press Refresh. A smoke ring is how you tell a friend the cook looks good.'],
    shareCook: ['Sharing a cook', 'Private is only you. Friends see it after their next Refresh. Public also puts it on your public page. A shared cook never includes your thermometers, keys or dial settings.'],
    shareLinks: ['Three ways to share', 'Friends see everything after their next Refresh. A public link works for anyone, with notes and the AI review off unless you switch them on. A private link needs its six digit PIN, so no account is needed.'],
    leaderboard: ['Leaderboard', 'Counted from each person\'s own cook log. Nothing is typed in. A friend\'s numbers are as of the last time you pressed Refresh.'],
    invite: ['Inviting a friend', 'This makes a code that works once, for 7 days. Send it to them. They paste it under "Have a code?" on their own Smoke Book, and then you each see what the other shares.'],
    // ---- thermometers ----
    thermometers: ['Thermometers', 'Any thermometer listed here can feed the dashboard, the pieces and the alarms. One is the smoker\'s main thermometer. Its pit probe drives the pit alarms.'],
    addTherm: ['Adding a thermometer', 'ThermoWorks connects with a key you paste into Cloudflare. Brands with their own cloud sign in once here, and the password is not kept. Anything else can send readings to a private address. Treat that address like a password.']
  };
  let mem = null; // the choice, when this browser will not keep it
  const off = () => { if (mem != null) return mem; try { return localStorage.getItem('sb_info') === 'off'; } catch (e) { return false; } };
  const mark = () => document.documentElement.classList.toggle('sb-noinfo', off());
  // The button. An unknown key draws nothing, so a typo never breaks a page.
  window.smokeInfo = key => INFO[key] ? `<button type="button" class="sbi" data-info="${key}" aria-label="About: ${INFO[key][0].replace(/"/g, '&quot;')}" aria-expanded="false">i</button>` : '';
  window.smokeInfo.all = INFO;
  window.smokeInfo.hidden = off;
  window.smokeInfo.show = on => { mem = !on; try { localStorage.setItem('sb_info', on ? 'on' : 'off'); } catch (e) {} mark(); close(); };
  const css = document.createElement('style');
  // !important throughout: the dashboard styles every button by id, and an "i" must look the same on every page.
  css.textContent = `.sbi{all:unset;box-sizing:border-box!important;display:inline-grid!important;place-items:center;flex:none!important;width:18px!important;height:18px!important;min-width:0!important;min-height:0!important;margin:0 0 0 7px!important;padding:0!important;border:1.5px solid currentColor!important;border-radius:50%!important;background:transparent!important;box-shadow:none!important;transform:none!important;font:italic 700 12px/1 Georgia,'Times New Roman',serif!important;letter-spacing:0!important;text-transform:none!important;color:inherit!important;opacity:.5;cursor:pointer;vertical-align:middle;align-self:center;position:relative;-webkit-tap-highlight-color:transparent;transition:opacity .15s}
.sbi::after{content:"";position:absolute;inset:-12px}
.sbi:hover,.sbi:focus-visible,.sbi[aria-expanded="true"]{opacity:1}
.sbi:focus-visible{outline:2px solid #C9A13B;outline-offset:3px}
.sbi[aria-expanded="true"]{background:#C9A13B!important;border-color:#C9A13B!important;color:#1B1E16!important}
.sb-noinfo .sbi{display:none!important}
.sbi-pop{position:fixed;z-index:2147483647;box-sizing:border-box;width:min(300px,calc(100vw - 24px));margin:0;padding:12px 14px 13px;background:#2B3123;color:#ECE6D6;border:1px solid #5C634F;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.45);font:400 15px/1.45 Barlow,system-ui,sans-serif;text-align:left;text-transform:none;letter-spacing:0;white-space:normal;cursor:default}
.sbi-pop b{display:block;margin:0 0 4px;font:700 15px/1.3 Barlow,system-ui,sans-serif;color:#FFE8BA}
.sbi-pop span{display:block}
@media (prefers-reduced-motion:no-preference){.sbi-pop{animation:sbi-in .12s ease-out}@keyframes sbi-in{from{opacity:0;transform:translateY(4px)}}}`;
  (document.head || document.documentElement).appendChild(css);
  mark();
  let pop = null, openKey = null, openedAt = 0;
  function close() {
    if (!pop) return;
    pop.remove(); pop = null; openKey = null;
    document.querySelectorAll('.sbi[aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  }
  function open(btn) {
    const key = btn.dataset.info, it = INFO[key]; close(); if (!it) return;
    pop = document.createElement('div'); pop.className = 'sbi-pop'; pop.setAttribute('role', 'tooltip'); pop.id = 'sbi-pop';
    const b = document.createElement('b'), s = document.createElement('span'); b.textContent = it[0]; s.textContent = it[1]; pop.append(b, s);
    // Inside a dialog the bubble has to live in the dialog, or it would sit behind it.
    (btn.closest('dialog') || document.body).appendChild(pop);
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const left = Math.max(12, Math.min(vw - w - 12, r.left + r.width / 2 - w / 2));
    const top = r.bottom + 10 + h <= vh - 8 ? r.bottom + 10 : Math.max(8, r.top - 10 - h);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
    btn.setAttribute('aria-expanded', 'true'); btn.setAttribute('aria-describedby', 'sbi-pop'); openKey = key; openedAt = Date.now();
  }
  // One listener for every page, ahead of the page's own. A tap on an "i" never reaches the card, row or fold it sits in.
  window.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('.sbi');
    if (btn) { e.preventDefault(); e.stopPropagation(); if (openKey === btn.dataset.info && btn.getAttribute('aria-expanded') === 'true') close(); else open(btn); return; }
    if (pop) { const inside = pop.contains(e.target); close(); if (inside) { e.preventDefault(); e.stopPropagation(); } }
  }, true);
  for (const ev of ['pointerdown', 'mousedown', 'touchstart']) window.addEventListener(ev, e => { if (e.target.closest && e.target.closest('.sbi,.sbi-pop')) e.stopPropagation(); }, true);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && pop) { close(); return; }
    // Enter and Space on an "i" open it, even inside a card or a fold that listens for the same keys.
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('.sbi')) e.stopPropagation();
  }, true);
  // Scrolling the page away closes the bubble. The first moment is ignored: a tap can nudge the page as the bubble opens.
  window.addEventListener('scroll', e => { if (pop && Date.now() - openedAt > 400 && !(e.target instanceof Node && pop.contains(e.target))) close(); }, true);
  window.addEventListener('resize', close);
})();
