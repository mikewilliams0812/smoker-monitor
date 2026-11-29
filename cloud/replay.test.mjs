// Past cook replay: one read hands the page a whole cook, and the replay engine rebuilds any moment of it
// in the same shape the live dashboard reads. Run on its own: node cloud/replay.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,
    all:async()=>({results:d.prepare(sql).all(...args)}),
    run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
const realNow=Date.now.bind(Date);
let now=realNow()-10*3600e3; const t0=now;
const twFetch=async url=>{
  if(!String(url).includes('thermoworks'))return new Response('{}');
  const ts=new Date(now).toISOString(), h=(now-t0)/3600e3;
  return new Response(JSON.stringify({devices:[{id:'7c:9e:smoker',type:'Signals',label:'Signals',channels:[240+10*Math.sin(h*6),Math.min(203,40+30*h),Math.min(203,45+28*h),70].map((v,i)=>({number:i+1,enabled:true,value:Math.round(v*10)/10,units:'F',lastTelemetrySaved:ts}))}]}),{headers:{ETag:'W/"'+now+'"'}});
};
globalThis.fetch=twFetch;
Date.now=()=>now;
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
const run=async mins=>{for(let i=0;i<mins;i++){now+=60000;await tick();}};

// A five hour cook: one piece, a setting change, a note, a wrap and a pull.
await run(3);
const cook=await tool('start_cook',{title:'Test brisket'});
await tool('set_pieces',{pieces:[{name:'Brisket',cut:'brisket',target:203,probes:[{device_id:'7c:9e:smoker',channel:2,spot:'Flat'}]}]});
await tool('set_smoker_temp',{temp:225});
await run(60); await tool('add_note',{text:'Spritzed'}); const noteAt=now;
await run(60); await tool('set_smoker_temp',{temp:250}); const setAt=now;
const piece=(await tool('get_estimates')); const pid=(piece.pieces||piece)[0].id;
await run(60); await tool('mark_wrapped',{piece_id:pid,method:'paper'}); const wrapAt=now;
await run(90); await tool('mark_pulled',{piece_id:pid}); const pullAt=now;
await run(20); await tool('end_cook',{rating:4,outcome:'Good bark'});
await run(5);

// One read for the whole cook.
let res=await call('/api/replay/'+cook.id); assert.equal(res.status,200);
const data=await res.json();
assert.equal(data.cook.id,cook.id); assert.ok(data.rows.length>250&&data.rows.length<=4001);
assert.equal(data.pieces.length,1); assert.equal(data.setpoints.length,2); assert.ok(data.notes.some(n=>n.text==='Spritzed'));
assert.ok(data.rows.every(r=>Date.parse(r[0])>=data.start&&Date.parse(r[0])<=data.end),'only this cook\'s readings');
assert.equal((await call('/api/replay/999')).status,404);

// The engine runs in the page. Pull it out of the built dashboard page and run it here with a stand-in window.
const html=await (await call('/')).text();
const src=html.split('<script>').find(s=>s.includes('window.SmokeReplay')).split('</script>')[0];
const window={}; globalThis.fetch=async()=>new Response(JSON.stringify(data));
new Function('window','fetch',src)(window,globalThis.fetch);
const P=await window.SmokeReplay.load(cook.id);
assert.equal(P.at,data.end,'opens at the end of the cook');

// At the end: everything that happened is there.
let s=P.state();
assert.equal(s.rows.length,data.rows.length); assert.equal(s.setpoints.at(-1).temp,250);
assert.ok(s.pieces[0].pulled_at&&s.pieces[0].wrapped_at); assert.equal(s.cook.ended_at,null,'drawn as a running cook');
assert.equal(s.alarmsOff,null); assert.deepEqual(s.questions,[]);

// Thirty minutes in: nothing that came later has happened yet.
P.seek(data.start+30*60000); s=P.state();
assert.ok(s.rows.length<40); assert.equal(s.setpoints.at(-1).temp,225); assert.equal(s.notes.filter(n=>n.text==='Spritzed').length,0);
assert.equal(s.pieces[0].wrapped_at,null); assert.equal(s.pieces[0].pulled_at,null); assert.equal(s.pieces[0].pulled_temp,null);
assert.ok(Math.abs(s.latest.ts-(data.start+30*60000))<=60000,'the latest reading is the one at that moment');
assert.ok(s.pieces[0].low.value<70,'piece temperature is from that moment');

// Two and a half hours in: the note and the setting change are there, the wrap is not. A done-time guess is rebuilt.
P.seek(setAt+25*60000); s=P.state();
assert.ok(s.notes.some(n=>n.text==='Spritzed')); assert.equal(s.setpoints.at(-1).temp,250); assert.equal(s.pieces[0].wrapped_at,null);
assert.equal(s.pieces[0].estimate.state,'Cooking'); assert.ok(s.pieces[0].estimate.window[0]>P.at,'the guess points forward from that moment');
assert.ok(s.setpointStats.by_setting.some(b=>b.temp===225&&b.stats),'smoker stats are worked out up to that moment');

