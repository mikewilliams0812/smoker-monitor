// How many database rows does a full cook day read and write? An estimate against Cloudflare's free limits
// (5 million rows read and 100,000 rows written a day). Not a pass/fail test; it prints a table.
// Run on its own: node cloud/reads.sim.mjs     Options: HOURS=12 DEVICES=1 SCREENS=2 COLD=2.3 EVENTS=15 TOP=10
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const HOURS=+process.env.HOURS||12, DEVICES=+process.env.DEVICES||1, SCREENS=process.env.SCREENS==null?2:+process.env.SCREENS;
const db=new DatabaseSync(':memory:');
const stats=new Map(); let phase='idle';
const plans=new Map(), counts=new Map();
const tableSize=t=>{try{return db.prepare('SELECT COUNT(*) n FROM '+t).get().n}catch{return 0}};
// Rows a SELECT has to look at: the whole table when no index is used, else the rows that match its WHERE.
function scanned(sql,args,got){
  if(!/^\s*SELECT/i.test(sql))return 0;
  let plan=plans.get(sql);
  if(!plan){try{plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(r=>r.detail)}catch{plan=[]}plans.set(sql,plan);}
  // Two cheap shapes SQLite answers from one end of the table: "ORDER BY key LIMIT n" and a lone MIN/MAX of the key.
  const sorts=plan.some(d=>/TEMP B-TREE/.test(d));
  if(/\bLIMIT\b/i.test(sql)&&!/\bWHERE\b/i.test(sql)&&!sorts&&!/\b(COUNT|AVG|MIN|MAX|SUM)\s*\(/i.test(sql))return got;
  if(/^\s*SELECT\s+(MIN|MAX)\s*\([^)]*\)(\s+AS\s+\w+)?\s+FROM\s+\w+\s*$/i.test(sql)&&plan.length===1&&/^SEARCH/.test(plan[0]))return 1;
  let total=0;
  for(const d of plan){const m=/^SCAN (\w+)/.exec(d);if(m&&!/USING (COVERING )?INDEX/.test(d))total+=tableSize(m[1]);}
  if(total)return Math.max(total,got);
  if(/\bLIMIT\b/i.test(sql)&&!/\b(COUNT|AVG|MIN|MAX|SUM)\s*\(/i.test(sql))return got;
  if(/\bJOIN\b|\(\s*SELECT/i.test(sql))return got;
  const m=/^\s*SELECT[\s\S]+?\bFROM\b([\s\S]+?)(\bGROUP BY\b|\bORDER BY\b|\bLIMIT\b|$)/i.exec(sql);
  if(!m)return got;
  try{let c=counts.get(sql);if(!c){c=db.prepare('SELECT COUNT(*) n FROM'+m[1]);counts.set(sql,c);}return Math.max(c.get(...args).n,got);}catch{return got}
}
const note=(sql,r,w)=>{const k=phase+'|'+sql.replace(/\s+/g,' ').trim();const s=stats.get(k)||{n:0,r:0,w:0};s.n++;s.r+=r;s.w+=w;stats.set(k,s);};
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),
    first:async()=>{const row=d.prepare(sql).get(...args)??null;note(sql,scanned(sql,args,row?1:0),0);return row;},
    all:async()=>{const results=d.prepare(sql).all(...args);note(sql,scanned(sql,args,results.length),0);return {results};},
    run:async()=>{const r=d.prepare(sql).run(...args);note(sql,0,Number(r.changes)||0);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){for(const q of list)await q.run();}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
// Cloudflare starts a fresh copy of the worker often (about 26 times an hour on the live site, measured 2026-11-27).
// A fresh copy has nothing remembered, so it reads the graph history in full once. COLD is the minutes between fresh copies.
const COLD=process.env.COLD==null?2.3:+process.env.COLD, EVENTS=process.env.EVENTS==null?15:+process.env.EVENTS; let coldAt=0;
let now=Date.UTC(2026,10,28,6,0,0), n=0;   // midnight Central
globalThis.fetch=async url=>{
  if(!String(url).includes('thermoworks'))return new Response('{}');
  const ts=new Date(now).toISOString(); n++;
  const dev=(id,label,vals)=>({id,type:'Signals',label,channels:vals.map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:ts}))});
  const list=[dev('7c:9e:smoker','Signals',[225+n%9,60+Math.min(140,n/5),62+Math.min(140,n/5.5),61+Math.min(138,n/6)])];
  if(DEVICES>1)list.push(dev('7c:9e:two','Second',[230+n%5,70+Math.min(120,n/7),null,null]));
  return new Response(JSON.stringify({devices:list}),{headers:{ETag:'W/"'+now+'"'}});
};
Date.now=()=>now;
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>(await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json();
const refresh=()=>call('/api/state?since='+(now-10*60000)).then(r=>r.text());

// One day, minute by minute. The cook starts at 6 AM. Screens: a computer (every 20 s) and a phone (every 30 s), open for the whole cook.
const cookStart=6*60, cookEnd=cookStart+HOURS*60;
for(let m=0;m<1440;m++){
  now+=60000;
  if(m===cookStart){phase='cook';await tool('start_cook',{title:'Sim cook',pieces:[{name:'Brisket',cut:'brisket'},{name:'Pork butt',cut:'pork butt'}]});await tool('set_smoker_temp',{temp:225});}
  if(m===cookEnd){await tool('end_cook',{rating:4});phase='idle';}
  const cooking=m>=cookStart&&m<cookEnd;
  if(COLD&&m>=coldAt){coldAt=m+COLD;const ph=phase;phase='fresh worker start';env.DB=wrap(db);await call('/api/cooks').then(r=>r.text());phase=ph;}
  if(cooking&&EVENTS&&m%Math.max(1,Math.round(60/EVENTS))===0)db.prepare('INSERT INTO events (ts,text) VALUES (?,?)').run(now,m%2?'Alarm: Pit low':'Cleared: Pit low');
  phase=cooking?'cook: every-minute check':'idle: every-minute check'; await tick();
  if(cooking){
    phase='cook: screens';
    if(SCREENS>=1)for(let i=0;i<3;i++)await refresh();
    if(SCREENS>=2)for(let i=0;i<2;i++)await refresh();
    if(m%30===0){phase='cook: Claude and notes';await tool('get_status');await tool('add_note',{text:'Spritzed'});await tool('get_estimates').catch(()=>{});}
    if(m%120===60){phase='cook: Claude and notes';await tool('set_smoker_temp',{temp:m%240===60?250:225});}
  }
}
phase='after: open the replay once'; await call('/api/replay/1').then(r=>r.text()); await call('/api/cooks').then(r=>r.text());

const by={}; let R=0,Wr=0;
for(const [k,s] of stats){const p=k.split('|')[0];by[p]=by[p]||{r:0,w:0,n:0};by[p].r+=s.r;by[p].w+=s.w;by[p].n+=s.n;R+=s.r;Wr+=s.w;}
const f=x=>Math.round(x).toLocaleString('en-US');
console.log(`Cook of ${HOURS} h, ${DEVICES} thermometer(s), ${SCREENS} screen(s) open the whole cook`);
for(const p in by)console.log(' ',p.padEnd(30),'read',f(by[p].r).padStart(10),' written',f(by[p].w).padStart(8),' queries',f(by[p].n).padStart(8));
console.log('  TOTAL'.padEnd(32),'read',f(R).padStart(10),`(${(R/5e6*100).toFixed(1)}% of 5,000,000)`,' written',f(Wr),`(${(Wr/1e5*100).toFixed(1)}% of 100,000, before indexes)`);
if(process.env.TOP){console.log('\nBiggest readers:');[...stats].sort((a,b)=>b[1].r-a[1].r).slice(0,+process.env.TOP).forEach(([k,s])=>console.log(' ',f(s.r).padStart(10),'x'+s.n,k.slice(0,170)));
 console.log('\nBiggest writers:');[...stats].sort((a,b)=>b[1].w-a[1].w).slice(0,8).forEach(([k,s])=>console.log(' ',f(s.w).padStart(10),'x'+s.n,k.slice(0,150)));}
