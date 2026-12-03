// Smokers: which smoker a cook is on, and how each one really runs at each dial setting.
// Everything lives in one small kv row ("smokers"), so reading it on every page refresh costs one row.
// A smoker learns at the end of each cook, from the same pit math as the per-cook stats. No AI calls.
const LEARN_MIN_READINGS = 40;   // settled pit readings at one setting before a cook teaches anything
const LEARNED_WINS_AT = 120;     // settled readings after which what was measured beats a typed-in number

// The smoker row is asked for several times in one minute job or page refresh (the dashboard follows the smoker's
// thermometer), so one read is kept for 2 seconds. kvSet('smokers') drops it.
let smokerMemo=null;
async function smokerBook(env){
  if(smokerMemo&&smokerMemo.env===env&&Math.abs(Date.now()-smokerMemo.at)<2000)return JSON.parse(smokerMemo.v);
  const b=await smokerBookRead(env);smokerMemo={env,at:Date.now(),v:JSON.stringify(b)};return b;
}
async function smokerBookRead(env){
  const b=await kvGet(env,'smokers',null);
  return b&&b.list?.length?b:{active:1,next:2,list:[{id:1,name:'My smoker',profile:{}}]};
}
const activeSmoker=b=>b.list.find(s=>s.id===b.active)||b.list[0];
const blankSetting=()=>({n:0,avg:0,lo:0,hi:0,sw:0,cooks:0});
// Upkeep counted in burn hours (time the smoker cooked) since it was last done. The "every" numbers are starting
// points the cook can change on the Smokers page; they are not a manufacturer's schedule.
const MAINT={
  firepot:{name:'Empty the firepot ash',every:20,done:'Firepot ash emptied'},
  grease:{name:'Empty the grease bucket and drip tray',every:30,done:'Grease bucket and drip tray emptied'},
  rtd:{name:'Wipe the grill probe (RTD)',every:30,done:'Grill probe (RTD) wiped clean'},
  deep:{name:'Vacuum the barrel and clean the grates',every:60,done:'Barrel vacuumed, grates cleaned'},
};

// ---------- pure math (tested on its own) ----------
// What to expect at one dial setting. p is that setting's saved record.
function smokerExpect(p,temp){
  if(!p)return null;
  const r=v=>Math.round(v*10)/10;
  const learned=p.n>=LEARN_MIN_READINGS, typed=p.manual!=null;
  if(learned&&(p.n>=LEARNED_WINS_AT||!typed))
    return {temp,source:'learned',offset:r(p.avg-temp),average:r(p.avg),usual_low:p.lo,usual_high:p.hi,swing:p.sw,cooks:p.cooks,readings:p.n,typed:typed?p.manual:null};
  if(typed)return {temp,source:p.manual_source||'typed',offset:p.manual,average:temp+p.manual,cooks:p.cooks||0,readings:p.n||0,typed:p.manual};
  return null;
}
// Fold one cook's per-setting stats into a smoker's profile, weighted by how many readings each has.
function learnInto(profile,bySetting){
  for(const g of bySetting){const s=g.stats;if(!s||s.readings<LEARN_MIN_READINGS)continue;
    const p=profile[g.temp]||(profile[g.temp]=blankSetting()), had=p.n||0, n=had+s.readings;
    const w=(a,b)=>Math.round(((a||0)*had+b*s.readings)/n*10)/10;
    Object.assign(p,{avg:w(p.avg,s.average),lo:w(p.lo,s.usual_low),hi:w(p.hi,s.usual_high),sw:w(p.sw,s.swing),n,cooks:(p.cooks||0)+1});}
  return profile;
}
function smokerView(b){
  const a=activeSmoker(b);
  return {active:a.id,name:a.name,device_id:a.device_id||null,list:b.list.map(s=>({id:s.id,name:s.name,device_id:s.device_id||null})),
    profile:Object.keys(a.profile||{}).map(Number).sort((x,y)=>x-y).map(t=>smokerExpect(a.profile[t],t)).filter(Boolean)};
}

