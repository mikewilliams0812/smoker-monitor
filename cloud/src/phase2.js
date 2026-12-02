// Phase 2: "What happened here?" questions, cut profiles, plan back from eating time,
// strategy log and the end-of-cook summary. Pure algorithms, no AI calls.

const PHASE2_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY AUTOINCREMENT,cook_id INTEGER,ts INTEGER NOT NULL,kind TEXT NOT NULL,device_id TEXT,channel INTEGER,detail TEXT,asked_at INTEGER NOT NULL,answer TEXT,answered_at INTEGER,dismissed INTEGER NOT NULL DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS questions_open ON questions(cook_id,answered_at,dismissed)',
  'CREATE TABLE IF NOT EXISTS cut_profiles(cut TEXT PRIMARY KEY,label TEXT NOT NULL,target REAL NOT NULL,probe_tender_start REAL NOT NULL,stall_min_h REAL,stall_max_h REAL,rest_min INTEGER,wrap_default TEXT NOT NULL DEFAULT \'none\',notes TEXT)',
];
// Seeded with INSERT OR IGNORE so edits survive every later migration.
// Planning defaults for a pellet grill at 225–275°F (researched Nov 26, 2026: AmazingRibs, smoking-meat.com, USDA).
// Stall hours assume no wrap. Wrap defaults to none; the common wrap is only a suggestion in the notes.
const CUT_SEEDS = [
  ['brisket','Brisket',203,195,2,6,120,'none','Common wrap: paper or foil boat. Usually probe tender at 195–205°.'],
  ['pork butt','Pork butt',203,195,2,5,60,'none','Common wrap: foil. Assumes pulled pork.'],
  ['pork belly','Pork belly',200,190,0,2,30,'none','Common wrap: foil boat. Assumes a whole slab.'],
  ['beef ribs','Beef plate or short ribs',203,195,1,4,60,'none','Common wrap: paper.'],
  ['ribs','Pork spare ribs',200,190,0,2,15,'none','Common wrap: foil. Use the bend and toothpick test; readings near bone mislead.'],
  ['baby back ribs','Baby back ribs',195,185,0,1,15,'none','Common wrap: foil. Use the bend and toothpick test.'],
  ['chicken','Whole chicken',165,155,0,0,15,'none','Breast at 165°; thighs are better at 175–185°. Hotter pit helps the skin.'],
  ['chicken thighs','Chicken thighs',180,170,0,0,10,'none','Hotter pit helps the skin.'],
  ['turkey breast','Turkey breast',165,155,0,0,20,'none',''],
  ['chuck roast','Beef chuck roast',203,195,1,4,60,'none','Common wrap: foil. Assumes pulled beef.'],
  ['round roast','Eye of round or top round',145,135,0,0,20,'none','Sliced roast beef. USDA: 145° then rest at least 3 minutes.'],
  ['tri-tip','Tri-tip',145,135,0,0,15,'none','Sliced like a steak.'],
  ['other','Other',203,195,null,null,null,'none',''],
];
// Added to existing tables only when missing (SQLite has no ADD COLUMN IF NOT EXISTS).
const PHASE2_COLUMNS = {
  pieces: {wrap_at_temp:'REAL',wrapped_at:'INTEGER',spritz:'TEXT',rub:'TEXT',pit_setting:'TEXT',injection:'TEXT',pulled_at:'INTEGER',pulled_temp:'REAL',on_at:'INTEGER',past_probes:'TEXT',binder:'TEXT',brine:'TEXT',sauce:'TEXT',seasoned_when:'TEXT'},
  cooks: {summary:'TEXT',served_at:'INTEGER',smoker_id:'INTEGER',extra_devices:'TEXT',next_time:'TEXT',review:'TEXT',review_at:'INTEGER'},
  cook_shares: {detail:'INTEGER'},
};
async function migratePhase2(env){
  await env.DB.batch(CUT_SEEDS.map(s=>env.DB.prepare('INSERT OR IGNORE INTO cut_profiles(cut,label,target,probe_tender_start,stall_min_h,stall_max_h,rest_min,wrap_default,notes) VALUES(?,?,?,?,?,?,?,?,?)').bind(...s)));
  for(const [table,cols] of Object.entries(PHASE2_COLUMNS)){
    const have=new Set((await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results.map(c=>c.name));
    for(const [name,type] of Object.entries(cols))if(!have.has(name))await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`).run();
  }
}

// ---------- cut profiles ----------
async function cutProfiles(env){
  const rows=(await env.DB.prepare('SELECT * FROM cut_profiles ORDER BY rowid').all()).results;
  return Object.fromEntries(rows.map(r=>[r.cut,r]));
}
function profileStallHours(profile){
  if(!profile||profile.stall_min_h==null||profile.stall_max_h==null)return null;
  return [profile.stall_min_h,profile.stall_max_h];
}
async function updateCutProfile(env,cut,fields){
  const profiles=await cutProfiles(env), old=profiles[cut];
  if(!old)throw Error('Unknown cut. Choose one of: '+Object.keys(profiles).join(', ')+'.');
  const next={...old};
  const num=(k,{int=false,nullable=true}={})=>{if(!(k in fields))return;const v=fields[k];
    if(v==null||v===''){if(!nullable)throw Error('Enter a '+k+'.');next[k]=null;return;}
    if(!Number.isFinite(+v)||+v<0||(int&&!Number.isInteger(+v)))throw Error('Enter a valid '+k+'.');next[k]=+v;};
  num('target',{nullable:false});num('probe_tender_start',{nullable:false});num('stall_min_h');num('stall_max_h');num('rest_min',{int:true});
  if('wrap_default' in fields){if(!['none','foil boat','foil','paper'].includes(fields.wrap_default))throw Error('Choose a wrap: none, foil boat, foil or paper.');next.wrap_default=fields.wrap_default;}
  if('notes' in fields)next.notes=String(fields.notes||'').slice(0,1000);
  if('label' in fields&&String(fields.label||'').trim())next.label=String(fields.label).trim().slice(0,60);
  if(next.stall_min_h!=null&&next.stall_max_h!=null&&next.stall_min_h>next.stall_max_h)throw Error('The shortest stall must be under the longest.');
  await env.DB.prepare('UPDATE cut_profiles SET label=?,target=?,probe_tender_start=?,stall_min_h=?,stall_max_h=?,rest_min=?,wrap_default=?,notes=? WHERE cut=?')
    .bind(next.label,next.target,next.probe_tender_start,next.stall_min_h,next.stall_max_h,next.rest_min,next.wrap_default,next.notes??null,cut).run();
  return next;
}

// ---------- plan back from eating time ----------
function planBack(pieceName,estimate,cook,rest,target,now){
  if(!cook?.eat_at||rest==null)return null;
  const pullBy=cook.eat_at-rest*60000;
  const out={pullBy,line:`To eat at ${tstr(cook.eat_at)}: pull ${pieceName} by ${tstr(pullBy)}. It needs to reach ${target}°.`};
  if(estimate?.state==='Done'){out.status='done';out.advice=now<pullBy?`It's done ${durText(pullBy-now)} early. Rest it in a dry cooler and keep it above 140°.`:'It\'s done. Pull it and rest it.';return out;}
  const best=estimate?.best??(estimate?.window?(estimate.window[0]+estimate.window[1])/2:null);
  if(best==null){out.status='unknown';return out;}
  const late=best-pullBy;
  if(late>15*60000){out.status='late';out.advice=`Running late: best guess done ${tstr(best)}, ${durText(late)} after pull-by. Options: run the pit hotter, wrap, or eat later.`;}
  else if(late<-60*60000){out.status='early';out.advice=`Will be done about ${durText(-late)} early. Rest it in a dry cooler and keep it above 140°.`;}
  else {out.status='on track';out.advice='On track.';}
  return out;
}
function durText(ms){const m=Math.max(0,Math.round(ms/60000)),h=Math.floor(m/60);return h?`${h} h${m%60?' '+m%60+' min':''}`:`${m} min`;}
// End plan back. (This block also runs in the browser, to replay a past cook.)

// ---------- "What happened here?" ----------
// Every question also offers a custom answer, "Not sure" (logged) and Dismiss (not logged).
const QUESTION_OPTIONS = {
  lid:['Opened lid','Spritzed meat','Checked tenderness','Wrapped meat','Added meat'],
  jump:['Moved probe','Reinserted probe','Flipped meat','Moved meat','Checked tenderness'],
  spike:['Raised temperature','Added pellets','Closed lid','Grease flare-up','Normal fluctuation'],
  sag:['Lowered temperature','Low pellets','Added cold meat','Weather changed','Normal fluctuation'],
  dropout:['Unplugged probe','Loose connection','Moved probe','Signal dropped','Restarted device'],
};
// rows: [{ts,c1..c4}] oldest first, roughly one per minute. names: {1:'Pit',2:'Round',...}
// Returns candidate questions. Each detector only reports an event once its shape is complete.
function detectMoments(rows,names,now,{alarming=false}={}){
  const out=[], at=t=>tstr(t), recentRows=rows.filter(r=>r.ts>=now-75*60000);
  const pit=recentRows.filter(r=>r.c1!=null);
  const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
  // Lid open: pit drops 15°+ within 2 min, then climbs back within 15 min.
  for(let i=1;i<pit.length;i++){
    const before=pit.slice(0,i).filter(r=>r.ts>=pit[i].ts-120000&&r.ts<pit[i].ts);
    if(!before.length||pit[i].ts<now-30*60000)continue;
    const top=Math.max(...before.map(r=>r.c1)), drop=top-pit[i].c1;
    if(drop<15)continue;
    const back=pit.find(r=>r.ts>pit[i].ts&&r.ts<=pit[i].ts+15*60000&&r.c1>=top-5);
    if(back){out.push({kind:'lid',channel:1,ts:pit[i].ts,detail:{drop:Math.round(drop),from:Math.round(top),to:Math.round(pit[i].c1),back:back.ts},
      question:`The pit dropped ${Math.round(drop)}° at ${at(pit[i].ts)} and recovered. What happened?`});i=pit.indexOf(back);}
  }
  // Meat jump: a meat probe moves 8°+ in 1–2 min while the pit holds steady.
  for(const n of [2,3,4]){
    const s=recentRows.filter(r=>r['c'+n]!=null&&r.ts>=now-20*60000);
    for(let i=1;i<s.length;i++){
      const prev=s.slice(0,i).filter(r=>r.ts>=s[i].ts-150000);
      if(!prev.length)continue;
      const base=prev[0], d=s[i]['c'+n]-base['c'+n];
      const pitSteady=base.c1==null||s[i].c1==null||Math.abs(s[i].c1-base.c1)<15;
      if(Math.abs(d)>=8&&pitSteady){out.push({kind:'jump',channel:n,ts:s[i].ts,detail:{change:Math.round(d),from:Math.round(base['c'+n]),to:Math.round(s[i]['c'+n])},
        question:`${names[n]} ${d>0?'jumped':'dropped'} ${Math.abs(Math.round(d))}° at ${at(s[i].ts)} while the pit stayed steady. What changed?`});break;}
    }
  }
  // Pit spike: 40°+ above its 30-minute average.
  const last=pit.at(-1);
  if(last&&last.ts>=now-180000){
    const prior=pit.filter(r=>r.ts>=last.ts-30*60000&&r.ts<last.ts-60000).map(r=>r.c1);
    if(prior.length>=10&&last.c1-mean(prior)>=40)out.push({kind:'spike',channel:1,ts:last.ts,detail:{value:Math.round(last.c1),average:Math.round(mean(prior))},
      question:`The pit climbed to ${Math.round(last.c1)}° at ${at(last.ts)}, ${Math.round(last.c1-mean(prior))}° above its recent average. What happened?`});
  }
  // Pit sag: 10+ min at 25°+ under the hour average before it, without an alarm.
  if(!alarming&&last){
    const window=pit.filter(r=>r.ts>=last.ts-10*60000), earlier=pit.filter(r=>r.ts<last.ts-10*60000&&r.ts>=last.ts-70*60000).map(r=>r.c1);
    if(window.length>=9&&earlier.length>=20){const avg=mean(earlier);
      if(window.every(r=>r.c1<=avg-25))out.push({kind:'sag',channel:1,ts:window[0].ts,detail:{around:Math.round(mean(window.map(r=>r.c1))),average:Math.round(avg)},
        question:`The pit stayed around ${Math.round(mean(window.map(r=>r.c1)))}° from ${at(window[0].ts)} to ${at(last.ts)}, below its usual ${Math.round(avg)}°. What happened?`});}
  }
  // Probe dropout: a probe stops reading for 2+ min, then comes back (the device kept reporting).
  for(const n of [1,2,3,4]){
    const s=recentRows.filter(r=>r.ts>=now-30*60000);
    for(let i=1;i<s.length;i++){
      if(s[i]['c'+n]!=null||s[i-1]['c'+n]==null)continue;
      let j=i;while(j<s.length&&s[j]['c'+n]==null)j++;
      if(j<s.length&&s[j].ts-s[i].ts>=120000){out.push({kind:'dropout',channel:n,ts:s[i].ts,detail:{back:s[j].ts},
        question:`${names[n]} stopped reporting from ${at(s[i].ts)} to ${at(s[j].ts)} and is back now. What happened?`});}
      i=j;
    }
  }
  return out;
}
async function askQuestions(env,cook,S,deviceId,alarming){
  if(!cook)return [];
  const now=Date.now();
  const rows=(await env.DB.prepare('SELECT ts,c1,c2,c3,c4 FROM readings WHERE ts>=? ORDER BY ts').bind(Math.max(cook.started_at,now-75*60000)).all()).results;
  const pieces=await getPieces(env,cook.id);
  const names=Object.fromEntries([1,2,3,4].map(n=>{const p=pieces.find(x=>x.probes.some(pr=>pr.device_id===deviceId&&pr.channel===n));const spot=p?.probes.find(pr=>pr.device_id===deviceId&&pr.channel===n)?.spot;
    return [n,p?(spot&&spot!==p.name?p.name+' '+spot.toLowerCase():p.name):S.ch[n].name];}));
  const found=detectMoments(rows,names,now,{alarming});
  const asked=[];
  for(const q of found){
    // Throttle: one question per kind and probe per 20 minutes, and skip moments the cook already explained in a note.
    const dup=await env.DB.prepare('SELECT 1 FROM questions WHERE cook_id=? AND kind=? AND channel=? AND ABS(ts-?)<1200000 LIMIT 1').bind(cook.id,q.kind,q.channel,q.ts).first();
    if(dup)continue;
    const noted=await env.DB.prepare('SELECT 1 FROM notes WHERE ABS(ts-?)<=300000 LIMIT 1').bind(q.ts).first();
    if(noted)continue;
    // A pit spike, sag or drop right after a setting change is explained by the change.
    if(['lid','spike','sag'].includes(q.kind)&&await recentSetpointChange(env,q.ts))continue;
    await env.DB.prepare('INSERT INTO questions(cook_id,ts,kind,device_id,channel,detail,asked_at) VALUES(?,?,?,?,?,?,?)')
      .bind(cook.id,q.ts,q.kind,deviceId??null,q.channel,JSON.stringify({...q.detail,question:q.question}),now).run();
    asked.push(q);
  }
  return asked;
}
function questionView(r){
  const d=JSON.parse(r.detail||'{}');
  return {id:r.id,cook_id:r.cook_id,ts:r.ts,kind:r.kind,channel:r.channel,device_id:r.device_id,question:d.question,detail:d,
    options:QUESTION_OPTIONS[r.kind]||[],status:r.answered_at?'answered':r.dismissed?'dismissed':'open',answer:r.answer,answered_at:r.answered_at};
}
async function listQuestions(env,cookId,status='open'){
  if(!cookId)return [];
  const where=status==='open'?' AND answered_at IS NULL AND dismissed=0':status==='answered'?' AND answered_at IS NOT NULL':status==='dismissed'?' AND dismissed=1':'';
  return (await env.DB.prepare('SELECT * FROM questions WHERE cook_id=?'+where+' ORDER BY ts DESC LIMIT 100').bind(cookId).all()).results.map(questionView);
}
async function answerQuestion(env,id,answer,source='web'){
  let text=String(answer||'').trim().slice(0,300);
  if(!text)throw Error('Enter an answer.');
  const q=await env.DB.prepare('SELECT * FROM questions WHERE id=?').bind(id).first();
  if(!q)throw Error('Question not found.');
  if(/^not sure$/i.test(text))text='Not sure what happened: '+(JSON.parse(q.detail||'{}').question||'').replace(/ What (happened|changed)\?$/,'');
  if(q.answered_at||q.dismissed)return questionView(q);
  const now=Date.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE questions SET answer=?,answered_at=? WHERE id=?').bind(text,now,id),
    env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(q.ts,text,'question'),
  ]);
  return questionView({...q,answer:text,answered_at:now});
}
async function dismissQuestion(env,id){
  const r=await env.DB.prepare('UPDATE questions SET dismissed=1 WHERE id=? AND answered_at IS NULL').bind(id).run();
  if(!r.meta.changes&&!(await env.DB.prepare('SELECT 1 FROM questions WHERE id=?').bind(id).first()))throw Error('Question not found.');
  return {ok:true,id};
}

