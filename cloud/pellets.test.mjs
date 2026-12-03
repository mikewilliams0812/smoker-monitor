// Pellets: auger seconds become pounds, the hopper's run-out time is predicted, the refill alarm rings, a refill is
// spotted, each cook gets pounds and cost, the burn model learns, and the calibration check reports what is missing.
// Run on its own: node cloud/pellets.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

// ---------- pure math ----------
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('./src/pellets.js',import.meta.url),'utf8'),ctx);
const P=n=>vm.runInContext(n,ctx);
const prior=P('PELLET_PRIOR'), rate=P('pelletRate');
// No cooks yet: the model is the starting guess.
let m=P('fitPelletModel')([]);
assert.ok(m.beta.every((b,i)=>Math.abs(b-prior[i])<1e-3),'no data = starting guess '+m.beta);
assert.ok(rate(prior,225,50,0)>1.3&&rate(prior,225,50,0)<1.7,'about 1.5 lb/hr at 225 on a calm 50° day');
assert.ok(rate(prior,225,20,15)>rate(prior,225,50,0),'colder and windier burns more');
// Plenty of real data that burns 30% hotter than the guess pulls the model there.
const real=[];for(const sp of [180,225,250])for(const out of [25,45,70])for(const wind of [0,12])real.push({hours:3,sp,out,wind,lb:3*1.3*rate(prior,sp,out,wind)});
m=P('fitPelletModel')(real);
assert.ok(Math.abs(rate(m.beta,225,40,5)/rate(prior,225,40,5)-1.3)<0.06,'learns the 30% '+rate(m.beta,225,40,5)/rate(prior,225,40,5));
assert.ok(m.rel_err<0.1,'fits it closely');
// Level % to pounds: a straight line until weigh tests say otherwise.
const toLb=P('levelToLb');
assert.equal(toLb({hopper_lb:8,level_points:[]},50),4);
assert.equal(toLb({hopper_lb:8,level_points:[[40,2]]},40),2,'a weighed point wins');
assert.equal(toLb({hopper_lb:8,level_points:[[40,2]]},70),5,'and the line bends through it');
// Run-out: 4 lb at 2 lb/hr = 2 hours, with the window around it.
const ro=P('runOut')(4,0,()=>2,0.2);
assert.equal(ro.empty_at,2*3600e3);assert.ok(ro.empty_early<ro.empty_at&&ro.empty_late>ro.empty_at);
// Steady windows skip lighting and the first 20 minutes after it.
const rows=[];for(let i=0;i<=30;i++)rows.push({ts:i*5*60e3,auger_s:i*60,level:null,setpoint:i<3?null:225,mode:i<3?'Startup':'Hold',lid:0});
const win=P('pelletWindows')(rows,()=>({temp_f:40,wind_mph:5}));
assert.ok(win.length>=3&&win.every(w=>w.t>=3*5*60e3+20*60e3&&w.sp===225&&w.out===40),'windows start 20 min after lighting');

// ---------- the whole thing, through the worker ----------
const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),MCP_TOKEN:crypto.randomUUID(),PUSHOVER_USER:'u',PUSHOVER_TOKEN:'t',TIMEZONE:'America/Chicago',GRILL_WAIT_MS:0};
let now=Date.parse('2026-12-05T03:30:00Z');   // 9:30 PM Central
const pushes=[], calls=[];
globalThis.fetch=async(url,opt={})=>{url=String(url);calls.push(url);
  if(url.includes('pushover')){pushes.push(opt.body.get('title')+' | '+opt.body.get('message'));return new Response(JSON.stringify({status:1,receipt:'r'}));}
  if(url.includes('zippopotam'))return new Response(JSON.stringify({places:[{latitude:'32.9',longitude:'-96.8','place name':'Testville','state abbreviation':'TX'}]}));
  if(url.includes('open-meteo')){const h=[...Array(48)].map((_,i)=>Math.floor(now/3600e3)*3600+i*3600);
    return new Response(JSON.stringify({current:{temperature_2m:30,relative_humidity_2m:70,wind_speed_10m:10,wind_gusts_10m:18,surface_pressure:990},hourly:{time:h,temperature_2m:h.map(()=>30),wind_speed_10m:h.map(()=>10)}}));}
  return new Response('{}');};
Date.now=()=>now;
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
const events=()=>db.prepare('SELECT text FROM events ORDER BY id').all().map(e=>e.text);

