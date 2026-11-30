// Thermometer health: which devices are fresh, weak, low on battery or lost, and API failures.
// Reading time comes from telemetry. A successful HTTP check alone never advances it,
// because ThermoWorks keeps answering with old values when a thermometer goes offline.
function deviceSnapshot(d) {
  const vals = {}, times = {};
  for (const [i, c] of (d.channels || []).entries()) {
    const n = c.number || i + 1;
    const temp = c.enabled === false || c.probeFailed ? null : c.value;
    vals[n] = temp == null ? null : /c/i.test(c.units || '') ? temp * 9 / 5 + 32 : temp;
    times[n] = Date.parse(c.lastTelemetrySaved || '') || 0;
  }
  return { id: String(d.id), name: d.label || d.model || d.type || 'Thermometer',
    signals: /signals/i.test([d.type,d.model,d.label].join(' ')), vals, times,
    ts: Math.max(0,...Object.values(times)), battery: d.battery, wifi: d.wifiSignal ?? d.wifi };
}

async function readDevices(env) {
  const previous = await kvGet(env,'deviceHealth',{ devices: [], failures: 0 });
  const status = { ...previous, at: Date.now() };
  try {
    // No ThermoWorks key: skip the call. Thermometers that send their own readings still work.
    if (!env.TW_API_KEY) throw 0;
    const headers = { Authorization: 'Bearer ' + env.TW_API_KEY, Accept: 'application/json' };
    if (previous.etag) headers['If-None-Match'] = previous.etag;
    const res = await fetch(TW + '/devices',{headers});
    if (res.status !== 304) {
      if (!res.ok) throw Error('ThermoWorks API ' + res.status);
      const data = await res.json();
      if (!Array.isArray(data.devices)) throw Error('Missing device list');
      const fresh = data.devices.map(deviceSnapshot);
      status.devices = [...fresh,...previous.devices.filter(d => !fresh.some(f => f.id === d.id))];
      status.etag = res.headers.get('ETag');
    }
    status.failures = 0;
    delete status.error;
  } catch (e) {
    if (env.TW_API_KEY) { status.failures = previous.failures + 1; status.error = 'Could not reach the ThermoWorks service.'; }
    else { status.failures = 0; delete status.error; }
  }
  // sources.js adds thermometers that send their own readings (absent when this file is tested alone).
  if (typeof withPushedDevices === 'function') status.devices = await withPushedDevices(env, status.devices || []);
  if (!env.TW_API_KEY && !(status.devices || []).length) status.error = 'TW_API_KEY is not set yet';
  await kvSet(env,'deviceHealth',status);
  return status;
}

function healthLimits(settings){
  return {battery:20,wifi:-80,weakMin:5,lostWarn:5,apiFailures:5,...settings.health};
}
function healthRules(cook, devices, ids, service, memory, settings, now) {
  const limits=healthLimits(settings);
  const alarms = {}, warnings = {}, stale = [], recovered = [];
  if (memory.cook !== cook?.id) { memory.timers = {}; memory.lost = {}; memory.cook = cook?.id; }
  if (!cook) return {alarms,warnings,stale,recovered};
  const timers = memory.timers ||= {}, lost = memory.lost ||= {};
  if (service.failures >= limits.apiFailures) alarms.service = 'The ThermoWorks service has failed '+limits.apiFailures+' checks in a row.';
  for (const id of ids) {
    const d = devices.find(x => x.id === id);
    const since = d?.ts || cook.started_at, age = (now - since) / 60000;
    const name = d?.name || 'Thermometer', key = 'signal/' + id;
    if (age >= Math.min(limits.lostWarn,settings.staleMin)) {
      stale.push({id,name,since});
      lost[id] ??= since;
      if (!service.failures) (age >= settings.staleMin ? alarms : warnings)[key] = 'No signal from ' + name + ' since ' + tstr(since) + '.';
    } else if (lost[id] != null && d?.ts > lost[id]) {
      recovered.push('Signal back at ' + tstr(d.ts) + ' (lost ' + Math.round((d.ts-lost[id])/60000) + ' min)');
      delete lost[id];
    }
    for (const [kind,weak,message] of [
      ['battery',d?.battery != null && d.battery < limits.battery,' has less than '+limits.battery+'% battery.'],
      ['wifi',d?.wifi != null && d.wifi < limits.wifi,' has weak Wi-Fi.']
    ]) {
      const k = kind + '/' + id;
      if (weak && age < 5 && !service.failures) {
        timers[k] ??= now;
        if (now-timers[k]>=limits.weakMin*60000) warnings[k]=name+message;
      } else delete timers[k];
    }
  }
  return {alarms,warnings,stale,recovered};
}
