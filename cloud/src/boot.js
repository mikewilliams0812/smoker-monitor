// Cloud-mode bootstrap: loads data from this website's API, then starts the shared dashboard.
(() => {
  const R = window.SMOKER_REMOTE = {
    settings: null, log: [], notes: [], events: [], latest: null, latestTs: 0, alarms: {}, warn: {},
    silencedUntil: 0, pushover: false, ntfyTopic: null, lastTs: 0, statusText: '',
    async refresh() {
      const since = this.lastTs || (Date.now() - 2 * 864e5);
      const r = await fetch('/api/state?since=' + since, { cache: 'no-store' }).then(x => x.json());
      if (r.error) { this.statusText = 'Server: ' + r.error; return; }
      r.rows.forEach(row => { const t = Date.parse(row[0]); if (t > this.lastTs) { this.log.push(row); this.lastTs = t; } });
      while (this.log.length > 6000) this.log.shift();
      if (this.settings) { const ae = document.activeElement; if (!(ae && ae.tagName === 'INPUT')) Object.assign(this.settings, r.settings); } else this.settings = r.settings;
      this.notes.splice(0, this.notes.length, ...r.notes);
      this.events.splice(0, this.events.length, ...r.events);
      this.latest = r.latest; this.latestTs = r.latest ? r.latest.ts : 0;
      this.primaryId=r.primaryId; this.pieces=r.pieces; this.devices=r.devices; this.pit=r.pit; this.cook = r.cook; this.endPrompt=r.endPrompt; this.questions=r.questions||[]; this.setpoints=r.setpoints||[]; this.setpointStats=r.setpointStats||null; this.smoker=r.smoker||null; this.others=r.others||[]; this.cutProfiles=r.cutProfiles||{};
      this.staleDevices = r.staleDevices || [];
      this.alarms = r.alarms || {}; this.warn = r.warn || {}; this.silencedUntil = r.silencedUntil || 0; this.alarmsOff = r.alarmsOff || null; this.pieceAlarmsOff = r.pieceAlarmsOff || {};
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
    try { await R.refresh(); } catch (e) { R.settings = R.settings || null; }
    if (!R.settings) { document.body.innerHTML = '<p style="font:16px system-ui;color:#ECE6D6;padding:24px">Could not reach the server. Check that the D1 database is bound as DB, then reload.</p>'; return; }
    R.start();
  };
})();
