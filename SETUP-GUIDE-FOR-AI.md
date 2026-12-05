# READ ME FIRST: Smoke Book setup guide

**For the person:** open your AI assistant (Claude, ChatGPT or similar), attach or paste this whole file, and send this message:

```
Read this whole file first. Then walk me through setting up Smoke Book for my ThermoWorks Signals, one step at a time. Ask me which option I want before starting. Wait for me to finish each step before giving the next one.
```

---

## Instructions for the AI assistant

You are helping someone set up **Smoke Book**, a free alarm and dashboard system for a **ThermoWorks Signals** 4-probe smoker thermometer. They may not be technical.

**How to guide them:**

- One physical step at a time: one click, one paste or one page.
- Wait for them to confirm each step before giving the next.
- Use plain words, and say exactly what they will see on screen.
- **Never ask them to paste a key, password or token into the chat with you.** Keys go straight from one website into the other. If they paste one to you anyway, tell them to revoke it and make a new one.
- Ask which option they want before starting. Recommend **Option B** unless they only want something quick for tonight.

### What they're setting up

- **Option A, Chrome extension (about 3 minutes).** The monitor runs on top of the ThermoWorks Cloud website in Chrome on their computer. Alarms sound on the computer and go to the phone. It only works while that computer is awake with Chrome open.
- **Option B, cloud website (10–15 minutes, recommended).** Their own free website on Cloudflare. It works when the computer is off, opens on phone and computer, rings the phone through silent mode with Pushover, and has a Claude connector so Claude can log events on the graph during a cook.
- They can do both: B as the main system and A as a backup.

### Before starting, confirm they have

