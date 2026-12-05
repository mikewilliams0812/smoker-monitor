# How Smoke Book is built

This is the map of the pieces, how they connect, and where each one lives. Read this before changing anything.

## The pieces

```
ThermoWorks Signals (4 probes, on the smoker)
   │  Wi-Fi, about once a minute
   ▼
ThermoWorks Cloud (cloud.thermoworks.com)
   │                                   │
   │ official API, read-only          │ the web dashboard you sign in to
   ▼                                   ▼
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ OPTION B: Cloudflare Worker  │   │ OPTION A: Chrome extension   │
│ "smoker-monitor"             │   │ extension/                   │
│  • every minute: read API    │   │  • reads the numbers off the │
│  • save to D1 "smoker-db"    │   │    ThermoWorks web page      │
│  • check alarms              │   │  • saves in the browser      │
│  • phone alerts              │   │  • alarms from this computer │
│  • serves the website,       │   │                              │
│    /log page, Claude         │   │                              │
│    connector (/mcp/<token>)  │   │                              │
└──────────────┬───────────────┘   └──────────────┬───────────────┘
               │ both draw the same dashboard: shared/monitor.js
               ▼                                  ▼
     phone + computer browser            Chrome on one computer
               │
               ▼
   Pushover (rings through silent)  ·  ntfy (free backup)  ·  Claude (connector)
```

## Where each piece lives

| Piece | Where | Notes |
|---|---|---|
| Source code | This repo: `github.com/mikewilliams0812/smoker-monitor` (public) | No keys in here, ever |
| Website + alarms | Cloudflare › Workers & Pages › `smoker-monitor` | URL: `smoker-monitor.<subdomain>.workers.dev` |
| Database | Cloudflare › D1 › `smoker-db`, bound to the Worker as `DB` | Tables are created by the code on first run |
| Schedule | Worker › Settings › Trigger events › cron, every minute | This is what makes it run with no browser open |
| Secrets | Worker › Settings › Variables and secrets | `TW_API_KEY`, `MCP_TOKEN`, `PUSHOVER_USER`, `PUSHOVER_TOKEN`, optional `ADMIN_PIN`, optional `VAULT_KEY` (locks sign-ins saved by the Connect box) |
| Plain settings | Same page | `NTFY_TOPIC`, `TIMEZONE` (default America/Chicago), optional `DEVICE_ID` (preferred legacy dashboard device) |
| ThermoWorks API key | cloud.thermoworks.com › Account Settings › Integrations | Read-only access to each selected thermometer |
| Chrome extension | `extension/` (loaded unpacked in `chrome://extensions`) | Backup. Needs the computer awake |
| Mac helpers | `mac-helpers/` | Double-click apps: open the monitor tab; set up the extension |
| Claude connector | Claude › Settings › Connectors › custom URL `…/mcp/<MCP_TOKEN>` | Status, readings, notes, log, settings, silence, cooks, pieces, estimates and read-only reports, grill control |
| Grill link (optional) | `pi/` on the Raspberry Pi that runs PiFire | Lets Smoke Book and Claude run a PiFire grill. See Smoker control |

## Folder layout

```
smoker-monitor/
├── worker.js               ← GENERATED. The whole cloud app as one file. Don't edit by hand.
├── wrangler.jsonc          ← Cloudflare settings (cron, D1). Used by the Deploy button.
├── package.json            ← npm run build / npm run deploy
├── .dev.vars.example       ← list of secrets (names only)
├── cloud/
│   ├── src/server.js       ← server: polling, alarms, phone alerts, API, Claude connector
│   ├── src/boot.js         ← loads data from the server into the dashboard (cloud mode)
│   ├── src/log.html        ← the /log page
│   ├── src/thermometers.html ← the /thermometers page (connected list + add a thermometer)
│   ├── src/sources.js      ← thermometers that send their own readings (/ingest/<token>), grill data
│   ├── src/grillcontrol.js ← Smoker control: changes for a PiFire grill, their log, the grill alarms
│   ├── src/icon.svg        ← app icon
│   ├── build.mjs           ← stitches the above + shared/monitor.js into worker.js
│   └── test.mjs            ← offline test with a fake ThermoWorks and fake database
├── pi/                     ← the link that runs on PiFire's Raspberry Pi, a pretend PiFire, their test, restore-settings.sh, pifire-setup/, screen/ (Smoke Book look for the grill's screen)
├── shared/monitor.js       ← THE dashboard (cards, graph, notes, log). Used by both options.
├── extension/              ← Chrome extension. monitor.js here is a copy of shared/monitor.js
├── mac-helpers/            ← "Smoker Monitor.app" and "Install Extension.app"
├── README.md               ← what it is and quick setup
├── SETUP-GUIDE-FOR-AI.md   ← step-by-step setup for someone else's AI (the "READ ME FIRST")
├── THERMOMETERS.md         ← every thermometer brand: what works, what is tested, how to connect
├── ARCHITECTURE.md         ← this file
└── CHANGELOG.md            ← what changed and why
```

## How to make a change

1. Edit `shared/monitor.js` (the dashboard) or `cloud/src/*` (the server).
2. Copy the dashboard into the extension: `cp shared/monitor.js extension/monitor.js`
3. Build: `node cloud/build.mjs`, which regenerates `worker.js`.
4. Test: `cd cloud && npm i better-sqlite3 jsdom && node test.mjs`
5. Commit and push.
6. Deploy the cloud version. Either:
   - `npx wrangler deploy` (needs Cloudflare login), or
   - Cloudflare › Worker › **Edit code** › paste `worker.js` › **Deploy**.
7. Extension: `chrome://extensions` › reload arrow on Smoke Book › reload the ThermoWorks tab › click **Start**.

## Decisions and why

| Decision | Why |
|---|---|
| Read the ThermoWorks web page (Option A) | The ThermoWorks API blocks direct calls from a browser page (no CORS). Reading the page worked the first night with no keys. |
| Cloudflare for Option B | One free service does the every-minute schedule, the database, the alarms and the website. Supabase was at its 2-free-project limit, and Vercel's free plan only runs scheduled jobs once a day. It's also the simplest handoff: one account. |
| Poll once a minute | ThermoWorks says devices report about once a minute and caches for 15 seconds. The free API allows 4 calls a minute and 3,000 a day, and 1,440 a day is well inside that. |
| Pit alarms wait 10 minutes | Pellet grills swing ±30° constantly, and the meat follows the average. Instant alarms only past 180° or 325°. |
| 3° settle-back margin | Stops alarms from flicking on and off at a limit (borrowed from HeaterMeter). |
| Fire-going-out warning | A pit dropping 30°+ in 10 minutes and still falling usually means the fire is dying or the pellets ran out (borrowed from Traeger and PiFire). |
| Pushover emergency priority | Rings through silent mode and repeats until acknowledged. The ThermoWorks app had failed to alert. |
| Public repo | The code has no keys or personal data, and the "Deploy to Cloudflare" button needs a public repo. |
| The grill is never called from the internet | PiFire has no login. The Pi's link calls out to the site, so nothing at home is exposed and nothing can reach the fire except changes the owner's own site hands over. |
| PiFire stays stock | It is the fire controller people already trust, with its own safety stops. Smoke Book only asks it; if Smoke Book is gone the grill still runs and its own buttons still work. |
| Keys never in chat or code | Keys are pasted by the owner straight into Cloudflare. If one leaks, revoke it in ThermoWorks and make a new one. |

## Cleanup and maintenance

- **Retention.** Readings inside a recorded cook are kept indefinitely. The 60-day cleanup removes only readings outside every recorded cook. Notes and events are independent of this cleanup.
- **Retired:** the first injected monitor (v1–v4, run from the browser console) is replaced by the extension. The ThermoWorks API key named "Smoker Monitor (Cloudflare)" is the only one in use.
- **If the ThermoWorks key is ever exposed:** revoke it (Integrations page), create a new one, and update `TW_API_KEY`.
- **To turn it off between cooks:** nothing needed. It just records room-temperature readings. To pause it fully, disable the cron trigger.

## Phase 1 cloud data and request paths

The minute job fetches the device list once. Each channel has a telemetry timestamp. A successful unchanged response preserves the last values and battery and Wi-Fi information. It resets the API failure count while the readings continue to age. The preferred device still supplies the original four-channel dashboard format. The configured pit supplies its pit channel.

