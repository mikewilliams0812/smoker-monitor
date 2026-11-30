// Bridge tests: three separate Smoke Book sites, each with its own database, talking to each other.
// Run on its own: node cloud/bridge.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import W from '../worker.js';
const wrap=dd=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>dd.prepare(sql).get(...args)??null,all:async()=>({results:dd.prepare(sql).all(...args)}),run:async()=>{const r=dd.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){dd.exec('BEGIN');try{for(const q of list)await q.run();dd.exec('COMMIT');}catch(e){dd.exec('ROLLBACK');throw e;}}});
const site=(host,pin)=>{const db=new DatabaseSync(':memory:');return {host,db,pin,env:{DB:wrap(db),TW_API_KEY:crypto.randomUUID(),ADMIN_PIN:pin},jobs:[]}};
const MIKE=site('mike.example.com','111222'),DAD=site('dad.example.com','333444'),BRO=site('bro.example.com','555666'),SITES={[MIKE.host]:MIKE,[DAD.host]:DAD,[BRO.host]:BRO};
// Every request one site makes to another goes through here, so the test can count them.
let calls=[];
globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'?input:input.url),s=SITES[url.hostname];
  if(!s)return new Response(null,{status:304});
  calls.push((init.method||'GET')+' '+url.hostname+url.pathname);
  return W.fetch(new Request(url,{method:init.method,headers:init.headers,body:init.body}),s.env,{waitUntil:p=>s.jobs.push(p)});
};
const call=async(s,path,{body,pin=true,method,headers}={})=>{const r=await W.fetch(new Request('https://'+s.host+path,{method:method||(body?'POST':'GET'),headers:{...(pin?{'x-pin':s.pin}:{}),...headers},body:body?JSON.stringify(body):undefined}),s.env,{waitUntil:p=>s.jobs.push(p)});await Promise.all(s.jobs.splice(0));return r};
const j=async(s,path,o)=>(await call(s,path,o)).json();
const recipeBody=title=>({title,cut:'brisket',summary:'Low and slow.',steps:[{title:'On',cooker:'Smoker',cook_temp:250,text:'Fat side up.'},{title:'Rest',cooker:'Cooler',minutes:60}]});

// Nothing is shared and nobody is called before anyone connects.
assert.deepEqual((await j(MIKE,'/api/feed')).friends,[]);
assert.equal((await j(MIKE,'/api/friends/invite',{body:{name:'Dad'}})).error,'Add your name first, so your friend knows who is inviting them.');
await j(MIKE,'/api/recipes/profile',{body:{name:'Mike'}});await j(DAD,'/api/profile',{body:{name:'Dad'}});
assert.equal((await call(MIKE,'/api/friends/invite',{body:{name:'Dad'},pin:false})).status,401,'inviting needs the PIN');

// Connect: Mike makes a code, Dad pastes it. One request, and both sides are connected.
const inv=await j(MIKE,'/api/friends/invite',{body:{name:'Dad'}});assert.match(inv.code,/^sb1\.[A-Za-z0-9_-]+$/);
assert.equal((await j(MIKE,'/api/friends/accept',{body:{code:inv.code}})).error,'That is your own invite code. Send it to your friend.');
assert.match((await j(DAD,'/api/friends/accept',{body:{code:'sb1.nonsense'}})).error,/not a Smoke Book invite code/);
calls=[];
const acc=await j(DAD,'/api/friends/accept',{body:{code:inv.code}});assert.equal(acc.name,'Mike');assert.deepEqual(calls,['POST mike.example.com/bridge/v1/accept']);
let mf=await j(MIKE,'/api/feed'),df=await j(DAD,'/api/feed');
assert.equal(mf.friends[0].status,'connected');assert.equal(mf.friends[0].name,'Dad');assert.equal(mf.friends[0].url,'https://dad.example.com');assert.equal(mf.friends[0].badge,1);
assert.equal(df.friends[0].name,'Mike');assert.equal(df.friends[0].url,'https://mike.example.com');
assert.ok(!JSON.stringify(mf).includes('"key"')&&!JSON.stringify(df).includes('"key"'),'the shared key never reaches a page');
const key=MIKE.db.prepare('SELECT key,pair FROM friends').get();assert.ok(!JSON.stringify(mf).includes(key.key));
// A code works once.
assert.match((await j(DAD,'/api/friends/accept',{body:{code:inv.code}})).error,/already connected/);