// ---------- strategy log ----------
async function markWrapped(env,cook,pieceId,method){
  if(!cook)throw Error('No cook is active.');
  const p=(await getPieces(env,cook.id)).find(x=>x.id===pieceId);
  if(!p)throw Error('Piece not found.');
  if(method!=null&&!['foil boat','foil','paper'].includes(method))throw Error('Choose foil boat, foil or paper.');
  const how=method||(p.wrap_plan&&p.wrap_plan!=='none'?p.wrap_plan:null);
  const devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;
  const temp=pieceTemperature(p.probes,devices,Date.now()).low?.value;
  const now=Date.now();
  await env.DB.prepare('UPDATE pieces SET wrapped_at=?,wrap_plan=COALESCE(?,wrap_plan) WHERE id=?').bind(now,how,p.id).run();
  const text=`Wrapped ${p.name}${how?' in '+how:''}${temp!=null?' at '+Math.round(temp)+'°':''}`;
  await env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(now,text,'web').run();
  return {ok:true,note:text,wrapped_at:now};
}

// Pulled and served are separate moments from "reached target": they come from the cook's own taps.
// at: when it came off (default now). For a past time the temperature is the lowest probe's last reading before then.
async function markPulled(env,cook,pieceId,at=null){
  if(!cook)throw Error('No cook is active.');
  const p=(await getPieces(env,cook.id)).find(x=>x.id===pieceId);
  if(!p)throw Error('Piece not found.');
  const now=at??Date.now();
  if(!Number.isFinite(now)||now>Date.now()+60000||now<cook.started_at)throw Error('Use a time during this cook, not in the future.');
  let temp=null;
  if(at==null){const devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices;temp=pieceTemperature(p.probes,devices,now).low?.value??null;}
  else for(const probe of p.probes){
    const r=await env.DB.prepare('SELECT value FROM samples WHERE device_id=? AND channel=? AND ts<=? AND ts>=? AND value IS NOT NULL ORDER BY ts DESC LIMIT 1').bind(probe.device_id,probe.channel,now,now-10*60000).first();
    if(r&&(temp==null||r.value<temp))temp=r.value;
  }
  await env.DB.prepare('UPDATE pieces SET pulled_at=?,pulled_temp=? WHERE id=?').bind(now,temp,p.id).run();
  const text=`Pulled ${p.name}${temp!=null?' at '+Math.round(temp)+'°':''}`;
  await env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(now,text,'web').run();
  return {ok:true,note:text,pulled_at:now,pulled_temp:temp};
}
async function markServed(env,cook){
  if(!cook)throw Error('No cook is active.');
  const now=Date.now();
  await env.DB.prepare('UPDATE cooks SET served_at=? WHERE id=?').bind(now,cook.id).run();
  await env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(now,'Served','web').run();
  return {ok:true,served_at:now};
}