| Table | Purpose |
|---|---|
| `readings`, `notes`, `events`, `kv` | Original dashboard history, annotations, events and internal settings. Existing rows remain in place. |
| `cooks` | Cook title, start/end times, eating time, notes, rating and outcome. A partial unique index permits one open cook. |
| `pieces`, `piece_probes` | Piece characteristics, thresholds and planned rest. Each placement specifies the device, channel and spot. |
| `samples` | Time series keyed by device, channel and telemetry timestamp. |
| `piece_stalls` | Start/end times, temperatures and elapsed time for a piece’s stall. |

`cloud/src/health.js` handles device freshness and API failures. `cooks.js` handles manual cook records and the hot/cold pit timers. `pieces.js` validates assignments and keeps a probe out of two places in one cook. `estimate.js` runs the piece state machine. `connector.js` describes the additional connector tools. The build places these modules before the server entry point. The Chrome extension keeps its local dashboard and alarms. Cloud cook records and multi-device telemetry use the Worker.

**Cook boundaries.** An uninterrupted ten minutes of fresh pit readings above 150°F starts an Untitled cook. Thirty minutes below 120°F raises an end prompt. Only an explicit end action closes a cook. A manual end while the pit is hot blocks another automatic start until the temperature returns to 150°F or below. Readings and log entries belong to a cook by timestamp. The automatic start event uses the configured timezone.

**Estimates.** At each new sample, use the lowest assigned probe. The 30-minute rate must stay below 3°F/hr in the 145–180°F band for thirty minutes to enter a stall. A rate above 6°F/hr for twenty minutes ends it. Fresh history is required after a data gap. Outside the stall, use the greater of the 30-minute and two-hour rates and a ±20% window. During the stall, subtract elapsed time from the cut’s typical range, then add post-stall time. There is no single best guess during a stall. Fresh, working probes supply the piece temperature. The estimate pauses when every assigned probe is missing or stale. A pull-by time is the planned eating time minus the piece’s planned rest.

**Dashboard.** The root route serves one dashboard view (Simple and Advanced were removed in 9.8). The cook log and the smoker heat setting are dropdowns (`details[data-keep]`, state `st.logOpen` / `st.heatOpen`). Appearance can follow the system or use a saved light/dark choice. The full log at `/log` shares filter preferences with the dashboard. `/cooks` lists cooks and opens historical device/channel traces with their notes and events.

**Connector.** The existing tools remain available. The added tools are `list_cooks`, `get_cook`, `start_cook`, `end_cook`, `set_pieces`, `get_settings`, `get_estimates` and `query_db`. The report tool accepts a restricted read-only subset of SELECT/WITH, allows common reporting functions, excludes internal settings and returns at most 2,000 rows. The settings tool returns phone-channel availability. Both cook-detail entry points accept `every_minutes`. The connector defaults to five minutes and the HTTP endpoint to one minute. Each interval keeps the first reading and the first sample for each device/channel. The shared 3,000-row budget includes the cook, pieces, probe assignments, stalls, notes, events and telemetry. Metadata and log entries take priority, followed by chronological telemetry. A truncated response includes `capped: true` and a message.

**Offline verification.** Run `node cloud/build.mjs`, then `node cloud/test.mjs`, `node cloud/backdate.test.mjs` and `node cloud/phase2.test.mjs` (each in its own process). The latter uses Node’s built-in SQLite on a current Node release and exercises the built worker with synthetic telemetry. Also run the existing `cloud/test.mjs` suite with its two dependencies installed as described above.

## Phase 2: questions, cut profiles, plan back, strategy log, summary

All of it lives in `cloud/src/phase2.js` (built before `server.js`). Pure algorithms; the worker never calls an AI.

| Table / column | Purpose |
|---|---|
| `questions` | "What happened here?" moments: cook, time of the moment, kind, probe, detail (JSON with the question text), answer, answered or dismissed. |
| `cut_profiles` | Editable defaults per cut: target, start-probing temp, typical stall hours (no wrap), rest minutes, wrap default, notes. Seeded with `INSERT OR IGNORE`, so edits survive later migrations. |
| `pieces` + `wrap_at_temp, wrapped_at, rub, spritz, injection, pit_setting, pulled_at, pulled_temp` | Strategy log and the pulled moment. Added by `migratePhase2` only when missing. |
| `cooks` + `summary, served_at` | End-of-cook summary text and the served moment. |

**Alarm switch.** KV `alarmsOff` is null (on) or `{at, until}`; `until` null means until turned back on. While it is active, `evaluate` still records and logs alarms but sends no push, and the site skips its siren and red banner; an expired timer is cleared and logged on the next tick. KV `pieceAlarmsOff` holds piece ids whose tender/target alarms are skipped. Channel alarms use the existing `ch[n].on`. Routes `/api/alarms` and `/api/alarms/piece`; connector tool `set_alarms`.

**Questions.** Each minute during an active cook, `detectMoments` looks at the last 75 minutes of `readings`: lid open (pit drops 15°+ within 2 min, then recovers within 15 min), meat jump (8°+ in 1–2 min with a steady pit), pit spike (40°+ over its 30-min average), pit sag (10+ min at 25°+ under the hour before, only when no pit alarm is on) and probe dropout (2+ min missing, then back). One question per kind and probe per 20 minutes; a note within ±5 min means the cook already explained it, so no question. Answers (quick, custom or "Not sure") become a note at the moment's time with source `question`. Dismiss adds nothing. Open questions never reach the graph and never send a phone alert. Question wording names the piece and probe spot when assigned.

**Cut profiles** drive new-piece defaults and the stall range used by the estimate (`p.stallHours`). Changing a profile never rewrites existing pieces.

**Plan back.** With an eating time and a planned rest, each estimate carries `plan`: pull-by time, plus on track / running late (best guess 15+ min after pull-by) / early (60+ min before). Text only; it never changes settings.

**Moments.** Reached target (from samples), pulled (`mark_pulled`, button "Pulled now") and served (`mark_served`, Pieces > "Served now") are kept apart, so the summary can show real rest time.

**Summary.** `endCook` builds and stores a plain-text journal: THE RESULT, AT A GLANCE, THE MEAT (one block per piece), TIMELINE. `/cooks?id=N` and `get_cook` show it.

**Connector additions.** `edit_cook`, `list_questions`, `answer_question`, `dismiss_question`, `get_cut_profiles`, `update_cut_profile`, `mark_wrapped`, `mark_pulled`, `mark_served`. `set_pieces` accepts the strategy fields.

**Tests.** `node cloud/phase2.test.mjs` (separate process): detector shapes, throttling, note-skip, answer note time, open questions off the graph, profile edits surviving a re-migration, pull-by math, pulled/served, the summary, and migration of a database that already holds a Phase 1 cook.

**Reusing probes in one cook.** `pieces.on_at` marks when a piece went on (new pieces default to now). A piece's stall, rate, reached-target and peak only look at readings from `on_at` to `pulled_at`, so a probe moved from the brisket to the belly starts fresh. Pulled pieces show "Off the smoker". When probes are removed from a piece, `pieces.past_probes` (JSON) keeps them, so the Finished row can draw that piece's graph and the summary can find its reached-target and peak. On the dashboard, a probe card, sparkline and graph for an assigned channel start at that piece's `on_at`.

## Smoker setting (setpoint)

`cloud/src/setpoints.js` (built after `phase2.js`). Table `setpoints(id, ts, temp, source, cook_id)`, created with `CREATE TABLE IF NOT EXISTS`; nothing else changes.

- Recorded by `set_smoker_temp` (connector), `POST /api/setpoint` (pit panel button) and removed by `delete_smoker_temp` / `POST /api/setpoint/delete`. Each change adds a note (source `setpoint`) unless a note within ±5 min already names that temperature.
- `/api/state` returns `setpoints` (last 4 days plus the one in force before) and `setpointStats` for the active cook. The pit graph draws them as a dashed step line and widens its scale to keep the line in view.
- `setpointStats` splits the cook into stretches at one setting. It leaves out the first 20 minutes of each stretch, then reports average, typical (median), usual range (10th–90th percentile), peaks, swing (standard deviation), offset from the setting and the share of readings within 15°. `reached_after_min` is the first reading within 5° of the setting. Stretches at the same setting are grouped.
- Used by `get_status` (`smokerSetting`), `get_smoker_stats` (one cook or `all_cooks`), the cook archive (`setpoints`, `smoker`) and the end-of-cook summary (SMOKER SETTINGS).
- `askQuestions` skips lid, spike and sag questions within 45 minutes after a setting change.
- Tests: `node cloud/setpoints.test.mjs` (separate process).