// ---------- storage ----------
async function learnFromCook(env,cook){
  const s=await cookSetpointStats(env,cook);if(!s?.by_setting.length)return;
  const b=await smokerBook(env), sm=b.list.find(x=>x.id===cook.smoker_id)||activeSmoker(b);
  learnInto(sm.profile||(sm.profile={}),s.by_setting);await kvSet(env,'smokers',b);
  await smokerHistAdd(env,sm.id,cook,s.by_setting);
}
// How each setting ran, cook by cook (kv smokerHist/<id>, the last 12 cooks per setting), for the drift chart on the
// Smokers page. Kept apart from the "smokers" row because that one is read on every page refresh.
async function smokerHistAdd(env,id,cook,bySetting){
  const h=await kvGet(env,'smokerHist/'+id,{});
  for(const g of bySetting){const st=g.stats;if(!st||st.readings<LEARN_MIN_READINGS)continue;
    const list=(h[g.temp]||[]).filter(x=>x.cook_id!==cook.id);
    list.push({cook_id:cook.id,at:cook.started_at,avg:st.average,offset:Math.round((st.average-g.temp)*10)/10,swing:st.swing,reach:g.typical_reach_min??null});
    h[g.temp]=list.sort((a,b)=>a.at-b.at).slice(-12);}
  await kvSet(env,'smokerHist/'+id,h);
}
// A smoker's own timeline (kv smokerLog/<id>, newest 200): setup steps, calibrations, maintenance, thermometer changes.
async function smokerLogAdd(env,id,text,t=Date.now()){
  const l=await kvGet(env,'smokerLog/'+id,[]);l.push({t,text:String(text).slice(0,300)});
  await kvSet(env,'smokerLog/'+id,l.slice(-200));
}
// Start over from this smoker's saved cooks (the last 20). Typed-in numbers are kept.
async function relearnSmoker(env,id){
  const b=await smokerBook(env), sm=b.list.find(x=>x.id===id);if(!sm)throw Error('That smoker was not found.');
  const cooks=(await env.DB.prepare('SELECT * FROM cooks WHERE ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 20').all()).results.filter(c=>(c.smoker_id??b.list[0].id)===id);
  const fresh={};for(const [t,p] of Object.entries(sm.profile||{}))if(p.manual!=null)fresh[t]={...blankSetting(),manual:p.manual,manual_source:p.manual_source};
  await kvSet(env,'smokerHist/'+id,{});
  for(const c of cooks.slice().reverse()){const s=await cookSetpointStats(env,c);if(s?.by_setting.length){learnInto(fresh,s.by_setting);await smokerHistAdd(env,id,c,s.by_setting);}}
  sm.profile=fresh;await kvSet(env,'smokers',b);
  return {ok:true,cooks_read:cooks.length,...smokerView(b)};
}
async function updateSmokers(env,a){
  const b=await smokerBook(env);
  const name=v=>{const n=String(v||'').trim().slice(0,40);if(!n)throw Error('Type a name for the smoker.');return n;};
  const find=id=>{const s=b.list.find(x=>x.id===Number(id));if(!s)throw Error('That smoker was not found.');return s;};
  switch(a?.action){
    case 'add':{const s={id:b.next||Math.max(...b.list.map(x=>x.id))+1,name:name(a.name),profile:{}};b.next=s.id+1;b.list.push(s);if(a.select!==false)b.active=s.id;break;}
    case 'rename':find(a.id??b.active).name=name(a.name);break;
    case 'select':b.active=find(a.id).id;break;
    case 'delete':{if(b.list.length<2)throw Error('Keep at least one smoker.');const s=find(a.id);b.list=b.list.filter(x=>x!==s);if(b.active===s.id)b.active=b.list[0].id;break;}
    case 'offset':{const s=find(a.id??b.active), t=Math.round(+a.temp);
      if(!Number.isFinite(t)||t<100||t>700)throw Error('Enter the dial setting in °F, between 100 and 700.');
      const prof=s.profile||(s.profile={}), p=prof[t]||(prof[t]=blankSetting());
      if(a.offset==null||a.offset===''){delete p.manual;delete p.manual_source;if(!p.n)delete prof[t];}
      else{const o=+a.offset;if(!Number.isFinite(o)||Math.abs(o)>150)throw Error('Enter how many degrees hot it runs (a minus number for cool), up to 150.');
        p.manual=Math.round(o);p.manual_source=a.source==='claude'?'claude':'typed';}
      break;}
    case 'relearn':return relearnSmoker(env,Number(a.id??b.active));
    // Which thermometer reads this smoker's pit (PiFire on the Tailgater, Signals on Dad's). null = the old automatic pick.
    case 'thermometer':{const s=find(a.id??b.active), id=a.device_id==null||a.device_id===''?null:String(a.device_id);
      const devs=(await kvGet(env,'deviceHealth',{devices:[]})).devices, dv=id&&devs.find(d=>d.id===id);
      if(id&&!dv)throw Error('That thermometer is not reporting. Pick one from the list.');
      if((s.device_id||null)!==id){s.device_id=id;const labels=await deviceLabels(env);await smokerLogAdd(env,s.id,id?'Thermometer set to '+(labels[id]||dv.name||id):'Thermometer set back to automatic');}
      if(a.pit_channel!=null){const c=Math.round(+a.pit_channel);if(!(c>=1&&c<=8))throw Error('The pit channel is 1 to 8.');s.pit_channel=c;}
      break;}
    case 'notes':{const s=find(a.id??b.active);await kvSet(env,'smokerNotes/'+s.id,String(a.text??'').slice(0,8000));return {ok:true,saved:true};}
    case 'log':{const s=find(a.id??b.active);const t=String(a.text||'').trim();if(!t)throw Error('Say what was done.');await smokerLogAdd(env,s.id,t,a.at?parseTime(a.at):Date.now());return {ok:true};}
    case 'maintained':{const s=find(a.id??b.active), item=MAINT[a.item];if(!item)throw Error('item is one of: '+Object.keys(MAINT).join(', ')+'.');
      const m=s.maint||(s.maint={});m[a.item]={...(m[a.item]||{}),at:a.at?parseTime(a.at):Date.now()};
      if(a.every_hours!=null){const h=+a.every_hours;if(!(h>0&&h<1000))throw Error('every_hours is a number of burn hours.');m[a.item].every=h;}
      await smokerLogAdd(env,s.id,item.done);break;}
    case 'maint_every':{const s=find(a.id??b.active), item=MAINT[a.item];if(!item)throw Error('item is one of: '+Object.keys(MAINT).join(', ')+'.');
      const h=+a.every_hours;if(!(h>0&&h<1000))throw Error('every_hours is a number of burn hours.');const m=s.maint||(s.maint={});m[a.item]={...(m[a.item]||{}),every:h};break;}
    default:throw Error('Unknown action. Use add, rename, select, delete, offset, relearn, thermometer, notes, log, maintained or maint_every.');
  }
  await kvSet(env,'smokers',b);
  // The cook that is running moves with the choice, so it teaches the right smoker when it ends.
  if(a.action==='select'||a.action==='add'||a.action==='delete'){const c=await activeCook(env);if(c)await env.DB.prepare('UPDATE cooks SET smoker_id=? WHERE id=?').bind(b.active,c.id).run().catch(()=>{});}
  return {ok:true,...smokerView(b)};
}