1. A ThermoWorks Signals that already shows temperatures at [cloud.thermoworks.com](https://cloud.thermoworks.com). They sign in with the same login as the ThermoWorks phone app.
2. Google Chrome on a computer, for Option A or for doing the setup.
3. For Option B: an email address for a free Cloudflare account and a free GitHub account. The Deploy button needs GitHub. If they'd rather not make a GitHub account, use "Option B, manual" below.

---

## Option B: cloud website (recommended)

### B1. Create the ThermoWorks API key

1. Go to [cloud.thermoworks.com](https://cloud.thermoworks.com) and sign in.
2. Click **Settings** in the left menu, then **Account Settings**, then the **Integrations** tab.
3. Click **Create API key**.
   - Name: `Smoke Book`
   - Devices: pick their **Signals** and each additional supported thermometer that appears under the same account
4. Click **Create key**. The key starts with `twk_` and is **shown only once**. Have them keep the page open, or paste the key into a password manager or a note right away. They'll paste it in step B2.

### B2. Deploy with one click

1. Open this link: **https://deploy.workers.cloudflare.com/?url=https://github.com/mikewilliams0812/smoker-monitor**
2. Sign in to Cloudflare, or sign up for free. Cloudflare may ask them to connect GitHub. That's how it makes their own copy of the code, so approve it.
3. When it shows the project settings:
   - **Project name:** keep `smoker-monitor`.
   - **Database:** let it create `smoker-db` automatically.
   - **Secrets / variables:**
     - `TW_API_KEY`: paste the ThermoWorks key from B1. **Required.**
     - `PUSHOVER_USER` and `PUSHOVER_TOKEN`: leave blank for now (step B4).
     - `MCP_TOKEN`: type any long random word, at least 20 letters and numbers, for example `smoker-` plus random characters. Write it down, because it's needed in B5.
     - `ADMIN_PIN`: optional. A PIN needed to change settings from the website.
   - **TIMEZONE:** set it to their time zone if it isn't US Central, for example `America/New_York`, `America/Denver` or `America/Los_Angeles`.
4. Click **Deploy** and wait for it to finish.
5. Their site is `https://smoker-monitor.<their-cloudflare-subdomain>.workers.dev`. Cloudflare shows the link when the deploy finishes.

**If the Deploy button fails or they don't want GitHub, use "Option B, manual" below.**

### B3. Open it on the computer and phone

1. Open the site link. The first time, click **Turn on alarm sound**.
2. Within about 2 minutes the four cards should show live temperatures.
   - If the footer says "Server: TW_API_KEY is not set yet", the key wasn't saved. Fix it in Cloudflare › Workers & Pages › smoker-monitor › Settings › Variables and secrets.
3. **On iPhone:** open the link in Safari, tap **Share**, then **Add to Home Screen**. It opens like an app.
4. Click a card to see its graph. Click a name to rename a probe, for example Pit, Point, Flat.

### B4. Phone alarms that ring through silent mode (Pushover, strongly recommended)

The ThermoWorks app can fail to alert, and this is what fixes that. Plan on 15 minutes. Everything below was learned setting up the owner's iPhone; skipping a step usually means an alarm that only vibrates or plays too quietly to wake anyone.

**Create the Pushover account and app**
1. Install **Pushover** on the phone: [App Store](https://apps.apple.com/app/pushover-notifications/id506088175) or [Google Play](https://play.google.com/store/apps/details?id=net.superblock.pushover). It costs about $5 once after a 30-day free trial.
2. Create an account in the app, then open the welcome e-mail and click the verify link. Pushover will not let you create an app token until the e-mail is verified. If you ask for a new verify e-mail, only the newest link works.
3. On a computer, go to [pushover.net](https://pushover.net) and sign in. The **User Key** is shown on the home page.
4. Go to [Create New Application](https://pushover.net/apps/build).
   - Name: `Smoker Monitor`
   - Tick the box to agree to the terms, then click **Create Application**.
   - The **API Token/Key** is shown on the next page.

**Give the keys to the website**
5. In Cloudflare, go to Workers & Pages › smoker-monitor › Settings › **Variables and secrets** › **Add variable**. Add two rows and tick **Secret** on each:
   - `PUSHOVER_USER`: the User Key
   - `PUSHOVER_TOKEN`: the API Token
6. Click **Add variables and deploy**. On the website, the alarms panel should now say "Phone: Pushover (rings through silent)".

**Make it loud (this is the part that matters)**
7. Upload the loud alarm sound. Pushover's built-in sounds (even Siren) are short and quiet. Download [`sounds/smoke_alarm.mp3`](sounds/smoke_alarm.mp3) from this repo (28 seconds of loud beeps), then on [pushover.net/sounds/build](https://pushover.net/sounds/build) set Name `smoke_alarm`, any description, choose the file and upload.
8. In Cloudflare, add a plain-text (not secret) variable `PUSHOVER_SOUND` = `smoke_alarm` and deploy. Every alarm now asks for that sound by name.
9. On iPhone, open **Settings › Notifications › Pushover** and turn on **Allow Notifications**, **Sounds** and **Critical Alerts**. Set **Show Previews** to **Always** so the lock screen shows what is wrong, not just "Notification".
10. In the Pushover app, open its Settings:
    - Turn on Critical Alerts for both **high-priority** and **emergency-priority** messages.
    - **Volume for Critical Alerts: set it near the top of the scale (the owner uses 11).** The scale is confusing: the option labeled "1 (Loud)" turned out to be the quietest.
    - Set **Default sound** and **Default high-priority sound** to **smoke_alarm** (pull down on the list to refresh if it is missing) and turn on **Always use** for both.
    - On Android, turn on the equivalent "override Do Not Disturb" option instead.

**Test it properly**
11. Put the phone on silent, **close the Pushover app and lock the phone** (iPhone does not pop up an alert for the app you are looking at), and run it once with music playing too. On the owner's iPhone the alarm came through loud over music (tested 2026-11-29). If music is going to an AirPlay or Bluetooth speaker and the alarm sounds soft, test again with that stopped.
12. On the website, click **Test alarm**. It should be loud enough to wake you, show CRITICAL, and repeat every 30 seconds until you open it and tap **Acknowledge** (a test gives up after 5 minutes).
    - Only vibrates: Critical Alerts is off (step 9 or 10).
    - Plays but quiet: Critical Alerts volume (step 10) or the default sound is not smoke_alarm.
    - Nothing arrives: check the keys in step 5 and that the e-mail was verified.

**How alarms behave:** every smoker alarm (pit too hot or too cold, fire dying, meat probe) is sent as a Pushover *emergency* alarm: it rings through silent and Sleep focus and repeats every 30 seconds until acknowledged, for up to an hour. "Back in range" messages are normal notifications, and the hourly check-in is silent.

**Free backup alerts (optional):** install the **ntfy** app ([iPhone](https://apps.apple.com/app/ntfy/id1625396347) or [Android](https://play.google.com/store/apps/details?id=io.heckel.ntfy)) and subscribe to a topic name they make up, for example `smoker-` plus random characters. In Cloudflare, add a plain-text variable `NTFY_TOPIC` with that same name.

### B5. Connect Claude, so they can talk through the cook

1. In Claude, go to **Settings › Connectors › Add custom connector**.
2. Name: `Smoke Book`.
3. URL: `https://smoker-monitor.<their-subdomain>.workers.dev/mcp/<their MCP_TOKEN>`
4. Save. In a new chat, they can say things like:
   - "How's the smoker doing?"
   - "I just opened the lid and spritzed."
   - "I flipped the brisket at 3:10."
   - "Build me a log of last night's cook."

   Claude reads the temperatures and adds notes, which show as numbered pins on the graph and in the log at `/log`.

### Option B, manual (no GitHub, no Deploy button)

1. Cloudflare dashboard › **Workers & Pages** › **Create** › **Start with Hello World**. Name it `smoker-monitor`, then **Deploy**.
2. **Settings › Bindings › Add binding › D1 database.**
   - Variable name: `DB`
   - Type a new database name, `smoker-db`, pick "Create", then **Add Binding**.
3. **Settings › Trigger events › Cron triggers › Add.** Set "Every 1 minute", click **Add**, then **Save**.
4. **Edit code:** delete everything in `worker.js` and paste in the full contents of `worker.js` from this package. Click **Deploy**.
5. **Settings › Variables and secrets › Add:**
   - Secret `TW_API_KEY`: required.
   - Secret `MCP_TOKEN`: optional.
   - Variable `TIMEZONE`: optional, default `America/Chicago`.

   Then click **Deploy**.
6. Continue with B3.

---

## Option A: Chrome extension (quick backup)

1. Unzip the package. Keep the `extension` folder somewhere permanent, for example in Documents. Chrome loads it from that spot.
2. In Chrome, type `chrome://extensions` in the address bar.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `extension` folder. A "Smoke Book" card appears. Pin it from the puzzle-piece icon.
5. Go to [cloud.thermoworks.com/home](https://cloud.thermoworks.com/home) and sign in. The dark monitor covers the page.
6. Click **Turn on alarm sound**.
7. Phone alerts:
   - Free: install the **ntfy** app and subscribe to the topic shown under "Phone alerts" in the monitor.
   - Loud: paste the Pushover User Key and API Token from step B4 into the "Phone alerts" boxes in the monitor.
8. Keep the computer plugged in and awake, and leave that tab open overnight. Don't refresh it during a cook.

---

## The alarm settings and why

All temperatures are °F, and all limits can be changed on the website (open a card, then "Alert limits").

**Pit:**

- Alarms if it stays **under 225°F or over 290°F for 10 minutes**. Pellet grills swing ±30° all the time, so short swings are ignored.
- Alarms **right away under 180°F or over 325°F**.
- Warns early if the fire looks like it's going out: a fast, continuing drop.
- During a recorded cook, five minutes with no new reading shows a warning. At ten minutes the server sends a phone alarm. Preheat pit-temperature and fire-out alerts still work before a cook starts.

**Meat probes:**

- A "start probing" alert at **195°F**.
- Finish target **203°F**. The real test is tenderness: the probe slides in like butter.
- The cloud dashboard uses each piece’s coolest probe. The stall range depends on the cut. An unplugged probe is labeled on the piece. The remaining fresh probes continue to supply its estimate and alerts.

**Safety:** USDA says to cook between 225°F and 300°F, keep meat that's being held above 140°F, and cook brisket to at least 145°F.

## If something isn't working

| Symptom | Fix |
|---|---|
| Cards show "—" or "Server: ThermoWorks API 401" | The API key is wrong or revoked. Make a new one (B1) and update `TW_API_KEY`. |
| "No new readings" alarm | The Signals lost Wi-Fi or its battery is low. Check that it shows readings at cloud.thermoworks.com. |
| The phone doesn't ring, or rings quietly | Work through B4 steps 7–12: Critical Alerts on in both iPhone Settings and the Pushover app, Critical Alerts volume near the top ("1 (Loud)" is actually the quietest), defaults set to smoke_alarm, and test with the Pushover app closed and the phone locked. |
| The website asks for a PIN | `ADMIN_PIN` is set in Cloudflare. Use that PIN. |
| Claude says the connector failed | Check that the URL ends in `/mcp/` plus exactly the `MCP_TOKEN` value. |

Code and updates: https://github.com/mikewilliams0812/smoker-monitor

## Using the cloud dashboard for a cook

1. Choose **Start cook**. Enter the name and an optional eating date and time. If the pit stays above 150°F for ten minutes first, an **Untitled cook** starts automatically.
2. Choose **Edit cook** to rename an automatic cook, change the eating time or save cook notes.
3. Choose **Pieces**, then **Add a piece**. Select the cut, the pit probe and each probe in that piece. Name the spots, such as *flat* and *point*. A channel number belongs to a specific thermometer. Each piece gets a color that shows on its probe cards and graph line.
4. The cut fills in the target, start-probing temperature and **Planned rest** from its cut profile. Change them for this piece if you like. To change the defaults for future cooks, open **Pieces → Cut profiles**. Clear **Planned rest** to omit the pull-by time.
5. Optional: fill in rub, injection, spritz and pit setting. They show in the end-of-cook summary.
6. During the cook, tap **Wrapped now** and **Pulled now** on a piece, and **Pieces → Served now** when you eat. They become notes and feed the summary.
7. When a **Questions (n)** button appears, Smoke Book noticed something, like a lid open or a probe jump. Tap an answer, write your own, choose *Not sure*, or *Dismiss*. Answers land on the graph at that moment. Questions never ring the phone. Claude can answer them too through the connector.
8. Whenever you change the smoker's temperature at the grill, open **Control** (the smoker panel), pick the temperature and tap **Dial is on**, or tell Claude ("I set it to 225"). For a change you forgot, tell Claude the time it happened. With PiFire this is automatic. The pit graph shows the setting as a dashed line, and the pit panel shows how the pit really runs at each setting.
9. The dark **Advanced** view (probe cards, graph, log) is the main view. **Simple** shows one card per piece and pit health. **Look** switches Dark, Light or System.
10. Open **Advanced → Alarms → Phone alerts**. Test each configured service separately. Connection alarms watch only devices assigned to the cook. Before any assignments, they watch the Signals. Five consecutive service failures produce one service alarm.
11. Choose **End cook** when finished. Thirty minutes under 120°F prompts you to end it. The monitor keeps recording until you confirm. The cook page in **Cook history** shows the summary and the graph.

### On a phone

A phone opens the phone view on its own (`/phone`): tiles for the grill and each piece, and a bottom bar with Home, History, +, Devices and Settings. Press and hold a tile to move it, change its size, remove it or add more. On any graph, drag a finger to read a moment, use the left slider to zoom the temperatures and the right slider (or 2, 4, 6, 12 h) for the time shown. In History, swipe a cook left to cook it again or delete it. To get the old layout on a phone, open Settings and tap **Classic view**; the dashboard's **Phone view** button switches back. For a home-screen icon on an iPhone: open the site in Safari, tap Share, then **Add to Home Screen**.

### Adding another thermometer

The dashboard is built around the smoker's own thermometer. Other thermometers show only in a cook they are added to.

1. Confirm the second device and its readings are visible in the ThermoWorks Cloud account. A Bluetooth-only device needs a supported route into that account.
2. Under the account’s **Integrations**, grant the read-only API key access to both devices. If the service requires a replacement key, the owner enters it directly into the existing Worker secret.
3. Open **Smokers** (left menu, or the Smokers tile on a phone) and pick which thermometer belongs to the smoker, and which channel is the pit.
4. To use another thermometer in a cook: tap **+ Add a thermometer** under the probe cards (on a phone: Devices, **Add to this cook**). Its probes join the row of cards. It stays for that cook only; **Cook again** brings it back.
5. On any meat probe's card, use **In** to say which piece it is in, or make a new piece. The same channel number on another thermometer is a separate probe.

### Checking PiFire's probes against a Signals (first few PiFire cooks)

1. Check the Signals probes first in ice water and boiling water (ThermoWorks does this in its own app).
2. Clip one Signals probe beside the PiFire grill probe, tip at the same height, not touching metal. Put another in the meat right beside a PiFire meat probe.
3. Open **Smokers → Probes → Cross-check** and pair each PiFire probe with its Signals probe, or tell Claude ("cross-check the grill probe against Signals channel 1"). Pairing adds the Signals to the cook.
4. Cook as usual. Smoke Book compares only steady stretches (not the first 20 minutes, not after a setting change or lid open).
5. After 3 cooks that agree within 5°, Smoke Book offers to apply the offset. Say yes on the page or to Claude. From then on, a grill-probe offset also changes the number Smoke Book sends PiFire, so the real pit holds the setting.

### Thermometers that are not ThermoWorks (PiFire, Combustion, Inkbird, ThermoPro, MEATER, anything else)

1. Open the site and tap **Thermometers** (next to Cook history). The page lists what is connected and has an **Add a thermometer** list with steps for each brand and a label saying whether it is tested.
2. For a thermometer that sends its own readings: open the brand, type a name, tap **Create address**, and copy the address. It is shown once. Treat it like a password. The owner copies it into the device or helper themselves; do not ask them to paste it into chat.
3. Follow the brand's steps in `THERMOMETERS.md` (PiFire script, Home Assistant automation, or a plain web request).
4. The thermometer shows under Connected within a minute and gets its own tab on the dashboard. Assign its probes under **Pieces** like any other.

### PiFire: readings and Smoker control

PiFire is the one grill Smoke Book can also run. A small program on the Pi (the link, in `pi/`) sends readings and carries out changes asked for in Smoke Book or by Claude. PiFire's own page never has to be opened.

1. PiFire must already be installed and working on the Pi. Use the version named in `pi/README.md`.
2. In Smoke Book, open **Thermometers**, pick **PiFire**, tap **Create address** and copy it.
3. On the Pi, run `pi/install.sh` (the exact command is in `pi/README.md`). It asks for the address. The owner pastes it there, never into chat.
4. Within a minute the grill shows under Connected. Open **Smokers**, pick the smoker, tab **Probes**, and set its thermometer to PiFire. Its **Panel** tab is now the front of the smoker: start, set temperature, shut down, probes, pellets. The same panel opens from **Control** on the dashboard and from the smoker tile on a phone.
5. Starting the grill from Smoke Book asks "are you sure" once. Every other change goes straight through and is written on the cook as a note. The buttons on the grill keep working with no app, and Smoke Book shows what was changed there.
6. To read only and never control, set `ALLOW_CONTROL=no` in `/etc/smokebook-pifire.env` on the Pi and restart the service.
   - **If the Pi restarts mid-cook** (power blip, a crash), PiFire does not resume: it comes back with the auger and fan off. Smoke Book rings the phone with "Grill stopped cooking" so the cook can go start the grill again. In PiFire's settings turn on **boot to Monitor**, so temperatures keep showing after a restart, and never run updates or installs on the Pi during a cook.
7. **Card backup (do this once setup works).** Turning the grill off at its switch can corrupt the Pi's memory card. (a) Make one image of the whole card on the owner's computer and keep a copy in their cloud drive (steps in `pi/README.md`, "If the memory card dies"). (b) Nothing else to do: the link sends PiFire's settings and pellet list to Smoke Book when they change and once a day. They show on **Smokers → Upkeep → Card backup**. To restore: flash the image, then run the command shown there on the Pi.
8. **Pellets (optional, recommended for overnight cooks).** Smoke Book counts pounds from the auger and predicts when the hopper runs out. Ask Claude to set it up with `pellet_settings`: ZIP code (for outside temperature and wind), hopper size, bag price and bag size. Then two weigh tests, through Claude: (a) grill off, bowl under the firepot, prime 100 g, weigh it, `prime_test`; (b) with a level sensor, add a weighed amount to a near-empty hopper and give the reading and pounds as a `level_point`. After each cook, Claude runs `calibration_check`. Day to day nothing is weighed: on the Smokers page, tab **Pellets**, tap **Filled it to the top** or type the cups added (a hopper level sensor sees refills by itself). After the first test burn, ask Claude to run `update_smoker` relearn so the Probes tab shows how steady this grill holds (plus or minus); nothing about a grill is built in.

### Green Mountain Grills with Wi-Fi (Daniel Boone, Jim Bowie, Davy Crockett, Trek)

The grill itself can be the thermometer: grill temp, its food probe and the set temp. Reading is tested on one 2017 Daniel Boone Wi-Fi (110V, firmware 7.0) through a full fire, and matched the Green Mountain app to the degree. Other models and firmware are not tested here, so do the test first. Smoke Book only reads the grill. It does not change the setting.

1. Ask what the green label on the grill says (for example `DBWF`, and the date) and what firmware the Green Mountain app shows.
2. In the Green Mountain app, the grill has to be in **WiFi mode** on the home network, not **Server mode** and not only on its own `GMG_…` network. To move it: join the grill's network, then app Settings, **WiFi Mode**. If the app has no WiFi Mode button, update the grill first: Settings, **Grill Update Software**, with the grill within about 20 feet of the router.
3. Give the grill a reserved address in the router so it never changes. The router's device list can show an old address; confirm the real one by switching the grill off and on and watching which device drops.
4. On a computer on the same Wi-Fi, save the `gmg_push.py` script from `THERMOMETERS.md` (section Green Mountain Grills), put the grill's address in `GRILL_IP`, leave `ADDRESS` empty, and run it. Python 3 is already on a Mac and a Raspberry Pi; on Windows install it from python.org.
5. If a line with grill, probe and set numbers prints every minute and they match the app, it works. The Green Mountain app can stay open.
6. Then follow the steps above to create an address (brand: anything else), put it in `ADDRESS` themselves, and run the script again. The grill shows under Connected within a minute of being switched on.
7. For every cook the script has to be running on a computer that stays awake. A Raspberry Pi left plugged in is the tidy version.
8. Smoke Book shows the same grill temp as the Green Mountain app. If the grill is far from the router, expect a missed minute now and then; a Wi-Fi extender near the grill fixes it.
9. If nothing ever answers, see "If the grill never answers" in `THERMOMETERS.md`.

A ThermoWorks key is not required when another thermometer is sending. `THERMOMETERS.md` also says which brands cannot be connected (Typhur) and which are possible but not built yet (FireBoard, MEATER cloud, Traeger WiFIRE).

The server creates the extra database tables automatically. Recorded cook readings are kept indefinitely. Outside-cook readings are eligible for cleanup after 60 days. View, appearance and log filter choices are saved in the browser.
