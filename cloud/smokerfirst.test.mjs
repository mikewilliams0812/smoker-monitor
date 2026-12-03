// PiFire-first (9.25): the smoker names its thermometer and the dashboard follows it, other thermometers join a cook
// only when added, PiFire lighting up starts a cook, a calibrated grill probe changes what PiFire is sent, the Signals
// cross-check, and the Smokers page.
// Run on its own: node cloud/smokerfirst.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),
    run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID(),GRILL_WAIT_MS:0};
let now=Date.now()-10*3600e3;
// Signals: true pit (CH 1) and a meat probe (CH 2). PiFire's grill probe reads 8° low; its probe 1 reads 3° high.
const T={pit:225,meat:150,lid:false};
const sig=()=>T.lid?T.pit-40:T.pit;
globalThis.fetch=async url=>{url=String(url);
  if(!url.includes('thermoworks'))return new Response('{}');
  const ts=new Date(now).toISOString();
  return new Response(JSON.stringify({devices:[{id:'7c:9e:signals',type:'Signals',label:'Signals',channels:[sig(),T.meat,null,null].map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:ts}))}]}),{headers:{ETag:'W/"'+now+'"'}});
};
Date.now=()=>now;
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
const state=async()=>(await call('/api/state')).json();
const r1=x=>Math.round(x*10)/10;

for(let i=0;i<3;i++){now+=60000;await tick();}

// A PiFire link reporting: grill probe 8° low, probe 1 3° high, probe 2 not plugged in.
const made=await (await call('/api/sources',{kind:'pifire',label:'Tailgater'})).json();
const A='/ingest/'+made.token, PID='push:'+made.id;
const G={mode:'Stop',setpoint:null};
const report=async(extra={})=>{const off=G.mode==='Stop';
  return (await call(A,{name:'PiFire',units:'F',probes:off?[{channel:1,name:'Grill',value:64}]:[{channel:1,name:'Grill',value:sig()-8},{channel:2,name:'Probe 1',value:T.meat+3}],
    grill:{controller:'pifire',can_control:true,mode:G.mode,setpoint:G.mode==='Hold'?G.setpoint:null,pellets:70,grill_temp:off?64:sig()-8,max_temp:550},...extra})).json();};
const ask=async()=>(await (await call(A+'/commands')).json()).commands;
now+=30000;await report();now+=30000;await tick();

// Before the smoker names a thermometer, the first Signals stays the main one (Dad's setup, unchanged).
let st=await state();
assert.equal(st.primaryId,'7c:9e:signals');
assert.deepEqual(st.others,[],'PiFire is not a tab until added');
assert.ok(st.addable.some(d=>d.id===PID),'PiFire is offered');

// The smoker names PiFire: the dashboard follows it, and the old Signals pit pick no longer applies.
await call('/api/smokers',{action:'rename',name:'Traeger Tailgater'});
let r=await (await call('/api/smokers',{action:'thermometer',device_id:PID})).json();
assert.equal(r.device_id,PID);
assert.equal((await (await call('/api/smokers',{action:'thermometer',device_id:'nope'})).json()).error.includes('not reporting'),true);
now+=30000;await report();now+=30000;await tick();
st=await state();
assert.equal(st.primaryId,PID,'the dashboard follows the smoker\'s thermometer');
assert.deepEqual(st.pit,{device_id:PID,channel:1});
assert.equal(st.latest[1],64,'pit comes from PiFire\'s grill probe');
assert.ok(st.addable.some(d=>d.id==='7c:9e:signals'),'Signals is now the add-in');
assert.equal(st.smoker.device_id,PID);

// Lighting PiFire starts a cook straight away (not after 10 minutes over 150°).
assert.equal(await (async()=>db.prepare('SELECT COUNT(*) n FROM cooks').get().n)(),0);
G.mode='Startup';now+=15000;await report();
const cook=db.prepare('SELECT * FROM cooks WHERE ended_at IS NULL').get();
assert.ok(cook,'a cook started when PiFire went to Startup');
assert.match(db.prepare('SELECT text FROM events ORDER BY id DESC LIMIT 1').get().text,/started automatically/);
G.mode='Hold';G.setpoint=217;now+=45000;await report();now+=15000;await tick();

// Add Signals to the cook; Claude can see and change the list too.
let ct=await tool('cook_thermometers',{action:'add',device_id:'7c:9e:signals'});
assert.deepEqual(ct.in_cook.map(x=>x.id),['7c:9e:signals']);
st=await state();assert.ok(st.others.some(d=>d.id==='7c:9e:signals'),'Signals shows once added');