// Only a signed request from a friend gets in. Wrong signature, old time, unknown pairing, changed body: all refused.
const sign=(k,method,path,time,body='')=>createHmac('sha256',k).update(method+'\n'+path+'\n'+time+'\n'+body).digest('hex');
const raw=(path,{pair=key.pair,time=Date.now(),sig,method='GET',body}={})=>call(MIKE,path,{pin:false,method,body,headers:{'x-sb-pair':pair,'x-sb-time':String(time),'x-sb-sign':sig??sign(key.key,method,path,time,body?JSON.stringify(body):'')}});
assert.equal((await raw('/bridge/v1/feed')).status,200);
assert.equal((await call(MIKE,'/bridge/v1/feed',{pin:false})).status,403);
assert.equal((await call(MIKE,'/bridge/v1/feed')).status,403,'the PIN is not a way in to the bridge');
assert.equal((await raw('/bridge/v1/feed',{sig:'0'.repeat(64)})).status,403);
assert.equal((await raw('/bridge/v1/feed',{time:Date.now()-6*60000})).status,403,'an old request cannot be replayed');
assert.equal((await raw('/bridge/v1/feed',{pair:'a'.repeat(24)})).status,403);
assert.equal((await raw('/bridge/v1/feed',{sig:sign(key.key,'GET','/bridge/v1/ping',Date.now())})).status,403,'a signature for one address does not open another');
{const t=Date.now();assert.equal((await raw('/bridge/v1/ping',{method:'POST',time:t,body:{text:'changed'},sig:sign(key.key,'POST','/bridge/v1/ping',t,JSON.stringify({text:'original'}))})).status,403);}
assert.equal((await raw('/bridge/v1/accept',{method:'POST',body:{name:'Mallory',url:'https://evil.example.com'}})).status,403,'a used invite cannot be accepted again');

// Sharing. A private recipe stays home. Marking one Friends sends each friend one small note, nothing more.
const secret=await j(MIKE,'/api/recipes',{body:{recipe:recipeBody('Secret rub brisket')}});
calls=[];
const shared=await j(MIKE,'/api/recipes',{body:{recipe:recipeBody('Thanksgiving brisket'),visibility:'friends'}});
assert.deepEqual(calls,['POST dad.example.com/bridge/v1/ping']);
df=await j(DAD,'/api/feed');assert.equal(df.items.length,0,'a note lights the badge; it does not fetch');assert.equal(df.friends[0].badge,1);assert.match(df.friends[0].badge_text,/Mike shared a recipe: Thanksgiving brisket/);
assert.equal((await j(DAD,'/api/feed/badge')).badge,1);assert.equal((await j(DAD,'/api/state')).friendsBadge,1);
// Opening the Friends page calls nobody.
calls=[];await j(DAD,'/api/feed');await call(DAD,'/feed');assert.deepEqual(calls,[]);
// Refresh: one request per friend.
const ref=await j(DAD,'/api/feed/refresh',{body:{}});assert.deepEqual(calls,['GET mike.example.com/bridge/v1/feed']);
assert.deepEqual(ref.feed.items.map(i=>i.title),['Thanksgiving brisket']);assert.equal(ref.feed.friends[0].badge,0);assert.equal(ref.feed.items[0].friend,'Mike');
assert.ok(!JSON.stringify(ref).includes('Secret rub'));assert.equal(ref.feed.items[0].data.id,undefined);
assert.equal((await call(DAD,'/api/feed/refresh',{body:{},pin:false})).status,401);

// Open it: the real cooking temperature travels, the dial hint is worked out for Dad's own smoker.
const open=await j(DAD,'/api/feed/item',{body:{friend:df.friends[0].id,kind:'recipe',uid:shared.uid}});
assert.equal(open.title,'Thanksgiving brisket');assert.equal(open.recipe.steps[0].cook_temp,250);assert.equal(open.friend,'Mike');assert.equal(open.dials.length,2);
assert.match((await j(DAD,'/api/feed/item',{body:{friend:df.friends[0].id,kind:'recipe',uid:secret.uid}})).error,/not shared/);
// Save to my cookbook: a copy of Dad's own, with where it came from. Saving twice does not make two.
const kept=await j(DAD,'/api/feed/save',{body:{friend:df.friends[0].id,uid:shared.uid}});
assert.equal(kept.title,'Thanksgiving brisket');assert.equal(kept.origin.name,'Mike');assert.equal(kept.visibility,'private');assert.notEqual(kept.uid,shared.uid);
assert.equal((await j(DAD,'/api/feed/save',{body:{friend:df.friends[0].id,uid:shared.uid}})).id,kept.id);
assert.equal((await j(DAD,'/api/recipes')).recipes.length,1);
// Dad's take: his edit is version 2 of his copy. Mike's recipe is untouched.
const take=await j(DAD,'/api/recipes',{body:{id:kept.id,recipe:{...kept.recipe,next_time:'Wrap earlier.'},changed:'Wrap earlier'}});assert.equal(take.version,2);assert.equal(take.origin.name,'Mike');
assert.equal((await j(MIKE,'/api/recipes/'+shared.id)).version,1);