// ---------- end-of-cook summary ----------
// A plain-text journal entry: the result, at a glance, then one block per piece, then the timeline.
async function buildSummary(env,cook){
  const S=await getSettings(env), end=cook.ended_at??Date.now();
  const pit=(await env.DB.prepare('SELECT c1 FROM readings WHERE ts BETWEEN ? AND ? AND c1 IS NOT NULL').bind(cook.started_at,end).all()).results.map(r=>r.c1);
  const lo=S.ch[1].low, hi=S.ch[1].high, pieces=await getPieces(env,cook.id);
  const day=new Date(cook.started_at).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:TZ});
  const lines=['THE RESULT',`${cook.title} · ${day}`];
  if(cook.rating)lines.push('★'.repeat(cook.rating)+'☆'.repeat(5-cook.rating)+` ${cook.rating}/5`);
  if(cook.outcome)lines.push(`"${cook.outcome}"`);
  lines.push('','AT A GLANCE',`Cook time: ${durText(end-cook.started_at)} (${tstr(cook.started_at)} to ${tstr(end)})`);
  if(pit.length){lines.push(`Average pit: ${Math.round(pit.reduce((a,b)=>a+b,0)/pit.length)}°`);
    lines.push(`Pit in range (${lo}–${hi}°): ${Math.round(pit.filter(v=>v>=lo&&v<=hi).length/pit.length*100)}%`);}
  if(cook.eat_at)lines.push(`Planned eating: ${tstr(cook.eat_at)}`);
  const pulls=pieces.filter(p=>p.pulled_at).map(p=>p.pulled_at);
  if(pulls.length){const pull=Math.max(...pulls);lines.push(`Pulled: ${tstr(pull)}`);
    const planned=pieces.filter(p=>p.pulled_at&&cook.eat_at&&p.planned_rest!=null).map(p=>cook.eat_at-p.planned_rest*60000);
    if(planned.length){const diff=pull-Math.max(...planned);lines.push(Math.abs(diff)<=15*60000?'Pulled on time.':diff<0?`Pulled ${durText(-diff)} early.`:`Pulled ${durText(diff)} late.`);}}
  if(cook.served_at){lines.push(`Served: ${tstr(cook.served_at)}`);if(pulls.length)lines.push(`Actual rest: ${durText(cook.served_at-Math.max(...pulls))}`);}
  lines.push('','THE MEAT');
  for(const p of pieces){
    lines.push(p.name.toUpperCase()+` (${p.cut})`);
    if(p.weight_lb)lines.push(`Weight: ${p.weight_lb} lb`);
    lines.push(`Target: ${p.target}°`);
    let reached=null,peak=null;
    const from=Math.max(cook.started_at,p.on_at??0), to=Math.min(end,p.pulled_at??end);
    if(p.on_at)lines.push(`On the smoker: ${tstr(p.on_at)}`);
    for(const probe of [...p.probes,...(p.past_probes||[])]){
      // A probe with no readings in this window (for example one added later in the oven) says nothing here.
      const m=await env.DB.prepare('SELECT MAX(value) AS v FROM samples WHERE device_id=? AND channel=? AND ts BETWEEN ? AND ?').bind(probe.device_id,probe.channel,from,to).first();
      if(m?.v==null)continue;
      const r=await env.DB.prepare('SELECT MIN(ts) AS ts FROM samples WHERE device_id=? AND channel=? AND ts BETWEEN ? AND ? AND value>=?').bind(probe.device_id,probe.channel,from,to,p.target).first();
      if(r?.ts==null)reached=undefined;else if(reached!==undefined)reached=Math.max(reached??0,r.ts);
      if(m?.v!=null)peak=peak==null?m.v:Math.min(peak,m.v);
    }
    if(reached)lines.push(`Reached target: ${tstr(reached)}`);else if(peak!=null)lines.push(`Highest reading: ${Math.round(peak)}°`);
    if(p.pulled_at)lines.push(`Pulled: ${tstr(p.pulled_at)}${p.pulled_temp!=null?' at '+Math.round(p.pulled_temp)+'°':''}`);
    const stall=await env.DB.prepare('SELECT * FROM piece_stalls WHERE piece_id=? ORDER BY started_at LIMIT 1').bind(p.id).first();
    if(stall){lines.push(`Stall started: ${Math.round(stall.start_temp)}° at ${tstr(stall.started_at)}`);if(stall.ended_at)lines.push(`Stall duration: ${durText(stall.duration_ms)}`);}
    if(p.wrapped_at)lines.push(`Wrapped: ${p.wrap_plan&&p.wrap_plan!=='none'?p.wrap_plan+' ':''}at ${tstr(p.wrapped_at)}`);
    else lines.push(p.wrap_plan&&p.wrap_plan!=='none'?`Wrap plan: ${p.wrap_plan}`:'Wrapped: no');
    if(p.pulled_at&&cook.served_at)lines.push(`Rest: ${durText(cook.served_at-p.pulled_at)}`);else if(p.planned_rest)lines.push(`Planned rest: ${p.planned_rest} min`);
    for(const k of ['rub','injection','spritz','pit_setting'])if(p[k])lines.push(k[0].toUpperCase()+k.slice(1).replace('_',' ')+': '+p[k]);
    if(p.notes)lines.push('Notes: '+p.notes);
    lines.push('');
  }
  const notes=(await env.DB.prepare('SELECT ts,text FROM notes WHERE ts BETWEEN ? AND ? ORDER BY ts').bind(cook.started_at,end).all()).results;
  const alarms=(await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE ts BETWEEN ? AND ? AND text LIKE 'Alarm:%'").bind(cook.started_at,end).first())?.n||0;
  try { lines.push(...await setpointSummaryLines(env,cook)); } catch(e) { console.log('Setpoint summary failed',e); }
  lines.push('TIMELINE',...notes.map(n=>`${tstr(n.ts)} · ${n.text}`),`${alarms} alarm${alarms===1?'':'s'} during the cook.`);
  return lines.join('\n').replace(/\n{3,}/g,'\n\n');
}
async function saveSummary(env,id){
  const cook=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  if(!cook||cook.ended_at==null)return cook;
  const summary=await buildSummary(env,cook);
  await env.DB.prepare('UPDATE cooks SET summary=? WHERE id=?').bind(summary,id).run();
  return {...cook,summary};
}
