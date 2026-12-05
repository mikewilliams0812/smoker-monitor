# Changelog

## 9.30 — Smoke Book look on the grill's own screen

- **New: `pi/screen/`.** PiFire's 2 inch screen (ST7789, 320x240, knob) now looks like the site: same colors, Barlow and League Spartan, the logo, tiles. Dashboard: mode, fan/auger/igniter dots and pellets on top; a grill tile with a ring, words ("On target", "Too cool", "Lighting · 3:11") and the set temperature; two probe tiles with target and a bar; a banner for low pellets or a paused recipe. Why (owner, 2026-12-04): "customize the look so it matches our Smoke Book website colors and branding and the menus".
- **Knob menus are a list** (5 rows, the chosen one in cream) instead of PiFire's one big icon per screen. Owner's call, 2026-12-04. Set-temp screen: a ring and the number, no quick-pick temperature buttons (owner said no).
- **Add-on, not a fork.** One file, `smokebook_240x320e.py`, subclasses PiFire's `st7789_240x320e` and changes only the drawing. What every menu item does is still PiFire's code. Any drawing error falls back to PiFire's stock look for that screen, so the screen never goes blank because of this. PiFire's updater keeps untracked files.
- **`pi/screen/install-screen.sh`** (on / off / status): copies the file and fonts into PiFire, switches `modules.display` in `settings.json` (keeping a `.before-screen` copy), restarts only PiFire's `control`. Refuses while a fire is on.
- **`pi/screen/render_test.py`**: drives the real PiFire menu code with fake knob turns and saves every screen as PNG (needs a PiFire v1.10.10 folder). Checks the menu still writes Hold 235 after turning up twice.
- **Bigger text** after the first look on the real screen (owner: "Text is small"): nothing under 16 px, status 21 px, menu rows 22 px, muted text brighter than the site's, letter-spaced small labels dropped, P1/P2 not printed twice, header shows only outputs that are on.
- Fonts are SIL Open Font License (Google Fonts). Nothing secret in these files.

## 9.28 — Card backup for the PiFire Pi

- **The link backs up PiFire's settings to Smoke Book.** Every 10 minutes it looks at `settings.json` and `pelletdb.json` (plus `config.txt`, the watchdog drop-in and the venv's package list). Changed: sent, at most every 30 minutes. Unchanged: sent once a day, which only marks it checked. Why (owner, 2026-12-03): he turns the grill off at its power switch and accepts that the card may corrupt now and then; he wants to swap in a new card fast.
- **Smokers > Upkeep > Card backup** lists the last 10 with Download, and the restore command with Copy.
- **`pi/restore-settings.sh`**: for a card flashed from the saved image. Uses the address already on the Pi, pulls the newest backup, keeps the old files as `.before-restore`, restarts PiFire. Why only two files: the image already holds PiFire, the drivers, the link and the address.
- **The whole-card image** stays on the owner's computer and cloud drive (steps in `pi/README.md`). Why: a few GB, too big for the free Cloudflare plan.
- **`pi/pifire-setup/`**: the scripts and steps used to set up the first Pi (from-scratch fallback). They were only in the project folder.
- Backups never leave the owner's pages: not in `/api/state`, public routes or the bridge, and `query_db` can't read `pi_backups` (PiFire's settings can hold notification keys).
- **Turn off the Pi** on the smoker panel (grill off only), with one "are you sure". New action `pi_off` = PiFire's `/api/cmd/shutdown`, the same as the knob's Power Menu > Shutdown; the link sends a last backup first and refuses while a fire is on. Why (owner): "put it in the app too... be able to shut it down", so the card is quiet before he flips the switch.
- Tests: `pi/e2e.test.mjs` covers the backup and `pi_off`; `grillcontrol.test.mjs` checks `pi_off` needs the yes. `restore-settings.sh` is not yet run on a real Pi.

## 9.27 — The smoker panel from the owner's drawing, "How it runs" retired, pellets by the cup

- **Panel redrawn** from the owner's mockup (2026-12-03): pit temperature large, a real last-hour graph with degrees and minutes and the target as a dashed line, a dial for the target (drag it or use the arrow keys; − and + and 180/225/250 beside it), one row for cook mode (Temperature or Smoke), Smoke Plus as a switch, Relight and Shut down, then meat probes as a table with Assign, and the hopper as a bar. Why: "use this to redesign the dashboard"; it reads like the front of a smoker. The dial only moves the target; Set or Start sends it, so a slip never changes the fire.
- **"How it runs" tab removed.** Why: it was built when the dial was a guess. With a controller the grill holds what it is set to. What is left is one small card on Probes, "How steady the pit holds": plus or minus and hot or cool at each setting, measured from that smoker's own cooks, never built in, because other people connect other grills. Claude measures it again with `update_smoker` relearn after looking at a test burn or cook.
- **Dashboard heat-setting fold hidden when the smoker has a controller.** Why: same reason, and the setting already lives on the panel. It stays for a smoker with no controller.
- **Pellets by the cup.** "Filled it to the top" and "Add cups" on the Pellets tab; `log_pellet_fill` and `/api/pellets/fill` take `cups` (a level cup is about a third of a pound). Grams per second is off the page. Why: weighing is not something anyone keeps doing; the auger already counts what is fed.
- Smokers header is one line (title, smokers, Look), and the page is wide enough for the panel.
- **Info bubbles on the panel and the Smokers tabs** (owner: "put those notes as info bubbles... throughout the whole site"): Cook mode, Smoke Plus, Relight and Shut down, Prime, the last-hour graph, meat probes, the hopper, probes and calibration, this smoker, hardware and build, history. Smoke and Smoke Plus are worded from PiFire's own code: Smoke is the auger on 15 s and off 45 s plus 10 s per P-mode with no target; Smoke Plus cycles the fan 5 s on, 5 s off only between 160 and 220° (PiFire's defaults), so it does nothing at 225. Relight and Shut down stay together when the bar wraps.

