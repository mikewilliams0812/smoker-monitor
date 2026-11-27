// Smoker setpoint: what the smoker is set to, and how the pit actually runs at each setting.
// A setpoint change is recorded from the dashboard or by Claude. It draws a step line on the pit graph
// and a pin (note) at the change. Stats are pure math on the pit readings. No AI calls.

const SETPOINT_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS setpoints(id INTEGER PRIMARY KEY AUTOINCREMENT,ts INTEGER NOT NULL,temp REAL NOT NULL,source TEXT,cook_id INTEGER)',
  'CREATE INDEX IF NOT EXISTS setpoints_ts ON setpoints(ts)',
];
const SETTLE_MIN = 20;   // minutes after a change left out of the stats while the pit settles
const BAND = 15;         // "near the setting" means within this many degrees

// ---------- pure math (tested on its own) ----------
function pitStats(values, temp){
  if(!values.length)return null;
  const xs=[...values].sort((a,b)=>a-b), n=xs.length;
  const q=p=>{const pos=(n-1)*p,i=Math.floor(pos);return xs[i]+(xs[Math.ceil(pos)]-xs[i])*(pos-i);};
  const avg=xs.reduce((a,b)=>a+b,0)/n;
  const sd=Math.sqrt(xs.reduce((a,b)=>a+(b-avg)**2,0)/n);
  const r=v=>Math.round(v*10)/10;
  return {readings:n,average:r(avg),typical:r(q(.5)),low:r(xs[0]),high:r(xs[n-1]),usual_low:r(q(.1)),usual_high:r(q(.9)),
    swing:r(sd),offset:r(avg-temp),near_pct:Math.round(xs.filter(v=>Math.abs(v-temp)<=BAND).length/n*100)};
}
// rows: [{ts,c1}] sorted. points: [{ts,temp,...}] sorted. end: when the last setting stops counting.
// Returns one entry per stretch of time at one setting, plus the stretches grouped by setting.
function setpointStats(rows, points, end, settleMin=SETTLE_MIN){
  const segments=[];
  points.forEach((p,i)=>{
    const stop=Math.min(points[i+1]?.ts??end,end);
    if(stop<=p.ts)return;
    const inside=rows.filter(r=>r.c1!=null&&r.ts>=p.ts&&r.ts<stop);
    const prev=points[i-1]?.temp;
    // Time to get there: first reading within 5° of the setting, coming from whichever side the pit started on.
    const startV=inside[0]?.c1, rising=startV==null?true:startV<p.temp;
    const reached=inside.find(r=>rising?r.c1>=p.temp-5:r.c1<=p.temp+5);
    // The climb or drop never counts: the pit can pass the setting on the way to where it really sits.
    const settledFrom=p.ts+settleMin*60000;
    const settled=inside.filter(r=>r.ts>=settledFrom).map(r=>r.c1);
    segments.push({id:p.id,temp:p.temp,from:p.ts,to:stop,minutes:Math.round((stop-p.ts)/60000),from_temp:prev??null,
      reached_after_min:reached?Math.round((reached.ts-p.ts)/60000):null,settled_from:Math.min(settledFrom,stop),stats:pitStats(settled,p.temp)});
  });
  return {segments,by_setting:groupBySetting(segments,rows),settle_minutes:settleMin,band:BAND};
}
function groupBySetting(segments,rows){
  const groups={};
  for(const s of segments)(groups[s.temp]??=[]).push(s);
  return Object.values(groups).map(segs=>{
    const vals=[];for(const s of segs)rows.forEach(r=>{if(r.c1!=null&&r.ts>=s.settled_from&&r.ts<s.to)vals.push(r.c1);});
    const reach=segs.map(s=>s.reached_after_min).filter(v=>v!=null);
    const temp=segs[0].temp;
    return {temp,minutes:segs.reduce((a,s)=>a+s.minutes,0),stretches:segs.length,stats:pitStats(vals,temp),
      typical_reach_min:reach.length?Math.round(reach.reduce((a,b)=>a+b,0)/reach.length):null};
  }).sort((a,b)=>a.temp-b.temp);
}
function setpointLine(g){
  const s=g.stats;if(!s)return `Set to ${g.temp}°: not enough settled readings yet.`;
  const off=Math.round(s.offset), how=Math.abs(off)<=3?'right on the setting':off>0?`${off}° hot`:`${-off}° cool`;
  return `Set to ${g.temp}°: ran ${how} on average (${Math.round(s.average)}°). Typical ${Math.round(s.typical)}°, usually ${Math.round(s.usual_low)}–${Math.round(s.usual_high)}°, peaks ${Math.round(s.low)}° and ${Math.round(s.high)}°, swing ±${Math.round(s.swing)}°. Within ${BAND}° of the setting ${s.near_pct}% of the time.`;
}

