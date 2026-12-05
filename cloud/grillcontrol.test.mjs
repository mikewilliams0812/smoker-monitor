// Smoker control: changes for a PiFire grill wait on the site, ride back to the grill's link, and are logged.
// The link here is pretend (plain calls). The real link against a pretend PiFire is tested in pi/e2e.test.mjs.
// Run on its own: node cloud/grillcontrol.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),MCP_TOKEN:crypto.randomUUID(),PUSHOVER_USER:'u',PUSHOVER_TOKEN:'t',GRILL_WAIT_MS:0};
let now=Date.now()-6*3600e3; const pushes=[];
globalThis.fetch=async(url,opt={})=>{url=String(url);if(url.includes('pushover')){pushes.push(opt.body.get('title')+' | '+opt.body.get('message')+' | '+opt.body.get('priority'));return new Response(JSON.stringify({status:1,receipt:'r'}));}return new Response('{}');};
Date.now=()=>now;
const call=async(path,body,method)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:method||'POST',body:JSON.stringify(body)}:{method:method||'GET'}),env,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
const notes=()=>db.prepare('SELECT text,source FROM notes ORDER BY id').all().map(n=>n.text);
const events=()=>db.prepare('SELECT text FROM events ORDER BY id').all().map(n=>n.text);
const step=s=>{now+=s*1000;};