// A cook: friends get the graph, the pieces and the notes. The public page gets no notes. A private cook is not there at all.
const t0=Date.now()-6*3600e3;
MIKE.db.prepare('INSERT INTO cooks(id,title,started_at,ended_at,rating,outcome) VALUES(1,?,?,?,5,?)').run('Sunday ribs',t0,t0+5*3600e3,'Best yet');
MIKE.db.prepare('INSERT INTO cooks(id,title,started_at,ended_at) VALUES(2,?,?,?)').run('Private test cook',t0-864e5,t0-864e5+3600e3);
MIKE.db.prepare('INSERT INTO pieces(id,cook_id,name,cut,weight_lb,target) VALUES(1,1,?,?,?,?)').run('Rack 1','ribs',3,203);
for(let i=0;i<60;i++)MIKE.db.prepare('INSERT INTO readings(ts,c1,c2) VALUES(?,?,?)').run(t0+i*5*60000,225+i%7,100+i);
MIKE.db.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').run(t0+3600e3,'Spritzed, lid open 1 min','web');
calls=[];
const cs=await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'friends'}});assert.equal(cs.visibility,'friends');assert.deepEqual(calls,['POST dad.example.com/bridge/v1/ping']);
assert.match((await j(MIKE,'/api/cooks/share',{body:{id:99,visibility:'friends'}})).error,/not found/);
const ref2=await j(DAD,'/api/feed/refresh',{body:{}});const ck=ref2.feed.items.find(i=>i.kind==='cook');
assert.equal(ck.title,'Sunday ribs');assert.ok(ck.data.spark.pit.length>=20&&ck.data.spark.pit.length<=60&&ck.data.spark.meat.length===ck.data.spark.pit.length,'the card carries a small graph');assert.equal(ck.data.pounds,3);
assert.equal((await j(MIKE,'/api/feed/item',{body:{friend:0,kind:'cook',uid:ck.uid}})).title,'Sunday ribs','your own shared cook opens from your own feed');assert.equal(ck.data.pieces[0].name,'Rack 1');assert.ok(!JSON.stringify(ref2).includes('Private test cook'));
const fid0=df.friends[0].id;
const fullCook=await j(DAD,'/api/feed/item',{body:{friend:fid0,kind:'cook',uid:ck.uid}});
assert.equal(fullCook.notes[0].text,'Spritzed, lid open 1 min');assert.ok(fullCook.rows.length>20&&fullCook.rows.length<=31);assert.equal(fullCook.pieces[0].target,203);assert.equal(fullCook.id,undefined);
assert.equal((await call(MIKE,'/api/public/cooks/'+ck.uid,{pin:false})).status,404,'a Friends cook is not public');
// The same cook in the full Past Cook view: one request to Mike's site, the whole cook comes back, and nothing private rides along.
MIKE.db.prepare('UPDATE cooks SET review=?,review_at=?,next_time=? WHERE id=1').run('Pit held steady. Wrap sooner.',t0+6*3600e3,'Wrap at 165');
MIKE.db.prepare('INSERT INTO events(ts,text) VALUES(?,?)').run(t0+1800e3,'Alarm: pit low');MIKE.db.prepare('INSERT INTO events(ts,text) VALUES(?,?)').run(t0+1900e3,'Friend removed: Somebody');
calls=[];
const rp=await j(DAD,'/api/feed/replay?friend='+fid0+'&uid='+ck.uid);
assert.deepEqual(calls,['GET mike.example.com/bridge/v1/replay/'+ck.uid]);
assert.equal(rp.format,2);assert.equal(rp.cook.title,'Sunday ribs');assert.equal(rp.cook.id,0);assert.equal(rp.cook.review,'Pit held steady. Wrap sooner.');assert.equal(rp.cook.next_time,'Wrap at 165');
assert.equal(rp.notes[0].text,'Spritzed, lid open 1 min');assert.ok(rp.rows.length>=60,'every reading, not the small card graph');assert.equal(rp.pieces[0].name,'Rack 1');assert.equal(rp.pieces[0].cook_id,0);
assert.deepEqual(rp.shared,{kind:'friend',name:'Mike',back:'/feed#cook-'+fid0+'-'+ck.uid,home:'/feed'});
assert.deepEqual(rp.events.map(e=>e.text),['Alarm: pit low'],'log lines about friends and the lock stay home');
assert.ok((rp.primaryId==null||/^d\d+$/.test(rp.primaryId))&&!JSON.stringify(rp).includes(MIKE.env.TW_API_KEY)&&rp.settings.pushover===undefined&&rp.settings.ntfyTopic===undefined,'no device ids, keys or phone-alert settings cross');
assert.match((await j(DAD,'/api/feed/replay?friend='+fid0+'&uid='+'9'.repeat(24))).error,/not shared any more|not found/);
assert.equal((await call(DAD,'/api/feed/replay?friend='+fid0+'&uid='+ck.uid,{pin:false})).status,200,'reading a shared cook needs no PIN while the public page is off');
assert.equal((await call(MIKE,'/bridge/v1/replay/'+ck.uid,{pin:false})).status,403,'only a friend can ask the bridge for it');
assert.equal((await call(MIKE,'/api/public/replay/'+ck.uid,{pin:false})).status,404,'a Friends cook has no public copy');
// A site answering with junk: markup and odd keys are dropped before the page sees them.
{const real=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({format:2,cook:{title:'<b>T</b>',id:55,started_at:1,ended_at:2},start:1,end:2,primaryId:'<img src=x onerror=alert(1)>',rows:[['2026-01-01T00:00:00.000Z',200,null,null,null]],samples:[],pieces:[{id:1,name:'P',cut:'ribs',probes:[{device_id:'javascript:alert(1)',channel:2}]}],'<script>':1,shared:{kind:'public',home:'https://evil.example.com'}}),{status:200});
 const bad=await j(DAD,'/api/feed/replay?friend='+fid0+'&uid='+ck.uid);globalThis.fetch=real;
 assert.equal(bad.primaryId,null);assert.equal(bad.pieces[0].probes[0].device_id,null);assert.equal(bad['<script>'],undefined);assert.equal(bad.cook.id,0);assert.equal(bad.shared.home,'/feed','where Back goes is set here, never by the other site');assert.equal(bad.cook.title,'<b>T</b>','text stays text; the page escapes it');}
