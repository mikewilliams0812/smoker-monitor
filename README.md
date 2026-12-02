# Smoke Book

Overnight alarms, a live dashboard and a cook log for a **ThermoWorks Signals** (4-probe) smoker thermometer.

Built because the ThermoWorks app didn't alert reliably. This watches the pit and the meat, alarms on your phone (even on silent), and keeps a time-stamped log of the whole cook.

## Two ways to run it

| | **Option A: Chrome extension** | **Option B: Cloud website** (recommended) |
|---|---|---|
| What it is | Adds the monitor on top of the ThermoWorks Cloud dashboard in Chrome | A website of your own on Cloudflare (free) |
| Works when the computer is asleep | No: the computer and Chrome must stay on | **Yes**: runs in the cloud |
| Phone and computer | Computer only (phone gets alerts) | **Both**, live, and it installs on the phone like an app |
| Phone alerts | ntfy and Pushover, sent from the computer | ntfy and Pushover, sent from the cloud |
| Claude can read the data and write the log | No | **Yes**: Claude connector built in |
| Setup | 3 minutes | 10–15 minutes |

Most people should do **Option B**. Option A is a quick backup.

## What it does

- Four cards: pit plus three meat probes. Click a card to see its graph. Names are editable.
- **Pit alarms that ignore normal pellet-grill swings.** It alarms if the pit stays too hot or too cold for 10 minutes, and right away if it goes far out of range.
- **Fire-going-out warning** when the pit drops fast and keeps falling.
- **Stale-data alarm** if the thermometer stops reporting.
- **Meat:** °F per hour, stall detection, a finish-time estimate, and a "start probing" alert.
- **Cook log:** your notes show as numbered pins on the graph. Alarms, lid-open guesses and setting changes are logged automatically. There is a full log page at `/log`, and you can download the log as a CSV.
- **Phone alerts:** [Pushover](https://pushover.net) (rings through silent mode) and [ntfy](https://ntfy.sh) (free backup).
- **Claude connector (Option B):** tell Claude what you did during the cook ("I just flipped them") and it logs it on the graph. Claude can also read the temperatures and analyze the cook.

## Option B: Cloud website

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mikewilliams0812/smoker-monitor)

1. Click the button above and sign in to Cloudflare. A free account works.
2. When it asks for secrets, paste your **ThermoWorks API key** (`TW_API_KEY`). To get one, go to [cloud.thermoworks.com](https://cloud.thermoworks.com) › Account Settings › Integrations › Create API key.
3. Optional:
   - `PUSHOVER_USER` and `PUSHOVER_TOKEN`, so alarms ring through silent mode.
   - `MCP_TOKEN` (any long random word) for the Claude connector.
   - `ADMIN_PIN`, so only you can change settings.
4. Open your new site at `https://smoker-monitor.<your-name>.workers.dev`. On iPhone, tap Share › Add to Home Screen.

**Manual setup without the button:** create a Worker in the Cloudflare dashboard and paste in `worker.js`. Add a D1 database binding named `DB`, a cron trigger set to every minute, and the secrets above. See `SETUP-GUIDE-FOR-AI.md` for step by step.

### Claude connector

In Claude, go to Settings › Connectors › Add custom connector and use this URL:

```
https://smoker-monitor.<your-name>.workers.dev/mcp/<your MCP_TOKEN>
```

The tools are `get_status`, `get_readings`, `add_note`, `get_log`, `edit_note`, `update_settings` and `silence_alarms`. With a PiFire grill linked there are four more: `get_grill`, `set_grill_temp`, `grill_command` and `start_grill` (see "Smoker control" in ARCHITECTURE.md).

## Option A: Chrome extension

1. Download this repo (Code › Download ZIP) and unzip it.
2. In Chrome, go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the `extension` folder.
3. Go to [cloud.thermoworks.com/home](https://cloud.thermoworks.com/home) and sign in. The monitor appears on top of the page.
4. Click **Turn on alarm sound**. Keep the computer awake with the tab open.

## Files

- `worker.js`: the whole cloud app as one file. It's built from `cloud/src` and `shared/monitor.js` by `npm run build`.
- `shared/monitor.js`: the dashboard, shared by both options.
- `extension/`: the Chrome extension (Option A).
- `wrangler.jsonc`: Cloudflare settings (cron every minute, D1 database).

## Notes

- This uses the official ThermoWorks Cloud API. The free tier allows 4 requests a minute and 3,000 a day, and the app polls once a minute.
- Temperatures are in °F. Default alarm limits:
  - **Pit:** a 10-minute alarm outside 225–290°F, and an instant alarm below 180°F or above 325°F.
  - **Meat:** a "start probing" alert at 195°F, with a finish target of 203°F.

  You can change all of them in the app.
- This is not affiliated with ThermoWorks or Traeger.