// ---------- storage ----------
async function listSetpoints(env,from,to=Date.now()){
  const before=await env.DB.prepare('SELECT * FROM setpoints WHERE ts<? ORDER BY ts DESC,id DESC LIMIT 1').bind(from).first();
  const inside=(await env.DB.prepare('SELECT * FROM setpoints WHERE ts>=? AND ts<=? ORDER BY ts,id').bind(from,to).all()).results;
  return before?[before,...inside]:inside;
}
async function setSmokerTemp(env,temp,ts=Date.now(),source='web',addNote=true){
  const t=+temp, now=Date.now();
  if(!Number.isFinite(t)||t<100||t>700)throw Error('Enter the smoker setting in °F, between 100 and 700.');
  if(!Number.isFinite(ts)||ts>now+60000)throw Error('The time can’t be in the future.');
  if(ts<now-4*864e5)throw Error('The time must be within the last 4 days.');
  const cook=await activeCook(env);
  const dup=await env.DB.prepare('SELECT id FROM setpoints WHERE ABS(ts-?)<60000 AND temp=?').bind(ts,t).first();
  if(dup)return {ok:true,id:dup.id,temp:t,time:new Date(ts).toISOString(),local:tstr(ts),duplicate:true};
  const r=await env.DB.prepare('INSERT INTO setpoints(ts,temp,source,cook_id) VALUES(?,?,?,?)').bind(ts,t,source,cook&&ts>=cook.started_at?cook.id:null).run();
  let noted=false;
  if(addNote){
    // Skip the pin when a nearby note already says it (for example "Turned it up to 225").
    const near=(await env.DB.prepare('SELECT text FROM notes WHERE ABS(ts-?)<=300000').bind(ts).all()).results;
    if(!near.some(n=>new RegExp('\\b'+Math.round(t)+'\\b').test(n.text))){
      await env.DB.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').bind(ts,`Set the smoker to ${Math.round(t)}°`,'setpoint').run();noted=true;}
  }
  return {ok:true,id:r.meta.last_row_id,temp:t,time:new Date(ts).toISOString(),local:tstr(ts),note_added:noted};
}
async function deleteSetpoint(env,id){
  const row=await env.DB.prepare('SELECT * FROM setpoints WHERE id=?').bind(id).first();
  if(!row)throw Error('That setting change was not found.');
  await env.DB.prepare('DELETE FROM setpoints WHERE id=?').bind(id).run();
  await env.DB.prepare("DELETE FROM notes WHERE source='setpoint' AND ts=?").bind(row.ts).run();
  return {ok:true,deleted:id};
}
async function pitRows(env,from,to){
  const q=async(f,t)=>(await env.DB.prepare('SELECT ts,c1 FROM readings WHERE ts>=? AND ts<? AND c1 IS NOT NULL ORDER BY ts').bind(f,t).all()).results;
  // A cook that is still running asks for "from the start until now" on every refresh: only read what is new.
  if(Math.abs(to-Date.now())<5000)return (await liveRows(env,'pit/'+from,from-1,since=>q(since+1,to+60e3))).filter(r=>r.ts<to);
  return q(from,to);
}
// Stats for one cook (default: the active one).
async function cookSetpointStats(env,cook){
  if(!cook)return null;
  const end=cook.ended_at??Date.now();
  const points=(await listSetpoints(env,cook.started_at,end)).map(p=>p.ts<cook.started_at?{...p,ts:cook.started_at}:p);
  if(!points.length)return {segments:[],by_setting:[],settle_minutes:SETTLE_MIN,band:BAND};
  return setpointStats(await pitRows(env,points[0].ts,end),points,end);
}
// Across the last N cooks: how each setting tends to run on this smoker.
async function allCookSetpointStats(env,limit=20){
  const cooks=(await env.DB.prepare('SELECT * FROM cooks ORDER BY started_at DESC LIMIT ?').bind(limit).all()).results;
  const rows=[], segments=[];
  // Each cook's stretches stop at that cook's end, so a gap between cooks never counts.
  for(const c of cooks){const s=await cookSetpointStats(env,c);if(!s?.segments.length)continue;
    segments.push(...s.segments);rows.push(...await pitRows(env,s.segments[0].from,c.ended_at??Date.now()));}
  return {cooks:cooks.length,segments,by_setting:groupBySetting(segments,rows),settle_minutes:SETTLE_MIN,band:BAND};
}
async function setpointSummaryLines(env,cook){
  const s=await cookSetpointStats(env,cook);
  if(!s?.by_setting.length)return [];
  return ['SMOKER SETTINGS',...s.segments.map(g=>`${tstr(g.from)} · set to ${g.temp}° for ${durText(g.to-g.from)}${g.reached_after_min!=null?`, got there in ${g.reached_after_min} min`:''}`),...s.by_setting.map(setpointLine),''];
}
// A question about a pit spike or sag soon after a setting change is already explained.
async function recentSetpointChange(env,ts){
  return !!(await env.DB.prepare('SELECT 1 FROM setpoints WHERE ts<=? AND ts>=? LIMIT 1').bind(ts+5*60000,ts-45*60000).first());
}