await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'public'}});
const pubCook=await j(MIKE,'/api/public/cooks/'+ck.uid,{pin:false});assert.equal(pubCook.title,'Sunday ribs');assert.deepEqual(pubCook.notes,[]);assert.ok(pubCook.rows.length>20);
assert.deepEqual((await j(MIKE,'/api/public',{pin:false})).cooks.map(c=>c.title),['Sunday ribs']);
// The public copy of the full view: readings, pieces and the outcome, but no notes, no log and no AI review.
const prp=await j(MIKE,'/api/public/replay/'+ck.uid,{pin:false});
assert.equal(prp.cook.title,'Sunday ribs');assert.equal(prp.cook.outcome,'Best yet');assert.deepEqual(prp.notes,[]);assert.deepEqual(prp.events,[]);assert.equal(prp.cook.review,undefined);assert.equal(prp.cook.notes,undefined);assert.deepEqual(prp.smoker.profile,[]);
assert.ok(Object.values(prp.settings.ch).every(c=>c.low==null&&c.high==null&&c.hardHigh==null&&c.hardLow==null),'alarm limits are not public');assert.equal(prp.pieces[0].notes,'');
assert.equal(prp.shared.kind,'public');assert.equal(prp.shared.home,'/public');assert.ok(prp.rows.length>=60);assert.ok(!JSON.stringify(prp).includes('Spritzed'));
// With the public page on, a visitor can open that one cook in the full view and still nothing else.
await j(MIKE,'/api/access',{body:{public:true}});
assert.match(await (await call(MIKE,'/?cook=p-'+ck.uid,{pin:false})).text(),/SmokeReplay/,'the full view loads for a visitor');
assert.match(await (await call(MIKE,'/phone?cook=p-'+ck.uid,{pin:false})).text(),/SmokeReplay/);
assert.ok(!/SmokeReplay/.test(await (await call(MIKE,'/?cook=1',{pin:false})).text()),'a cook by its number stays locked');
assert.equal((await call(MIKE,'/api/replay/1',{pin:false})).status,401);assert.equal((await call(MIKE,'/api/state',{pin:false})).status,401);
assert.equal((await call(MIKE,'/api/feed/replay?friend=0&uid='+ck.uid,{pin:false})).status,401);
await j(MIKE,'/api/access',{body:{public:false}});
await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'private'}});
assert.equal((await call(MIKE,'/api/public/replay/'+ck.uid,{pin:false})).status,404,'made private, the public copy is gone at once');
// The owner can switch notes and the AI review on for the public copy of one cook. Off is the default.
let pubOn=await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'public'}});assert.equal(pubOn.detail,false);assert.equal(pubOn.uid,ck.uid);
assert.deepEqual((await j(MIKE,'/api/public/replay/'+ck.uid,{pin:false})).notes,[]);
pubOn=await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'public',detail:true}});assert.equal(pubOn.detail,true);
{const d=await j(MIKE,'/api/public/replay/'+ck.uid,{pin:false});assert.equal(d.notes[0].text,'Spritzed, lid open 1 min');assert.equal(d.cook.review,'Pit held steady. Wrap sooner.');
 assert.deepEqual(d.events,[],'the log still stays home');assert.ok(Object.values(d.settings.ch).every(c=>c.low==null&&c.hardHigh==null),'and so do the alarm limits');
 assert.equal((await j(MIKE,'/api/public/cooks/'+ck.uid,{pin:false})).notes[0].text,'Spritzed, lid open 1 min');}
await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'public',detail:false}});
assert.deepEqual((await j(MIKE,'/api/public/replay/'+ck.uid,{pin:false})).notes,[],'switched off, the notes are gone at once');assert.deepEqual((await j(MIKE,'/api/public/cooks/'+ck.uid,{pin:false})).notes,[]);
await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'private'}});
// A private link with a PIN: one cook (or recipe), for someone with no Smoke Book. Making one needs the owner's PIN.
assert.equal((await call(MIKE,'/api/share/link',{body:{kind:'cook',id:1},pin:false})).status,401);
let st=await j(MIKE,'/api/share?kind=cook&id=1');assert.equal(st.visibility,'private');assert.equal(st.link,null);assert.equal(st.uid,null);
st=await j(MIKE,'/api/share/link',{body:{kind:'cook',id:1}});assert.match(st.link.token,/^[0-9a-f]{24}$/);assert.match(st.link.pin,/^\d{6}$/);
assert.equal((await j(MIKE,'/api/share/link',{body:{kind:'cook',id:1}})).link.token,st.link.token,'one link per cook');
const openLink=(body)=>call(MIKE,'/api/public/share',{body,pin:false});
await j(MIKE,'/api/access',{body:{public:true}});
{const r=await openLink({token:st.link.token,pin:st.link.pin}),d=await r.json();assert.equal(r.status,200);assert.equal(d.kind,'cook');assert.equal(d.title,'Sunday ribs');assert.equal(d.by,'Mike');assert.equal(d.notes[0].text,'Spritzed, lid open 1 min');assert.equal(d.id,undefined);}
{const d=await (await openLink({token:st.link.token,pin:st.link.pin,view:'replay'})).json();assert.equal(d.cook.id,0);assert.ok(d.rows.length>=60);assert.equal(d.notes.length,1);assert.equal(d.shared.back,'/public#s-'+st.link.token);assert.ok(!JSON.stringify(d).includes(MIKE.env.TW_API_KEY));}
assert.match(await (await call(MIKE,'/?cook=s-'+st.link.token,{pin:false})).text(),/SmokeReplay/,'the full view page loads for a link holder');
assert.equal((await openLink({token:'9'.repeat(24),pin:st.link.pin})).status,404);
{const wrong=st.link.pin==='000000'?'111111':'000000';
 for(let i=1;i<5;i++){const r=await openLink({token:st.link.token,pin:wrong});assert.equal(r.status,401);assert.equal((await r.json()).tries_left,5-i);}
 assert.equal((await openLink({token:st.link.token,pin:wrong})).status,429,'five wrong PINs start a wait');
 assert.equal((await openLink({token:st.link.token,pin:st.link.pin})).status,429,'and the right PIN waits too');
 MIKE.db.prepare('UPDATE share_links SET locked_until=?').run(Date.now()-1);
 assert.equal((await openLink({token:st.link.token,pin:st.link.pin})).status,200);}