const names=(await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/list'})).json()).result.tools.map(t=>t.name);
for(const n of ['get_pellets','plan_pellets','log_pellet_fill','pellet_settings','calibration_check','get_pellet_history'])assert.ok(names.includes(n),n+' is a connector tool');
assert.equal((await tool('get_pellets')).tracking,false,'nothing to track before a grill or a fill');

// Settings: ZIP becomes a place (stored in the database only), price per pound, grams per second from a weigh test.
let s=await tool('pellet_settings',{location:'75001',bag_lb:20,bag_price:20,brand:'Test Hickory',prime_test:{seconds:100,weighed_g:100}});
assert.equal(s.settings.place,'Testville, TX');assert.equal(s.settings.price_per_lb,1);assert.equal(s.settings.grams_per_sec,1);assert.equal(s.settings.grams_per_sec_from,'weigh test');
assert.match((await tool('pellet_settings',{location:'nowhere'})).error,/ZIP/);

// A PiFire link reporting once a minute. The grill burns 2 lb/hr in Hold (0.252 auger s per s at 1 g/s), 3x that while lighting.
const made=await (await call('/api/sources',{kind:'pifire',label:'Tailgater'})).json();
const A='/ingest/'+made.token, HOPPER=8;
const G={mode:'Startup',sp:null,auger:0,lb:8};
const report=()=>call(A,{name:'PiFire',units:'F',probes:[{channel:1,name:'Grill',value:225}],grill:{controller:'pifire',can_control:true,mode:G.mode,setpoint:G.mode==='Hold'?G.sp:null,
  pellets:Math.max(0,Math.round(G.lb/HOPPER*100)),outputs:{fan:true,auger:true,igniter:false},grill_temp:225,auger_s:G.auger,auger_boot:'b1',auger_gps:0.3}});
const minute=async(n=1)=>{for(let i=0;i<n;i++){const lbhr=G.mode==='Startup'?6:2;const s=lbhr*453.592/3600*60;G.auger+=s;G.lb-=lbhr/60;now+=60e3;await report();await tick();}};
await tool('start_cook',{title:'Overnight brisket'});
await minute(10);G.mode='Hold';G.sp=225;await minute(80);
let v=await tool('get_pellets');
assert.equal(v.tracking,true);assert.equal(v.left_from,'sensor');assert.ok(Math.abs(v.lb_left-G.lb)<0.3,'pounds left from the sensor '+v.lb_left+' vs '+G.lb);
assert.ok(Math.abs(v.burning_lb_hr-2)<0.15,'measures about 2 lb/hr '+v.burning_lb_hr);
assert.equal(v.weather.temp_f,30);assert.equal(v.weather.wind_mph,10);assert.ok(calls.some(u=>u.includes('open-meteo')),'weather fetched');
const trueEmpty=now+G.lb/2*3600e3;
assert.ok(v.empty_early<=trueEmpty+10*60e3&&v.empty_late>=trueEmpty-10*60e3,'the real empty time is inside the window');
assert.ok(Math.abs(v.empty_at-trueEmpty)<25*60e3,'and the best guess is close: '+(v.empty_at-trueEmpty)/60e3+' min');
assert.match(v.words,/Hopper empty about .* Refill by /);
assert.equal(v.alarm_at,v.empty_early-60*60e3);
const st=await (await call('/api/state')).json();assert.equal(st.pellets.tracking,true,'the pages get it');

// The alarm rings once, about an hour before the early end of the window. (The window narrows as the hopper empties,
// so the alarm time moves a little later as the night goes on; it rings when the clock reaches it.)
const refills=()=>pushes.filter(p=>p.startsWith('Smoke Book · Refill')).length;
assert.equal(refills(),0);
while(!refills()&&G.lb>0.2)await minute();
assert.equal(refills(),1,'refill alarm rang');
const ahead=(G.lb/2)*60;assert.ok(ahead>=40&&ahead<=110,'rang '+Math.round(ahead)+' min before the hopper was really empty');
await minute(5);assert.equal(pushes.filter(p=>p.startsWith('Smoke Book · Refill')).length,1,'only once');

// He refills: the level jumps and it is logged, with pounds.
const before=G.lb;G.lb=HOPPER;await minute(12);
assert.ok(events().some(e=>/^Hopper refilled: about [\d.]+ lb/.test(e)),'refill spotted');
assert.ok(Math.abs(db.prepare("SELECT lb FROM pellet_fills WHERE source='sensor'").get().lb-(HOPPER-before))<0.8);
await minute(60);
// End of the cook: pounds and cost, and the model learns.
const augerLb=G.auger/453.592;
await tool('end_cook',{});
const h=(await tool('get_pellet_history'))[0];
assert.equal(h.method,'auger');assert.ok(Math.abs(h.lb-augerLb)<0.15,'pounds from the auger (the first minute is before the first report) '+h.lb+' vs '+augerLb);
assert.ok(Math.abs(h.cost-h.lb)<0.02,'cost at $1/lb');assert.equal(h.brand,'Test Hickory');assert.equal(h.fills,1);
assert.ok(h.startup_lb>0.5&&h.startup_lb<1.5,'lighting burn counted on its own '+h.startup_lb);
assert.ok(h.weather.avg_temp_f===30&&h.weather.avg_wind_mph===10);
assert.ok(Math.abs(h.sensor_lb-h.lb)/h.lb<0.15,'sensor and auger agree '+h.sensor_lb+' vs '+h.lb);
assert.ok(events().some(e=>/^Pellets this cook: [\d.]+ lb, about \$/.test(e)));

// The calibration check: what it learned, and what is still missing.
const c=await tool('calibration_check');
assert.equal(c.pellets.grams_per_sec_from,'weigh test');assert.equal(c.pellets.model_misses.length,1);
assert.ok(c.to_do.some(t=>/level sensor reads %/.test(t)),'asks for the hopper weigh test');
assert.ok(!c.to_do.some(t=>/Grams per second is not weighed/.test(t)));
assert.ok(c.smoker&&c.weather.location_set);
const learned=rate(JSON.parse(db.prepare("SELECT v FROM kv WHERE k='pellets'").get().v).model.beta,225,30,10);
assert.ok(learned>rate(prior,225,30,10),'one cook that burned more nudges the model up');

// Planning an overnight cook: 10 hours at 225 needs about 18+ lb, so refills, with alarm times.
const plan=await tool('plan_pellets',{setpoint:225,hours:10,start_lb:8});
assert.ok(plan.lb_needed>15&&plan.lb_needed<25,'lb needed '+plan.lb_needed);assert.ok(plan.refills.length>=2);assert.equal(plan.alarms.length,plan.refills.length);
assert.ok(plan.cost>15);assert.equal(plan.weather_used,'forecast');

// A Signals-only cook (no PiFire): a fill note is how pounds-left is known, and the cook still gets an estimate.
now+=6*3600e3;
await tool('start_cook',{title:'Ribs, no PiFire'});await tool('set_smoker_temp',{temp:225});
const f=await tool('log_pellet_fill',{full:true});assert.ok(f.ok);
assert.match(db.prepare('SELECT text FROM notes ORDER BY id DESC').get().text,/Filled the hopper/);
for(let i=0;i<120;i++){now+=60e3;await tick();}
v=await tool('get_pellets');assert.equal(v.left_from,'last fill');assert.ok(v.lb_left<7&&v.lb_left>3,'model burn since the fill '+v.lb_left);assert.ok(v.empty_at>now);
await tool('end_cook',{});
const h2=(await tool('get_pellet_history'))[0];assert.equal(h2.method,'estimate');assert.ok(h2.lb>2&&h2.lb<6,'estimated '+h2.lb);

// ---------- probe calibration (probecal.js): ice water, then boiling water ----------
const pc=vm.createContext({});vm.runInContext(fs.readFileSync(new URL('./src/probecal.js',import.meta.url),'utf8'),pc);
const boil=vm.runInContext('boilingF',pc)(990), apply=vm.runInContext('calApply',pc);
assert.ok(boil>210&&boil<211.5,'boiling point at 990 hPa '+boil);assert.equal(vm.runInContext('boilingF',pc)(1013.25),212);
assert.equal(apply([[34,32]],100),98,'one point is an offset');assert.equal(apply([[34,32],[208,212]],121),122,'two points make a line');
let probe=34.5;
const send=()=>call(A,{name:'PiFire',units:'F',probes:[{channel:1,name:'Grill',value:70},{channel:2,name:'Probe 1',value:probe}],grill:{controller:'pifire',can_control:true,mode:'Stop',pellets:50}});
now+=60e3;await send();
const dev=(await tool('calibrate_probe',{step:'list'})).probes.find(p=>p.channel===2);assert.equal(dev.raw,34.5);assert.equal(dev.calibration,null);
let cr=await tool('calibrate_probe',{step:'ice',device_id:dev.device_id,channel:2});
assert.equal(cr.true_f,32);assert.equal(cr.now_shows,32);assert.match(cr.next,/boiling/);
probe=208.4;now+=60e3;await send();
cr=await tool('calibrate_probe',{step:'boil',device_id:dev.device_id,channel:2});
assert.equal(cr.true_f,boil);assert.match(cr.how,/hPa here right now/);assert.equal(cr.points.length,2);
probe=150;now+=60e3;await send();
const want=Math.round((32+(150-34.5)*(boil-32)/(208.4-34.5))*10)/10;
const after=(await tool('calibrate_probe',{step:'list'})).probes.find(p=>p.channel===2);
assert.equal(after.raw,150);assert.equal(after.shown,want,'readings are corrected as they arrive');
assert.equal(db.prepare('SELECT value FROM samples WHERE device_id=? AND channel=2 ORDER BY ts DESC').get(dev.device_id).value,want,'and saved corrected');
assert.ok(events().some(e=>/Probe 1: calibrated in boiling water/.test(e)));
assert.ok(!(await tool('calibration_check')).to_do.some(t=>/Meat probes not calibrated/.test(t)),'calibrated probes drop off the to-do list');
await tool('calibrate_probe',{step:'clear',device_id:dev.device_id,channel:2});
// Cups (9.27): a level cup is about a third of a pound, so nobody has to weigh a top-up.
{const c=await tool('log_pellet_fill',{cups:6});assert.ok(c.ok&&Math.abs(c.added_lb-2)<0.05,'6 cups is about 2 lb');}
console.log('pellets: all checks passed');