// The tools are listed, and say plainly that nothing is linked yet.
const names=(await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/list'})).json()).result.tools.map(t=>t.name);
for(const n of ['get_grill','set_grill_temp','grill_command','start_grill'])assert.ok(names.includes(n),n+' is a connector tool');
assert.equal((await tool('get_grill')).linked,false);
assert.match((await tool('set_grill_temp',{temp:250,reason:'test'})).error,/No grill controller is linked/);

// A PiFire address, and a link that reports like pi/smokebook_pifire.py does.
const made=await (await call('/api/sources',{kind:'pifire',label:'Tailgater'})).json();
const A='/ingest/'+made.token;
const G={mode:'Stop',setpoint:null,temp:64};
const report=async(extra={})=>{const off=['Stop','Error','No answer'].includes(G.mode);
  const r=await call(A,{name:'PiFire',units:'F',probes:off?[]:[{channel:1,name:'Grill',value:G.temp}],
    grill:{controller:'pifire',can_control:true,mode:G.mode,setpoint:G.mode==='Hold'?G.setpoint:null,pellets:71,smoke_plus:false,p_mode:2,outputs:{fan:!off,auger:!off,igniter:G.mode==='Startup'},grill_temp:off?null:G.temp,max_temp:550,error:G.error||null,...(extra.grill||{})},...(extra.results?{command_results:extra.results}:{})});
  return r.json();};
const ask=async()=>(await (await call(A+'/commands')).json()).commands;
step(60);let r=await report();assert.equal(r.ok,true);assert.deepEqual(r.commands,[]);
let g=await tool('get_grill');
assert.equal(g.linked,true);assert.equal(g.mode,'Stop');assert.equal(g.pellets,71);assert.equal(g.can_control,true);assert.equal(g.control.online,true);
assert.equal((await (await call('/api/state')).json()).grill.control.commands.length,0,'the dashboard gets the control block');
assert.equal((await call('/ingest/'+'0'.repeat(48)+'/commands')).status,404,'a wrong address learns nothing');

// RULE 2: a remote start needs one yes. Without it nothing is queued.
r=await tool('start_grill',{temp:225});
assert.equal(r.needs_confirmation,true);assert.match(r.error,/Pellets in, lid closed/);
r=await (await call('/api/grill/command',{action:'start',temp:225})).json();assert.equal(r.needs_confirmation,true);
assert.deepEqual(await ask(),[],'nothing was queued without the yes');
// Turning off the Pi takes one yes too (owner, 2026-12-03): nothing can reach the grill until the switch is cycled.
r=await (await call('/api/grill/command',{action:'pi_off'})).json();assert.equal(r.needs_confirmation,true);
r=await tool('grill_command',{action:'pi_off',reason:'x'});assert.equal(r.needs_confirmation,true);
assert.deepEqual(await ask(),[],'no Pi shutdown without the yes');
r=await tool('start_grill',{temp:225,confirmed:true,reason:'Mike said light it'});
assert.equal(r.ok,true);assert.equal(r.command.status,'waiting');
step(10);let cmds=await ask();
assert.deepEqual(cmds,[{id:r.command.id,action:'start',temp:225}]);
assert.deepEqual(await ask(),[],'a change is handed over once');
G.mode='Startup';step(3);r=await report({results:[{id:cmds[0].id,ok:true}]});
assert.equal(r.results_ok,true,'a report with results is never skipped as too soon');
assert.deepEqual(notes(),['Grill: started by Claude, going to 225° (Mike said light it)'],'RULE 1: a change that lands is a cook note, with who and why');
g=await tool('get_grill');assert.equal(g.mode,'Startup');assert.equal(g.control.commands.at(-1).status,'done');

// PiFire finishes lighting on its own, then the link applies the 225: an event, and the usual setting line.
step(240);G.mode='Hold';G.setpoint=225;G.temp=150;await report();
assert.ok(events().includes('Grill: startup finished, now holding 225°'));
assert.equal(db.prepare('SELECT temp,source FROM setpoints ORDER BY id DESC').get().temp,225,'the set temperature is logged like a typed one');

// RULE 1: Claude changes the set temperature with no confirmation step.
step(1800);G.temp=224;await report();
r=await tool('set_grill_temp',{temp:250,reason:'pushing through the stall'});
assert.equal(r.ok,true);assert.equal(r.needs_confirmation,undefined);
step(8);cmds=await ask();assert.deepEqual(cmds,[{id:r.command.id,action:'set_temp',temp:250}]);
G.setpoint=250;step(2);await report({results:[{id:cmds[0].id,ok:true}]});
assert.equal(notes().at(-1),'Grill: set to 250° by Claude (pushing through the stall)');
assert.equal(notes().filter(n=>/250/.test(n)).length,1,'one note for the change, not two');
assert.equal(db.prepare('SELECT temp FROM setpoints ORDER BY id DESC').get().temp,250);

// A change made on the grill's own screen shows up, marked as made at the grill.
step(600);G.setpoint=275;await report();
assert.equal(notes().at(-1),'Grill: set to 275° at the grill');
assert.equal((await tool('get_grill')).setpoint,275);
step(600);G.mode='Smoke';await report();
assert.equal(notes().at(-1),'Grill: Smoke mode at the grill');

// From the site: the newest ask of a kind replaces one still waiting; a refusal from the link is logged, not noted.
step(60);await report();
await call('/api/grill/command',{action:'set_temp',temp:230});
r=await (await call('/api/grill/command',{action:'set_temp',temp:240})).json();assert.equal(r.ok,true);
cmds=await ask();assert.equal(cmds.length,1);assert.equal(cmds[0].temp,240);
const before=notes().length;
step(2);await report({results:[{id:cmds[0].id,ok:false,error:'PiFire took the command but still shows Smoke.'}]});
assert.equal(notes().length,before,'a change that did not land is not a cook note');
assert.match(events().at(-1),/"set 240°" \(from Smoke Book\) did not happen\. PiFire took the command but still shows Smoke\./);
assert.equal((await tool('get_grill')).control.commands.at(-1).status,'failed');

// Nonsense is refused in plain words. No cooking limits beyond that.
assert.match((await tool('set_grill_temp',{temp:'hot',reason:'x'})).error,/temperature in °F/);
assert.match((await tool('grill_command',{action:'p_mode',value:12,reason:'x'})).error,/0 to 9/);
assert.match((await tool('grill_command',{action:'dance',reason:'x'})).error,/Unknown action/);
assert.equal((await tool('set_grill_temp',{temp:500,reason:'searing'})).ok,true,'a hot setting is the cook\'s call');
for(const c of await ask())await report({results:[{id:c.id,ok:true}]});G.mode='Hold';G.setpoint=500;step(5);await report();

// RULE 3: the Pi goes quiet. New changes are refused in plain words; one already waiting is dropped after 5 minutes.
step(60);await report();
r=await tool('grill_command',{action:'smoke',reason:'cooling it down'});assert.equal(r.ok,true);
step(6*60);
r=await tool('set_grill_temp',{temp:225,reason:'x'});
assert.match(r.error,/has not checked in for 6 minutes.*holding its last setting \(Hold, 500°\)/);
g=await tool('get_grill');assert.equal(g.control.online,false);assert.equal(g.setpoint,500,'the last known setting stays on show');
assert.deepEqual(await ask(),[],'the stale change is not handed over late');
assert.match(events().at(-1),/"Smoke mode" was dropped\. Tailgater did not check in within 5 minutes, so the grill kept its last setting\./);

// RULE 4: PiFire trips its own over-temperature Error. Smoke Book rings the phone, even with alarms switched off.
await call('/api/alarms',{off:true});
step(30);G.temp=549;await report();pushes.length=0;
step(60);G.mode='Error';G.error='too hot: last read 549, max 550';await report();
assert.equal(pushes.length,1);assert.match(pushes[0],/Grill error \| Grill: PiFire stopped with an error \(too hot: last read 549, max 550\)\. Auger, fan and igniter are off\. \| 2/);
assert.match(notes().at(-1),/PiFire stopped with an error/);
step(60);await report();assert.equal(pushes.length,1,'one push per error, not one a minute');
// And if the probe reads over the max while PiFire has NOT stopped, that rings too (at most every 30 minutes).
G.mode='Hold';G.error=null;G.setpoint=500;step(60);await report({grill:{grill_temp:556}});
assert.equal(pushes.length,2);assert.match(pushes[1],/Grill too hot \| Grill: PiFire reads 556°, at or over its 550° maximum/);
step(60);await report({grill:{grill_temp:560}});assert.equal(pushes.length,2);

// PiFire itself stops answering while the fire is on: the link says so, and that rings.
step(60);G.mode='No answer';await report({grill:{can_control:false,error:'PiFire is not answering on the Pi'}});
assert.equal(pushes.length,3);assert.match(pushes[2],/PiFire stopped answering on the Pi while the fire was on \(Hold\)/);
step(60);G.mode='Hold';await report();assert.match(events().at(-1),/PiFire is answering again \(Hold\)/);

// The grill drops out of cooking and nothing from here asked for it. A Pi restart looks exactly like this: PiFire
// comes back idle (Monitor with boot_to_monitor, else Stop) and never resumes. That rings, once (owner, 2026-12-04).
step(60);G.mode='Monitor';await report();
assert.equal(pushes.length,4);assert.match(pushes[3],/Grill stopped cooking \| Grill: went from Hold to Monitor and nothing from Smoke Book asked for it/);
assert.match(notes().at(-1),/went from Hold to Monitor/,'it is on the graph as a note');
assert.match(events().at(-1),/^ALARM: Grill: went from Hold to Monitor/);
step(60);await report();assert.equal(pushes.length,4,'one push for the drop, not one a minute');
// Same when PiFire first goes quiet and then comes back off: one push for going quiet, one for coming back idle.
G.mode='Hold';step(60);await report();
step(60);G.mode='No answer';await report({grill:{can_control:false,error:'PiFire is not answering on the Pi'}});
assert.equal(pushes.length,5);
step(120);G.mode='Stop';await report();
assert.equal(pushes.length,6);assert.match(pushes[5],/Grill stopped cooking \| Grill: went from Hold to off/);
// A stop asked for from here is explained, so it does not ring.
G.mode='Hold';step(60);await report();
r=await tool('grill_command',{action:'stop',reason:'done cooking'});assert.equal(r.ok,true);
step(5);cmds=await ask();G.mode='Stop';await report({results:[{id:cmds[0].id,ok:true}]});
assert.equal(pushes.length,6,'a stop from Smoke Book is not a surprise');
assert.equal(notes().at(-1),'Grill: stopped by Claude, everything off (done cooking)');
// Hours after the last fire-on report the fire is long dead and other alarms have rung: a note, no push.
G.mode='Hold';step(60);await report();
step(4*3600);G.mode='Monitor';await report();
assert.equal(pushes.length,6,'no drop alarm after a long silence');assert.equal(notes().at(-1),'Grill: Monitor mode at the grill');
G.mode='Hold';step(60);await report();

// Shutdown from Claude, then PiFire finishes on its own.
r=await tool('grill_command',{action:'shutdown',reason:'cook is done'});
step(5);cmds=await ask();G.mode='Shutdown';await report({results:[{id:cmds[0].id,ok:true}]});
assert.equal(notes().at(-1),'Grill: shutdown started by Claude (cook is done)');
step(300);G.mode='Stop';await report();assert.equal(events().at(-1),'Grill: shutdown finished, the grill is off');

// A read-only sender (no can_control) is never offered changes, and old senders keep working.
const gm=await (await call('/api/sources',{kind:'other',label:'Green Mountain'})).json();
step(60);r=await (await call('/ingest/'+gm.token,{probes:{1:230},grill:{setpoint:225,mode:'Running'}})).json();
assert.equal(r.ok,true);assert.equal(r.commands,undefined);
assert.match((await tool('set_grill_temp',{temp:250,reason:'x'})).error,/No grill controller is linked/);

// A simple helper that can only change the set temperature (the Green Mountain script): one change, the older shape.
step(60);r=await (await call('/ingest/'+gm.token,{probes:{1:230},grill:{setpoint:225,mode:'Running',can_set:true}})).json();assert.equal(r.command,undefined);
assert.match((await tool('grill_command',{action:'shutdown',reason:'x'})).error,/can only change the set temperature/);
r=await tool('set_grill_temp',{temp:250,reason:'dad asked'});assert.equal(r.ok,true);
step(60);r=await (await call('/ingest/'+gm.token,{probes:{1:231},grill:{setpoint:225,mode:'Running',can_set:true}})).json();
assert.deepEqual(r.command,{id:r.command.id,setpoint:250,units:'F'});
step(8);r=await (await call('/ingest/'+gm.token,{probes:{1:232},grill:{setpoint:250,mode:'Running',can_set:true},command_result:{id:r.command.id,ok:true,note:'The grill confirmed 250'}})).json();
assert.equal(notes().at(-1),'Grill: set to 250° by Claude (dad asked). The grill confirmed 250');

// Removing the address removes anything waiting for it.
step(60);await report();await tool('grill_command',{action:'smoke_plus',on:true,reason:'more smoke'});
await call('/api/sources/delete',{id:made.id});
assert.equal(JSON.parse(db.prepare("SELECT v FROM kv WHERE k='grillControl'").get().v).commands.filter(c=>c.source_id===made.id).length,0);
assert.equal((await call(A+'/commands')).status,404);

console.log('grill control: all checks passed');