assert.equal((await j(MIKE,'/api/share?kind=cook&id=1')).link.opens,3);
// The link opens that one cook only, and stops the moment it is turned off.
assert.equal((await call(MIKE,'/api/replay/1',{pin:false})).status,401);assert.equal((await call(MIKE,'/api/public/cooks/'+ck.uid,{pin:false})).status,404);
st=await j(MIKE,'/api/share/link/remove',{body:{kind:'cook',id:1}});assert.equal(st.link,null);
assert.equal((await openLink({token:'0'.repeat(24),pin:'000000'})).status,404);
// A recipe goes the same way.
{const rl=await j(MIKE,'/api/share/link',{body:{kind:'recipe',id:secret.id}});const d=await (await openLink({token:rl.link.token,pin:rl.link.pin})).json();assert.equal(d.kind,'recipe');assert.equal(d.title,'Secret rub brisket');assert.equal(d.id,undefined);assert.equal(d.recipe.dials,undefined);
 await j(MIKE,'/api/share/link/remove',{body:{kind:'recipe',id:secret.id}});assert.equal((await openLink({token:rl.link.token,pin:rl.link.pin})).status,404);}
assert.match((await j(MIKE,'/api/share/link',{body:{kind:'cook',id:999}})).error,/not found/);
await j(MIKE,'/api/access',{body:{public:false}});
assert.equal((await call(MIKE,'/api/public/cooks/'+ck.uid,{pin:false})).status,404);
assert.match((await j(DAD,'/api/feed/item',{body:{friend:fid0,kind:'cook',uid:ck.uid}})).error,/not shared any more/);
assert.ok(!(await j(DAD,'/api/feed/refresh',{body:{}})).feed.items.some(i=>i.kind==='cook'),'unshared things leave the feed on the next Refresh');

// Ideas for Smoke Book: shared as words only. Nothing is applied anywhere.
await j(DAD,'/api/ideas',{body:{text:'Show the pellet level on the phone'}});
assert.ok(!(await j(MIKE,'/api/feed/refresh',{body:{}})).feed.items.some(i=>i.friend_id),'a private idea stays home');
const idea=(await j(DAD,'/api/feed')).ideas[0];
await j(DAD,'/api/ideas',{body:{id:idea.id,text:idea.text,visibility:'friends'}});
mf=(await j(MIKE,'/api/feed/refresh',{body:{}})).feed;assert.deepEqual(mf.items.filter(i=>i.friend_id).map(i=>[i.kind,i.friend,i.data.text]),[['idea','Dad','Show the pellet level on the phone']]);
assert.match((await j(DAD,'/api/ideas',{body:{text:'x',visibility:'public'}})).error,/only you, or for friends/);

