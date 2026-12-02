// Cloud-mode bootstrap: loads data from this website's API, then starts the shared dashboard.
(() => {
  const R = window.SMOKER_REMOTE = {
    settings: null, log: [], notes: [], events: [], latest: null, latestTs: 0, alarms: {}, warn: {},
    silencedUntil: 0, pushover: false, ntfyTopic: null, lastTs: 0, statusText: '',
    async refresh() {
      const since = this.lastTs || (Date.now() - 2 * 864e5);
      const r = await fetch('/api/state?since=' + since, { cache: 'no-store' }).then(x => x.json());
      if (r.error) { this.statusText = 'Server: ' + r.error; this.down = r; return; }
      this.down = null;
      r.rows.forEach(row => { const t = Date.parse(row[0]); if (t > this.lastTs) { this.log.push(row); this.lastTs = t; } });
      while (this.log.length > 6000) this.log.shift();
      if (this.settings) { const ae = document.activeElement; if (!(ae && ae.tagName === 'INPUT')) Object.assign(this.settings, r.settings); } else this.settings = r.settings;
      this.notes.splice(0, this.notes.length, ...r.notes);
      this.events.splice(0, this.events.length, ...r.events);
      this.latest = r.latest; this.latestTs = r.latest ? r.latest.ts : 0;
      this.primaryId=r.primaryId; this.pieces=r.pieces; this.devices=r.devices; this.pit=r.pit; this.cook = r.cook; this.endPrompt=r.endPrompt; this.questions=r.questions||[]; this.setpoints=r.setpoints||[]; this.setpointStats=r.setpointStats||null; this.smoker=r.smoker||null; this.grill=r.grill||null; this.pellets=r.pellets||null; this.others=r.others||[]; this.cutProfiles=r.cutProfiles||{};
      this.staleDevices = r.staleDevices || [];
      this.alarms = r.alarms || {}; this.warn = r.warn || {}; this.silencedUntil = r.silencedUntil || 0; this.alarmsOff = r.alarmsOff || null; window.__sbFriends = r.friendsBadge || 0; this.pieceAlarmsOff = r.pieceAlarmsOff || {};
      this.pushover = r.pushover; this.ntfyTopic = r.ntfyTopic;
      const s = r.status; this.statusText = s && s.error ? 'Server: ' + s.error : (s && s.at && Date.now() - s.at > 5 * 60e3 ? 'Server last checked ' + Math.round((Date.now() - s.at) / 60e3) + ' min ago' : '');
    },
    async post(path, body) {
      const send = pin => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pin': pin || '' }, body: JSON.stringify(body) });
      let pin = localStorage.getItem('sm_pin') || ''; let res = await send(pin);
      if (res.status === 401) { pin = prompt('Enter the PIN for this Smoke Book'); if (!pin) return res; localStorage.setItem('sm_pin', pin); res = await send(pin); }
      return res;
    },
  };
  window.__smokerBoot = async () => {
    // A past cook: /?cook=12 replays it on this same dashboard. Nothing is polled and nothing live can be changed.
    const cookId = new URLSearchParams(location.search).get('cook');
    if (cookId) {
      try {
        const P = await SmokeReplay.load(cookId);
        R.replay = P; R.settings = JSON.parse(JSON.stringify(P.state().settings));
        R.refresh = async function () {
          const r = P.state();
          this.log = r.rows; this.lastTs = r.latest ? r.latest.ts : 0;
          this.notes.splice(0, this.notes.length, ...r.notes); this.events.splice(0, this.events.length, ...r.events);
          this.latest = r.latest; this.latestTs = r.latest ? r.latest.ts : 0;
          for (const k of ['primaryId','pieces','devices','pit','cook','endPrompt','questions','setpoints','setpointStats','smoker','others','cutProfiles','staleDevices','alarms','warn','silencedUntil','alarmsOff','pieceAlarmsOff','pushover','ntfyTopic','primaryLabel','spotChecks']) this[k] = r[k];
          this.statusText = '';
        };
        const live = R.post.bind(R);
        // What can be saved from a past cook: a note at the moment showing, the after-cook card, how a piece was seasoned, and a recipe made from it.
        const SAVES = ['/api/notes', '/api/cooks/after', '/api/pieces/seasoning', '/api/recipes/from-cook', '/api/recipes/link'];
        R.post = async (path, body) => !P.shared && SAVES.includes(path) ? live(path, body) : new Response('{}', { status: 200 });
        await R.refresh(); R.start(); return;
      } catch (e) {
        const [title, text] = e && e.limit ? smokeDownText(e) : /^(f\d+|p|s)-/.test(cookId) ? ['That cook could not be opened', (e && e.error) || 'It may no longer be shared.'] : ['That cook could not be opened', 'It may have been deleted. Go back to Past cooks and pick another.'];
        document.body.innerHTML = '<main style="max-width:560px;padding:56px 34px;color:#ECE6D6;font:400 17px/1.5 Barlow,system-ui,sans-serif"><h1 style="font:800 26px/1.15 \'League Spartan\',system-ui,sans-serif;text-transform:uppercase;margin:0 0 10px"></h1><p style="margin:0 0 18px;color:#A39E86"></p><a href="/cooks" style="color:#C9A13B">Back to Past cooks</a></main>';
        // Someone else's cook: say so, and send them back where they came from.
        if (/^(f\d+|p|s)-/.test(cookId)) { const pub = cookId[0] !== 'f', a = document.querySelector('main a'); a.href = pub ? '/public' : '/feed'; a.textContent = pub ? 'Back to the Smoke Book' : 'Back to Friends'; }
        document.querySelector('main h1').textContent = title; document.querySelector('main p').textContent = text; return;
      }
    }
    try { await R.refresh(); } catch (e) { R.settings = R.settings || null; }
    if (!R.settings) {
      // Nothing to draw yet: say why in plain words, keep the menu, and try again in a minute.
      const [title, text] = smokeDownText(R.down);
      document.body.innerHTML = '<main style="max-width:560px;padding:56px 34px;color:#ECE6D6;font:400 17px/1.5 Barlow,system-ui,sans-serif"><img src="/logo.svg" alt="Smoke Book" width="150" style="display:block;margin-bottom:22px"><h1 style="font:800 26px/1.15 \'League Spartan\',system-ui,sans-serif;text-transform:uppercase;margin:0 0 10px"></h1><p style="margin:0;color:#A39E86"></p></main>';
      document.querySelector('main h1').textContent = title; document.querySelector('main p').textContent = text;
      try { mountSmokeShell('dash'); if (document.querySelector('.sb-side')) document.querySelector('main img').remove(); } catch (e) {}
      setTimeout(() => location.reload(), 60000); return;
    }
    R.start();
  };
})();