## 9.26 — One place for each thing: the smoker panel, tabs, one row of probes
Why: the owner checked the 9.25 preview and asked for usability first: "I don't want more stuff... Try to get rid of any redundant information. I don't want things to be on multiple pages... think the Traeger website."
- **New: the smoker panel** (`cloud/src/grillpanel.js`). The front of the smoker: grill temperature with the last hour, set temperature with − / + and 180 / 225 / 250, start, Smoke, relight, shut down, the probes, the hopper and pellet brand. It is the same panel on the Smokers page (first tab), in the dashboard's **Control** pop-up and at the top of the phone's smoker page. Questions ("Start the grill?") are asked inside the panel, not in browser pop-ups.
- **Removed, because the panel does it:** the dashboard's Smoker control fold, the Smokers section on the Settings page, the phone's Smoker control tile and sheet, and the phone's heat-setting box. The "Change" button on the heat-setting fold opens the panel.
- **Smokers page is tabs, not one long page:** Panel, How it runs, Probes, Pellets, Upkeep, Build & history. The summary card on top is gone (it repeated the panel). "Type in a setting" moved here from Settings. The drift and pellet charts are redrawn with labelled points and bars.
- **Dashboard: one row of probe cards, one graph.** The thermometer tabs are gone. Every probe in the cook (PiFire's and any added Signals) is a card; click one to graph it, or **All probes** to graph them together. The smoker strip no longer repeats the pit.
- **Tap a probe, pick its piece.** Each meat card has an "In" dropdown (a piece, a new piece, or nothing). `POST /api/pieces/probe`. Same on the phone's probe page.
- **Phone:** the grill tile carries the smoker's name and opens its page: panel on top, then the pit graph. Why: the owner couldn't find the smoker on the phone.
- **Small motion only:** the fire light pulses while the grill runs, a tab's content fades in when opened, the hopper level slides. Nothing plays on the timed refresh, and all of it is off with "reduce motion".
- Reads: the Smokers page's Panel tab reads `/api/state?since=` every 30 seconds while it is on screen, and not while hidden.
- Tests: `smokerfirst.test.mjs` covers `/api/pieces/probe` and that all three pages carry the panel. **Not yet tried on the real grill.**
- Last layout details: the spot (Flat, Point) sits inside the piece dropdown, a card from an added thermometer shows a short tag so its name is not cut off, the pit's Last hour box no longer repeats the Now number already on the card, and on a phone the panel stacks Grill over Set so the buttons fit on one line. Why: these were the leftover bits that read as clutter or repeated a number.

## 9.25 — Smoker first: the smoker runs the dashboard, a Smokers page, and Signals as an add-in
- **The smoker's own thermometer is the main one.** Each smoker names its thermometer (Smokers page, or `update_smoker action thermometer`). `primaryDevice` and `pitProbe` follow it. Why: with PiFire on the grill, most cooks are the grill probe plus PiFire's two meat probes, and the owner wants the dashboard built around that.
- **Other thermometers join a cook only when added** ("+ Add a thermometer" under the smoker strip, the phone Devices page, or `cook_thermometers`). They last for that cook; "Cook again" brings them back (`cooks.extra_devices`). Why (owner): "I don't want this to get chaotic... simplify it and be able to add Signals back in when I want." Nothing is lost: tabs, pieces on any thermometer, estimates, alarms and the oven move all work as before once added. A thermometer a piece uses always shows.
- **New: Smokers page** (`/smokers`). Per smoker: pit now, how it runs at each setting with a drift chart across cooks, probes with ice/boil calibration and cross-checks, pellets (PiFire), upkeep counters by burn hours (firepot, grease, RTD, deep clean), hardware notes, and a history log. Why: the owner wanted one place for everything about the smoker, nicer than PiFire's own pages, which he never opens.
- **New: cross-check** (`cloud/src/crosscheck.js`, tool `cross_check`). A Signals probe beside the PiFire grill probe (and one beside a PiFire meat probe) for the first cooks. Smoke Book compares them only in steady stretches and, once 3 cooks agree within 5°, offers to apply the offset. Why: ice and boil can't reach the grill probe in the barrel.
- **The grill probe offset now steers the fire.** With a grill-probe calibration, Smoke Book sends PiFire the number that makes the real pit land on the setting asked for, and says so in the cook note. Before, the correction was display only. A knob change at the grill can't be adjusted.
- **PiFire Startup starts the cook** when the active smoker's thermometer is that PiFire. Signals-only cooks keep the 10-minutes-over-150° rule.
- **Phone:** new tiles Smokers and Cross-check; Devices page has Add to / Take out of this cook.
- **Claude:** tools `cook_thermometers`, `cross_check`, `get_smoker_page`; `update_smoker` gains thermometer, notes, log, maintained, maint_every; `get_status.thermometers[].in_cook`; `calibration_check.cross_check`.
- **Cost:** `reads.sim` total 449,757 rows read a day (was 449,374). The smoker row is memoized for 2 seconds per worker.
- A Signals beside a PiFire smoker is labelled "Signals", not "Oven" ("Oven" stays for a second Signals beside a Signals smoker). The cross-check says "Matches within 1°" instead of offering a near-zero offset.
- Tests: `node cloud/smokerfirst.test.mjs` (new). `devices`, `sources` and `reads` tests now add the extra thermometers first. **Not yet tried on the real grill.**

## 9.24 — Pellets: pounds per cook, cost, and when the hopper runs out
- **New: pellet tracking** (`cloud/src/pellets.js`). Why: the owner wants to know, on overnight cooks, when to set an alarm to get up and refill, learned from his own cooks by set temperature, outside temperature and wind. Also pounds and cost per cook.
- **Pounds come from the auger.** The PiFire link now counts the seconds the auger motor is on (`AugerClock` in `pi/smokebook_pifire.py`, about once a second at slightly random times so it can't fall in step with PiFire's auger cycle) and sends a running total (`grill.auger_s`, `auger_boot`, and PiFire's own `auger_gps`). Seconds x grams per second = pounds. Why not the level sensor: it reads one spot on a lumpy pile. The sensor is used for pounds left and to spot refills (a jump of 15 points).
- **Grams per second needs one weigh test** (prime into a bowl, weigh it, `pellet_settings prime_test`). Until then PiFire's own setting (default 0.3 g/s) is used and everything says "not weighed yet".
- **Weather:** Open-Meteo (free, no key) every 30 minutes while a cook or the grill is on, for the owner's location (`pellet_settings location`, a US ZIP looked up once on zippopotam.us, or lat,lon). Stored in the database only. The hourly forecast lets an overnight prediction see the night getting colder.
- **The burn model** (lb/hr from set minus outside temperature, and wind) is fit at the end of every cook from steady half-hours, pulled toward a starting guess so the first cooks don't swing it. Lighting and lid-open half-hours are kept out. Today's real burn rate corrects it live.
- **Run-out prediction and refill alarm.** "Hopper empty about 3:40 AM (3:10 to 4:20). Refill by 2:40." On the phone Pellets tile, the phone grill page and the desktop Smoker control line. A Pushover emergency alarm rings once, 60 minutes (`alarm_lead_min`) before the early end of the window. Respects the alarm switch and silence.
- **Per cook:** pounds, startup pounds, cost (bag price / bag size), brand, weather, lid opens, refills. Signals-only cooks get an estimate from the model (marked `estimate`) and teach it nothing.
- **Without a level sensor**, "pounds left" comes from the last fill (`log_pellet_fill`, or `POST /api/pellets/fill`) minus what burned since.
- **The calibration check** (`calibration_check`): Claude runs it after each cook summary. It reports the model's misses by cook, auger vs sensor (if they disagree the same way every cook, grams per second or the level map is off), brands, wind, startup burn, the smoker's dial offsets, and a to-do list of missing tests and settings. Nothing changes without the cook's okay.
- **Connector tools:** `get_pellets`, `plan_pellets` (overnight plan: pounds, refill times to set alarms for, cost), `log_pellet_fill`, `pellet_settings`, `calibration_check`, `get_pellet_history`.
- **Tables:** `pellet_log` (every 5 min and on mode changes), `pellet_fills`, `weather`, `cook_pellets`. One `kv` row `pellets` (settings, live counters, model) and `weatherNow`.
- **Cost of running it:** one extra `kv` write per link report and a `pellet_log` row every 5 minutes. Page refresh adds about two small `kv` reads. `reads.sim` total moved from 447,934 to 449,374 rows read a day.
- **New: probe calibration** (`cloud/src/probecal.js`, tool `calibrate_probe`). Ice water for the low point, boiling water for the high point, for probes that send their own readings (PiFire's). Why: the owner wants the usual ice/boil check, and PiFire has no per-probe offset except its tuner page, which he never opens. Readings are corrected as they arrive, before they are saved, graphed or alarmed on; the raw reading is kept beside it (`pushDevices[id].raw`). The true boiling point comes from the local air pressure (Open-Meteo `surface_pressure`), about 211° at 600 ft, else 212°. One point = offset, two = a line. The grill probe can be corrected for display, but PiFire still runs the fire on its own reading. The calibration check lists uncalibrated meat probes.
- Tests: `node cloud/pellets.test.mjs` (new, pellets and probe calibration), `node pi/e2e.test.mjs` (auger clock end to end). **Not yet tried on the real grill.**

## 9.23 — Smoker control: run a PiFire grill from Smoke Book and Claude
- **New: Smoker control.** With PiFire on the grill and the new link on its Pi (`pi/`), the grill can be started, set to a temperature, put in Smoke, relit, primed and shut down from the dashboard (a "Smoker control" fold under the heat setting), from the phone (its own tile and sheet) and by Claude (`get_grill`, `set_grill_temp`, `grill_command`, `start_grill`). Why: the owner is fitting PiFire to his Traeger and never wants to open PiFire's own pages.
- **How it travels.** PiFire has no password, so the site never calls the grill. The link on the Pi calls out: readings once a minute, "anything for me?" every 15 seconds. A change waits in one `kv` row, rides back on the next call, is done on PiFire, read back, and reported.
- **The owner's rules, as built:**
  - Claude changes fire settings on its own judgment. No confirmation. Every change that lands is a cook note with who and why.
  - A remote start needs one yes (`confirmed`). The pages ask it themselves.
  - Pi offline: the grill holds its last setting. A change not picked up in 5 minutes is dropped, so nothing lands late. The pages keep showing the last known setting, marked as not reachable.
  - PiFire's own 550° Error stays the hard stop. Smoke Book rings the phone (emergency) when PiFire reports Error, when the grill probe reads at or over PiFire's max and PiFire has not stopped, and when PiFire stops answering with a fire on. These ring even with alarms switched off.
  - No other limits. A temperature must be a number (100 to 600°F); that is all.
- **The grill's own screen and buttons still work.** What is done there shows in Smoke Book within seconds and is noted "at the grill".
- **What the link refuses** (so an ask never turns into a different action): a set temperature on a grill that is off, and cutting ignition short (a temperature asked for during startup is applied when startup finishes).
- **Tested with no grill:** `pi/mock_pifire.py` is a pretend PiFire with the real API's shapes and behavior (from PiFire v1.10.10 source). `node pi/e2e.test.mjs` runs the real link between it and the real worker. `node cloud/grillcontrol.test.mjs` covers the site side. **Not yet tried on a real grill.**
- **One bridge, not two.** This replaces the control path in draft PR 24. A helper that can only change the set temperature (`grill.can_set`, the Green Mountain script in that draft) still works unchanged: it gets `command` and answers `command_result`.
- **Cheap.** About 5,000 row writes and 15,000 row reads a day with the link running. One extra small read per page refresh, only when a controller is linked.
- Docs: `pi/README.md`, "Smoker control" in ARCHITECTURE.md, PiFire in THERMOMETERS.md, setup guide.

## 9.21 — Phone alarms that wake you up
- **Every Pushover alarm is now an emergency alarm**, meat-probe alarms included: it repeats every 30 seconds until you tap Acknowledge (was every 60 seconds for pit alarms; meat alarms rang once). Why: during setup the owner found a one-time alert "would not wake me up".
- **Test alarm sends the same emergency alarm** (stops repeating after 5 minutes), so the test proves what a real alarm will sound like. Why: the old test was a single high-priority push and played quietly.
- **Choose the alarm sound with `PUSHOVER_SOUND`** (plain-text Cloudflare variable). Set it to a loud custom sound uploaded at pushover.net/sounds. Default is Pushover's long `persistent` sound. Why: Pushover's built-in Siren was too quiet on iPhone; a named sound keeps working even if the app's defaults change.
- **`sounds/smoke_alarm.mp3`**: a 28-second loud beeping alarm (made from scratch, free to use) to upload to Pushover.
- **Setup guide B4 rewritten** with everything learned on the owner's phone: verify the e-mail first, both Critical Alerts switches, the confusing Critical Alerts volume scale, the custom sound and defaults, and how to test (app closed, phone locked, no AirPlay). Why: the owner is sending the guide to family.

## 9.20 — Share button, a public switch for notes, and private links with a PIN
- **Share page** (`/feed#share-cook-12`, `/feed#share-recipe-3`). One place to share a cook or a recipe three ways: with friends, with a public link, or with a private link and a PIN. Reached from a Share button on the Post page, your own posts in the feed, a recipe in the Cookbook and the top of a past cook (desktop and phone). Why: the owner asked for "a share button" and "a quick link to public, to a friends link, or someone with a pin number", so a person needs no Smoke Book of their own.
- **Public copy of a cook: notes and the AI review are off by default, with a switch.** "Include my notes and the AI review" on the Share page (new `cook_shares.detail` column). On, the public simple page and the public full view show the timed notes, the cook's notes, the AI review and the summary. The log, alarm limits, seasoning and thermometer names still stay home. Why: asked for.
- **Private link with a PIN** (new `share_links` table). A random link (`/public#s-<token>`) plus a six digit PIN, one link per cook or recipe. The visitor types the PIN once and the device remembers it. They see what a friend sees, for that one thing only, including the full Past Cook view (`/?cook=s-<token>`). Five wrong PINs start a 15 minute wait. "Turn this link off" deletes it. The Share page shows how many times it was opened. `POST /api/public/share`.
- The PIN is kept readable (not hashed) so the owner can read it out again later. It guards one cook or recipe, not the app; the app's own PIN is separate and unchanged.
- **Share buttons on the public page** use the phone's share sheet, or copy the link.
- Tests added to `cloud/bridge.test.mjs`.

## 9.19 — Past cook: build a recipe, write down the seasoning, full lines after a probe swap
- **"Build a recipe" and "Update a recipe" work** in the Recipe section of a past cook, desktop and phone. Build drafts a recipe from the cook and opens it in the cookbook. Update lists your recipes, ties the cook to the one you pick and opens it for editing. Why: the buttons were placeholders waiting for the cookbook.
- **Seasoning card on a past cook's Overview**: each piece with what was written down (rub, binder, brine, injection, spritz, sauce, when), and Add or Edit. Why: the owner asked for "a place to say how we seasoned it", and it is often remembered after the cook.
- **A piece whose probe was swapped mid-cook keeps its whole line.** The graph and replay only followed the newest probe, so the line began at the swap (seen on the Thanksgiving cook: Round and Brisket started late). The old probe now counts until the new one starts reading, and stops counting once another piece is using that channel. Why: the line was missing hours of the cook.
- **Notes on the Overview graph.** Every note, setting change, wrap and pull is a numbered flag on the graph with a line down to its moment, and the list under the graph (now open) uses the same numbers. Point at a flag to read it; click to open that moment in Replay. On the phone the notes now show on the Overview graph without "Show all notes". Why: the owner wanted the notes on the graph itself, not only as dots that open Replay.
- A shared cook shows the seasoning the owner shared and none of the buttons.
- Tests added to `cloud/replay.test.mjs`.

## 9.18 — Info bubbles
- **A small "i" beside the things worth explaining.** Tap or click it and a short bubble says how the feature works and why it matters for the cook: the stall, going by the cooler probe, probe-tender near 203°, pull by and holding above 140°, why pit alarms wait, runs hot or cool, the done window, wrapping, and more. Tap anywhere to close it. Why: asked for, "add info bubbles to everything that would be helpful to understand how the app works or how this matters to cooking".
- **Where they are.** Dashboard (tools row, pit and meat panels, piece card, heat setting, graph, cook log), the piece, pieces, questions and cut profile boxes, Settings, a past cook (menu bar, timeline, My review, AI review), the cookbook (list, public page, who can see it, steps, seasoning, versions), Friends (feed, sharing a cook, leaderboard, invites), Thermometers, Past cooks, the cook log, and the phone (piece page, grill page, devices, past cooks and every sheet). Home tiles and probe cards have none, so the main screens stay clean.
- **One list of words.** All 45 bubbles live in `cloud/src/info.js`. A page draws one with `smokeInfo('key')` (`ii('key')` on the dashboard and the phone). The build pastes the file into every page. Why: one place to fix a sentence, and the same words on the desktop and the phone.
- **They can be hidden.** Settings > Look > Info bubbles on the desktop, and Settings > Info bubbles on the phone. The choice is kept on the device (`localStorage sb_info`). Why: once the cook knows them, they should be able to go away.
- **A tap on an "i" never reaches what it sits in.** It does not select a probe card, open a fold, tick a box or close a sheet. Why: several sit inside things that are themselves buttons.
- Nothing on the server changed: no new routes, no database reads. `worker.js` is about 120 KB larger because the list is pasted into eight pages.
- New test: `node cloud/info.test.mjs`.
## 9.17 — A shared cook opens in the full Past Cook view
- **A friend's cook, or a public one, opens in the same view as your own past cooks**: Overview, Replay and Recipe, with the graph you can scrub, the key numbers, the notes, the owner's review and the AI review. Desktop `/?cook=f<friend>-<uid>` or `/?cook=p-<uid>`, phone `/phone?cook=…`. Why: the owner wanted friends to see "the real data, the AI analysis, all the detail and notes", in the design he already likes, not a cut-down page.
- **Simple and full.** In the app (Friends) a finished cook opens full by default; "Simple view" at the top goes to the short summary and this device remembers the choice until "See the full cook" is tapped. On the public page a visitor lands on the short summary first, with a "See the full cook" button. Why: the owner wanted full as his default, and worried a visitor would be overwhelmed.
- **Look, don't touch.** A shared cook has no note bar, no Save, no ask-the-AI line and no recipe buttons; every save is refused in the page (`R.post` on desktop, `post()` on the phone). A public visitor gets no app menu, only the way back. Why: it is somebody else's cook.
- **What crosses.** A friend's site asks the owner's site once, when the cook is opened (`GET /bridge/v1/replay/<uid>`, signed, format 2). Database ids are renumbered, thermometer addresses become `d1`, `d2`, settings are cut to the few the drawing needs, and log lines about friends, invites or the lock stay home. The receiving site rebuilds the answer value by value (`cleanReplay`) before a page sees it, and decides itself where Back goes.
- **The public copy is smaller**: readings, pieces, the outcome and "next time" (the simple public page already shows those), but no notes, no log, no AI review, no smoker profile, no alarm limits, no seasoning and no thermometer names. It is kept for five minutes so a busy public page costs no extra reads, and is dropped at once when the cook's sharing changes. `GET /api/public/replay/<uid>`.
- **The lock.** With the public page on, `/?cook=p-<uid>` and `/phone?cook=p-<uid>` load for a visitor; the page can read only `/api/public/replay`. A cook by its number, `/api/state` and everything else stay locked.
- Your own cook in the Friends feed now opens your normal Past Cook view.
- Phone: a section wider than the screen no longer pushes the page sideways (`.pad>*{min-width:0}`).
- Tests added to `cloud/bridge.test.mjs`.

## 9.16 — Past cook replay
- **A past cook opens on the dashboard itself.** `/?cook=12` on the desktop and `/phone?cook=12` (or a tap in Past cooks) on the phone draw the saved cook with the same cards, graphs, tiles and notes as a live cook. Why: the owner wanted a past cook to "look exactly how it looked on the day I cooked it", in the same app, not a separate report page.
- **A timeline at the top.** Drag it, tap a marker (note, setting change, wrapped, pulled), use the arrow keys or the ‹ › buttons, and every card, graph and done-time guess shows what it showed at that moment. It opens at the end of the cook with the whole cook on the graph. Why: asked for, to scrub the cook and see notes and events on the graphs.
- **No database reads while scrubbing.** The cook is fetched once (`/api/replay/:id`, thinned to 4,000 readings) and a small engine in the browser (`cloud/src/replay.js`) rebuilds the dashboard state for any time. The server's own estimate, plan-back and setpoint math is pasted into the engine at build time, so there is one copy of the math. Why: the 5 million row reads a day limit, and a guess that differs between live and replay would be confusing.
- **Read only.** A replay can add a note at the moment shown and save the after-cook card. Nothing else posts, nothing polls, and no alarm sounds. Why: looking at an old cook must never change a live one.
- **After the cook.** Stars, "how it turned out" and "next time" (new `next_time` column), the saved summary, the AI review (new `review`, `review_at` columns, written with the new `save_cook_review` connector tool, so there is no API bill), and the steps the cook really followed. The recipe buttons are placeholders until the cookbook is built.
- **A past cook is three sections under a menu bar: Overview, Replay, Recipe** (desktop and phone). A back arrow at the top left returns to all past cooks. A fourth section, What happened, was built and then folded into Overview because it repeated it. Why: the first version was one long page; the owner got stuck scrolling inside the cook log and never saw the cards below it, and asked for a menu bar that breaks the page up.
- **Overview is the home of a past cook: one graph with the pit and every piece, then the review card.** Point at the graph (or drag a finger on the phone) and it reads every line at that moment and names a nearby note. Click the graph, a marker or a line's name to open that moment in Replay. `SmokeReplay.lines()` supplies the lines. Why: asked for; "you just really want to see it on the graph".
- **The timeline is a slim strip, only in the Replay section.** Why: asked to make it smaller and less pronounced.
- **The key numbers sit at the top of Overview.** Cook time (large), pit average once warm, the settings used, then each piece: temperature when it came off, time on, wrap and stall. `SmokeReplay.facts()` supplies them. Key moments fold under the graph; the AI review sits beside My review. Why: the owner wanted the details that only lived on What happened moved, and things like how long the cook ran made more obvious.
- **The line closest to the pointer or finger says its own name and degrees at that point**, on the Overview graph and on any phone graph with more than one line. Why: asked for.
- **"Claude's review" is now "AI review".** Why: asked for.
- **Simple and Advanced are gone. The full dashboard is the only view, live and past.** Why: asked for; one view to keep.
- **The cook log and the smoker heat setting are dropdowns.** Open on a live cook, shut on a past cook. On a past cook the log no longer scrolls inside itself. Why: both show on the graph already, and the inner scroll trapped the page scroll.
- **"Last hour" is not shown on a past cook.** It stays on a live cook, where "the last hour" means something. Why: asked to drop it from the past cook.
- Past cooks on the desktop now links straight to the replay.
- New test: `node cloud/replay.test.mjs`.

## 9.15 — The Connect box (MEATER and FireBoard accounts)
- **Sign in on the Thermometers page.** MEATER (cloud) and FireBoard now have a small form: a name, the account email and password, Connect. The probes show under Connected within a minute and work like any other thermometer. Why: the owner asked how he would add a MEATER himself, and wanted keys entered in the app and stored safely, without a trip to Cloudflare or Claude.
- **What is kept.** The password is used once and thrown away. Only the sign-in token is stored, encrypted with a new `VAULT_KEY` secret, and it is never sent to a browser, the log or Claude. Setting `VAULT_KEY` is a one-time step in Cloudflare; until then the page shows the steps. Why: the repo is public and the database is not a safe place for a readable token.
- **Polite to the brands.** One read a minute, and a five minute rest after any failure. A probe that has gone quiet is left out, so it shows Idle, never an old number as new.
- **Accounts** is its own card under Connected, with Remove. Removing deletes the token.
- Both are **Ready, not Tested**: built from each brand's published guide, with nobody's real MEATER or FireBoard behind it yet.
- `ingest` was split so an account and an address share one path (`ingestBody`).
- New test: `node cloud/connect.test.mjs`.

## 9.14 — Notes and alarm history are not re-read on every refresh
- **Checked a full cook day against Cloudflare's free limits.** New `node cloud/reads.sim.mjs` runs one day minute by minute (a 12 hour cook, a computer and a phone open the whole time, fresh worker starts as often as the live site has them) and prints rows read and written by cause. A normal cook day comes to about 0.4 million rows read of the 5 million allowed, and about 31,000 rows written of 100,000. A heavy day (16 hours, two thermometers, three screens, an alarm every two minutes) comes to about 1.2 million. Why: the Thanksgiving cook ran out of reads, and 9.2 was never measured over a whole day.
- **The one waste it found.** Every refresh re-read four days of notes and alarm history. On the live site that was about 110 rows a refresh on a quiet day and 240 during the Thanksgiving cook, and it grows with every alarm. Now a database trigger counts changes to each table (`rev/notes`, `rev/events` in `kv`), and a refresh reads that one number and reuses the list while it is unchanged. Before the fix the same two days measured 0.8 and 2.3 million. If the triggers cannot be made, refreshes read the tables as before.
- These are estimates from a local copy of the database, checked against the live site's own query numbers. Cloudflare's count is the real one.

## 9.13 — Friends: a real feed, profiles and a stats board
- **Feed cards.** Each shared cook, recipe or idea is a post: face, name and time on top, the title, a row of numbers (time, pounds, pulled at, rating), a small graph of the cook, then smoke rings and comments. Why: the first Friends page was a list; the owner asked for the layout people know from Strava and Untappd.
- **Smoke ring, comments and replies.** One like, called a smoke ring, replaces the five stamps. Comments have replies (one level), and can be deleted (your own anywhere, anyone's on your own post). Why: "a like (or our version) and comment section for each thing, replies and everything."
- **How it connects.** A post's thread lives on the site that owns the post. A friend's ring or comment is one signed request to that site, which answers with the whole thread, so friends of the owner see each other's comments without being connected to each other. People already in a thread get one small ping when a new comment lands. Still nothing in the background: new activity from others shows on Refresh.
- **Your own posts are in your feed**, so you can read and answer what friends said. Ideas are posts too.
- **Profiles.** Name, where you cook, what you cook on, a short bio and a photo (cropped square and shrunk in the browser). Edit it under Friends, You, Edit profile.
- **Stats board and leaderboard.** Cooks, hours cooked, pounds of meat, longest cook, recipes and average rating, counted from the cook log, with your rank among friends. The People tab ranks everyone by any of them. Why: the owner asked for leaderboard style stats.
- **Public page** shows the photo, bio and (unless switched off) cooks, hours and pounds.
- **Post page** (`/feed#post`, the Post button). Sharing a cook is a short scroll list with a small Private / Friends / Public switch on each cook; Public takes a second tap. Ideas moved here too. Why: the owner found the share list chaotic and the You tab too long. The You tab is now only the profile, the stats board and your posts.
- **Cooks post to friends when they end**, with one ping, unless "Post new cooks to friends when they end" is switched off (`share_cooks` in the profile, `autoShareCook`). A choice already made for a cook is kept. Why: the owner asked for Friends to be the default.
- **Three little guys** are the default faces (`guySvg` in `recipe-view.js`, numbers 1 to 3). Pick one under Edit profile; with none picked the page chooses from the name. A photo sits on top. The number crosses the bridge as `avatar`.
- **Recipe and dashboard, back and forth, while cooking.** A cook started from a recipe shows a Recipe line on the phone and a Recipe button on the desktop top bar. The recipe page shows "Back to the cook" in place of "Cook this" while that cook runs. Why: the owner wants to flip between the two during a cook, not be walked through steps. `/api/state` gains `cookRecipe` (one row, only while a cook runs).
- The stamps table (`reactions`) from 9.11 is no longer used. 9.11 was never deployed, so there is nothing to move.
- Tests: `cloud/bridge.test.mjs` now runs three sites (a friend of a friend) and covers rings, comments, replies, deletes, pings, profiles, photos and stats.

## 9.12 — How it was seasoned
- **A seasoning section on every recipe.** Rub or seasoning, binder, brine or marinade, injection, spritz or mop, sauce or glaze, when it went on, and a notes box. Fill in what was used and leave the rest empty. The recipe card says "Seasoned with ...". Why: the owner asked for a place to say how the meat was seasoned, on recipe cards and in general.
- **One flow, in cooking order.** Seasoning is not a block of its own on the page. What it is made of sits in "What you need" under Seasoning, putting it on is step 1 (with when it went on), and spritz and sauce show on the step where they happen. A recipe drafted from a cook no longer repeats the rub in three places. Why: the owner said the seasoning, the list and the steps read as the same thing three times. The three pages that show a recipe now share one piece of code (`cloud/src/recipe-view.js`).
- **On a cook too.** On the phone, each piece has a "How was it seasoned?" button. It can be filled in before, during or after the cook (`POST /api/pieces/seasoning`), and Claude can write it down with the new `set_seasoning` tool.
- **It carries both ways.** A recipe built from a cook picks up the seasoning from its pieces. "Cook this" fills the recipe's seasoning in on the new cook's pieces.
- **Shared.** Friends and the public page see the seasoning with the recipe. A friend's shared cook shows it on each piece.
- Fixed: "Cook this" failed on a recipe whose pieces had an empty start-probing temperature. Empty numbers now fall back to the cut's defaults.
- Not in yet: a seasoning box on the desktop dashboard and on the past cook page (the past cook rebuild will add it).

## 9.11 — Friends: sharing between separate Smoke Books
- **Each person runs their own Smoke Book. Two of them can connect.** One makes an invite code on the new Friends page (`/feed`), the other pastes it. No accounts and no middle server: the two sites talk straight to each other, and every request is signed with a key only those two sites hold. Why: the owner chose separate sites plus a bridge, so his dad and brother each keep their own data, their own free database limit and their own edits.
- **Sharing is a choice per item.** A recipe, a cook or an idea is Only you (the default), Friends or Public. Private things never leave the site.
- **The feed updates only on Refresh.** Opening the Friends page calls nobody. Refresh asks each friend's site once. Why: the owner asked for a low-key feed with as few calls as possible.
- **A small badge.** When something is first shared, the site sends each friend one small note. Their site lights a dot on Friends (desktop menu and phone tile). It fetches nothing until Refresh is pressed.
- **Stamps and a comment** instead of a like: Save me a plate, Smoke ring, Stealing this, I'd drive over for that, Call for pizza. One request when tapped. The owner sees them under "What friends said".
- **Save to my cookbook.** A friend's recipe opens with the real cooking temperatures and the dial setting for the smoker here. Saving makes a copy that says who it came from. Editing the copy makes it "your take"; the friend's recipe is never changed.
- **Shared cooks.** Friends see the graph (one point every 10 minutes), the pieces and the timed notes. A Public cook shows on the public page without the notes.
- **Ideas for Smoke Book.** A box for notes on what the app should do next. Marked Friends, the others can read them. Nothing is ever applied to anyone's app.
- **Safety.** An invite code works once and for 7 days. A friend's address must be a plain https site (no numbers-only addresses, no ports), so a pasted code cannot make the site call inside a home network. Removing a friend shuts them out at once. The bridge stays open to friends when the public page is locked, and shut to everyone else.
- **Cost.** The badge count is remembered for five minutes, so a page refresh reads nothing extra.
- Two connected sites are tested end to end in `cloud/bridge.test.mjs` (two databases, real signed requests).
- Not in yet: photos on cooks, and a look at what code the others changed.

## 9.10 — Public page, with a lock
- **A public page.** `/public` shows the recipes marked Public and nothing else: no cooks list, no live temperatures, no settings. Each recipe shows its steps, what you need, and the graph of the cook behind it (temperatures only). Why: the owner wants the site's address to show his public recipes to anyone.
- **It can be the front page.** The cookbook has a "Your public page" box with one switch. Off (the default) changes nothing. On: a visitor who opens the address sees the public page, every app page sends them there, and the data routes answer "locked". It can only be turned on when a PIN is set in Cloudflare (`ADMIN_PIN`).
- **The lock.** The lock in the top right of the public page asks for the PIN once, then that device goes straight into the app every time (a signed, HTTP-only cookie, kept about 13 months). A remembered device is not asked for the PIN again when it saves things. Changing the PIN signs every device out.
- **Wrong tries.** Five wrong PINs in a row start a wait: 5 minutes, then 30, then 6 hours each time after. Devices already in are not affected. It is written to the cook log. A longer PIN is safer than four digits.
- **Back to the public view.** "Public view" sits at the bottom left of the desktop menu, as a phone tile, and in the cookbook.
- **Not locked, on purpose:** thermometer senders (`/ingest/<token>`) and the Claude connector (`/mcp/<token>`) have their own tokens. Recipe photos are reachable by a long random address.
- New test: `node cloud/access.test.mjs`.

## 9.9 — Cookbook
- **A cookbook of your own cooks.** New page `/cookbook` (menu line "Cookbook" on the desktop, a Cookbook tile on the phone). A recipe is how to do a cook again: a numbers row, what you need, and numbered steps with badges for the cooker, the real cooking temperature, the meat temperature that triggers the step, and the time. Why: the owner wants his own step-by-step methods written down from real cooks, to repeat them and later to share them.
- **Built from a cook.** `POST /api/recipes/from-cook` drafts a recipe from a saved cook with plain math: the pieces, the setting changes with what the pit really ran at, the wrap and pull marks, and the notes as "From the cook" tips. No AI call. Claude can then improve it through the connector (`recipe_from_cook`, `save_recipe`).
- **Versions.** Saving a changed recipe makes a new version with a line on what changed. Old versions stay readable. Each cook points at the recipe and version behind it.
- **Real temperatures, your own dial.** A step stores the real cooking temperature. The page then says what to set on the smoker in use ("set the dial to 225, it runs about 273° there"), from that smoker's learned settings. Why: the same recipe has to work on a different grill, where 225 on the dial means something else.
- **Tags fill themselves in**: how it was cooked, what it is, the cut, the cooker and the length. Own tags are typed freely. There is no tag screen.
- **Oven, roasts and more.** Steps can be on a smoker, oven, grill, stovetop, fryer, sous vide or cooler, and one recipe can move between them. A roast can be pulled early by doneness. Poultry cannot be saved with a pull under 165°.
- **Cook this** starts a cook from a recipe with its pieces and targets filled in.
- **Photos**: one per recipe, shrunk in the browser before it is sent and kept in the database (about 270 KB at most). Why: the free plan has no file storage without a card on the account.
- **Who can see it** (Only you, Friends, Public) is saved now. It changes nothing yet: the public page and sharing between sites come next.
- New tables `recipes`, `recipe_versions`, `recipe_tags`, `recipe_cooks`, `recipe_photos`. Nothing existing is changed. The list reads one row per recipe.
- New test: `node cloud/recipes.test.mjs`.

## 9.6 — Green Mountain Grills (guide only)
- `THERMOMETERS.md` has a Green Mountain Grills section: what the Wi-Fi grills answer on the home network, a read-only helper script that tests first and then sends to a Smoke Book address, and the routes to take if the grill never answers.
- **Tested on a real grill the same day:** a 2017 Daniel Boone Wi-Fi (110V, firmware 7.0), through a full fire. Grill temp, food probe and set temp matched the Green Mountain app to the degree; start-up, running, cool-down and off all read correctly; the low-pellet warning showed once with an empty hopper.
- What the tests changed in the script: it checks each answer and asks again (weak Wi-Fi dropped about 1 in 9 and cut some short); it no longer relies on a network-wide search (the grill ignored it); the mode now says Starting up, Running or Cooling down, and adds LOW PELLETS.
- `SETUP-GUIDE-FOR-AI.md` has matching steps. Why: a second household has this grill.
- No change to the site or `worker.js`. The address already takes grill temp, probe, set temp and mode.

## 9.5 — Says so when the database is at its daily limit
- When Cloudflare's free database has used up the day's reads, every page used to say "Could not reach Smoke Book. Check the connection and reload." Now the server answers with a plain line and the time it resets (midnight UTC, shown in local time), and the dashboard, phone view, past cooks, cook log and thermometers pages show it. The dashboard keeps the logo and menu and tries again each minute. Claude gets the same plain line from the connector. Why: the owner saw a blank "could not reach" page and could not tell it from a broken deploy.
- The message is honest that nothing new is recorded and alarms are paused until the reset.

## 9.4 — Smokers
- **Pick your smoker.** Settings has a Smokers section: name it, add another, and choose which one the cook is on. Each cook is saved with its smoker. Why: the owner may run two smokers, and a PiFire build will behave differently from the dial grill.
- **It learns.** When a cook ends, how the pit really ran at each dial setting (average, usual range, swing) is folded into that smoker, weighted by readings. The pit panel then says "usually runs 10° hot at 225° (learned from 3 cooks)" before the fire has settled. Why: "runs 10° hot" was only ever measured inside one cook and forgotten after.
- **It can be told.** A number can be typed in per setting, or set by Claude with the new `update_smoker` tool (`get_smokers` reads it). A typed-in number is used until there are about an hour of settled readings, then what was measured takes over. "Learn from past cooks" rebuilds it from saved cooks.
- **Cheap to read.** The whole thing is one small row (`kv` key `smokers`), read once per refresh. Why: the 5 million row reads a day limit.
- **Advanced is the desktop default.** Simple is still there.
- **Progress ring**: the goal sits closer to the reading.
- New test: `node cloud/smokers.test.mjs`.

## 9.3 — Desktop cleanup

- 2026-11-27 1:10 PM CST — The desktop keeps its layout (probe cards, graph with the zoom slider, side numbers, cook log) and gets a proper frame: a left menu on every page (Dashboard, Cook log, History, Thermometers, Settings, Phone view) with the clock and status under it, and a top bar with the cook name and the cook buttons. Why: Mike asked for a cleanup, not a redesign, and "a proper menu system" so settings and the full log are easy to find.
- 2026-11-27 1:10 PM CST — New Settings page (`/#settings`): pit alarms, phone alerts, limits for every probe, cut profiles, colors, Simple or Advanced, log download. Test alarm, Download log, Cook history, Thermometers, Phone view and Look left the top of the dashboard and live in the menu or Settings. Why: the top of the page was two rows of buttons.
- 2026-11-27 1:10 PM CST — Fewer words. Piece cards show a progress ring (temperature toward target), the state, the done window, then short facts. The side panel shows numbers as chips; explanations fold into "About these numbers". Each smoker setting shows one line, with the rest under "More". Why: Mike said there is "a lot of text everywhere".
- 2026-11-27 1:10 PM CST — Same type and buttons as the phone: League Spartan headings and numbers, Barlow text, pill buttons. Bells are line icons, not emoji. Cook history is a left-aligned list of saved cooks (date, length, rating) with the chosen cook beside it. The cook log page matches. Why: Mike liked the phone's fonts and wanted them "across the board", and asked that cook history not be centered.
- 2026-11-27 1:10 PM CST — Small motion, kept light: cards lift on hover, the bell swings on hover, and after a click (or first load) cards settle in, the graph draws in left to right and the ring fills. The 20 second refresh never animates. Phone: tiles settle in once on open, the grill ring fills, a pressed tile gives a little. All of it is off when the device asks for reduced motion. Why: Mike asked for "little micro things", not over the top.
- 2026-11-27 1:10 PM CST — The extension overlay (no website) keeps its plain header. Tests: `cloud/test.mjs` now opens Settings from the menu.

### 9.3 round 2 (after the owner tried the preview)
- **Logo** is centered and bigger in the menu. Why: asked for.
- **The menu folds** to a strip of icons, and the page then uses the full width. It starts folded on a tablet. Why: a full-screen view, and a sensible iPad layout.
- **Motion only on first load.** Nothing draws in on a click any more. Hover effects stay. Why: the draw-in on every click was too much.
- **Progress ring**: the reading sits dead center (the degree mark no longer pushes it left) and the goal is smaller underneath.
- **Graph**: a second slider on the right sets how much time shows, and dragging the graph moves through the cook, like the phone. This replaces drag-to-select. Why: asked for the same controls as the phone.
- **ntfy** only shows when it is set up. Why: Pushover is the phone alert path.
- **Names**: "History" is now "Past cooks" on desktop and phone. "Cook log" left the menu because it lives on the dashboard. The phone's "Classic view" button now says "Desktop view". Settings has a Desktop or Phone layout switch. Why: "History" and "Cook log" read as the same thing.
- **Past cooks** cards have a bigger title, like the phone cards.
- **"Runs 10° hot"** now says "this cook", with a line that it is measured from the pit probe. Why: it looked typed in.

## 9.2 — Fewer database reads

- 2026-11-27 1:00 PM CST — A page refresh now reads only the newest few minutes of graph history, not the whole 12 hours or the whole cook each time. The worker remembers what it already read (`liveRows` in `cloud/src/server.js`); a fresh worker reads it all once. New indexes on notes, events and samples. Why: the Thanksgiving cook used 5.37 million row reads in a day, over Cloudflare's free limit of 5 million, and the database stopped answering until 6 PM. Two queries were 6.7 of the 8.7 million reads in 24 hours: the second thermometer's history and the pit history for the setting stats. Tests: `node cloud/reads.test.mjs`.

## 9.1 — Phone view

- 2026-11-27 1:10 PM CST — Phone graphs do what the dashboard graphs do. Drag a finger across a graph to read any moment (time, each line's temperature, and the note at that spot). A slider on the left zooms the temperature scale, with Fit to reset. A matching slider on the right sets how much time shows, with quick picks for 2, 4, 6 and 12 hours and the whole cook. The grill graph shows the safe zone band and the set-temperature line; piece graphs show the finish line and the stall. Why: Mike used these on the dashboard and did not want to lose them on the phone.
- 2026-11-27 1:10 PM CST — Notes sit on the graph they belong to, as numbered pins that match a list under the graph. A note that names a piece shows on that piece's graph, "Grill:" notes and setting changes show on the grill graph, and anything else shows on every graph. Wrapped and Pulled are pinned on the piece. "Show all notes" puts every note on the graph in view. The note sheet has an "About" choice (Whole cook, Grill, or a piece). Why: seeing "this peak is when I opened the lid" and "this is when I wrapped it" on the right graph.
- 2026-11-27 1:10 PM CST — Grill page keeps the pit numbers from the dashboard: pit now, 10-minute average, hour average, low and high, and the share of the last hour (and of the whole cook) spent in the safe zone. The setting buttons are replaced by one quiet "Smoker heat setting" field. Why: Mike named these as the stats he relies on, and wanted the setting to be low-key.
- 2026-11-27 1:10 PM CST — Wrapped, Pulled, Note and Alarms are four separate tiles that move on their own (older layouts are converted). Tapping empty space leaves rearrange mode, as on a phone home screen. Rule from now on: every new feature gets its own tile. Why: Mike wants to place each one himself.
- 2026-11-27 1:10 PM CST — Saved cooks: swipe a cook left in History (or tap the dots) for "Cook it again" and "Delete". Cook it again starts a new cook with the same name and pieces, without probes (`POST /api/cooks/again`). Delete removes a finished cook, its pieces and questions, and asks for a second tap (`POST /api/cooks/delete`); readings and notes stay. A piece's name, target, weight and probes can be changed on the phone, and the cook sheet has "We are eating". Why: the whole cook, from start to save to reuse, should work from the phone.
- 2026-11-27 1:10 PM CST — Phone view uses the Smoke Book colors (olive black, cream, ember, brass), no gradient, with the logo on Home. The desktop dashboard is not changed and has no tiles. Why: Mike asked for our palette and logo, and for the desktop to stay straightforward.
- 2026-11-27 12:20 PM CST — New phone layout at `/phone`, built from the approved mockup. Phones open it on their own; computers keep the dashboard exactly as it was. Home shows tiles (grill, each piece, quick actions, Ask Claude), with a bottom bar: Home, History, +, Devices, Settings. Tap a tile for its own page with a clean graph, time remaining, and Wrapped / Pulled buttons. Long text sits behind tap-to-open rows with an arrow that turns. "Classic view" in Settings switches a phone back to the old layout, and the dashboard has a "Phone view" button. Why: the dashboard is dense on a phone, and the last full redesign was reverted, so this adds a phone page and leaves the desktop alone.
- 2026-11-27 12:20 PM CST — Press and hold a tile to rearrange the home screen like phone widgets: drag to move, tap the size to change it (Small 1x1, Medium 2x2, Wide 4x2, Strip 4x1), x to remove, "Add a tile" for more (alarms, notes, plan, pellets, a single probe). Moving a piece up beside the grill shrinks the grill to fit. The layout is saved on the site (KV `phoneLayout`, `POST /api/layout`), so every phone matches. Why: Mike asked to arrange it the way he arranges widgets.
- 2026-11-27 12:20 PM CST — Notes from the phone always carry a time. The note sheet has one-tap notes (Opened the lid, Spritzed…) and a time field that defaults to now, so a note typed late still lands at the right spot on the graph. An Alarms sheet shows what is ringing, the off switch, each piece's bell and recent alarm history. Why: Mike wants notes synced to the timeline and a plain place to see alarms.
- 2026-11-27 12:20 PM CST — "+" starts a cook or adds a piece: pick a category and cut, then name, probes, target and weight. A second piece with the same cut is named "Brisket 2". Tests: `node cloud/phone.test.mjs`.

## 9.0 — More thermometers

- 2026-11-27 11:45 AM CST — Bluetooth thermometers get their own entry on the Thermometers page and a section in `THERMOMETERS.md`: three ways to get Bluetooth onto Wi-Fi (an ESP32 Bluetooth-to-Wi-Fi module with Home Assistant, Home Assistant's own Bluetooth, or the brand's bridge such as a MEATER Block), what is sold separately, and what does not work. MEATER through Home Assistant is corrected to say it uses MEATER Cloud, not Bluetooth. Why: Mike asked for Bluetooth instructions as an option in the thermometer settings.
- 2026-11-27 11:30 AM CST — Thermometers page (`/thermometers`, button next to Cook history). It lists every connected thermometer with its probes, battery and where it comes from, and has an "Add a thermometer" list by brand with plain steps and a label on each: Tested, Ready, Needs a helper, Not built yet, Not possible. Why: setting up a thermometer meant reading the setup guide; now the steps sit in the app, and it is clear which brands work.
- 2026-11-27 11:30 AM CST — Thermometers that send their own readings. "Create address" makes a private address (`/ingest/<token>`); a PiFire, Home Assistant, an ESP32 or a script posts temperatures to it. The thermometer joins the same list as ThermoWorks ones: own tab, usable by pieces, estimates and alarms, saved in history, visible to Claude in `get_status`. Only a hash of the token is stored and it is shown once. Up to 12 addresses, 8 channels each, readings closer than 5 seconds apart are ignored. Why: most brands have no cloud API, and PiFire must not be opened to the internet; one "send it here" door covers them all.
- 2026-11-27 11:30 AM CST — Grill data. A sender can include the grill's set temperature, mode and pellet level. A new set temperature is logged as a smoker setting on its own (source `device`), so nobody has to type it. `get_status` and `/api/state` return `grill`. Why: groundwork for PiFire.
- 2026-11-27 11:30 AM CST — The monitor runs without a ThermoWorks key when another thermometer is sending. A thermometer with fewer than four channels no longer breaks the reading save. Why: someone with only a PiFire or a Bluetooth probe should still be able to use Smoke Book.
- 2026-11-27 11:30 AM CST — New `THERMOMETERS.md`: every brand researched (ThermoWorks, PiFire, FireBoard, MEATER, Combustion, Inkbird, ThermoPro, Traeger, Typhur), what is tested, the message format, and ready-to-use PiFire and Home Assistant snippets. Tests: `node cloud/sources.test.mjs`.

## 8.0 — Phase 2

- 2026-11-26 4:45 PM CST — Alarm switch. "Alarms on · Turn all off…" sits by the view buttons (Simple and Advanced): off until you turn them back on, or for 30 min to 8 hours. While off, a gold banner says "All alarms are off" and until when, with "Turn alarms back on"; nothing rings on the site or the phone, but alarms are still logged. A timed switch-off ends on its own and logs it. Each probe card and piece card has a bell: tap to turn that piece's or channel's alarms off ("Alerts off" shows on the card). Claude can do all of this with `set_alarms`, and `get_status` reports it under `alarmSwitch`. KV `alarmsOff` and `pieceAlarmsOff`. Why: Mike wants a plain way to turn alarms off, for everything or one probe, without them coming back in 10 minutes.
- 2026-11-26 2:50 PM CST — Each thermometer tab has an "All probes" button next to the graph ranges: it swaps the single-probe graph for every live probe on that thermometer on one graph (tap a probe card to go back to one probe). The top "All probes" tab shows every live probe on every thermometer; unplugged probes are left out of both. The zoom slider now redraws the graph live while it moves. Why: Mike wants all probes per unit as well as across units, and the slider felt broken updating only on release.
- 2026-11-26 2:35 PM CST — Graph zoom is a slider on the left of each graph (up zooms in, down zooms out) plus a "Fit" button that fits the data and ignores outliers. Two-finger pinch, trackpad scroll and mouse-wheel zoom are off, and the Zoom Y in/out buttons are gone. The All probes graph gets the same slider and Fit. Why: Mike kept zooming the graph by accident with two fingers.
- 2026-11-26 2:20 PM CST — The Oven tab is now built exactly like the Smoker tab: same probe cards with sparklines, the same big graph with ranges and zoom, the same side panels and piece card. A new "All probes" tab (not the default) puts every probe from every Signals on one graph, colored by piece. Each tab can be renamed ("Rename tab" on the site, or `rename_thermometer` for Claude); names live in KV `deviceLabels`. BlueDOTs and other single-probe spot-check thermometers no longer get a tab; they sit in a "Spot checks" row. Each tab shows its thermometer's battery and Wi-Fi, the smoker's included. `get_status` lists every thermometer with label, battery and readings. A piece pulled off the smoker that moved to oven probes keeps a live status and estimate instead of "Off the smoker". Why: Mike wanted the oven to look and work like the smoker, his own tab names, BlueDOTs kept apart (they are manual checks), and to see the smoker's battery now that it runs unplugged.
- 2026-11-26 1:55 PM CST — Pieces that came off the smoker can take probes on another thermometer (the oven). The Oven tab shows them as "Moved to Oven at …" with their live temp, and a probe on the oven's CH 1 shows the piece instead of "Oven temp". Their smoker history (graph and summary) still comes from the smoker probes; a probe with no readings in the smoker window no longer blanks "Reached target". Why: the brisket and round went into the oven with the new Signals, and Mike put the round on CH 1.
- 2026-11-26 1:20 PM CST — Second thermometer support. Every other thermometer that reported in the last day gets its own tab next to "Smoker" (a second Signals is called "Oven" unless it has its own name in ThermoWorks). The tab shows its probe cards (CH 1 is the oven temp, other probes show the piece they're assigned to, its estimate and target) and a 12-hour graph from saved samples. The smoker's thermometer is now pinned the first time it is seen (KV `primaryDevice`, or the `DEVICE_ID` variable), so a new Signals can never take over the pit or CH 1–4. Why: Mike is adding a second Signals for the brisket and round in the oven, and the API returns devices in no fixed order.
- 2026-11-26 1:00 PM CST — Probes start fresh on new meat. A probe card's sparkline, the big graph (every range, including Whole cook) and its rate start when the assigned piece went on. Pieces that are off the smoker move to a "Finished" row with their own graph (the probes they used, from on to off). Pieces remember probes that moved on (`past_probes`), and the summary uses them. Dialogs now match the dark look. Why: after the brisket came off, CH2–4 still showed the brisket's history behind the pork belly; Mike wants it to reset without forgetting.
- 2026-11-26 12:20 CST — Probes can move from one piece to the next in the same cook. Pieces get `on_at` (when they went on; new pieces default to now, set_pieces accepts a time). A piece's stall, rate, "reached target" and peak only use readings from then on, probe cards show the assigned piece's own status and finish window, and pulled pieces show "Off the smoker". Why: the brisket and round came off and the same probes went into the pork belly; without this, the belly would inherit the brisket's stall and history.
- 2026-11-26 12:10 CST — `mark_pulled` (and the API) take an optional past time; the pulled temperature is then the lowest probe's reading at that moment. Why: Mike pulled the brisket and round, then moved the probes into the pork belly before they were marked.
- 2026-11-26 12:10 CST — Smoker setting tracking. Record what the Traeger is set to (button "Set smoker temp" in the pit panel, or tell Claude: `set_smoker_temp`). It draws a dashed "set 225°" step line on the pit graph, adds a pin at the change, and shows on the pit card and Simple view. Per setting, the pit panel, `get_smoker_stats`, the cook page and the end-of-cook summary show how the pit really runs: average, typical, usual range, peaks, swing, how far off the setting, time within 15°, and how long it takes to get there (first 20 minutes after a change left out). `all_cooks` compares across cooks. Pit spike, sag and lid questions are skipped for 45 minutes after a setting change. Why: on 180 the pit sits around 205°, and Mike wants to learn how this smoker actually runs at each setting.
- 2026-11-26 11:00 CST — Connector tool `edit_cook` (title, eating time, notes). Why: the eating time drives pull-by, and Claude could start and end a cook but not set it.
- 2026-11-26 11:30 CST — "What happened here?" questions. The monitor notices lid opens, probe jumps, pit spikes and sags, and probe dropouts during a cook, and asks in plain words (piece and probe named). Quick answers, "Not sure" or your own words become a note at that moment; Dismiss adds nothing. Questions stay off the graph until answered and never ring the phone. Why: the overnight log had moments nobody could explain the next morning.
- 2026-11-26 11:30 CST — Cut profiles for 13 cuts (ChatGPT's researched table: AmazingRibs, smoking-meat.com, USDA), editable under Pieces > Cut profiles and by the connector. New pieces take their target, start-probing temp, rest and stall range from the profile. Wrap defaults to none. Why: one brisket-shaped default was wrong for the round, ribs and poultry.
- 2026-11-26 11:30 CST — Plan back from eating time: "To eat at 5:00 PM: pull Brisket by 3:00 PM", with on track, running late (and options) or early (rest in a dry cooler above 140°). Why: the eating time is the real deadline.
- 2026-11-26 11:30 CST — Strategy log (rub, injection, spritz, pit setting, wrap-at temp) and "Wrapped now" / "Pulled now" / "Served now". Reached target, pulled and served are kept as separate moments. Why: so the next cook can repeat what worked.
- 2026-11-26 11:30 CST — End-of-cook summary built when a cook ends: the result, at a glance, one block per piece (stall, wrap, pull, rest, rub…), and the timeline. Shown on the cook page and by `get_cook`. Pure algorithm. Why: the next-day review should start with the result, not a graph.

## 7.0 — Phase 1

- 2026-11-26 10:50 CST — Brought back the original overnight layout as the main view. Dark original colors and Avenir type are the default again, the big piece cards are gone from Advanced (pieces now live behind a Pieces button), probe cards keep the "Past the stall · +15°/hr · done ~11:46 AM" line, and each piece gets a color that shows on its probe cards, sparklines and graph line. Cook controls, Simple/Advanced and Look sit in one slim row; zoom and log filter buttons are smaller; the logo is bigger. Probe cards also recover a stall from history when opened on a new device or address, so they say "Past the stall" instead of "Nearing the stall". Why: Mike found the Phase 1 layout much harder to read than the original that carried him through the night.

- 2026-11-26 10:40 CST — A piece with one probe no longer says "Round is coolest." Added `keep_vars: true` to wrangler.jsonc. Why: the "coolest" line only means something with two or more probes, and keep_vars stops a future git deploy from wiping variables set in the dashboard (like NTFY_TOPIC).

- 2026-11-26 10:20 CST — Applied the approved brand kit: primary badge logo in the header and as the app icon (/logo.svg, /icon.svg), approved palette (Burnt Orange #D44708, Warm Cream #FFE8BA, Bright White #FFFDF7 cards, Deep Forest theme color), and loaded the brand fonts (Fraunces, League Spartan, Barlow) from Google Fonts. Why: replaces the placeholder flame icon and provisional colors with Mike's approved kit.

- 2026-11-26 10:10 CST — A cook can be started with a past start time (up to 3 days back, from the connector or the API). Why: Phase 1 went live mid-cook, and the cook already on the smoker needed its earlier readings. Test: `node cloud/backdate.test.mjs` (separate process, it shares worker state otherwise).

- 2026-11-26 09:57 CST — Allowed the server fire-out alarm to recover at a steady low setting while preserving the independent low-pit alarm.

- 2026-11-26 09:49 CST — Applied forest, cream and burnt orange with brighter light-mode card surfaces and brand typography fallbacks.

- 2026-11-26 09:48 CST — Added per-probe archive intervals and a shared 3,000-row cap with explicit truncation reporting.

- 2026-11-26 09:47 CST — Excluded missing and stale probes from live piece temperatures and labeled probes without readings.

- 2026-11-26 09:46 CST — Kept fire-out alarms active through isolated upticks until three consecutive rises or a reading inside the pit limits.

- 2026-11-26 09:39 CST — Renamed the display to Smoke Book. The Mac launcher recognizes current and legacy tab titles.

- 2026-11-26 09:33 CST — The main test command now includes the worker integration suite and a 2,000-row report limit assertion.

- 2026-11-26 09:31 CST — Updated the architecture and setup guides for devices, cooks, estimates, alarms, appearance and connector tools.

- 2026-11-26 09:30 CST — Aligned Advanced meat cards and alerts with piece assignments and included stall history in cook records.

- 2026-11-26 09:28 CST — Added system, light and dark appearance choices across the dashboard, history and full log.

- 2026-11-26 09:27 CST — Covered migration, lifecycle and retention in real SQLite and added editable cook details and health thresholds.

- 2026-11-26 09:23 CST — Added eight connector tools and restricted SQL reports to a single read query and 2,000 rows.

- 2026-11-26 09:22 CST — Added piece-first Simple view with a pit health light, last alarm and paused stale estimates.

- 2026-11-26 09:21 CST — Added percentile scaling, outlier markers, pinch and drag time zoom, and manual temperature limits.

- 2026-11-26 09:20 CST — Added persistent log filters to the dashboard and full log.

- 2026-11-26 09:19 CST — Added pit range guidance, editable alarms and individual phone delivery tests. Fixed premature fire-out clearing.

- 2026-11-26 09:18 CST — Added deterministic stall entry and exit, saved stall history, finish windows and pull-by times.

- 2026-11-26 09:17 CST — Added per-piece probe assignments, lowest readings, spreads, editable rest defaults and multi-device history.

- 2026-11-26 09:15 CST — Added cook history, permanent in-cook retention, automatic starts and a manual end prompt.

- 2026-11-26 09:12 CST — Added cook-gated device and service health alerts, stale banners and reading ages.

All times US Central.

## 6.0 — Nov 26, morning: cloud website
- New: the Cloudflare Worker (`cloud/`) checks the Signals every minute through the official ThermoWorks API, saves readings in D1, runs the alarms in the cloud and sends phone alerts. The website works on phone and computer with the Mac asleep.
- New: a `/log` page with every note and event, plus the temperatures at that moment.
- New: a Claude connector (`/mcp/<token>`). Claude can read the temps and add notes that show on the graph.
- New: `/api/import` to bring a cook recorded by the extension into the cloud.
- New: a lid-open guess, logged when the pit drops 25°+ in one minute.
- The dashboard is shared: `shared/monitor.js` runs in both the extension and the website.
- The ntfy topic is now per install instead of hardcoded.
- Setup guide for someone else's AI (`SETUP-GUIDE-FOR-AI.md`) and a "Deploy to Cloudflare" button.

## 5.2 — Nov 26, 1 AM
- Notes show as numbered pins on the graph. Hover a pin to read it.
- Cook log under the graph: notes, alarms, cleared alarms and monitor events, saved across refreshes.

## 5.1 — Nov 26, 12:50 AM
- Cold probes show "Warming up" instead of "Not in meat yet" (meat straight from the fridge reads ~36°).
- The finish estimate uses the faster of the last 30 minutes and the last 2 hours, so a pellet crash or lid-open doesn't throw it off.

## 5.0 — Nov 25, 11:50 PM: ideas from other smoker builds
- Fire-going-out warning (from Traeger and PiFire).
- 3° settle-back margin on instant alarms (from HeaterMeter).
- Time-stamped notes on the graph and in the CSV (from FireBoard and PiFire).
- The tab title reads "Smoker Monitor", so the Mac app finds the right tab.

## 4.0 — Nov 25, ~11:40 PM: redesign
- Four equal, clickable probe cards with editable names, °/hr, stall tracking and a finish-time window.
- Bigger graph with hover readout and 1h, 3h, 12h and whole-cook ranges.
- Chrome extension and the "Smoker Monitor.app" launcher.

## 1.0–3.0 — Nov 25, ~10:30–11:00 PM: first night
- Monitor on top of cloud.thermoworks.com, with sound, screen flash and ntfy phone alerts.
- Pit alarms changed from instant to "outside the range for 10 minutes" after the swings kept tripping them.
- Minute-by-minute log and CSV download.