// ---------- profiles, smoke rings, comments and replies ----------
const settle=async()=>{for(const s of Object.values(SITES)){while(s.jobs.length)await s.jobs.pop();}};
// A third site: Sam is Mike's friend, but not Dad's.
const inv3=await j(MIKE,'/api/friends/invite',{body:{name:'Brother'}});
assert.equal((await j(BRO,'/api/profile',{body:{name:'Sam'}})).name,'Sam');
await j(BRO,'/api/friends/accept',{body:{code:inv3.code}});
// Mike fills in his profile and adds a photo. The photo is a small picture anyone with its address can load; nothing else is.
const prof=await j(MIKE,'/api/profile',{body:{name:'Mike',bio:'  Low  and slow. ',place:'Kansas City',cooker:'Traeger Tailgater'}});
assert.equal(prof.bio,'Low and slow.');assert.equal(prof.stats.cooks,2);assert.equal(prof.stats.pounds,3);assert.equal(prof.stats.hours,6);assert.equal(prof.stats.longest_hours,5);assert.equal(prof.stats.top_cut,'ribs');assert.equal(prof.stats.recipes,2);
assert.match((await j(MIKE,'/api/profile',{body:{name:' '}})).error,/Type your name/);
assert.equal((await call(MIKE,'/api/profile',{body:{bio:'x'},pin:false})).status,401);
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
assert.match((await j(MIKE,'/api/profile/photo',{body:{data:'data:text/html;base64,PGI+'}})).error,/JPEG, PNG or WebP/);
const withPhoto=await j(MIKE,'/api/profile/photo',{body:{data:PNG}});assert.match(withPhoto.photo,/^https:\/\/mike\.example\.com\/profile-photo\/[0-9a-f]{24}\?v=\d+$/);
{const r=await call(MIKE,new URL(withPhoto.photo).pathname,{pin:false});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.equal((await r.arrayBuffer()).byteLength,70);}
assert.equal((await call(MIKE,'/profile-photo/'+'a'.repeat(24),{pin:false})).status,404);
// Refresh brings the profile along: name, words, photo address and the numbers. Still one request.
calls=[];
let dfeed=(await j(DAD,'/api/feed/refresh',{body:{}})).feed;assert.deepEqual(calls,['GET mike.example.com/bridge/v1/feed']);
const mikeAtDad=dfeed.friends[0];assert.equal(mikeAtDad.photo,withPhoto.photo);assert.equal(mikeAtDad.bio,'Low and slow.');assert.equal(mikeAtDad.place,'Kansas City');assert.equal(mikeAtDad.stats.cooks,2);assert.equal(mikeAtDad.stats.pounds,3);
assert.equal(dfeed.items.find(i=>i.uid===shared.uid).photo,withPhoto.photo,'posts carry the face');
assert.equal(dfeed.me.name,'Dad');assert.equal(dfeed.me.stats.cooks,0);assert.equal(dfeed.like,'smoke ring');
// Dad's own shared idea sits in his own feed as his post.
assert.deepEqual(dfeed.items.filter(i=>!i.friend_id).map(i=>i.kind),['idea']);

// A smoke ring: one request, and it lives on Mike's site.
const fid=dfeed.friends[0].id,post={friend:fid,kind:'recipe',uid:shared.uid};
calls=[];
let th=await j(DAD,'/api/feed/like',{body:{...post,on:true}});
assert.deepEqual(calls,['POST mike.example.com/bridge/v1/like']);assert.equal(th.liked,true);assert.deepEqual(th.likes.map(l=>[l.name,l.mine]),[['Dad',true]]);
await j(DAD,'/api/feed/like',{body:{...post,on:true}});
assert.equal((await j(DAD,'/api/feed')).items.find(i=>i.uid===shared.uid).liked,true,'remembered without asking again');
assert.equal((await j(MIKE,'/api/state')).friendsBadge>=1,true);
mf=await j(MIKE,'/api/feed');assert.equal(mf.new_activity,1);
let own=mf.items.find(i=>i.uid===shared.uid);assert.equal(own.friend_id,0);assert.equal(own.own_recipe_id,shared.id);assert.deepEqual(own.likes.map(l=>[l.name,l.mine]),[['Dad',false]]);
assert.equal((await j(MIKE,'/api/feed')).new_activity,0,'seen once it has been shown');
assert.match((await j(MIKE,'/api/feed/like',{body:{friend:0,kind:'recipe',uid:shared.uid,on:true}})).error,/That one is yours/);
assert.equal((await call(DAD,'/api/feed/like',{body:{...post,on:true},pin:false})).status,401);

