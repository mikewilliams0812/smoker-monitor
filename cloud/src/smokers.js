// Smokers: which smoker a cook is on, and how each one really runs at each dial setting.
// Everything lives in one small kv row ("smokers"), so reading it on every page refresh costs one row.
// A smoker learns at the end of each cook, from the same pit math as the per-cook stats. No AI calls.
const LEARN_MIN_READINGS = 40;   // settled pit readings at one setting before a cook teaches anything
const LEARNED_WINS_AT = 120;     // settled readings after which what was measured beats a typed-in number

async function smokerBook(env){
  const b=await kvGet(env,'smokers',null);
  return b&&b.list?.length?b:{active:1,next:2,list:[{id:1,name:'My smoker',profile:{}}]};
}
const activeSmoker=b=>b.list.find(s=>s.id===b.active)||b.list[0];
const blankSetting=()=>({n:0,avg:0,lo:0,hi:0,sw:0,cooks:0});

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
  return {active:a.id,name:a.name,list:b.list.map(s=>({id:s.id,name:s.name})),
    profile:Object.keys(a.profile||{}).map(Number).sort((x,y)=>x-y).map(t=>smokerExpect(a.profile[t],t)).filter(Boolean)};
}

// ---------- storage ----------
async function learnFromCook(env,cook){
  const s=await cookSetpointStats(env,cook);if(!s?.by_setting.length)return;
  const b=await smokerBook(env), sm=b.list.find(x=>x.id===cook.smoker_id)||activeSmoker(b);
  learnInto(sm.profile||(sm.profile={}),s.by_setting);await kvSet(env,'smokers',b);
}
// Start over from this smoker's saved cooks (the last 20). Typed-in numbers are kept.
async function relearnSmoker(env,id){
  const b=await smokerBook(env), sm=b.list.find(x=>x.id===id);if(!sm)throw Error('That smoker was not found.');
  const cooks=(await env.DB.prepare('SELECT * FROM cooks WHERE ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 20').all()).results.filter(c=>(c.smoker_id??b.list[0].id)===id);
  const fresh={};for(const [t,p] of Object.entries(sm.profile||{}))if(p.manual!=null)fresh[t]={...blankSetting(),manual:p.manual,manual_source:p.manual_source};
  for(const c of cooks){const s=await cookSetpointStats(env,c);if(s?.by_setting.length)learnInto(fresh,s.by_setting);}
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
    default:throw Error('Unknown action. Use add, rename, select, delete, offset or relearn.');
  }
  await kvSet(env,'smokers',b);
  // The cook that is running moves with the choice, so it teaches the right smoker when it ends.
  if(a.action==='select'||a.action==='add'||a.action==='delete'){const c=await activeCook(env);if(c)await env.DB.prepare('UPDATE cooks SET smoker_id=? WHERE id=?').bind(b.active,c.id).run().catch(()=>{});}
  return {ok:true,...smokerView(b)};
}