// ---------- the Smokers page (/smokers) ----------
// Everything about one smoker that outlives a single cook, read only when the page opens (never on refresh).
// Why (owner, 2026-12-02): "click in, and you have access to all of the information about the smoker": how it runs,
// calibration, averages, pellets, the build, done in a nicer way than PiFire's own pages. The live cook stays on
// the dashboard; this page links back to it.
async function smokerPage(env,idArg){
  const b=await smokerBook(env), id=idArg==null||idArg===''?b.active:Number(idArg), sm=b.list.find(x=>x.id===id);
  if(!sm)throw Error('That smoker was not found.');
  const now=Date.now(), devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices, labels=await deviceLabels(env);
  const dev=sm.device_id?devices.find(d=>d.id===sm.device_id):null, isActive=sm.id===b.active;
  const primaryId=isActive?(await primaryDevice(env,devices))?.id:null, thermo=dev||(isActive?devices.find(d=>d.id===primaryId):null);
  const grill=await kvGet(env,'grill',null), pifire=!!(thermo&&thermo.pushed&&grill&&grill.controller==='pifire'&&String(thermo.id).startsWith('push:'+grill.source_id));
  const label=d=>labels[d.id]||d.name||'Thermometer';
  // How it runs: what to expect at each setting, and the last cooks at each one (drift).
  const hist=await kvGet(env,'smokerHist/'+sm.id,{});
  const runs=Object.keys(sm.profile||{}).map(Number).sort((x,y)=>x-y).map(t=>({...(smokerExpect(sm.profile[t],t)||{temp:t,source:null}),history:hist[t]||[]}));
  // Cooks on this smoker. Older cooks without a smoker belong to the first one.
  const cooks=(await env.DB.prepare('SELECT id,title,started_at,ended_at,smoker_id,rating FROM cooks ORDER BY started_at DESC LIMIT 200').all()).results.filter(c=>(c.smoker_id??b.list[0].id)===sm.id);
  const pel=Object.fromEntries((await env.DB.prepare('SELECT cook_id,data FROM cook_pellets ORDER BY at DESC LIMIT 60').all()).results.map(r=>{try{return [r.cook_id,JSON.parse(r.data)];}catch{return [r.cook_id,null];}}));
  const hoursOf=c=>((c.ended_at??now)-c.started_at)/3600e3;
  // Upkeep: burn hours and pounds since each job was last done.
  const maint=Object.entries(MAINT).map(([key,m])=>{const rec=sm.maint?.[key]||{}, since=rec.at||0, every=rec.every||m.every;
    const cs=cooks.filter(c=>c.started_at>=since), hours=Math.round(cs.reduce((s,c)=>s+hoursOf(c),0)*10)/10, lb=Math.round(cs.reduce((s,c)=>s+(pel[c.id]?.lb||0),0)*10)/10;
    return {key,name:m.name,last_done:rec.at||null,every_hours:every,hours_since:hours,lb_since:lb,cooks_since:cs.length,due:hours>=every,never:!rec.at};});
  // Probes: PiFire's are calibrated here; ThermoWorks calibrates its own in its app.
  const cal=await probeCalBook(env), cross=await crossCheckView(env);
  const probes=thermo?Object.keys(thermo.vals||{}).map(Number).sort((x,y)=>x-y).map(n=>{const c=cal[thermo.id+'|'+n];
    return {channel:n,name:thermo.names?.[n]||(n===1?'Grill probe':'Probe '+(n-1)),shown:thermo.vals[n]??null,raw:thermo.raw?.[n]??thermo.vals[n]??null,minutes_old:thermo.times?.[n]?Math.round((now-thermo.times[n])/60000):null,
      calibration:c?{points:c.points,at:c.at,offset_now:thermo.raw?.[n]!=null&&thermo.vals[n]!=null?Math.round((thermo.vals[n]-thermo.raw[n])*10)/10:null}:null,
      calibratable:!!thermo.pushed,cross:cross.pairs.filter(p=>p.probe.device_id===thermo.id&&p.probe.channel===n)};}):[];
  // Pellets only mean something on the smoker the PiFire link feeds.
  let pellets=null;
  if(pifire){const pb=await pelletBook(env);
    pellets={now:await pelletView(env),grams_per_sec:Math.round(gramsPerSec(pb)*100)/100,grams_per_sec_from:gpsSource(pb),model:pb.model?{typical_miss_pct:pb.model.rel_err!=null?Math.round(pb.model.rel_err*100):null,cooks:pb.model.cooks||0,hours:pb.model.hours||0,startup_lb:pb.model.startup_lb??null,lb_hr_225_50f:Math.round(pelletRate(modelBeta(pb),225,50,0)*100)/100,lb_hr_180_70f:Math.round(pelletRate(modelBeta(pb),180,70,0)*100)/100}:null,
      cooks:cooks.filter(c=>pel[c.id]).slice(0,12).map(c=>({id:c.id,title:c.title,at:c.started_at,lb:pel[c.id].lb,cost:pel[c.id].cost,hours:pel[c.id].hours,method:pel[c.id].method,weather:pel[c.id].weather||null})),
      fills:(await env.DB.prepare('SELECT ts,lb,source,brand FROM pellet_fills ORDER BY ts DESC LIMIT 10').all()).results};}
  // One timeline: the smoker's own log, its cooks, calibrations and pellet fills.
  const log=await kvGet(env,'smokerLog/'+sm.id,[]);
  const history=[...log.map(x=>({t:x.t,kind:'setup',text:x.text})),
    ...cooks.slice(0,40).map(c=>({t:c.started_at,kind:'cook',text:c.title+(c.ended_at?' · '+(Math.round(hoursOf(c)*10)/10)+' hr':' · cooking now'),cook_id:c.id})),
    ...(pellets?.fills||[]).map(f=>({t:f.ts,kind:'pellets',text:'Hopper filled'+(f.lb?' · '+f.lb+' lb':'')+(f.brand?' · '+f.brand:'')}))]
    .sort((x,y)=>y.t-x.t).slice(0,80);
  return {list:b.list.map(s=>({id:s.id,name:s.name,active:s.id===b.active,device_id:s.device_id||null,device_label:s.device_id?(labels[s.device_id]||devices.find(d=>d.id===s.device_id)?.name||'Thermometer'):null})),
    smoker:{id:sm.id,name:sm.name,active:isActive,device_id:sm.device_id||null,pit_channel:sm.pit_channel||1,
      thermometer:thermo?{id:thermo.id,label:label(thermo),name:thermo.name,kind:thermo.pushed?(thermo.kind||'push'):'thermoworks',chosen:!!dev,minutes_old:Math.round((now-thermo.ts)/60000),battery:thermo.battery??null,wifi:thermo.wifi??null}:null,
      pifire,grill:pifire?await grillState(env):null,pit_now:thermo?thermo.vals?.[sm.pit_channel||1]??null:null,
      cooks:cooks.length,burn_hours:Math.round(cooks.reduce((s,c)=>s+hoursOf(c),0)*10)/10,first_cook:cooks.at(-1)?.started_at||null,last_cook:cooks[0]||null},
    thermometers:devices.filter(d=>now-d.ts<864e5).map(d=>({id:d.id,label:label(d),name:d.name,signals:!!d.signals,pushed:!!d.pushed,probes:Object.keys(d.vals||{}).length,minutes_old:Math.round((now-d.ts)/60000),
      channels:Object.keys(d.vals||{}).map(Number).sort((x,y)=>x-y).map(n=>({n,name:d.names?.[n]||(d.signals&&n===1?'Pit clip (CH 1)':'CH '+n),value:d.vals[n]??null}))})),
    runs,probes,cross,pellets,maint,backups:pifire?await backupSummary(env,grill.source_id):null,notes:await kvGet(env,'smokerNotes/'+sm.id,''),history};
}
