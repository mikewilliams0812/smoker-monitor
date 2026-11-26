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
async function pitProbe(env,devices){
  const set=await kvGet(env,'pitProbe',null);
  const d=devices.find(x=>x.id===env.DEVICE_ID)||devices.find(x=>x.signals);
  return set || (d?{device_id:d.id,channel:1}:null);
}
async function saveSamples(env,devices){
  const list=[];
  for(const d of devices)for(const [n,t] of Object.entries(d.times))if(t)list.push(env.DB.prepare('INSERT OR IGNORE INTO samples VALUES(?,?,?,?)').bind(d.id,+n,t,d.vals[n]??null));
  if(list.length)await env.DB.batch(list);
}
