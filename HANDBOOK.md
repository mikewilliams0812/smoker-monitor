# Smoke Book handbook (for AIs)

How Smoke Book works, why it was built that way, and how to change it without breaking it.
Write for the next AI. ARCHITECTURE.md is the map of files and features. This handbook is the manual: the rules, the flows, the data, and the reasons.

## The handbook rule

**Every change to the app updates this handbook, ARCHITECTURE.md and the in-code "why" notes in the same PR.** A PR without them is not done.

- Changed how something works? Fix the section here that describes it.
- Added a table, a `kv` key, a route, a connector tool or a secret? Add it to the lists below.
- Made a choice someone might undo by mistake? Write the reason here, and as a one-line comment beside the code.
- Log the change in CHANGELOG.md, with a line on why.

## Ground rules

| Rule | Why |
|---|---|
| The repo is public. No keys, tokens, PINs, personal names, addresses or site URLs in code, docs or tests. | The "Deploy to Cloudflare" button needs a public repo, and other families fork it. |
| The owner pastes every secret into Cloudflare himself. Never ask for a key in chat, never type one into a field. | A key in chat or in a browser field you control can leak. |
| `worker.js` is generated. Edit `cloud/src/*` or `shared/monitor.js`, then `node cloud/build.mjs`. | Cloudflare runs one file. The build stitches the modules and pages together. |
| `extension/monitor.js` is a copy of `shared/monitor.js`. Copy after every change. | The Chrome extension is the no-cloud backup and draws the same dashboard. |
| Nothing deploys without the owner's own go-ahead ("ready to go", "deploy", "push it"). Never deploy during a cook. | A bad deploy mid-cook means no alarms. |
| Stay on Cloudflare's free plan. | The owner declined the paid plan. Every design choice about database reads follows from this. |
| The Worker never calls an AI. Claude works only through the connector. | No API bills, and the app keeps working with no AI at all. |
| Keep the desktop dashboard working unchanged when changing the phone, and the reverse. | The owner loved the original dashboard. A past full redesign was reverted. Evolve, never replace. |
| SETUP-GUIDE-FOR-AI.md stays current. | Other people's AIs set up their own copy from it. |

## The whole system in one picture

```
Thermometers                         Cloudflare Worker "smoker-monitor"           People and tools
─────────────                        ─────────────────────────────────           ────────────────
ThermoWorks Signals ─► ThermoWorks   ┌───────────────────────────────┐
  (Wi-Fi, ~1/min)       Cloud API ──►│ scheduled(): tick() every min │──► Pushover (emergency alarm)
                                     │                               │──► ntfy (free backup)
Push senders ─── POST /ingest/<tok> ►│ fetch(): pages, /api/*,       │◄─► browser: /, /phone, /cooks,
(PiFire, ESP32, HA, scripts)         │   /bridge/v1/*, /mcp/<token>  │      /cookbook, /feed, /public
                                     │                               │◄─► Claude connector (/mcp/<token>)
MEATER / FireBoard cloud ◄── poll ───│ D1 database "smoker-db" (DB)  │◄─► friends' Smoke Book sites
  (Connect box)                      └───────────────────────────────┘      (signed /bridge/v1 calls)
```