// Marks and jumping between them.
const kinds=P.marks().map(m=>m.kind);
for(const k of ['note','set','wrap','pull'])assert.ok(kinds.includes(k),k+' mark');
P.seek(data.start); assert.ok(P.jump(1)>data.start); P.seek(data.end); assert.ok(P.jump(-1)<data.end);
P.seek(data.end+9e9); assert.equal(P.at,data.end,'never past the end'); P.seek(0); assert.equal(P.at,data.start,'never before the start');
assert.ok(P.pitLine().length>50&&P.pitLine().length<=322);

// The Overview graph and the "What happened" numbers come from the same loaded cook.
const ln=P.lines(); assert.equal(ln[0].kind,'pit'); assert.ok(ln.some(l=>l.kind==='piece'&&l.pts.length>1),'one line per piece'); assert.ok(ln.every(l=>l.pts.length<=601));
const fx=P.facts(); assert.equal(fx.duration,data.end-data.start); assert.ok(fx.pitAvg>150&&fx.pitLow<=fx.pitAvg&&fx.pitHigh>=fx.pitAvg);
assert.ok(fx.settings.includes(225)&&fx.settings.includes(250)); assert.ok(fx.settingChanges>=1); assert.ok(fx.notes>=1);
assert.ok(fx.pieces[0].pulled&&fx.pieces[0].wrappedAt&&fx.pieces[0].time>0&&fx.pieces[0].peak>100);

// A probe swapped mid-cook: the piece's line starts with its first probe, moves to the new one, and never borrows the old
// channel once another piece is using it.
{ const d2=JSON.parse(JSON.stringify(data)), mid=Math.round((data.start+data.end)/2), old=data.pieces[0].probes[0];
  for(let t=mid;t<=data.end;t+=60000)d2.samples.push(['x',1,t,500]);
  d2.pieces=[{...d2.pieces[0],id:901,name:'Swap',on_at:null,pulled_at:null,wrapped_at:null,probes:[{device_id:'x',channel:1,spot:'New'}],past_probes:[{device_id:old.device_id,channel:old.channel,spot:'Old'}]},
    {...d2.pieces[0],id:902,name:'Later',on_at:mid+600000,past_probes:[]}];
  const w2={}; new Function('window','fetch',src)(w2,async()=>new Response(JSON.stringify(d2)));
  const P2=await w2.SmokeReplay.load(cook.id), sw=P2.lines(100000).find(l=>l.id===901);
  assert.ok(sw.pts[0][0]<data.start+20*60000,'the line starts with the first probe, not at the swap');
  assert.ok(sw.pts.some(x=>x[0]<mid&&x[1]<400),'early points come from the old probe');
  assert.ok(sw.pts.filter(x=>x[0]>=mid).every(x=>x[1]===500),'after the swap only the new probe counts');
  P2.setPiece(901,{rub:'Money rub'}); assert.equal(P2.data.pieces[0].rub,'Money rub'); }

// Seasoning can be written down after the cook, and it comes back with the past cook.
res=await call('/api/pieces/seasoning',{id:data.pieces[0].id,seasoning:{rub:'Salt and pepper',when:'The night before'}}); assert.equal(res.status,200);
{ const pc=(await (await call('/api/replay/'+cook.id)).json()).pieces[0]; assert.equal(pc.rub,'Salt and pepper'); assert.equal(pc.seasoned_when,'The night before'); }

// After the cook: rating, how it ate, and the one thing to change next time.
res=await call('/api/cooks/after',{id:cook.id,rating:5,outcome:'Juicy',next_time:'Wrap sooner'}); assert.equal(res.status,200);
let saved=(await (await call('/api/cooks')).json()).find(c=>c.id===cook.id);
assert.equal(saved.rating,5); assert.equal(saved.outcome,'Juicy'); assert.equal(saved.next_time,'Wrap sooner');
assert.equal((await call('/api/cooks/after',{id:cook.id,rating:9})).status,400);
assert.equal((await call('/api/cooks/after',{id:12345,rating:3})).status,400);

// Claude's review is saved through the connector and comes back with the cook.
const rv=await tool('save_cook_review',{cook_id:cook.id,review:'Pit held well. Wrap earlier next time.'}); assert.equal(rv.ok,true);
saved=(await (await call('/api/replay/'+cook.id)).json()).cook; assert.match(saved.review,/Wrap earlier/); assert.ok(saved.review_at);

// The pages carry the replay: the dashboard opens a past cook from /?cook=, the phone from its Past cooks list.
assert.match(html,/SmokeReplay\.load\(cookId\)/);
assert.match(html,/data-rptab/); assert.match(html,/AI review/); assert.doesNotMatch(html,/Claude’s review/); assert.doesNotMatch(html,/data-view-choice/);
const phone=await (await call('/phone')).text(); assert.match(phone,/window\.SmokeReplay/); assert.match(phone,/data-replay=/); assert.match(phone,/data-rptab/); assert.match(phone,/AI review/); assert.doesNotMatch(phone,/Claude’s review/);
assert.doesNotMatch(phone,/\/\* REPLAY \*\//);
// A past cook can build or update a recipe and holds its seasoning; none of it is offered on someone else's cook.
for(const pg of [html,phone]){assert.match(pg,/data-rcbuild/);assert.match(pg,/data-rclink/);assert.match(pg,/data-season=/);assert.doesNotMatch(pg,/arrives with the cookbook/);}
const cooks=await (await call('/cooks')).text(); assert.match(cooks,/'\/\?cook='\+c\.id/);
console.log('replay tests passed');