// Comments. Dad writes one; Sam writes one. Sam and Dad are not connected, but both see the whole thread on Mike's post.
calls=[];
th=await j(DAD,'/api/feed/comment',{body:{...post,text:'  Bringing   rolls. '}});await settle();
assert.deepEqual(calls,['POST mike.example.com/bridge/v1/comment'],'nobody else is in the thread yet, so nobody is pinged');
assert.deepEqual(th.comments.map(c=>[c.name,c.text,c.mine,c.owner,c.parent]),[['Dad','Bringing rolls.',true,false,null]]);
const dadC=th.comments[0].uid;
assert.match((await j(DAD,'/api/feed/comment',{body:{...post,text:'   '}})).error,/Type a comment/);
const sfeed=(await j(BRO,'/api/feed/refresh',{body:{}})).feed,sfid=sfeed.friends[0].id,spost={friend:sfid,kind:'recipe',uid:shared.uid};
assert.deepEqual(sfeed.items.find(i=>i.uid===shared.uid).comments.map(c=>[c.name,c.mine]),[['Dad',false]]);
calls=[];
th=await j(BRO,'/api/feed/comment',{body:{...spost,text:'Save me a plate'}});await settle();
assert.deepEqual(calls,['POST mike.example.com/bridge/v1/comment','POST dad.example.com/bridge/v1/ping'],'Dad is in the thread, so he gets one small ping from Mike\'s site');
assert.deepEqual(th.comments.map(c=>c.name),['Dad','Sam']);
assert.match((await j(DAD,'/api/feed')).friends[0].badge_text,/Mike has a new comment on "Thanksgiving brisket"/);
// Mike answers Dad on his own post. Dad and Sam are both in the thread, so each gets one ping.
calls=[];
th=await j(MIKE,'/api/feed/comment',{body:{friend:0,kind:'recipe',uid:shared.uid,text:'Bring two bags',parent:dadC}});await settle();
assert.deepEqual(calls.sort(),['POST bro.example.com/bridge/v1/ping','POST dad.example.com/bridge/v1/ping']);
const mikeC=th.comments.find(c=>c.text==='Bring two bags');assert.equal(mikeC.parent,dadC);assert.equal(mikeC.owner,true);assert.equal(mikeC.mine,true);assert.match(mikeC.photo,/profile-photo/);
// A reply to a reply joins the same top comment: threads stay one level deep.
th=await j(DAD,'/api/feed/comment',{body:{...post,text:'Done',parent:mikeC.uid}});await settle();
assert.equal(th.comments.find(c=>c.text==='Done').parent,dadC);
assert.match((await j(DAD,'/api/feed/comment',{body:{...post,text:'x',parent:'f'.repeat(24)}})).error,/That comment is gone/);
// Refresh brings the whole thread, with who said what and whose face.
dfeed=(await j(DAD,'/api/feed/refresh',{body:{}})).feed;
const seen=dfeed.items.find(i=>i.uid===shared.uid);
assert.deepEqual(seen.comments.map(c=>[c.name,c.text,c.mine,c.owner]),[['Dad','Bringing rolls.',true,false],['Sam','Save me a plate',false,false],['Mike','Bring two bags',false,true],['Dad','Done',true,false]]);
assert.equal(seen.comments[2].photo,withPhoto.photo);assert.equal(seen.data.comments,undefined,'the thread is not doubled inside the post');
assert.ok(!JSON.stringify(dfeed).includes('bro.example.com'),'a friend of a friend is a name, never an address');
// Deleting: only your own on a friend's post; the owner can remove any. Replies go with their comment.
assert.match((await j(BRO,'/api/feed/comment/delete',{body:{...spost,comment:dadC}})).error,/not yours to remove/);
th=await j(MIKE,'/api/feed/comment/delete',{body:{friend:0,kind:'recipe',uid:shared.uid,comment:th.comments.find(c=>c.name==='Sam').uid}});
assert.deepEqual(th.comments.map(c=>c.text),['Bringing rolls.','Bring two bags','Done']);
th=await j(DAD,'/api/feed/comment/delete',{body:{...post,comment:dadC}});assert.deepEqual(th.comments,[]);
// Taking the smoke ring back.
th=await j(DAD,'/api/feed/like',{body:{...post,on:false}});assert.equal(th.liked,false);assert.deepEqual(th.likes,[]);
// Nothing can be said on a thing that is not shared, and a made-up kind is refused.
assert.equal((await raw('/bridge/v1/like',{method:'POST',body:{kind:'recipe',uid:secret.uid,on:true}})).status,404);
assert.equal((await raw('/bridge/v1/comment',{method:'POST',body:{kind:'settings',uid:shared.uid,text:'x'}})).status,404);
// Ideas are posts too: Mike can talk on Dad's idea.
const ideaPost=(await j(MIKE,'/api/feed/refresh',{body:{}})).feed.items.find(i=>i.kind==='idea');
th=await j(MIKE,'/api/feed/comment',{body:{friend:ideaPost.friend_id,kind:'idea',uid:ideaPost.uid,text:'Yes please'}});assert.deepEqual(th.comments.map(c=>[c.name,c.mine]),[['Mike',true]]);
assert.deepEqual((await j(DAD,'/api/feed')).items.find(i=>i.kind==='idea').comments.map(c=>c.text),['Yes please']);
// A photo address from another site is only kept when it is a plain profile photo address.
{const row=DAD.db.prepare('SELECT data FROM feed_items WHERE kind=?').get('recipe');assert.ok(row);
 const real=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({format:1,name:'Mike',profile:{name:'Mike',photo:{uid:'javascript:alert(1)',v:1}},items:[{kind:'recipe',uid:shared.uid,title:'T',at:1,data:{},likes:[{name:'X',photo:'https://evil.example.com/x.png'}],comments:[{uid:'c'.repeat(24),name:'Y',photo:'javascript:alert(1)',text:'hi',at:1},{uid:'nope',text:'dropped'}]}]}),{status:200});
 const bad=(await j(DAD,'/api/feed/refresh',{body:{}})).feed;globalThis.fetch=real;
 assert.equal(bad.friends[0].photo,null);const it=bad.items.find(i=>i.uid===shared.uid);assert.equal(it.likes[0].photo,null);assert.equal(it.comments.length,1);assert.equal(it.comments[0].photo,null);
 await j(DAD,'/api/feed/refresh',{body:{}});}