// Cross-check: Signals pit clip beside the grill probe, Signals CH 2 beside PiFire probe 1.
r=await tool('cross_check',{action:'pair',probe:{device_id:PID,channel:1},ref:{device_id:'7c:9e:signals',channel:1},label:'Grill probe'});
assert.equal(r.pairs.length,1);
r=await tool('cross_check',{action:'pair',probe:{device_id:PID,channel:2},ref:{device_id:'7c:9e:signals',channel:2},label:'Probe 1'});
assert.equal(r.pairs?.length,2,JSON.stringify(r));
assert.match((await tool('cross_check',{action:'pair',probe:{device_id:PID,channel:7},ref:{device_id:'7c:9e:signals',channel:2}})).error,/reporting/);
// 90 minutes: steady, with one lid open (Signals drops 40° for 2 minutes) that must not count.
for(let i=0;i<90;i++){T.lid=i>=50&&i<52;T.meat+=0.5;now+=30000;await report();now+=30000;await tick();}
T.lid=false;
const v=await tool('cross_check',{action:'view'});
const gp=v.pairs.find(p=>p.label==='Grill probe'), p1=v.pairs.find(p=>p.label==='Probe 1');
assert.equal(gp.this_cook.enough,true);assert.equal(gp.this_cook.diff,-8,'PiFire grill probe reads 8° low ('+gp.this_cook.diff+')');
assert.ok(gp.this_cook.minutes<70,'the first 20 minutes and the lid open are left out ('+gp.this_cook.minutes+')');
assert.equal(p1.this_cook.diff,3,'probe 1 reads 3° high');
assert.equal((await state()).crossCheck.pairs.length,2,'the dashboard strip gets the cross-check');

// End the cook: the result is kept for the Smokers page, and the added Signals goes with the cook.
await tool('end_cook',{});
let pg=await (await call('/api/smokers/page')).json();
assert.equal(pg.cross.pairs.find(p=>p.label==='Grill probe').past.length,1);
assert.equal(pg.cross.pairs[0].settled,false,'one cook is not enough to call it settled');
assert.equal((await state()).others.length,0,'Signals left with the cook');

// Apply the grill probe offset: a reference point (read 217, really 225).
r=await tool('cross_check',{action:'apply',id:gp.id});
assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.step,'reference');assert.equal(r.true_f-r.read,8);
now+=30000;await report();
st=await state();
assert.equal(st.grill.setpoint,225,'PiFire holding 217 is shown as the 225 it really holds');
assert.equal(st.grill.setpoint_raw,217);
// Setting 250 from here sends PiFire 242, and the note says why.
r=await (await call('/api/grill/command',{action:'set_temp',temp:250})).json();
assert.equal(r.command.temp,250);assert.equal(r.command.send,242);
now+=10000;const cmds=await ask();
assert.deepEqual(cmds.map(c=>[c.action,c.temp]),[['set_temp',242]],'PiFire is sent its own number');
G.setpoint=242;now+=5000;await report({command_results:[{id:cmds[0].id,ok:true}]});
assert.match(db.prepare("SELECT text FROM notes WHERE text LIKE 'Grill: set to%' ORDER BY id DESC LIMIT 1").get().text,/set to 250° from Smoke Book\. Sent 242° to PiFire, because its grill probe reads 8° low/);
assert.equal((await state()).grill.setpoint,250);