The Mac launcher recognizes both the current **Smoke Book** tab title and the previous **Smoker Monitor** title, including their alarm states.

## More than one thermometer

**Smoker first (9.25).** Most cooks are the smoker's own probes (PiFire: grill probe + 2 meat probes). Every other thermometer joins a cook only when the cook adds it. Why (owner, 2026-12-02): "I don't want this to get chaotic... simplify it and be able to add Signals back in when I want."

- `readDevices` makes one `/devices` call a minute for every device the API key allows, so extra thermometers cost no extra API calls. A key created with Devices left empty covers every device on the account, including ones added later.
- `primaryDevice` (cloud/src/pieces.js) is the main thermometer: `DEVICE_ID`, else **the active smoker's thermometer** (`smokers.list[].device_id`, set on the Smokers page or `update_smoker action thermometer`), else the id saved in KV `primaryDevice`, else the first Signals (then saved). It feeds `readings` (pit + CH 2–4) and the main tab. `pitProbe` follows the smoker's `pit_channel` when the smoker names a device. Why the smoker owns it: `readings` has no device column, so the cook must know which thermometer is "the smoker" or old cooks mislabel.
- **Add-in thermometers.** KV `addedDevices` `{cook_id, ids}`. `cookThermometers(env, {action: list|add|remove, device_id})` (route `POST /api/cook/thermometers`, tool `cook_thermometers`). Remove is refused while a piece uses that thermometer. At `endCook`, `closeAddedDevices` saves the list on the cook (`cooks.extra_devices`) and empties it; `cookAgain` brings it back. A thermometer used by a piece's probe shows even if never added.
- `otherDevices(env, devices, primaryId, cook)` adds `others` to /api/state: only added (or piece-used) devices seen in the last day, with `label` ("Oven" for a second Signals with a duplicate name), current values and 12 hours of `samples`. `/api/state.addable` lists the rest, for the "+ Add a thermometer" picker under the smoker strip (desktop) and on the phone Devices page.
- `others` holds multi-probe thermometers; single-probe ones (BlueDOT) go to `spotChecks`. Labels come from KV `deviceLabels` (`setDeviceLabel`, route /api/device-label, tool `rename_thermometer`); the smoker defaults to "Smoker" (`primaryLabel`).
- **One row of cards, one graph (9.26).** The dashboard has no thermometer tabs. Every probe in the cook is a card in one row: the smoker's (`chanList()`), then each added thermometer's (`otherChans(d)`, drawn with the smoker's own card code through `asDevice(d, fn)`, which swaps that device's readings, probe names and pieces into `st`/`S.ch`/`R` while it draws, then restores them). Clicking a card picks it (`st.devTab` + `st.sel`, or `devState[id].sel`) and the one graph under the row shows that probe; the graph's **All probes** button (`st.unitAll`) shows every probe on every thermometer (`allGraph`). Under the cards one line (`thermoRow`) lists the added thermometers with battery, Rename, Take out, and "+ Add a thermometer". Why: the owner asked for no redundant ways to the same thing (tabs, chips and cards all switched probes). Pieces can use any device's probes; estimates and alerts work per device.
- **Tap a probe, pick its piece (9.26).** Each meat card has an "In" dropdown: a piece of this cook, "+ New piece", or nothing. `assignProbe` (pieces.js, `POST /api/pieces/probe {device_id, channel, piece_id}`) moves that one probe and saves the rest of the cook's pieces unchanged through `savePieces`. The pit probe is refused. The phone's probe page has the same choice as chips.
- `get_status.thermometers[].in_cook` says which ones are in this cook.
- Tests: `node cloud/devices.test.mjs`, `node cloud/smokerfirst.test.mjs` (separate processes).

### Cross-check (Signals beside PiFire)

`cloud/src/crosscheck.js`. For the first cooks on PiFire, a Signals probe (already checked in ice and boiling water) is clipped beside the PiFire grill probe and another goes in the meat beside a PiFire meat probe. Why: ice and boil can't reach the grill probe (fixed in the barrel), so a trusted probe beside it at cooking temperature is how its offset is found.

- KV `crossCheck` `{seq, pairs:[{id, probe:{device_id, channel}, ref:{device_id, channel}}]}`. Pairing adds the ref thermometer to the cook.
- `crossDiffs` matches readings within 90 s, diff = probe − ref (minus = PiFire reads low). Left out: 20 minutes after cook start and after each setting change, and 5 minutes either side of a ref jump over 6° in two samples (lid, moved probe). `crossStats` gives n, median, spread.
- `crossCheckTick` works it out every 10 minutes during a cook into KV `crossCheckNow` (one small read on refresh, shown as `/api/state.crossCheck`). `crossCheckEndCook` saves each cook's result to KV `crossCheckLog` (last 20).
- Settled = the last 3 cooks agree within 5°. `apply` adds a `calibrate_probe` point with step `reference` (`true_f`), so the correction lives in the same `probeCal` row as ice/boil. Nothing is applied on its own: Claude proposes, the cook agrees.
- Route `POST /api/crosscheck {action: view|pair|unpair|apply|clear}`, tool `cross_check`. Shown on the Smokers page, a phone tile (`crosscheck`, auto-added while pairs exist) and in `calibration_check.cross_check`.

## Thermometers that send their own readings

`cloud/src/sources.js` (built after `setpoints.js`), page `cloud/src/thermometers.html` (`/thermometers`). Reference for people: `THERMOMETERS.md`.

- Table `sources(id, kind, label, token_hash, created_at, last_seen, readings)`. `POST /api/sources {kind,label}` creates one and returns the token once; only its SHA-256 hash is stored. `POST /api/sources/delete {id}` removes it (refused while a piece on the smoker uses its probes). Both sit behind the PIN like every other POST.
- `POST /ingest/<token>` takes readings (see THERMOMETERS.md for the format). The token is the only credential, so this route is outside `/api/` and its PIN check. It saves `samples` right away and keeps the latest snapshot per device in KV `pushDevices`. Device ids are `push:<source id>` (or `push:<id>:<device>`).
- `readDevices` (health.js) appends `pushDevices` to the ThermoWorks device list each minute (`withPushedDevices`), so everything downstream (primary pick, tabs, pieces, estimates, health alarms) treats them alike. With no `TW_API_KEY` the ThermoWorks call is skipped; the "key is not set" message only shows when nothing else is connected.
- KV `grill` holds the last `{setpoint, mode, pellets, at, source_id}` from a sender. A changed set temperature calls `setSmokerTemp(…, 'device')`. `grillState` hides it after 15 minutes without an update.
- `GET /api/thermometers` feeds the page: ThermoWorks key status, devices with probes, addresses (never tokens) and the grill.
- Not built yet: probe names from senders on the dashboard, channels 5 to 8 on the dashboard. PiFire commands are built: see Smoker control.
- Tests: `node cloud/sources.test.mjs` (separate process).

## Smoker control (PiFire)

`cloud/src/grillcontrol.js` (built after `sources.js`) and the folder `pi/`. Reference for people: `pi/README.md`.

```
PiFire on the grill's Pi  <-->  pi/smokebook_pifire.py ("the link")  -->  this site
   (stock, no password)         reads PiFire every 5 s                    POST /ingest/<token>           readings + grill state
   runs the fire                asks the site every 15 s                  GET  /ingest/<token>/commands  "anything for me?"
```

**Why this shape.** PiFire's API has no login, so it must never face the internet, and a Worker cannot reach into a house anyway. So the site never calls the grill. The link calls out, with the PiFire thermometer address as its only credential. PiFire stays stock: the owner never opens its pages, updates stay possible, and if the link, the Wi-Fi or the site stops, PiFire carries on.

**The owner's rules** (2026-11-29). They are also at the top of `grillcontrol.js`. Do not add limits beyond them.

