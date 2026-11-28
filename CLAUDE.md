# Notes for Claude working in this repo

- Read ARCHITECTURE.md first. It maps every piece and where it lives.
- `worker.js` is generated. Edit `cloud/src/*` or `shared/monitor.js`, then run `node cloud/build.mjs`.
- Keep `extension/monitor.js` identical to `shared/monitor.js` (copy after every change).
- Test offline before pushing: `cd cloud && npm i better-sqlite3 jsdom && node test.mjs`, then `node cloud/backdate.test.mjs`, `node cloud/phase2.test.mjs` `node cloud/setpoints.test.mjs` `node cloud/devices.test.mjs` `node cloud/alarms.test.mjs` `node cloud/sources.test.mjs` `node cloud/phone.test.mjs` `node cloud/reads.test.mjs` `node cloud/smokers.test.mjs` `node cloud/replay.test.mjs` `node cloud/connect.test.mjs` `node cloud/recipes.test.mjs` `node cloud/access.test.mjs` and `node cloud/bridge.test.mjs` (separate processes).
- Never put keys, tokens or personal data in this repo. It is public.
- Log every change in CHANGELOG.md, with a line on why.
- The owner deploys secrets himself in Cloudflare. Don't type keys into any field.
- Thermometer brands, what is tested and the send-readings format live in THERMOMETERS.md. Keep it and the catalog in `cloud/src/thermometers.html` in step.
- The phone layout is its own page, `cloud/src/phone.html` (`/phone`). Change phone things there, not in `shared/monitor.js`. The desktop dashboard must keep working unchanged.
- On the phone, every new feature gets its own home tile (see "Phone view" in ARCHITECTURE.md). Never bundle features into one tile.
- Cloudflare's free database allows 5 million row reads a day. Anything read on every page refresh must be small or go through `liveRows` (see CHANGELOG 9.2). After changing anything that runs on every refresh or every minute, run `node cloud/reads.sim.mjs` and compare with the numbers under "Database reads" in ARCHITECTURE.md.
- The desktop frame (left menu, top bar, Settings page) is described under "Desktop layout" in ARCHITECTURE.md. Keep the menu in one place (`smokeShellNav`). The desktop has no tiles. Motion stays small and never plays on the timed refresh.
- A past cook is replayed by the live dashboard and phone code (see "Past cook replay" in ARCHITECTURE.md). Anything that draws "now" uses `clock()`, never `Date.now()`, and a replay must stay read only.
- When the public page is on, every route is locked unless `accessGate()` in `cloud/src/access.js` lets it through. A new page goes in `ACCESS_PAGES`. A new route a visitor may read must start with `/api/public` and must never return database ids, devices or settings.
- The bridge (`cloud/src/bridge.js`, routes under `/bridge/v1/`) is how separate Smoke Book sites share. It never calls another site on its own: only on Refresh, on opening an item, on a smoke ring or comment, and one small ping when something is first shared or a thread someone is in gets a new comment. A post's thread lives only on the site that owns the post. Keep it that way. What crosses is the format-1 bodies only: no keys, devices, dial settings or database ids. A change to what crosses needs a new format number, because other people's copies run older code.
