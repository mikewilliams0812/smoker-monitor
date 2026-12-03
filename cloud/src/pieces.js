// Cut names (the cut_profiles table holds the editable defaults; these are the fallback rest times).
const REST = {brisket:120,'pork butt':60,'pork belly':30,'beef ribs':60,ribs:15,'baby back ribs':15,chicken:15,'chicken thighs':10,'turkey breast':20,'chuck roast':60,'round roast':20,'tri-tip':15,other:null};
const PIECE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS pieces(id INTEGER PRIMARY KEY,cook_id INTEGER NOT NULL,name TEXT NOT NULL,cut TEXT NOT NULL,weight_lb REAL,thickness_in REAL,target REAL NOT NULL DEFAULT 203,probe_tender_start REAL NOT NULL DEFAULT 195,wrap_plan TEXT,notes TEXT,planned_rest INTEGER)',
  'CREATE TABLE IF NOT EXISTS piece_probes(piece_id INTEGER NOT NULL,device_id TEXT NOT NULL,channel INTEGER NOT NULL,spot TEXT,PRIMARY KEY(piece_id,device_id,channel))',
  'CREATE TABLE IF NOT EXISTS samples(device_id TEXT NOT NULL,channel INTEGER NOT NULL,ts INTEGER NOT NULL,value REAL,PRIMARY KEY(device_id,channel,ts))',
  'CREATE INDEX IF NOT EXISTS samples_time ON samples(ts)'
];
async function getPieces(env,cookId){
  if(!cookId)return [];
  const rows=(await env.DB.prepare('SELECT * FROM pieces WHERE cook_id=? ORDER BY id').bind(cookId).all()).results;
  const probes=(await env.DB.prepare('SELECT pp.* FROM piece_probes pp JOIN pieces p ON p.id=pp.piece_id WHERE p.cook_id=?').bind(cookId).all()).results;
  return rows.map(p=>{let past=[];try{past=JSON.parse(p.past_probes||'[]');}catch{}return {...p,past_probes:past,probes:probes.filter(x=>x.piece_id===p.id)};});
}
function pieceTemperature(probes,devices,now){
  const spots=probes.map(p=>{const d=devices.find(x=>x.id===p.device_id);
    return {...p,value:d?.vals[p.channel]??null,ts:d?.times[p.channel]||0};});
  const readings=spots.filter(s=>s.value!=null);
  const fresh=readings.filter(s=>s.ts>0 && now-s.ts<300000);
  const stale=fresh.length===0;
  const sorted=(stale?readings:fresh).sort((a,b)=>a.value-b.value);
  const low=sorted[0],high=sorted.at(-1);
  return {spots,low,high,spread:low?high.value-low.value:null,stale,
    readingCount:sorted.length,readingTs:Math.max(0,...sorted.map(s=>s.ts))};
}
async function savePieces(env,cook,input,pit){
  if(!cook || !Array.isArray(input) || input.length>40) throw Error('Start a cook and enter up to 40 pieces.');
  const devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;
  const primary=await pitProbe(env,devices);
  const selected=pit||primary;
  const validProbe=p=>p && Number.isInteger(p.channel) && devices.some(d=>d.id===p.device_id && Object.hasOwn(d.vals,p.channel));
  if(pit && !validProbe(pit))throw Error('Choose an available pit probe.');
  const used=new Set(selected?[JSON.stringify([selected.device_id,selected.channel])]:[]);
  const existing=await getPieces(env,cook.id), profiles=await cutProfiles(env);
  const statements=[], ids=new Set();
  for(const p of input){
    const cut=p.cut||'other',name=String(p.name||'').trim();
    if(!name || !Object.hasOwn(REST,cut))throw Error('Enter a piece name and valid cut.');
    const prof=profiles[cut]||{}, old=existing.find(row=>row.id===p.id)||{};
    if(!['none','foil boat','foil','paper'].includes(p.wrap_plan||prof.wrap_default||'none'))throw Error('Choose a wrap plan.');
    const num=(key,def)=>{const value=p[key]===undefined?def:p[key];if(value==null||value==='')return null;
      if(!Number.isFinite(+value)||+value<0)throw Error('Enter a valid '+key+'.');return +value};
    const probes=p.probes||[];
    for(const probe of probes){const key=JSON.stringify([probe.device_id,probe.channel]);if(!validProbe(probe)||used.has(key))throw Error('Assign each probe to one place.');used.add(key);}
    const id=p.id??Math.floor(Math.random()*Number.MAX_SAFE_INTEGER);
    if(ids.has(id)||(p.id!=null&&!existing.some(row=>row.id===id)))throw Error('Unknown or duplicate piece.');
    ids.add(id);
    const text=k=>p[k]===undefined?old[k]??null:(String(p[k]??'').trim().slice(0,300)||null);
    const fields=[name.slice(0,100),cut,num('weight_lb'),num('thickness_in'),num('target',prof.target??203),num('probe_tender_start',prof.probe_tender_start??195),p.wrap_plan||prof.wrap_default||'none',String(p.notes||'').slice(0,2000),num('planned_rest',prof.rest_min!==undefined?prof.rest_min:REST[cut]),
      p.wrap_at_temp===undefined?old.wrap_at_temp??null:num('wrap_at_temp'),text('rub'),text('spritz'),text('injection'),text('pit_setting')];
    statements.push(env.DB.prepare('INSERT INTO pieces(id,cook_id,name,cut,weight_lb,thickness_in,target,probe_tender_start,wrap_plan,notes,planned_rest,wrap_at_temp,rub,spritz,injection,pit_setting) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,cut=excluded.cut,weight_lb=excluded.weight_lb,thickness_in=excluded.thickness_in,target=excluded.target,probe_tender_start=excluded.probe_tender_start,wrap_plan=excluded.wrap_plan,notes=excluded.notes,planned_rest=excluded.planned_rest,wrap_at_temp=excluded.wrap_at_temp,rub=excluded.rub,spritz=excluded.spritz,injection=excluded.injection,pit_setting=excluded.pit_setting WHERE pieces.cook_id=excluded.cook_id').bind(id,cook.id,...fields));
    statements.push(env.DB.prepare('DELETE FROM piece_probes WHERE piece_id=?').bind(id));
    // on_at: when this piece went on the smoker. Probes can move from one piece to the next in the same cook,
    // so a piece's readings only count from here. New pieces default to now; existing ones keep theirs.
    const onAt=p.on_at==null||p.on_at===''?(old.id==null?Date.now():undefined):typeof p.on_at==='number'?p.on_at:parseTime(p.on_at);
    if(onAt!==undefined){if(!Number.isFinite(onAt)||onAt>Date.now()+60000)throw Error('Enter a valid time the piece went on.');statements.push(env.DB.prepare('UPDATE pieces SET on_at=? WHERE id=?').bind(onAt,id));}
    // Probes taken off a piece are remembered, so a finished piece keeps its own graph after they move on.
    let past=Array.isArray(old.past_probes)?[...old.past_probes]:[];
    if(Array.isArray(p.past_probes))past=p.past_probes.filter(x=>x&&x.device_id&&Number.isInteger(x.channel)).map(({device_id,channel,spot})=>({device_id,channel,spot:spot??null}));
    for(const was of old.probes||[])if(!probes.some(x=>x.device_id===was.device_id&&x.channel===was.channel)&&!past.some(x=>x.device_id===was.device_id&&x.channel===was.channel))past.push({device_id:was.device_id,channel:was.channel,spot:was.spot});
    if(past.length||old.past_probes?.length)statements.push(env.DB.prepare('UPDATE pieces SET past_probes=? WHERE id=?').bind(past.length?JSON.stringify(past):null,id));
    for(const probe of probes)statements.push(env.DB.prepare('INSERT INTO piece_probes VALUES(?,?,?,?)').bind(id,probe.device_id,probe.channel,String(probe.spot||'Probe '+probe.channel).slice(0,60)));
  }
  for(const p of existing.filter(p=>!ids.has(p.id)))statements.push(env.DB.prepare('DELETE FROM piece_probes WHERE piece_id=?').bind(p.id),env.DB.prepare('DELETE FROM pieces WHERE id=? AND cook_id=?').bind(p.id,cook.id));
  if(pit)statements.push(env.DB.prepare('INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)').bind('pitProbe',JSON.stringify(pit)));
  if(statements.length)await env.DB.batch(statements);
  return getPieces(env,cook.id);
}
// Tap a probe, pick its piece (9.26). Why (owner, 2026-12-02): "When I select each probe, I should just be able to say what
// it's in." Moves one probe to a piece, to a new piece, or off every piece, and keeps the rest of the cook as it is.
// a: {device_id, channel, piece_id (a piece id, 'new', or null), name (for a new piece), cut}
async function assignProbe(env,cook,a={}){
  if(!cook)throw Error('Start a cook first.');
  const ch=+a.channel, dev=String(a.device_id||'');
  if(!dev||!Number.isInteger(ch))throw Error('Pick a probe.');
  const pit=await pitProbe(env,(await kvGet(env,'deviceHealth',{devices:[]})).devices);
  if(pit&&pit.device_id===dev&&pit.channel===ch)throw Error('That is the pit probe. It reads the smoker, not a piece.');
  const list=await getPieces(env,cook.id), same=x=>x.device_id===dev&&x.channel===ch;
  const old=list.find(p=>p.probes.some(same)), spot=old?.probes.find(same)?.spot;
  const input=list.map(p=>({...p,probes:p.probes.filter(x=>!same(x)).map(({device_id,channel,spot})=>({device_id,channel,spot}))}));
  let target=null;
  if(a.piece_id==='new'){
    const name=String(a.name||'').trim()||'Piece '+(list.length+1);
    target={name,cut:a.cut||'other',probes:[]};input.push(target);
  }else if(a.piece_id!=null&&a.piece_id!==''){
    target=input.find(p=>String(p.id)===String(a.piece_id));
    if(!target)throw Error('That piece is not in this cook.');
  }
  if(target)target.probes.push({device_id:dev,channel:ch,spot:spot&&!/^Probe \d+$/.test(spot)?spot:(target.probes.length?'Probe '+(target.probes.length+1):target.name)});
  const out=await savePieces(env,cook,input);
  return {ok:true,pieces:out,piece:target?out.find(p=>p.probes.some(same))||null:null};
}
// The smoker's thermometer. Pinned the first time it is seen, so a second Signals on the account
// (for example one in the oven) can never take its place.
//
// The smoker in use can name its own thermometer (Smokers page, `thermometer`): PiFire on a PiFire grill, Signals on
// one without. That choice wins over the saved pick, so the dashboard follows the smoker, not whichever thermometer
// happened to be seen first. A smoker with no thermometer named keeps the old automatic behavior (Dad's site).
async function smokerThermometer(env,devices){
  const a=activeSmoker(await smokerBook(env));
  if(!a.device_id)return null;
  const d=devices.find(x=>x.id===a.device_id);
  return d?{device:d,pit_channel:a.pit_channel||1}:null;
}
async function primaryDevice(env,devices){
  if(env.DEVICE_ID){const d=devices.find(x=>x.id===env.DEVICE_ID);if(d)return d;}
  const sm=await smokerThermometer(env,devices);if(sm)return sm.device;
  const saved=await kvGet(env,'primaryDevice',null), d=saved&&devices.find(x=>x.id===saved);
  if(d)return d;
  const pick=devices.find(x=>x.signals)||devices[0];
  if(pick&&!saved)await kvSet(env,'primaryDevice',pick.id);
  return pick||null;
}
async function pitProbe(env,devices){
  const set=await kvGet(env,'pitProbe',null);
  // A smoker with its own thermometer reads its pit from that thermometer. A pit probe picked earlier on another
  // thermometer (Signals) no longer applies once the smoker names PiFire.
  const sm=await smokerThermometer(env,devices);
  if(sm)return set&&set.device_id===sm.device.id?set:{device_id:sm.device.id,channel:sm.pit_channel};
  const d=await primaryDevice(env,devices);
  return set || (d?{device_id:d.id,channel:1}:null);
}
// ---------- thermometers added to a cook ----------
// Why (owner, 2026-12-02): most cooks are the smoker's own thermometer (PiFire's pit and two probes). Signals and the
// rest join a cook only when he adds them, instead of always showing as tabs. Readings are still saved for every
// thermometer all the time, so one added halfway through a cook shows its whole history.
// kv addedDevices = {cook_id, ids}. Added with no cook running (cook_id null) carries into the next cook. At the end of a
// cook the list is kept on the cook (cooks.extra_devices) for "Cook again" and the record, and the live list empties.
async function addedDevices(env,cook){
  const a=await kvGet(env,'addedDevices',null);
  if(!a||!Array.isArray(a.ids))return [];
  if(a.cook_id==null||(cook&&a.cook_id===cook.id))return a.ids;
  return [];
}
async function setAddedDevices(env,cook,ids){
  await kvSet(env,'addedDevices',{cook_id:cook?.id??null,ids:[...new Set(ids)].slice(0,8)});
}
async function cookThermometers(env,a={}){
  const cook=await activeCook(env), devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;
  const primaryId=(await primaryDevice(env,devices))?.id, labels=await deviceLabels(env);
  let ids=await addedDevices(env,cook);
  const label=d=>labels[d.id]||defaultLabel(d,devices.filter(x=>x.id!==primaryId),devices.find(x=>x.id===primaryId),primaryId);
  if(a.action==='add'||a.action==='remove'){
    const d=devices.find(x=>x.id===a.device_id);
    if(a.action==='add'){if(!d)throw Error('That thermometer is not reporting. Pick one from the list.');if(d.id===primaryId)throw Error('That one is already the smoker\'s own thermometer.');if(!ids.includes(d.id)){ids=[...ids,d.id];if(cook)await logEvent(env,label(d)+' added to this cook');}}
    else{if(cook){const used=(await getPieces(env,cook.id)).some(p=>p.probes.some(x=>x.device_id===a.device_id));if(used)throw Error('A piece still uses a probe on that thermometer. Move it in Pieces first.');}
      if(ids.includes(a.device_id)){ids=ids.filter(x=>x!==a.device_id);if(cook&&d)await logEvent(env,label(d)+' taken out of this cook');}}
    await setAddedDevices(env,cook,ids);
  }else if(a.action&&a.action!=='list')throw Error('action is list, add or remove.');
  const now=Date.now();
  return {smoker_thermometer:primaryId?{id:primaryId,label:labels[primaryId]||'Smoker'}:null,
    in_cook:ids.map(id=>{const d=devices.find(x=>x.id===id);return {id,label:d?label(d):id,reporting:!!d&&now-d.ts<600000};}),
    available:devices.filter(d=>d.id!==primaryId&&!ids.includes(d.id)&&d.ts>now-3600e3).map(d=>({id:d.id,label:label(d),probes:Object.keys(d.vals||{}).length,minutes_old:Math.round((now-d.ts)/60000)}))};
}
// At the end of a cook: keep the list on the cook, empty the live one.
async function closeAddedDevices(env,cook){
  const ids=await addedDevices(env,cook);
  if(ids.length)await env.DB.prepare('UPDATE cooks SET extra_devices=? WHERE id=?').bind(JSON.stringify(ids),cook.id).run().catch(()=>{});
  await kvSet(env,'addedDevices',{cook_id:null,ids:[]});
}
// Every other thermometer that reported in the last day. Multi-probe ones (a second Signals) get their own tab,
// with 12 hours of readings; single spot-check ones (BlueDOT, which only reaches the cloud through the phone app)
// are listed separately. Names come from KV deviceLabels, which the cook can edit.
function isSpotCheck(d){return !d.signals&&Object.keys(d.vals||{}).length<=1;}
async function deviceLabels(env){return kvGet(env,'deviceLabels',{});}
async function setDeviceLabel(env,id,label){
  const devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;
  if(!devices.some(d=>d.id===id))throw Error('That thermometer was not found.');
  const name=String(label??'').trim().slice(0,30);
  const labels=await deviceLabels(env);
  if(name)labels[id]=name;else delete labels[id];
  await kvSet(env,'deviceLabels',labels);
  return {ok:true,id,label:name||null};
}
function defaultLabel(d,list,primary,primaryId){
  if(d.id===primaryId)return 'Smoker';
  const sig=list.filter(x=>x.signals&&x.id!==primaryId);
  // "Oven" only for a second Signals beside a Signals smoker. With PiFire as the smoker, a Signals is just "Signals".
  if(primary?.signals&&d.signals&&sig.length===1&&(!d.name||d.name===primary?.name||/^signals$/i.test(d.name)))return 'Oven';
  return d.name||'Thermometer';
}
// Only thermometers added to the cook show (see addedDevices), plus any a piece of this cook still uses.
async function otherDevices(env,devices,primaryId,cook){
  const primary=devices.find(d=>d.id===primaryId), now=Date.now(), labels=await deviceLabels(env);
  const want=new Set(await addedDevices(env,cook));
  if(cook)for(const p of await getPieces(env,cook.id))for(const x of p.probes)want.add(x.device_id);
  const list=devices.filter(d=>d.id!==primaryId&&d.ts>now-864e5&&want.has(d.id));
  const tabs=[],spot=[];
  for(const d of list){
    const label=labels[d.id]||defaultLabel(d,list,primary,primaryId);
    if(isSpotCheck(d)){spot.push({id:d.id,label,vals:d.vals,times:d.times,ts:d.ts,battery:d.battery});continue;}
    const from=now-12*3600e3;
    const rows=await liveRows(env,'samples/'+d.id,from,async since=>(await env.DB.prepare('SELECT channel,ts,value FROM samples WHERE device_id=? AND ts>? AND value IS NOT NULL ORDER BY ts').bind(d.id,since).all()).results);
    const hist={};
    for(const r of rows)(hist[r.channel]??=[]).push([r.ts,Math.round(r.value*10)/10]);
    for(const k in hist){const h=hist[k];if(h.length>720){const step=h.length/720;hist[k]=Array.from({length:720},(_,i)=>h[Math.floor(i*step)]).concat([h[h.length-1]]);}}
    tabs.push({id:d.id,label,signals:d.signals,vals:d.vals,times:d.times,ts:d.ts,battery:d.battery,wifi:d.wifi,hist});
  }
  return {tabs,spot,primaryLabel:labels[primaryId]||'Smoker'};
}
async function saveSamples(env,devices){
  const list=[];
  for(const d of devices)for(const [n,t] of Object.entries(d.times))if(t)list.push(env.DB.prepare('INSERT OR IGNORE INTO samples VALUES(?,?,?,?)').bind(d.id,+n,t,d.vals[n]??null));
  if(list.length)await env.DB.batch(list);
}