| Rule | Where it lives |
|---|---|
| Claude changes fire settings on its own judgment, no asking. Each change is a cook note. | `grillResults` writes `commandNote` (who, and Claude's `reason`). Tool descriptions tell Claude to act, then tell the cook. |
| A remote start takes one yes. | `requestGrill` returns `needs_confirmation` unless `confirmed: true`. The pages ask it themselves. |
| Pi offline: the grill holds its last setting. | Nothing to do: PiFire runs alone. `GRILL_CMD_TTL_MS` drops a change not picked up in 5 minutes so it cannot land late. `grillState` keeps a controller on show for a day, marked not reachable. |
| PiFire's 550° Error stays, plus a Smoke Book alarm. | `grillWatch`: emergency push on Error, on a probe reading at or over PiFire's max while not stopped, and on PiFire going quiet with a fire on. Sent even with alarms switched off. |
| No other hard rules. | A temperature must be 100 to 600°F. Nothing else is checked here. |

**A change, start to end.** `requestGrill` (from `POST /api/grill/command` or a connector tool) adds `{id, action, by, reason, status:'waiting'}` to `kv` `grillControl` (`{seq, commands}`; a newer ask of the same kind replaces one still waiting; the last 10 finished are kept). `grillPickup` hands waiting ones over on the link's next call and marks them `sent`. The link does it (`run_command`), reads PiFire back until it shows, and posts `command_results` with its next reading; `ingest` takes those first and never skips them as "too soon". `grillResults` marks `done` (cook note, source `setpoint`) or `failed` (event with the link's own words). `expired` = never picked up; `unconfirmed` = picked up, no answer in 5 minutes. Connector tools wait up to 25 seconds (`GRILL_WAIT_MS`) so Claude's answer says what happened.

**Actions** (`GRILL_ACTIONS`) and the PiFire call the link makes:

| Action | PiFire | Notes |
|---|---|---|
| `start` (+ `temp`) | `/api/set/mode/startup` | Only from Stop. The link remembers `temp` and sends Hold when PiFire leaves Startup. PiFire's own "after startup" setting is not touched, so a start at the grill behaves as the owner set it. |
| `set_temp` | `/api/set/mode/hold/<t>` | Smoke or Hold only. During Startup or Reignite it is kept and applied after (result `deferred`), because switching to Hold would cut ignition short. Refused when off: Hold with no fire feeds pellets. |
| `smoke` | `/api/set/mode/smoke` | |
| `shutdown` | `/api/set/mode/shutdown` | Fan runs, then Stop. |
| `stop` | `/api/set/mode/stop` | Everything off now. Also clears Error. |
| `relight` | `/api/set/mode/reignite` | From Smoke, Hold or Error. The link puts the set temperature back after. |
| `prime` | `/api/set/mode/prime/<grams>` | Only from Stop. |
| `smoke_plus`, `p_mode` | `/api/set/splus/<bool>`, `/api/set/pmode/<n>` | |
| `pi_off` | `/api/cmd/shutdown` | Turns the Pi itself off (the knob's Power Menu > Shutdown). Needs `confirmed: true`, because nothing reaches the grill until its switch is cycled. Refused by the link while a fire is on. Sends a last card backup first. Owner asked for it 2026-12-03 so the card is quiet before he flips the switch. |

**What the link reports** (`grill` in the body, cleaned by `cleanGrillStatus` into `kv` `grill`): `controller:'pifire'`, `can_control`, `mode` (PiFire's: Stop, Startup, Smoke, Hold, Shutdown, Reignite, Prime, Error; or `No answer`), `setpoint` (Hold only), `pellets`, `smoke_plus`, `p_mode`, `outputs`, `grill_temp`, `max_temp`, `after_start`, `startup_left`, `error`, `version`. PiFire does not say why it went to Error, so the link words it from the last reading it saw.

**At the grill.** `grillChanges` compares each report with the one before. PiFire's own steps (startup finished, shutdown finished) are events. Anything no change from here explains (`grillExplains`) is a note ending "at the grill". The set temperature itself is logged by the existing `setSmokerTemp(…, 'device')`, which skips its own note when one nearby already names the number.

**Simple helpers.** A sender with `grill.can_set` (the Green Mountain script) can only take `set_temp`. It gets one `command: {id, setpoint, units}` and answers `command_result`. Same book, same notes.

**Pages.** `/api/state.grill` carries `control: {online, minutes_old, commands}` (`grillControlView`). Desktop: `controlPanel()` in `shared/monitor.js`, a fold under the heat setting. Phone: tile kind `control` and sheet `control` in `phone.html`. Both hide in a replay and on a shared cook.

**Reads and writes.** The 15-second ask is two row reads and no write. A reading is about six writes. A day with the link running is about 15,000 reads and 5,000 writes. A page refresh adds one `kv` read, only when a controller is linked.

**Tests.** `node cloud/grillcontrol.test.mjs` (site side, pretend link). `node pi/e2e.test.mjs` (the real link, a pretend PiFire `pi/mock_pifire.py` built from PiFire v1.10.10 source, the real worker). **Not yet run against a real PiFire.** When PiFire is updated, check `blueprints/api/routes.py` and `process_command` in `common/common.py` for changes to `/api/current` and `/api/set/...`.

## Grill screen (PiFire's own screen and knob)

`pi/screen/`: `smokebook_240x320e.py`, `assets/` (fonts, logo), `install-screen.sh`, `render_test.py`.

**Why.** The owner wanted the screen on the grill to match the site (2026-12-04). It is also the one way to run the grill with no phone, so it must never break.

**How PiFire draws.** `display/st7789_240x320e.py` drives the screen and KY-040 knob; `display/base_240x320.py` draws everything with Pillow and hard-codes colors, font (`trebuc.ttf`) and layout. The display loop redraws the dashboard about every 0.1 s. Knob turns call `_menu_display(action)`, which both acts (writes PiFire's control: Startup, Hold, Smoke, Prime, Power...) and draws.

**How ours hooks in.** `Display(StockDisplay)` overrides `_display_splash`, `_display_text`, `_display_network`, `_display_current` and `_menu_display`.
- Each draw goes through `_sb_guard`: an error is logged once ("Smoke Book screen: ... failed") and that screen uses PiFire's stock drawing from then on.
- `_menu_display` sets `_sb_quiet`, calls PiFire's own `_menu_display` (so every action stays PiFire's), then draws our list from `self.menu['current']`. While quiet, `_display_canvas` does nothing and `_draw_text` returns a 1x1 blank, so the hidden stock drawing costs almost nothing and can't fail on a missing font.
- Fonts and logo sizes are loaded once (`_sb_font` cache). Stock loads fonts every frame, so ours is cheaper on the Zero W.
- Colors are the site's CSS values in `C`. Change them in both places. Owner's choices: list menus, no quick-pick temperatures on the set-temp screen, big text (nothing under 16 px; the 2 inch screen is about 200 dots per inch, so site sizes are unreadable).
- The screen driver is not touched, so the blank-screen fix in `pi/pifire-setup/PI-SETUP-STEPS.md` (made in PiFire's driver) still applies, and must be redone after a PiFire update.

**Turning it on.** `install-screen.sh` copies into `/usr/local/bin/pifire/display/` and `static/smokebook/`, gives `display.config.smokebook_240x320e` a copy of the stock module's config (control.py needs that entry or it loads no screen), sets `modules.display`, restarts `control`. `off` sets it back to `st7789_240x320e`. PiFire's `deep_update` keeps the extra config key across its own settings upgrades.

**After a PiFire update** check `base_240x320.py` for renamed methods or menu keys (`_menu_display`, `self.menu[...]`, `in_data`/`status_data` fields). Run `python3 pi/screen/render_test.py <PiFire folder>`.

## Card backup (PiFire Pi)

`cloud/src/pibackup.js` (built after `pellets.js`), `Backup` in `pi/smokebook_pifire.py`, `pi/restore-settings.sh`.

**Why.** The owner turns the grill off at its switch (2026-12-03), so the Pi's card can corrupt. A whole-card image is GBs, too big for the free plan, and goes stale. So: one image on the owner's computer and cloud drive, made once after setup, plus what changes after it (PiFire's `settings.json` and `pelletdb.json`) kept here.

| Path | What |
|---|---|
| `POST /ingest/<token>/backup` | The link, every 10 minutes it looks; sends when the files changed (at most every 30 minutes, `BACKUP_GAP`) and once a day. Body `{files:{name:text}, info:{pifire, link, host, reason}}`. At most 20 files, 1.5 MB. |
| `GET /ingest/<token>/backup` | The newest one with its files, for `restore-settings.sh` (which reads the address from `/etc/smokebook-pifire.env`). |
| `GET /api/pibackup/download?id=` | The owner's copy as one JSON file (Smokers > Upkeep). |

- Table `pi_backups`. The same content only moves `checked_at` (one write a day). The newest 10 different ones per Pi are kept. Only the first one is logged as an event.
- `settings.json` can hold the owner's notification keys. So a backup is never in `/api/state`, a public route or the bridge, and `pi_backups` is on `query_db`'s deny list (`connector.js`). The Smokers page gets names, sizes and times only (`backupSummary`).
- The link reads the files from `PIFIRE_DIR` (default `/usr/local/bin/pifire`); if `settings.json` can't be read it asks PiFire's `GET /api/settings`. `setup/` files (`config.txt`, the watchdog drop-in, the venv's package list) are for a rebuild by hand; restore puts back only the two PiFire files, then restarts `control` and `webapp` so PiFire's Redis copy is refreshed.
- A backup never stops the link: errors are logged and tried again in 10 minutes.
- Tests: `node pi/e2e.test.mjs` (stored, not stored twice, changed, wrong address, download, not in `/api/state`, closed to `query_db`). **`restore-settings.sh` has not been run on a real Pi.**

## The Connect box (brand accounts)

`cloud/src/connect.js`. A brand with its own cloud (MEATER, FireBoard) is signed in to from the Thermometers page.

- `POST /api/connections {brand,label,email,password}` signs in once (`connectLogin`), makes a `sources` row for the account, and stores the token in `connections.secret`, encrypted with AES-GCM under a key made from the `VAULT_KEY` secret. The password and email are not stored.
- `pollConnections` runs at the top of the every-minute `tick`. `connectRead` turns the brand's answer into the same body a pushed thermometer sends, and `ingestBody` (in `sources.js`) does the rest. So probes, tabs, pieces and alarms need no brand code.
- A failure is written to `connections.last_error` in plain words and the connection rests five minutes. It never stops the rest of the tick.
- Removing the source (`/api/sources/delete`) removes the connection row.
- To add a brand: one entry in `CONNECT_BRANDS` and `SOURCE_KINDS`, a branch in `connectLogin` and `connectRead`, a catalog entry in `thermometers.html`, a section in THERMOMETERS.md, and a case in `cloud/connect.test.mjs`.
- Never return `connections.secret` from any route or tool.

## Phone view

- `cloud/src/phone.html` is a second, self-contained page at `/phone`. It reads the same `/api/state` and posts to the same `/api/*` routes as the dashboard. It does not use `shared/monitor.js`, so the desktop dashboard is untouched.
- A small script in the head of the dashboard page (in `cloud/build.mjs`) sends screens 700 px wide or less to `/phone`, unless the address has `?classic` or the cook chose Classic view (`localStorage sb_view`). The dashboard has a "Phone view" button to go back.
- Home is a 4-column grid of tiles. Sizes: Small 1x1, Medium 2x2, Wide 4x2, Strip 4x1. Each kind of tile lists the sizes it allows in `SIZES`. Tile keys: `grill`, `piece:<name>`, `probe|<device>|<channel>`, `wrapped`, `pulled`, `addnote`, `alarms`, `notes`, `plan`, `claude`, `pellets`, `control`.
- Press and hold a tile to rearrange: drag to move, tap the size chip to change size, x to remove, "Add a tile" to add. A Medium tile dropped beside a Wide one shrinks the Wide one so they sit side by side.
- The layout is one per site, not per phone: `POST /api/layout` cleans it and saves KV `phoneLayout`; `/api/state` returns it as `phoneLayout`. A copy in `localStorage sb_layout` makes the first paint instant.
- Pieces key by name, so a layout survives from cook to cook ("Brisket" stays where it was put).
- Notes are saved with the time picked in the note sheet (`/api/notes {text,t}`), default now.
- **Every feature gets its own tile.** A new feature on the phone adds a tile kind: an entry in `SIZES`, a branch in `tileHtml`, and a row in the "Add a tile" sheet. Do not bundle features into one tile; the cook places each one himself. Wrapped, Pulled, Note and Alarms are separate tiles for this reason. Exception (owner, 9.26): the smoker is one tile. The `grill` tile opens the smoker page with its panel; there is no separate control tile.
- One interactive graph per page (`chartBox` and `chart`): finger scrub (`scrub`), left slider for temperature zoom (`U.gz`), right slider and chips for the time span (`U.range`, hours or `'all'`). The grill graph draws the safe zone band (pit channel low and high) and the set-temperature steps; piece graphs draw the finish line and stall.
- Notes on graphs (`noteAbout`, `pinsFor`): a note that contains a piece's name belongs to that piece; a note starting "Grill:" or a setting change belongs to the grill; anything else is about the whole cook and shows on every graph. The note sheet's "About" choice adds the prefix. There is no piece column on notes.
- Grill page stats (10-minute and hour average, low and high, share of time in the safe zone) are computed in the page from the minute rows, like the dashboard's pit panel.
- Saved cooks: `POST /api/cooks/again {id}` (`cookAgain`) starts a new cook with the same name and pieces, no probes. `POST /api/cooks/delete {id}` (`deleteCook`) removes a finished cook with its pieces and questions; readings and notes are a plain timeline and stay.
- Colors are the dashboard's palette. The desktop dashboard has no tiles and is not changed by any of this.
- Tests: `node cloud/phone.test.mjs`.


## Database reads (the free daily limit)

Cloudflare's free database allows 5 million rows read and 100,000 rows written a day. Three things keep a cook day far under that:

- **Graph history** goes through `liveRows` (`cloud/src/server.js`): a worker remembers what it read and asks only for the newest few minutes.
- **Notes and alarm history** go through `revRows`: triggers bump `rev/notes` and `rev/events` in `kv` on every insert, update and delete, and a refresh reuses its list while the number is unchanged. Write to those tables any way you like; the triggers catch it.
- **A fresh worker reads everything once.** The live site starts a fresh worker about 26 times an hour, so "read once" still happens often. Keep full reads bounded by the cook or a time window.

`node cloud/reads.sim.mjs` estimates a whole cook day by cause (`TOP=10` lists the biggest queries; `HOURS`, `DEVICES`, `SCREENS`, `EVENTS`, `COLD` change the day). Run it after changing anything that runs on every refresh or every minute.

## Pellets

`cloud/src/pellets.js` (built after `grillcontrol.js`). Pounds burned, cost, and when the hopper runs out. It only reads and predicts; it never commands the grill.

```
PiFire auger pin --AugerClock (link, ~1 s)--> grill.auger_s --> kv pellets.live.total_s --> pellet_log (5 min) --> cook_pellets (end of cook) --> model
PiFire /api/hopper (level %) ---------------> grill.pellets --> 10-min median, refill = +15 points
Open-Meteo (every 30 min while cooking) ----> weather table + kv weatherNow (with 48 h hourly forecast)
```

**Why the auger and not the level sensor.** Auger seconds x grams per second is pounds fed, smooth and exact once grams per second is weighed. The VL53L0X reads one spot on a lumpy, tunneling pile. The sensor is used for pounds left (through `level_points`, weigh-test pairs of % and pounds; a straight line until then) and to spot refills. PiFire saves its own auger count only when a mode ends, so the link counts live, at jittered times so it can't alias with PiFire's auger cycle. `auger_boot` changes when the link restarts so the site total never goes backwards.

**The model.** lb/hr = a + b*(set - outside) + c*(set - outside)*wind/10. `fitPelletModel` adds the starting guess `PELLET_PRIOR` as 4 hours of pretend windows over a grid of conditions, then real 30-minute steady windows (Hold or Smoke, same setting, 20+ minutes after lighting, no lid open, no gap). Smoke mode counts as 170°. No weather = 60° and calm. Refit at every `endCook` from the last 40 auger-measured cooks. Windows are stored as auger seconds, so a new grams-per-second figure re-scales the past. `rel_err` (typical miss) sets the prediction window (12% to 40%).

**Live prediction** (`pelletView`, in `/api/state.pellets` and `get_pellets`). Pounds left: sensor if fresh, else last fill minus burned since (auger, or the model for a Signals-only cook). Rate: model at the set temperature and the forecast hour, times today's factor (last hour measured / model, held to 0.6 to 1.6, after 45 minutes steady). `runOut` steps 15 minutes at a time. `refill_by` = early end - 30 min. `pelletTick` (every minute while a cook or the grill is on) fetches weather and rings the refill alarm once per fill at `alarm_at` = early end - `alarm_lead_min`. The window narrows as the hopper empties, so `alarm_at` drifts a little later through the night; it rings when the clock reaches it.

**Per cook** (`pelletEndCook` -> `cook_pellets.data`): lb, method (`auger` or `estimate`), startup_lb, cost, brand, price_per_lb, weather, lid opens, fills, sensor_lb (level start + sensor refills - level end), steady_actual_lb vs steady_predicted_lb (before the cook was learned), windows.

**Calibration check** (`calibrationCheck`, tool `calibration_check`). The "system calibration check" the owner asked for: model misses by cook, auger vs sensor ratio (same direction every cook = grams per second or level map off, with the suggested number), brands vs model, wind effect, startup lb, `smokerView` dial offsets, weather status, and a `to_do` list. It changes nothing; Claude proposes, the cook agrees, then `pellet_settings` or `update_smoker`.

**Settings** (`kv pellets.cfg`, tool `pellet_settings`, `POST /api/pellets/settings`): hopper_lb (8), bag_lb, bag_price, brand, location (ZIP via zippopotam.us, or lat,lon; database only, never the repo), alarm, alarm_lead_min (60), gps / prime_test, level_point.

**Refills without a scale** (9.27): `logPelletFill` takes `full: true`, `cups` (`CUP_LB` = 0.33 lb a level cup) or `lb`. Day to day nothing is weighed; the weigh tests only sharpen it.

**Routes:** `POST /api/pellets/fill`, `/api/pellets/settings`, `/api/pellets/plan`. All behind the PIN like other posts.

**Known limits.** Tunneling (pellets bridge over the auger) starves the fire with pellets showing; no forecast sees it, so the fire-out alarm stays the backstop. Startup burn is learned separately. A cover or blanket is not a model input; a note lets the calibration check explain the miss.

**Tests:** `node cloud/pellets.test.mjs`, and the auger clock in `node pi/e2e.test.mjs`.

### Probe calibration

`cloud/src/probecal.js`. One `kv` row `probeCal`: `{"<device_id>|<channel>": {points:[[raw, true]...], at}}`. `ingestBody` (sources.js) runs `calCorrect` on every pushed reading, so samples, graphs, pieces and alarms all see the corrected number; the raw one is kept in `pushDevices[id].raw`. Tool `calibrate_probe` (step ice, boil, clear, list) takes the probe's latest raw reading. Ice = 32°F. Boil = `boilingF(surface_pressure)` from Open-Meteo at the pellet location, else 212°F, or `true_f`. Why in Smoke Book and not PiFire: PiFire has no per-probe offset, only its tuner page. Step `reference` (`true_f`) adds a point from a trusted probe beside it (the cross-check). A grill-probe (CH 1) calibration also changes what is sent to PiFire, so the real pit lands on the setting (see Smokers, "Grill probe adjustment"). ThermoWorks probes are not touched (ThermoWorks calibrates in its own app).

## Smokers

`cloud/src/smokers.js`, page `cloud/src/smokers.html` (`/smokers`, menu line "Smokers"). One `kv` row, `smokers`: `{active, next, list:[{id, name, device_id, pit_channel, profile:{"225":{n, avg, lo, hi, sw, cooks, manual, manual_source}}, maint:{...}}]}`. `smokerBook` memoizes it for 2 s (`smokerMemo`, cleared by `kvSet('smokers')`) because many paths read it per request.

- `cooks.smoker_id` says which smoker a cook was on. It is set when the cook starts and follows the choice if the smoker is changed mid-cook.
- `endCook()` calls `learnFromCook()`, which folds `cookSetpointStats()` into that smoker with `learnInto()` (weighted by readings; a setting needs 40 settled readings to count). Each cook's result per setting is also kept in KV `smokerHist/<id>` (last 12: avg, offset, swing, minutes to reach) for the drift chart.
- `smokerExpect()` decides what to show for a setting: measured wins once there are 120 settled readings, otherwise a typed-in number, otherwise measured.
- The dashboard gets `state.smoker` (`smokerView()`): the smoker in use (with `device_id`), the list, and one line per setting. The desktop draws it as the **smoker strip** (`smokerStrip()` in shared/monitor.js) above the probe cards: name, mode, pellets, cross-check, and **Control**, which opens the smoker panel. The pit is not repeated there; its card is right below.
- **The smoker panel** (`cloud/src/grillpanel.js`, pasted into pages by `/* GRILL_PANEL */` in build.mjs; `window.GrillPanel.html/bind/sync`). The front of the smoker, laid out from the owner's drawing (9.27): pit temperature large; the last hour as a graph with the target dashed (`chart()`, HTML labels over a stretched SVG so they stay readable); the target with a dial (`[data-gp-knob]`, drag or arrow keys, 225 at the top, only moves `U.want`), − / + and 180 / 225 / 250, and Set when it differs; a bar with Cook mode (Temperature / Smoke), Smoke Plus switch, Relight, Shut down (Start and Prime when off); meat probes as a table with Assign (`POST /api/pieces/probe`); the hopper as a bar with the pellet brand. Each heading in it has an info bubble (`ii('key')`; cookMode and smokePlus are worded from PiFire's control.py, check there before rewording). Layout follows the panel's own width (container queries), so the same code fits the page, the pop-up and the phone. It is the only place the grill is controlled or the dial setting is logged. Drawn in three places from the same code: the Smokers page's first tab, the dashboard's Control pop-up (`openPanel`, a `<dialog>`), and the top of the phone's smoker page. It reads only `/api/state` fields. With a controller it posts `/api/grill/command` (start, shut down and stop ask once inside the panel; no `prompt()` or `confirm()`); without one, "Dial is on" posts `/api/setpoint`. Why (owner): "as if you're looking at the front of a smoker panel", and no second copy of the controls anywhere. It replaced the dashboard's Smoker control fold, the Settings page's Smokers section, the phone's Smoker control tile and sheet, and the phone's heat-setting box.
- **The Smokers page** reads `GET /api/smokers/page?id=` (`smokerPage()`). Address `#<smoker id>/<tab>`. Tabs: **Panel** (the smoker panel; reads `/api/state?since=` every 30 s while the tab is visible), **Probes** (ice/boil wizard via `POST /api/probecal`, cross-check pairs, "How steady the pit holds": plus or minus and hot or cool per setting from `P.runs`, thermometer pick), **Pellets** (Filled it to the top / Add cups via `POST /api/pellets/fill`, usual burn, pounds per cook), **Upkeep**, **Build & history** (rename/remove, hardware notes, log). No summary card on top: the picker's name and the tabs are the header, so nothing on the page is shown twice. There was a **How it runs** tab until 9.27. With a controller the grill holds its setting, so the per-setting learning (`smokerView` profile, still rebuilt at every cook end and by `update_smoker` relearn) is shown only as the small hold card on Probes, and the dashboard's heat-setting fold (`smokerPanel()` in monitor.js) is drawn only for a smoker with no controller. Nothing about how a grill holds is built in: it is measured per smoker, because other people connect other grills.
- **Upkeep.** `MAINT` items with a default every-N burn hours: firepot 20, grease 30, RTD clean 30, deep clean 60. Burn hours come from cooks on that smoker since the last `maintained`. Actions `maintained`, `maint_every`.
- **Notes and log.** KV `smokerNotes/<id>` (hardware notes, 8000 chars) and `smokerLog/<id>` (last 200: thermometer set, calibrations, maintenance, your own lines).
- `updateSmokers` actions: add, rename, remove, active, manual, thermometer (`device_id` or null, `pit_channel`), notes, log, maintained, maint_every. Website `POST /api/smokers`. Connector tools: `get_smokers`, `update_smoker`, `get_smoker_page`.
- **Grill probe adjustment.** When PiFire's grill probe (CH 1) has a calibration, `requestGrill` works out what PiFire must be told so the real pit lands on the asked setting (`grillCal`, `calInverse`) and sends that (`c.send`); `commandNote` says so ("Sent 238° to PiFire, because its grill probe reads 13° low"). The setpoint PiFire reports back is shown corrected (`setpoint_raw` keeps PiFire's own). A setting changed on the grill's knob can't be adjusted; it shows corrected. Why: the owner never opens PiFire's tuner page, and the fire must hold the true temperature.
- **Cook start.** PiFire going into Startup starts a cook on its own when the active smoker's thermometer is that PiFire (`sources.js`). The old rule (10 minutes over 150°) still covers Signals-only cooks.
- Phone: the `grill` tile carries the smoker's name and opens the smoker page (panel on top, then the pit graph). Tiles `smokers` (opens `/smokers#id`) and `crosscheck`.

## Past cook replay

A finished cook is shown by the same code that shows a live one. Nothing has a separate "report" layout.

- **Addresses.** Desktop `/?cook=ID`. Phone `/phone?cook=ID`, or tap a cook in Past cooks. The narrow-screen redirect keeps `cook=`.
- **One fetch.** `GET /api/replay/:id` (`replayData` in `cloud/src/cooks.js`) returns the whole cook: readings thinned to `REPLAY_MAX` (4,000), pieces and their probes (current and past), notes, events, setpoints, settings, device labels, the smoker and cut profiles. After that, scrubbing reads nothing from the database.
- **The engine.** `cloud/src/replay.js` is `window.SmokeReplay`. `load(id)` fetches the cook, `seek(t)` moves the clock, and `state()` returns an object shaped like `/api/state` as it would have been at that time, plus `replay:{at,start,end,id}`. `marks()` lists the timeline markers and `jump(±1)` moves between them.
- **One copy of the math.** `cloud/build.mjs` cuts the pure functions out of `estimate.js` (up to `// End pure estimate.`), `phase2.js` (plan back, up to `// End plan back.`) and `setpoints.js`, and pastes them into the engine at `/* REPLAY_PURE */`. Keep those functions free of `env` and the database, and keep the markers.
- **The clock.** In `shared/monitor.js` and `cloud/src/phone.html`, `clock()` returns the replay time in a replay and `Date.now()` otherwise. Anything that draws "now" must use `clock()`.
- **Read only, with five saves.** In a replay the readings and the cook itself never change. Only these go to the server: `POST /api/notes` (with `t`, the moment shown), `POST /api/cooks/after`, `POST /api/pieces/seasoning` (the Seasoning card on Overview), and `POST /api/recipes/from-cook` and `/api/recipes/link` (the Recipe section's Build and Update buttons, which then open the cookbook). None are offered on a shared cook (`SH`).
- **Swapped probes.** A piece's line and estimate use every probe it had (`probes` and `past_probes`). An earlier probe counts until its replacement first reads, or until another piece that holds that channel now went on (`pastEnd` in `replay.js`). There is no polling, no siren, no saved stall state and no saved graph range. Live-only controls (alarms, setpoint, wrap, pull, rename) are hidden.
- **After the cook.** `cooks.next_time`, `cooks.review`, `cooks.review_at`. `saveAfterCook` saves stars, outcome and next time. The `save_cook_review` connector tool saves the review, shown as "AI review".
- **Three sections.** A past cook has a back arrow to `/cooks` and a menu bar (`rpTabs`, state `st.rpTab` on the desktop and `U.rpTab` on the phone): **Overview** (`overviewPage` / `rpOverview`: the key numbers from `SmokeReplay.facts()`, one graph of the pit and every piece from `SmokeReplay.lines()` with key moments folded under it, then My review and the AI review), **Replay** (the live dashboard or tiles at the moment on the slim timeline) and **Recipe** (`recipePage` / `rpRecipe`; the buttons wait on the cookbook). Only Replay runs the live drawing code. The desktop Overview graph reads its lines under the pointer by editing the page in place (`wireOver`), never by a full redraw, and labels the closest line at the point. On the phone these are sections of the past cook, not home tiles.
- **Tests.** `node cloud/replay.test.mjs`.

### Somebody else's cook in the same view
The replay engine can load a cook from three places (`SmokeReplay.load`): this site's log (`/api/replay/12`), a friend's site (`f<friend>-<uid>`, through `/api/feed/replay`, which makes one signed call to `/bridge/v1/replay/<uid>` on the owner's site) and this site's public copy (`p-<uid>`, `/api/public/replay/<uid>`). The last two come back with a `shared` object (`{kind, name, back, home}`), and the dashboard and phone read it as `SH`: no note bar, no saves, the owner's review shown read only, and for `kind: 'public'` no app menu. `sharedReplay` in `cloud/src/bridge.js` builds the body (format 2): ids renumbered, device ids replaced, settings cut down; the public copy also drops notes, the log and the AI review. `cleanReplay` rebuilds whatever another site sent before a page draws it. The Friends page opens full by default and remembers "Simple view" per device (`sb_cookview`); the public page opens the short summary first.

### Sharing one cook or recipe
The Share page lives in `cloud/src/feed.html` (`sharePage`, `#share-cook-<id>` / `#share-recipe-<id>`), fed by `GET /api/share` (`shareState` in `cloud/src/bridge.js`). Three ways out: Friends (the existing visibility), a public link (`/public#c-<uid>` or `#r-<uid>`; for cooks `cook_shares.detail` switches notes and the AI review on for the public copy) and a private link with a PIN (`share_links`: `createShareLink`, `removeShareLink`, `openShareLink`). A visitor's page reads a private link only through `POST /api/public/share` with the token and PIN; `view: 'replay'` returns the whole cook for the Past Cook view (`s-<token>` in `SmokeReplay.load`). The gate lets `/?cook=s-<token>` through the same way as `p-<uid>`.

## Cookbook

`cloud/src/recipes.js` and the page `cloud/src/cookbook.html` (`/cookbook`, with `#recipe-ID`, `#recipe-ID-vN`, `#edit-ID`, `#new`).

- **Cook, recipe, version.** A cook is what happened and is never changed by the cookbook. A recipe is how to do it again. A version is the recipe after a change, with a line on what changed.
- **Tables.** `recipes` (one row each: title, who can see it, current version, a small `card` JSON the list shows, a random `uid`), `recipe_versions` (the full body per version), `recipe_tags` (kind + tag, rebuilt on every save), `recipe_cooks` (cook → recipe and version), `recipe_photos` (one shrunk photo as base64).
- **The body** is one JSON object, `format: 1` (`cleanRecipe()` is the only way in). It is also what sharing between sites will send, so it never holds a device, a key or a dial setting. Step temperatures are real cooking temperatures.
- **Dial hints** are worked out when a recipe is read (`dialFor()` on the smoker in use), never stored.
- **Tags** come from the body (`recipeCard()`, `recipeTagRows()`): method, protein, cut, cooker, length, plus the cook's own.
- **Drafting** (`draftFromCook()`) is plain math on the cook record. No AI calls.
- **Routes.** `GET /api/recipes`, `GET /api/recipes/ID[?version=N]`, `GET /recipe-photo/UID`; `POST /api/recipes` (create or new version), `/api/recipes/from-cook`, `/link`, `/visibility`, `/photo`, `/cook`, `/delete`, `/profile`. Connector tools: `list_recipes`, `get_recipe`, `recipe_from_cook`, `save_recipe`, `cook_recipe`.
- **Reads.** The list is one row per recipe plus one grouped count. Photos are read only when the picture is asked for, and are cached by the browser.
- Tests: `node cloud/recipes.test.mjs`.

### Seasoning
A recipe body has `seasoning`: `{rub, binder, brine, injection, spritz, sauce, when, notes}`, all optional text. A piece carries the same things in its own columns (`rub`, `binder`, `brine`, `injection`, `spritz`, `sauce`, `seasoned_when`); `PIECE_SEASONING` in `recipes.js` maps between them. `POST /api/pieces/seasoning {id, seasoning}` writes them on any cook, running or finished. `draftFromCook` copies piece seasoning into the recipe and `cookRecipe` copies it back onto a new cook.

## Public page and the device lock

`cloud/src/access.js` and the page `cloud/src/public.html` (`/public`; it borrows the cookbook's styles at build time).

- **Switch.** `kv` key `access` = `{public: bool}`. Off by default. `POST /api/access {public}` (PIN needed). It refuses to turn on without `ADMIN_PIN`.
- **Gate.** `accessGate()` runs first on every request. With the switch on, a request with no remembered device and no `x-pin` header gets: the public page at `/`, a redirect to `/` for app pages (`ACCESS_PAGES`), and `401 {locked:true}` for everything else. Always open: `/public`, `/api/public*`, `/api/unlock`, `/api/lock`, `/recipe-photo/<uid>`, the icons and manifest, `/ingest/<token>`, `/mcp/<token>`.
- **Remembered device.** `POST /api/unlock {pin}` sets cookie `sb_dev` = random id + HMAC-SHA-256 of it. The key is a random secret (`kv` `deviceSecret`) joined with the PIN, so a new PIN signs everyone out. `deviceOk()` also stands in for the PIN header on POSTs. `POST /api/lock` forgets this device.
- **Wrong tries.** `kv` `unlockTries` = `{n, level, until}`. Five wrong in a row start a wait from `UNLOCK_WAITS`.
- **What a visitor can read.** `GET /api/public` (public recipe cards, by `uid`, no ids) and `GET /api/public/recipes/<uid>` (the recipe body, cook titles and dates, and a thinned temperature graph). No dial settings, devices or notes.
- **Reads.** The switch and secret are cached per database for a minute, so the gate adds no reads to most requests.
- Tests: `node cloud/access.test.mjs`.

## Friends and the bridge
Separate Smoke Book sites share through `cloud/src/bridge.js`. There is no hub.
- **Tables:** `friends` (pairing id, name, address, shared key, status, badge, plus the friend's photo id and profile as of the last Refresh), `feed_items` (friends' posts as of the last Refresh, each with its thread as last seen), `likes` and `comments` (smoke rings and comments on this site's own posts; `friend_id` 0 is the owner), `cook_shares` (which cooks are shared, and the small card graph `spark`), `ideas`, `profile_photo` (one row).
- **Connecting:** `POST /api/friends/invite` makes a code: `sb1.` plus the site address, the owner's name, a pairing id and a fresh key. The other site's `POST /api/friends/accept` calls `/bridge/v1/accept` on the first site, signed with that key. Codes work once, for 7 days.
- **Signed requests:** headers `x-sb-pair`, `x-sb-time`, `x-sb-sign` (HMAC-SHA-256 of method, path, time and body). More than 5 minutes old is refused.
- **What a friend's site may ask** (`/bridge/v1/...`): `feed` (the profile and everything marked Friends or Public, each post with its thread as that friend sees it), `recipe/<uid>`, `cook/<uid>`, `like`, `comment`, `comment/delete`, `ping`. Nothing else, and never anything private.
- **Where a thread lives:** on the site that owns the post, and nowhere else. A friend's smoke ring or comment is one signed call to that site, which answers with the whole thread. So two friends of the owner see each other's comments there without being connected: they get a name and a photo address, never the other site's address or key. Replies are one level deep (`commentParent`). The owner can delete any comment on their post; a friend only their own.
- **When this site calls out:** Refresh (`/api/feed/refresh`, one call per friend), opening an item (`/api/feed/item`), a smoke ring (`/api/feed/like`), a comment, reply or delete (`/api/feed/comment`, `/api/feed/comment/delete`), saving a recipe (`/api/feed/save`), one `ping` per friend when something is first shared, and one `ping` to the other people in a thread when a comment lands on it (`pingThread`). A ping only lights a badge.
- **Profile:** name, bio, place and cooker live in the `cookbook` setting (`saveProfile`, `myProfile`, `/api/profile`). The photo is cropped and shrunk in the browser, stored in `profile_photo`, and served at `/profile-photo/<uid>` to anyone with the address (that is how a friend's page shows it). The stats board (`profileStats`) is counted from `cooks`, `pieces` and `recipes`; nothing is typed in. Friends get it with Refresh. The public page shows it only while "Show my numbers on my public page" is on.
- **The page:** `cloud/src/feed.html` at `/feed`, three tabs: Feed (posts from friends and your own, newest first), You (`#you`, profile, stats board, share a cook, ideas, your posts; `#edit` to change it) and People (`#people`, leaderboard, friends, invites; `#person-<id>` for one friend). It reads `/api/feed`, which only reads this site's own database. Taps are handled by one listener each for click, submit and change. `#post` is where a cook gets its Private / Friends / Public switch and ideas are written. Default faces are `guySvg` (three guys, `avatar` 1 to 3, sent with the profile and with every ring and comment). A cook that ends is shared with friends by `autoShareCook` unless the profile's `share_cooks` is `private`.
- **The badge:** `friendsBadge` in `/api/state`, remembered in memory for five minutes.
- **Format:** bodies are format 1 (the recipe body in `recipes.js`, the cook in `sharedCook`). Other people's copies may run older code, so add fields rather than change them, and bump the number for anything that breaks.
- **Same Cloudflare account:** two Workers on one account cannot call each other over workers.dev. Each person's site is on their own account, so this only matters for testing.

## Desktop layout

The desktop dashboard is still `shared/monitor.js`. On the website (cloud mode) it draws inside a frame:

- **Left menu**: `smokeShellNav()` and `SMOKE_SHELL_CSS` sit in the "Appearance" block at the top of `shared/monitor.js`. `cloud/build.mjs` copies that block into the cook log, history and thermometers pages, and each calls `mountSmokeShell('<name>')`. One menu, every page. Phones skip it.
- **Top bar and tools row**: `shellTop()` (cook name, Questions, Pieces, Edit cook, End cook) and `shellTools()` (note box, alarm switch).
- **Settings page**: `settingsPage()`, shown when the address ends in `#settings`. It reuses `alarmsPanel(true)`, `phoneSettings(true)` and `limits(n, true)`, the same functions the old fold-out panels used.
- **Styles**: everything for the frame is scoped to `#bm[data-shell]`, so the extension overlay keeps its plain look.
- **Motion**: `animNext` is true only for the first draw after the page loads. `render()` sets `data-anim` for that one draw. Clicks and the timed refresh never set it. Hover effects stay.
- **Folding the menu**: `smokeShellFold()` toggles `sb-mini` on `<html>` (a narrow strip of icons, full-width page). The choice is kept in `localStorage` as `sb_menu`. Under 1180px wide (a tablet) it starts folded.
- **Menu names**: Dashboard, Past cooks (`/cooks`), Thermometers, Settings. The cook log has no menu line: it is on the dashboard, with a link to the full page (`/log`).
- **Graph window**: the left slider zooms temperature (`st.yLevel`). The right slider sets how much time shows (`setTimeLevel`, `st.timeZoom`), and dragging the graph moves that window. A window that ends at "now" keeps following the cook (`st.timeLive`). Fit puts both back.
- **Icons**: `SMOKE_ICONS` are line icons drawn to match Lucide (24 grid, round ends). Standard icons should come from Lucide; custom ones (meats, wrap, grill) are being drawn to match.

Rule: the desktop has no tiles. New features go in the menu, the Settings page or the side panel.

## Info bubbles

`cloud/src/info.js`. The small "i" beside a heading, and the bubble it opens.

- **One list.** `INFO` maps a key to `[title, text]`. Keep a text to two to four short sentences (the test allows 60 to 260 characters), in plain words, and say why it matters for the cook, not only what the button does.
- **Drawing one.** `smokeInfo('key')` returns the button's HTML, or nothing for an unknown key. The dashboard and the phone use the short form `ii('key')`, which also returns nothing in the Chrome extension (the extension has no bubbles).
- **In every page.** `cloud/build.mjs` pastes the file after the appearance block (`/* APPEARANCE */`) and at `/* INFO */` in the phone and public pages, and adds it as its own script on the dashboard page.
- **One listener.** The file listens on `window` in the capture phase, so a tap on an "i" opens the bubble and goes no further. That is what lets an "i" sit inside a probe card, a `summary`, a `label` or a phone sheet. The bubble is one element at the end of `body` (inside the `dialog` when the "i" is in one), placed next to the button and kept on screen.
- **Hiding them.** `smokeInfo.show(false)` sets `localStorage sb_info` to `off` and puts `sb-noinfo` on `<html>`. The switches are in the desktop Settings page (Look) and the phone Settings list.
- **Where they go.** Section headings, sheet titles and a few labels. Not on home tiles or probe cards. A new feature gets one bubble at its heading, with the words added to `INFO`.
- Tests: `node cloud/info.test.mjs` (every key used has words, every bubble is used, every page carries the code, a tap opens one bubble and does not reach the card or fold around it).
