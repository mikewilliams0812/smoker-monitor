# How Smoker Monitor is built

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
| Secrets | Worker › Settings › Variables and secrets | `TW_API_KEY`, `MCP_TOKEN`, `PUSHOVER_USER`, `PUSHOVER_TOKEN`, optional `ADMIN_PIN` |
| Plain settings | Same page | `NTFY_TOPIC`, `TIMEZONE` (default America/Chicago), optional `DEVICE_ID` |
| ThermoWorks API key | cloud.thermoworks.com › Account Settings › Integrations | Limited to the Signals, read-only |
| Chrome extension | `extension/` (loaded unpacked in `chrome://extensions`) | Backup. Needs the computer awake |
| Mac helpers | `mac-helpers/` | Double-click apps: open the monitor tab; set up the extension |
| Claude connector | Claude › Settings › Connectors › custom URL `…/mcp/<MCP_TOKEN>` | Tools: status, readings, notes, log, settings, silence |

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
│   ├── src/icon.svg        ← app icon
│   ├── build.mjs           ← stitches the above + shared/monitor.js into worker.js
│   └── test.mjs            ← offline test with a fake ThermoWorks and fake database
├── shared/monitor.js       ← THE dashboard (cards, graph, notes, log). Used by both options.
├── extension/              ← Chrome extension. monitor.js here is a copy of shared/monitor.js
├── mac-helpers/            ← "Smoker Monitor.app" and "Install Extension.app"
├── README.md               ← what it is and quick setup
├── SETUP-GUIDE-FOR-AI.md   ← step-by-step setup for someone else's AI (the "READ ME FIRST")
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
7. Extension: `chrome://extensions` › reload arrow on Smoker Monitor › reload the ThermoWorks tab › click **Start**.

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
| Keys never in chat or code | Keys are pasted by the owner straight into Cloudflare. If one leaks, revoke it in ThermoWorks and make a new one. |

## Cleanup and maintenance

- **Old readings** are deleted after 60 days, automatically.
- **Retired:** the first injected monitor (v1–v4, run from the browser console) is replaced by the extension. The ThermoWorks API key named "Smoker Monitor (Cloudflare)" is the only one in use.
- **If the ThermoWorks key is ever exposed:** revoke it (Integrations page), create a new one, and update `TW_API_KEY`.
- **To turn it off between cooks:** nothing needed. It just records room-temperature readings. To pause it fully, disable the cron trigger.