// The Smokers page: thermometer, probes and their calibration, upkeep, notes, history.
pg=await (await call('/api/smokers/page')).json();
assert.equal(pg.smoker.name,'Traeger Tailgater');assert.equal(pg.smoker.thermometer.id,PID);assert.equal(pg.smoker.pifire,true);
assert.equal(pg.smoker.cooks,1);
const grillProbe=pg.probes.find(p=>p.channel===1);
assert.equal(grillProbe.calibratable,true);assert.equal(grillProbe.calibration.points.length,1);assert.equal(grillProbe.cross.length,1);
assert.ok(pg.pellets,'pellets show for the PiFire smoker');
assert.equal(pg.maint.length,4);assert.ok(pg.maint.every(m=>m.never));
assert.ok(pg.maint.find(m=>m.key==='firepot').hours_since>1);
await call('/api/smokers',{action:'maintained',item:'firepot'});
await call('/api/smokers',{action:'maint_every',item:'grease',every_hours:40});
await call('/api/smokers',{action:'notes',text:'Board: hand-wired, PCB v3.01a pins.'});
await call('/api/smokers',{action:'log',text:'New grill probe fitted'});
pg=await (await call('/api/smokers/page')).json();
const fp=pg.maint.find(m=>m.key==='firepot');assert.equal(fp.hours_since,0);assert.equal(fp.never,false);
assert.equal(pg.maint.find(m=>m.key==='grease').every_hours,40);
assert.equal(pg.notes,'Board: hand-wired, PCB v3.01a pins.');
const kinds=pg.history.map(h=>h.text);
for(const t of ['New grill probe fitted','Firepot ash emptied','Thermometer set to PiFire'])assert.ok(kinds.some(k=>k.startsWith(t)),t+' is in the history');
assert.ok(kinds.some(k=>/Grill calibrated against Signals beside it/.test(k)),'the calibration is in the smoker history: '+JSON.stringify(kinds));
assert.ok(pg.history.some(h=>h.kind==='cook'));
assert.ok(pg.thermometers.find(d=>d.id==='7c:9e:signals').channels.length>=2,'the pair picker lists Signals probes');
assert.equal((await call('/smokers')).status,200);
assert.match(await (await call('/smokers')).text(),/Smokers · Smoke Book/);

// A second smoker with no thermometer: picking it hands the dashboard back to the automatic pick.
r=await (await call('/api/smokers',{action:'add',name:'Dad\'s Green Mountain'})).json();
now+=60000;await tick();
assert.equal((await state()).primaryId,'7c:9e:signals','a smoker with no thermometer named uses the automatic pick');
pg=await (await call('/api/smokers/page?id='+r.active)).json();
assert.equal(pg.smoker.pifire,false);assert.equal(pg.pellets,null);
await call('/api/smokers',{action:'select',id:1});

// Cook again brings back the added thermometers.
await tool('cook_thermometers',{action:'add',device_id:'7c:9e:signals'});
const c2=(await tool('start_cook',{title:'Ribs'})).cook||db.prepare('SELECT * FROM cooks WHERE ended_at IS NULL').get();
assert.ok((await state()).others.some(d=>d.id==='7c:9e:signals'),'added before the cook, it carries into it');
await tool('end_cook',{});
await call('/api/cooks/again',{id:db.prepare("SELECT id FROM cooks WHERE title='Ribs'").get().id});
assert.ok((await state()).others.some(d=>d.id==='7c:9e:signals'),'Cook again brings Signals back');
// A piece on a Signals probe keeps it in, even if someone tries to take it out.
const ck=db.prepare('SELECT * FROM cooks WHERE ended_at IS NULL').get();
await tool('set_pieces',{pieces:[{name:'Ribs',cut:'ribs',probes:[{device_id:'7c:9e:signals',channel:2,spot:'Middle'}]}]});
assert.match((await tool('cook_thermometers',{action:'remove',device_id:'7c:9e:signals'})).error,/piece still uses/);
assert.ok(ck);

// 9.26: tap a probe, pick its piece.
const pp=async b=>(await call('/api/pieces/probe',b)).json();
let ap=await pp({device_id:PID,channel:2,piece_id:'new'});
assert.equal(ap.ok,true,JSON.stringify(ap));assert.equal(ap.piece.name,'Piece 2');
const ribsId=ap.pieces.find(p=>p.name==='Ribs').id;
ap=await pp({device_id:PID,channel:2,piece_id:ribsId});
assert.deepEqual(ap.piece.probes.map(x=>[x.device_id,x.channel]).sort(),[['7c:9e:signals',2],[PID,2]].sort(),'Ribs has both probes');
assert.equal(ap.pieces.find(p=>p.name==='Piece 2').probes.length,0,'moved off the new piece');
ap=await pp({device_id:PID,channel:2,piece_id:null});assert.equal(ap.piece,null);
assert.equal(ap.pieces.find(p=>p.name==='Ribs').probes.length,1);
assert.match((await pp({device_id:PID,channel:1,piece_id:ribsId})).error,/pit probe/);
// The smoker panel is on every page that draws it.
for(const path of ['/','/smokers','/phone'])assert.match(await (await call(path)).text(),/window\.GrillPanel=/,path+' has the smoker panel');

// The connector lists the new tools.
const names=(await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/list'})).json()).result.tools.map(t=>t.name);
for(const n of ['cross_check','cook_thermometers'])assert.ok(names.includes(n),n);
console.log('PiFire-first passed.');