// The public page shows the profile, with the numbers only while Mike allows it. It never names friends.
let pub=await j(MIKE,'/api/public',{pin:false});assert.equal(pub.profile.bio,'Low and slow.');assert.equal(pub.profile.stats.cooks,2);assert.equal(pub.profile.photo,withPhoto.photo);assert.ok(!JSON.stringify(pub).includes('Dad'));
await j(MIKE,'/api/profile',{body:{public_stats:false}});pub=await j(MIKE,'/api/public',{pin:false});assert.equal(pub.profile.stats,null);assert.equal(pub.name,'Mike');
// The little guys: a picked one travels with the profile and with every comment. Anything else is treated as none picked.
assert.equal((await j(MIKE,'/api/profile',{body:{avatar:2}})).avatar,2);assert.equal((await j(MIKE,'/api/profile',{body:{avatar:9}})).avatar,0);await j(MIKE,'/api/profile',{body:{avatar:3}});
await j(DAD,'/api/profile',{body:{avatar:1}});
dfeed=(await j(DAD,'/api/feed/refresh',{body:{}})).feed;assert.equal(dfeed.friends[0].avatar,3);assert.equal(dfeed.items.find(i=>i.uid===shared.uid).avatar,3);assert.equal(dfeed.me.avatar,1);
th=await j(DAD,'/api/feed/comment',{body:{...post,text:'Nice hat'}});assert.equal(th.comments.at(-1).avatar,1);
assert.equal((await j(MIKE,'/api/feed')).items.find(i=>i.uid===shared.uid).comments.at(-1).avatar,1);
await j(DAD,'/api/feed/comment/delete',{body:{...post,comment:th.comments.at(-1).uid}});
assert.equal((await j(MIKE,'/api/public',{pin:false})).profile.avatar,3);
// A cook that ends posts to friends on its own, with one ping. Switched off, it stays private. A choice already made is kept.
MIKE.db.prepare('INSERT INTO cooks(id,title,started_at) VALUES(7,?,?)').run('Auto shared chicken',Date.now()-3600e3);
calls=[];await j(MIKE,'/api/cook/end',{body:{id:7,rating:4}});await settle();
assert.deepEqual(calls.sort(),['POST bro.example.com/bridge/v1/ping','POST dad.example.com/bridge/v1/ping']);
assert.equal((await j(MIKE,'/api/feed')).cooks.find(c=>c.id===7).visibility,'friends');
calls=[];await j(MIKE,'/api/cook/end',{body:{id:7,rating:5}});await settle();assert.deepEqual(calls,[],'ending it twice does not post twice');
await j(MIKE,'/api/cooks/share',{body:{id:7,visibility:'private'}});
assert.equal((await j(MIKE,'/api/profile',{body:{share_cooks:'private'}})).share_cooks,'private');
MIKE.db.prepare('INSERT INTO cooks(id,title,started_at) VALUES(8,?,?)').run('Quiet test cook',Date.now()-3600e3);
calls=[];await j(MIKE,'/api/cook/end',{body:{id:8}});await settle();assert.deepEqual(calls,[]);assert.equal((await j(MIKE,'/api/feed')).cooks.find(c=>c.id===8).visibility,null);
// Removing the photo.
assert.equal((await j(MIKE,'/api/profile/photo',{body:{remove:true}})).photo,null);assert.equal((await call(MIKE,new URL(withPhoto.photo).pathname,{pin:false})).status,404);
await j(MIKE,'/api/feed/comment',{body:{friend:0,kind:'recipe',uid:shared.uid,text:'Thursday at 3'}});await j(DAD,'/api/feed/comment',{body:{...post,text:'See you then'}});await settle();

// With Mike's public page on and the lock up, the bridge still works for friends and stays shut for everyone else.
await j(MIKE,'/api/access',{body:{public:true}});
assert.equal((await call(MIKE,'/feed',{pin:false})).status,302);assert.equal((await call(MIKE,'/api/feed',{pin:false})).status,401);
assert.equal((await call(MIKE,'/bridge/v1/feed',{pin:false})).status,403);
assert.equal((await j(DAD,'/api/feed/refresh',{body:{}})).friends[0].ok,true);

// A friend's site that is down: Refresh says so plainly and keeps what it had.
const realFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('down')};
const down=await j(DAD,'/api/feed/refresh',{body:{}});assert.equal(down.friends[0].ok,false);assert.match(down.friends[0].error,/Could not reach Mike/);assert.equal(down.feed.items.filter(i=>i.friend_id).length,1);
globalThis.fetch=realFetch;

// Remove a friend: their site can no longer read anything, and is told so in plain words.
const dadRow=(await j(MIKE,'/api/feed')).friends[0];
await j(MIKE,'/api/friends/remove',{body:{id:dadRow.id}});
assert.deepEqual((await j(MIKE,'/api/feed')).items.find(i=>i.uid===shared.uid).comments.map(c=>c.text),['Thursday at 3'],'what a removed friend said goes with them');
const gone=await j(DAD,'/api/feed/refresh',{body:{}});assert.equal(gone.friends[0].ok,false);assert.match(gone.friends[0].error,/no longer has you as a friend/);
assert.equal((await raw('/bridge/v1/feed')).status,403);

// Invite codes can only point at ordinary https sites, and an old invite stops working.
const code=o=>'sb1.'+Buffer.from(JSON.stringify(o)).toString('base64url');
for(const u of ['http://dad.example.com','https://192.168.1.10','https://localhost','https://dad.example.com:8443','https://user@dad.example.com','ftp://dad.example.com'])
  assert.match((await j(DAD,'/api/friends/accept',{body:{code:code({u,n:'X',p:'a'.repeat(24),k:'b'.repeat(64)})}})).error,/https address|site address/,u);
const inv2=await j(MIKE,'/api/friends/invite',{body:{name:'Brother'}});
MIKE.db.prepare("UPDATE friends SET created_at=? WHERE status='pending'").run(Date.now()-8*864e5);
await j(DAD,'/api/friends/remove',{body:{id:(await j(DAD,'/api/feed')).friends[0].id}});
assert.match((await j(DAD,'/api/friends/accept',{body:{code:inv2.code}})).error,/more than 7 days old/);
assert.equal((await j(DAD,'/api/feed')).friends.length,0,'a failed connect leaves nothing behind');
console.log('bridge ok');