One Worker does everything: the schedule, the database, the alarms, the website, the connector and sharing. Why Cloudflare: free, one account, a real every-minute cron (Vercel's free plan runs once a day; Supabase was at its free project limit).

## Build, test, deploy

### Build and test
1. Edit sources. Copy `shared/monitor.js` to `extension/monitor.js` if you touched it.
2. `node cloud/build.mjs` regenerates `worker.js`.
3. Tests, each in its own process (they share globals): `cd cloud && npm i better-sqlite3 jsdom && node test.mjs`, then every `cloud/*.test.mjs` listed in CLAUDE.md.
4. Touched anything that runs on every refresh or every minute? Run `node cloud/reads.sim.mjs` and compare with "Database reads" below.
5. Commit `worker.js` with the sources. The deploy uses the committed file.

### Deploy (how it is really done today)
The owner's copy is deployed by pasting, not by `wrangler`:

1. The PR is merged and the owner has said to deploy.
2. Open the raw `worker.js` at the merge commit: `https://raw.githubusercontent.com/<owner>/smoker-monitor/<merge-sha>/worker.js`. Use the SHA, not `main`, so a cached or later file can't slip in.
3. In the browser where the owner is signed in to Cloudflare (check each connected browser yourself; do not ask which one), open Workers & Pages › `smoker-monitor` › **Edit code**.
4. Select all in the raw tab and copy. Click into the editor, select all, paste. **Deploy**.
5. Note the new version id and the previous one (the rollback) in project memory, not in this repo.
6. Load the site and check `/api/state` answers.

Why paste: it works with no Cloudflare login on the AI's machine, and the owner can watch it happen. `npx wrangler deploy` also works when someone is logged in. `wrangler.jsonc` sets `keep_vars: true` so a git deploy keeps the variables set in the dashboard.

### Roll back
Workers & Pages › `smoker-monitor` › **Deployments** › the previous version › **Rollback**. The database is not rolled back. Schema changes only ever add (see "Migrations"), so older code keeps running on a newer database.

## Secrets and settings

Set in Workers & Pages › `smoker-monitor` › Settings › Variables and secrets. Names only here, never values.

| Name | Kind | What it does |
|---|---|---|
| `TW_API_KEY` | secret | ThermoWorks Cloud API key (read-only). Without it the ThermoWorks call is skipped. |
| `PUSHOVER_USER`, `PUSHOVER_TOKEN` | secret | Phone alarms that ring through silent. |
| `PUSHOVER_SOUND` | variable | Alarm sound name (a loud custom sound uploaded to Pushover). Default `persistent`. |
| `NTFY_TOPIC` | variable | Free backup alerts through ntfy.sh. |
| `MCP_TOKEN` | secret | The connector address is `/mcp/<MCP_TOKEN>`. Unset means no connector. |
| `ADMIN_PIN` | secret | Needed for every POST from the website, and to turn the public page on. |
| `VAULT_KEY` | secret | Encrypts brand sign-in tokens saved by the Connect box. |
| `TIMEZONE` | variable | Default `America/Chicago`. All times shown and parsed use it. |
| `DEVICE_ID` | variable | Optional. Forces which ThermoWorks device is "the smoker". |

## The minute job (`tick` in `cloud/src/server.js`)

Runs from the cron (`* * * * *`). The order matters.

1. `ensureSchema` makes sure every table exists (once per worker).
2. `pollConnections`: read MEATER/FireBoard accounts. Wrapped in try/catch, because a brand outage must never stop alarms.
3. `pollThermoWorks`: one `/devices` call for every device the key allows, plus pushed devices from `kv pushDevices`. Saves `samples`. Returns the smoker's newest row only when its telemetry time is newer than the last saved one.
4. Insert into `readings` (pit + CH 2–4, one row per minute).
5. `checkCook`: starts an "Untitled cook" after 10 minutes of fresh pit above 150°F; raises an end prompt after 30 minutes below 120°F. Only a person ends a cook.
6. `updateEstimates`: stall detection and finish windows per piece.
7. `evaluate`: alarms (next section).
8. `askQuestions`: "What happened here?" moments. In try/catch, because it is a nice-to-have.
9. Writes the alarm text onto the reading, sends the quiet hourly check-in, and about 1 time in 100 deletes readings and samples older than 60 days that sit outside every cook.

Why once a minute: Signals report about once a minute, ThermoWorks caches 15 seconds, and the free API allows 3,000 calls a day (1,440 used).
Why telemetry times, not fetch times: a successful HTTP call with old data must not look fresh, or a dead thermometer would look alive.

## Alarms and phone alerts

All in `evaluate`, `notify`, `silence` and the alarm switch in `cloud/src/server.js`.

**What raises an alarm**
- **Pit, slow:** outside `low`/`high` for `sustainMin` (default 10) minutes. A warning ("Running hot: 4 of 10 min") shows before that. Why: pellet grills swing ±30° and the meat follows the average.
- **Pit, instant:** at or past `hardLow` (180) or `hardHigh` (325).
- **3° settle-back:** an instant alarm stays on until the value is 3° back inside. Stops flicker at a limit.
- **Fire going out** (`flameOut`): pit fell 30°+ in 10 minutes, still falling, and near the low limit. Stays on (`keepFire`) until the pit is back in range or clearly rising.
- **Meat:** with pieces assigned, each piece alarms at its start-probing temp and its target, going by its lowest fresh probe (the thickest part). Without pieces, the old per-channel `hardHigh`/`target` rules apply.
- **Connection health** (`healthRules` in `health.js`): stale thermometer, weak Wi-Fi, low battery, API failures.
- **Lid-open guess:** a 25°+ drop between two readings is logged as an event, never pushed.

**How it rings**
- Each alarm key is compared with the last tick's (`kv alarmState`). Only a new key sends a push. A cleared key sends "Back in range" and cancels the Pushover receipt.
- Pushover: alarms, meat alarms and tests go out at **priority 2 (emergency)**: retry every 30 s, expire after 1 hour (test: 5 minutes), sound `PUSHOVER_SOUND`. Why: a one-time alert did not wake the owner, and the ThermoWorks app had failed to alert at all.
- Receipts are kept in `kv receipts` so a clear or a silence can stop the repeating.
- ntfy gets every alarm and a repeat every 5 minutes while it stays on. Pushover does its own repeating, so it skips `repeat`.

**Quiet on purpose**
- **Silence** (`/api/silence`, `silence_alarms`): stops the current ringing for N minutes (`kv silencedUntil`). New alarms are still logged.
- **Alarm switch** (`kv alarmsOff = {at, until}`): all alarms off for a time or until turned back on. Logged, not pushed, no siren on the site.
- **Per piece** (`kv pieceAlarmsOff`) and **per channel** (`settings.ch[n].on`).

## The database (D1 `smoker-db`, binding `DB`)

Every table is made with `CREATE TABLE IF NOT EXISTS` in the module that owns it, joined into `SCHEMA` in `server.js`.

| Table | Owner | Holds |
|---|---|---|
| `readings` | server.js | One row per minute: `c1` pit, `c2`–`c4` meat, alarm text. The original dashboard format. |
| `samples` | pieces.js | Every device and channel by telemetry time. Multi-thermometer history. |
| `notes` | server.js | Timed notes (`source`: web, claude, question, setpoint, import). |
| `events` | server.js | Monitor log: alarms, clears, lid guesses, setting changes. |
| `kv` | server.js | Small JSON settings and state (list below). |
| `cooks` | server.js | Title, start, end, eat time, rating, outcome, summary, review, smoker. One open cook at a time (unique partial index). |
| `pieces`, `piece_probes` | pieces.js | Each piece of meat, its targets, strategy and seasoning; which probes are in it. |
| `piece_stalls` | server.js | Stall start/end per piece. |
| `questions` | phase2.js | "What happened here?" moments and answers. |
| `cut_profiles` | phase2.js | Editable defaults per cut. Seeded with `INSERT OR IGNORE` so edits survive. |
| `setpoints` | setpoints.js | Smoker dial setting changes. |
| `sources` | sources.js | Push senders. Only a SHA-256 of each token is stored. |
| `connections` | connect.js | Brand accounts. The token is AES-GCM encrypted with `VAULT_KEY`. Never returned by any route or tool. |
| `recipes`, `recipe_versions`, `recipe_tags`, `recipe_cooks`, `recipe_photos` | recipes.js | The cookbook. |
| `friends`, `feed_items`, `likes`, `comments`, `cook_shares`, `ideas`, `share_links`, `profile_photo` | bridge.js | Sharing between sites. |

**Main `kv` keys:** `settings` (probe names and limits), `status`, `deviceHealth`, `healthMemory`, `staleDevices`, `primaryDevice`, `pitProbe`, `deviceLabels`, `pushDevices`, `grill`, `alarmState`, `receipts`, `lastPush`, `lastStatus`, `lastLid`, `silencedUntil`, `alarmsOff`, `pieceAlarmsOff`, `pitCycle`, `endPrompt`, `estimate/<piece>`, `smokers`, `phoneLayout`, `cookbook` (profile), `access`, `deviceSecret`, `unlockTries`, `rev/notes`, `rev/events`.

**Migrations.** Only add. New tables use `IF NOT EXISTS`. New columns go through `migratePhase2`, which adds a column only when it is missing. Never drop or rename a column: other people's sites run older code against the same shape, and a rollback must still work.

**Database reads (the free daily limit).** 5 million rows read and 100,000 written a day, reset at midnight UTC. It was blown once after a long cook, and every call failed until reset. So:
- Graph history goes through `liveRows`: the worker keeps what it read and asks only for the newest minutes.
- Notes and events go through `revRows`: triggers bump `kv rev/notes` and `rev/events`, and a refresh reuses its copy while the number is unchanged.
- The live site starts a fresh worker about 26 times an hour, so any "read everything once" must be bounded by the cook or a time window.
- When the limit is hit, `dbLimit` turns the error into a plain "database at its daily limit" page instead of a crash.

## The website

- **Pages** are built into `worker.js` as strings: `/` (desktop dashboard, `shared/monitor.js` + `boot.js`), `/phone`, `/log`, `/cooks`, `/thermometers`, `/cookbook`, `/feed`, `/public`.
- **Screens 700 px or narrower** go to `/phone` unless `?classic` or `localStorage sb_view` says Classic.
- **`GET /api/state`** feeds both dashboards: readings since `since`, notes, events, alarms, settings, pieces, estimates, setpoints, other thermometers, smoker, phone layout, friends badge.
- **Every POST under `/api/`** needs `x-pin` = `ADMIN_PIN` or a remembered device cookie. With no `ADMIN_PIN` set, anyone with the address can post. That is why the public page refuses to turn on without one.

## The Claude connector (`/mcp/<MCP_TOKEN>`)

MCP over plain HTTP POST (JSON-RPC), in `mcp()` in `server.js`. The token in the path is the only credential. A wrong token is a plain 404.

| Group | Tools |
|---|---|
| Live | `get_status`, `get_readings`, `get_log`, `get_estimates`, `get_settings` |
| Notes | `add_note`, `edit_note` |
| Settings and alarms | `update_settings`, `set_alarms`, `silence_alarms`, `rename_thermometer` |
| Cooks | `list_cooks`, `get_cook`, `start_cook`, `edit_cook`, `end_cook`, `save_cook_review` |
| Pieces | `set_pieces`, `mark_wrapped`, `mark_pulled`, `mark_served`, `set_seasoning` |
| Questions | `list_questions`, `answer_question`, `dismiss_question` |
| Smoker | `set_smoker_temp`, `delete_smoker_temp`, `get_smoker_stats`, `get_smokers`, `update_smoker` |
| Cut profiles | `get_cut_profiles`, `update_cut_profile` |
| Cookbook | `list_recipes`, `get_recipe`, `recipe_from_cook`, `save_recipe`, `cook_recipe` |
| Reports | `query_db` |

- Tool lists: the base tools in `TOOLS` (`server.js`), cook tools in `EXTRA_TOOLS` (`connector.js`), recipe tools in `RECIPE_TOOLS` (`recipes.js`).
- `query_db` is read-only: a word filter refuses writes, PRAGMA, `kv` and `connections`, allows a short list of functions, and wraps the query in `LIMIT 2000`. Why: reports without risking settings or secrets.
- Times like "2:15 pm" are parsed in `TIMEZONE`, and a time in the future is moved back a day.
- The server's `instructions` tell Claude to log anything the cook says they did with `add_note`.
- To add a tool: one entry in the right list, a branch in its handler, a test, and a row in the table above.

## Locks: PIN, public page, private links

All in `cloud/src/access.js` and `bridge.js`.

- **Public page switch** (`kv access`). Off by default. With it on, `accessGate()` runs first on every request: a visitor without a remembered device sees only `/public`, app pages redirect to `/`, and every other route answers `401 {locked:true}`.
- **Always open:** `/public`, `/api/public*`, `/api/unlock`, `/api/lock`, `/recipe-photo/<uid>`, icons, manifest, `/ingest/<token>`, `/mcp/<token>`. The last two carry their own tokens.
- **Remembered device:** `POST /api/unlock {pin}` sets cookie `sb_dev` = random id + HMAC of it, keyed by `kv deviceSecret` joined with the PIN. Changing the PIN signs everyone out. Five wrong PINs start a wait (5, 30, then 360 minutes).
- **Private link with a PIN** (`share_links`): `/public#s-<token>` plus a six digit PIN for one cook or recipe. `POST /api/public/share` checks the PIN before returning anything, and returns only that item. The PIN is stored readable so the owner can read it out again; it guards one item, not the app. Links do not expire and can be turned off.
- **What a visitor may read:** only routes starting `/api/public`. They never return database ids, devices or settings. The one exception is `/api/public/replay`, which needs probe names and targets to draw the graph (`pubCh`).
- **A new page** goes in `ACCESS_PAGES`. A new visitor route must start with `/api/public`.

## Sharing between sites (the bridge)

Each person runs their own copy on their own Cloudflare account. There is no hub.
- Two sites pair once with an invite code, then sign every call (`x-sb-pair`, `x-sb-time`, `x-sb-sign`, HMAC-SHA-256; older than 5 minutes is refused).
- A site never calls out on its own. Only on Refresh, opening an item, a smoke ring or comment, and one small ping when something is first shared or a thread gets a new comment. Why: free-plan limits, and the owner wants no background polling.
- A post's comment thread lives only on the site that owns the post.
- What crosses: format-1 bodies (recipe, cook card) and the format-2 whole cook for the Past Cook view (`sharedReplay`). Never keys, devices, dial settings or database ids. Other people run older code, so add fields; a breaking change needs a new format number.
- Two Workers on the same Cloudflare account can't call each other over workers.dev. That only matters for testing.

## Past cook replay

- A finished cook is drawn by the same code that draws a live one. `GET /api/replay/:id` returns the whole cook once (readings thinned to 4,000); scrubbing reads nothing more.
- `cloud/src/replay.js` (`window.SmokeReplay`) returns a fake `/api/state` for any moment. The build pastes the server's pure math (estimate, plan back, setpoint stats) into it, so a replayed moment matches what was shown live. Keep those functions free of `env` and the database, and keep the `// End …` markers the build cuts on.
- Anything that draws "now" uses `clock()`, never `Date.now()`.
- A replay is read only, except five saves: a note at the moment shown, the after-cook review, seasoning, and the two recipe buttons.
- A friend's or public cook loads in the same view with `SH` set: no saves, no owner tools. Anything new that saves must be hidden when `SH` is set.
- A piece whose probe was swapped keeps its whole line (`pastEnd`).

## Info bubbles

- Every bubble's words are in `INFO` in `cloud/src/info.js`, `[title, text]`, 60 to 260 characters, plain words, and why it matters for the cook.
- Draw one with `smokeInfo('key')`, or `ii('key')` on the dashboard and phone.
- The build pastes the file into every page. One capture-phase listener opens the bubble and stops the tap, so an "i" can sit inside a card, a fold or a label.
- A new feature gets one bubble at its heading. None on phone home tiles or desktop probe cards.
- `node cloud/info.test.mjs` fails if a key is used with no words, or words are never used.

## Planned, not built

- **PiFire control.** Decided: stock PiFire runs headless on a Raspberry Pi in the grill. Smoke Book talks to it through a small Pi-side bridge that syncs with the Worker, and the connector gets PiFire tools so Claude can run the grill, with a confirmation before any command that changes the fire. The on-grill screen and buttons must turn the grill on and set the temperature with no app. Today only the read side exists: PiFire can push readings and grill state to `/ingest/<token>` (see THERMOMETERS.md and `kv grill`). No command path exists yet.
- **Cook methods** (oven cooks, roasts; "Smokers" become "Cookers" with a type).
- **Phone tile for Smokers.**
- **Direct probe names from senders, channels 5 to 8 on the dashboard.**

## PiFire on the grill: hardware facts and traps

Set-up steps live in `pi/pifire-setup/PI-SETUP-STEPS.md` (on `main` since 9.28). The facts below explain why it is set the way it is.

- **Board:** a Pi Zero W v1.1 on Raspberry Pi OS Lite 32-bit (Trixie). The first board, a Pi Zero 2 W, died during the bench build (most likely header soldering). Rule since then: boot a new board bare, add one group of wires at a time, check the pins before each power-on.
- **Blank screen (Waveshare 2 inch ST7789, `st7789_240x320e`).** Pimoroni `st7789` 1.0.1 holds RST LOW and never pulses it, so a panel with RST wired stays in reset: backlight on, blank, no log errors, `pinctrl get 25` shows `lo`. Fix: patch the **library**, not PiFire, so PiFire stays stock. `/usr/local/sbin/pifire-display-fix` adds `self.reset()` before `self._init()` in the library's `__init__`. `pifire-display-fix.service` runs it at boot (before supervisor) and `pifire-display-fix.path` runs it when the library file changes, so updates do not undo it. The script and its installer are `pi/pifire-setup/pifire-display-fix.py` and `install-display-fix.sh` (on `main` once PR 44 merges). The installer never calls `systemctl`; see the watchdog trap.
- **Watchdog trap.** `RuntimeWatchdogSec=15` hard-reboots the Zero W during `systemctl daemon-reload` or `enable` (about 17 s there). Raise it to 1 min before touching systemd units.
- **Knob:** CLK GPIO16, DT GPIO20, SW GPIO21. **ADS1115** at 0x48, `voltage_ref` 3.29 (measured).
- **Rotation 180** (`settings.json` > `display.config.st7789_240x320e.rotation`), because the panel sits upside down in the case.
- **Stop mode turns the screen off** 3 s after the splash. That is PiFire's design, not a fault. Monitor mode keeps it lit.
- **Jacks:** top jack is ADC1 (A1), bottom jack is ADC2 (A2).
- **3.3 V:** Pi pin 17 feeds one soldered splice: the 1k and two 10k divider resistors, the ADS1115 VDD and the knob +.

## Common traps

- Editing `worker.js` by hand. The next build erases it.
- Forgetting to copy `shared/monitor.js` into `extension/`.
- Reading a whole table on every refresh. Check reads with `reads.sim.mjs`.
- Using `Date.now()` in drawing code. Use `clock()`.
- Returning ids, devices or settings from an `/api/public` route.
- A new save button that still shows on a shared cook (`SH`).
- Bundling two features into one phone tile. Every feature gets its own tile.
- Running tests in one process. They share globals; run each file separately.
- Changing a bridge body without a new format number.
- Writing a build marker's exact text (`// End pure estimate.`, `// End plan back.`, `/* REPLAY_PURE */` and the like) in a comment. The build cuts at the first match, and the replay breaks.
- Putting anything above the first two lines of `cloud/src/pieces.js`. `cloud/recipes.test.mjs` reads them.
