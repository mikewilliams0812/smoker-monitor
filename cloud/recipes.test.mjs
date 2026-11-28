// Cookbook tests: recipe cleaning, tags, dial hints, drafting from a cook, versions, Cook this, photos.
// Run on its own: node cloud/recipes.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

// ---------- unit ----------
const src=f=>fs.readFileSync(new URL('./src/'+f,import.meta.url),'utf8');
const ctx=vm.createContext({crypto,TZ:'America/Chicago',objectSchema:p=>({type:'object',properties:p}),integerArg:{},stringArg:{}});
vm.runInContext(src('pieces.js').split('\n').slice(0,2).join('\n')+'\nconst LEARN_MIN_READINGS=40,LEARNED_WINS_AT=120;'+src('smokers.js').match(/function smokerExpect[\s\S]*?\n}/)[0]+'\n'+src('recipes.js')
  +'\nthis.x={cleanRecipe,recipeCard,recipeTagRows,recipeLength,recipeProtein,dialFor,draftFromCook};',ctx);
const {cleanRecipe,recipeCard,recipeTagRows,recipeLength,recipeProtein,dialFor,draftFromCook}=ctx.x;
assert.throws(()=>cleanRecipe({}),/Give the recipe a name/);
assert.throws(()=>cleanRecipe({title:'x',steps:[{title:'a',cook_temp:5000}]}),/valid cooking temperature/);
let b=cleanRecipe({title:'  Brisket   flat ',cut:'brisket',tags:['Thanksgiving','Thanksgiving',''],steps:[{title:'On',cooker:'smoker',cook_temp:205,minutes:690},{title:'Finish',cooker:'Oven',cook_temp:250,minutes:195},{title:'',text:''}],bogus:1});
assert.equal(b.title,'Brisket flat');assert.equal(b.protein,'Beef');assert.deepEqual([...b.cookers],['Smoker','Oven']);assert.deepEqual([...b.methods],['Smoke','Roast']);
assert.deepEqual([...b.tags],['Thanksgiving']);assert.equal(b.steps.length,2);assert.equal(b.bogus,undefined);assert.equal(b.format,1);
let card=recipeCard(b);assert.equal(card.cook_min,885);assert.equal(card.length,'Overnight');assert.deepEqual([...card.cook_temps],[205,250]);
assert.deepEqual(Array.from(recipeTagRows(card),r=>r.join(':')),['method:Smoke','method:Roast','protein:Beef','cut:brisket','cooker:Smoker','cooker:Oven','length:Overnight','own:Thanksgiving']);
assert.equal(recipeLength(90),'Under 2 hours');assert.equal(recipeLength(270),'Half day');assert.equal(recipeLength(400),'All day');assert.equal(recipeLength(null),null);
assert.equal(recipeProtein('Rib roast'),'Beef');assert.equal(recipeProtein('Whole turkey'),'Poultry');assert.equal(recipeProtein('carrots'),'');
// Poultry is never pulled under 165.
assert.throws(()=>cleanRecipe({title:'Chicken',cut:'chicken',steps:[{title:'Pull',meat_temp:150}]}),/not pulled below 165/);
assert.ok(cleanRecipe({title:'Chicken',cut:'chicken',steps:[{title:'Start checking',meat_temp:150},{title:'Pull',meat_temp:165}]}));
// A roast may be pulled early.
assert.ok(cleanRecipe({title:'Prime rib',cut:'Rib roast',steps:[{title:'Pull early',cooker:'Oven',meat_temp:122}]}));
// Dial: this smoker runs 205 on 180 and 273 on 225.
const profile={180:{n:300,avg:205,lo:195,hi:215,sw:6,cooks:2},225:{n:300,avg:273,lo:250,hi:300,sw:14,cooks:2}};
assert.deepEqual({...dialFor(profile,205)},{setting:180,runs:205});assert.deepEqual({...dialFor(profile,275)},{setting:225,runs:273});
assert.equal(dialFor(profile,400),null);assert.equal(dialFor({},250),null);
// Draft: steps in time order, real temperatures, notes become tips.
const T=Date.UTC(2026,10,26,18),h=3600e3;
const d=draftFromCook({cook:{title:'Belly',started_at:T,ended_at:T+5*h},by:'Mike',
  pieces:[{name:'Belly',cut:'pork belly',weight_lb:11,target:200,probe_tender_start:190,wrap_plan:'none',planned_rest:30,rub:'Money',on_at:T+10*60e3,pulled_at:T+4.5*h,pulled_temp:200.4}],
  setpoints:[{ts:T-h,temp:225}],stats:{by_setting:[{temp:225,stats:{average:277.6}}]},
  notes:[{ts:T+3*h,text:'Swapped sides'},{ts:T+60e3,text:'Smoker set to 225'}]});
assert.deepEqual(Array.from(d.steps,s=>s.title),['Season','Get the smoker going','Belly on','Start probing Belly','Pull Belly','Rest and serve']);
assert.equal(d.steps[1].cook_temp,280);assert.equal(d.steps[4].meat_temp,200);assert.equal(d.steps[2].tip,'Swapped sides.');assert.equal(d.steps[5].minutes,30);
assert.ok(cleanRecipe(d));assert.equal(d.pieces[0].target,200);

// ---------- end to end ----------
const db=new DatabaseSync(':memory:');
const wrap=dd=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>dd.prepare(sql).get(...args)??null,all:async()=>({results:dd.prepare(sql).all(...args)}),run:async()=>{const r=dd.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){dd.exec('BEGIN');try{for(const q of list)await q.run();dd.exec('COMMIT');}catch(e){dd.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID(),ADMIN_PIN:'4821'};
globalThis.fetch=async()=>new Response(null,{status:304});
const call=async(path,body,pin='4821')=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',headers:{'x-pin':pin},body:JSON.stringify(body)}:{}),env,{});
const json=async(path,body)=>{const r=await call(path,body);const out=await r.json();assert.equal(r.status,200,JSON.stringify(out));return out;};
const tool=async(name,args={})=>{const r=await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json();return JSON.parse(r.result.content[0].text);};

assert.match(await (await call('/cookbook')).text(),/<title>Cookbook · Smoke Book<\/title>/);
assert.deepEqual((await json('/api/recipes')).recipes,[]);
assert.equal((await call('/api/recipes',{recipe:{title:'x'}},'0000')).status,401,'saving needs the PIN');
assert.equal((await call('/api/recipes',{recipe:{}})).status,400);
// A finished cook with a piece, a setting and a note.
let cook=await json('/api/cook/start',{title:'Thanksgiving belly'});
db.prepare("INSERT INTO pieces(id,cook_id,name,cut,weight_lb,target,probe_tender_start,wrap_plan,planned_rest,rub) VALUES(5,?,?,?,?,?,?,?,?,?)").run(cook.id,'Belly','pork belly',11,200,190,'none',30,'Money');
db.prepare('INSERT INTO setpoints(ts,temp,source,cook_id) VALUES(?,?,?,?)').run(cook.started_at,225,'web',cook.id);
db.prepare("INSERT INTO notes(ts,text,source) VALUES(?,?,'web')").run(Date.now(),'Swapped sides');
await json('/api/cook/end',{id:cook.id,rating:4});
let r=await json('/api/recipes/from-cook?cook='+cook.id,{});
assert.equal(r.title,'Thanksgiving belly');assert.equal(r.version,1);assert.equal(r.visibility,'private');assert.equal(r.cooks.length,1);assert.equal(r.cooks[0].rating,4);
assert.equal(r.recipe.protein,'Pork');assert.ok(r.recipe.steps.some(s=>s.title==='Pull Belly'&&s.meat_temp===200));assert.match(r.uid,/^[0-9a-f]{24}$/);
assert.equal((await json('/api/recipes/from-cook',{cook:cook.id})).id,r.id,'a cook that has a recipe returns it');
assert.equal((await json('/api/recipes/from-cook',{cook:cook.id})).existing,true);
assert.equal((await call('/api/recipes/from-cook',{cook:999})).status,400);
// Saving the same body keeps the version; a change makes version 2 with its note.
let same=await json('/api/recipes',{id:r.id,recipe:r.recipe});assert.equal(same.version,1);
const edited={...r.recipe,tags:['Thanksgiving'],next_time:'Trade sides sooner.'};
let v2=await json('/api/recipes',{id:r.id,recipe:edited,changed:'Added the swap.'});
assert.equal(v2.version,2);assert.equal(v2.versions.length,2);assert.equal(v2.versions[0].changed,'Added the swap.');
assert.equal((await json('/api/recipes/'+r.id+'?version=1')).recipe.next_time,'');
let list=(await json('/api/recipes')).recipes;assert.equal(list.length,1);assert.equal(list[0].cooks,1);assert.equal(list[0].rating,4);assert.deepEqual(list[0].tags,['Thanksgiving']);assert.equal(list[0].version,2);
assert.deepEqual(db.prepare("SELECT tag FROM recipe_tags WHERE recipe_id=? AND kind='own'").all(r.id).map(x=>x.tag),['Thanksgiving']);
// Visibility.
assert.equal((await json('/api/recipes/visibility',{id:r.id,visibility:'public'})).visibility,'public');
assert.equal((await call('/api/recipes/visibility',{id:r.id,visibility:'everyone'})).status,400);
// Dial hint comes from this site's smoker, not from the recipe.
await json('/api/smokers',{action:'offset',temp:225,offset:10});
const withDial=await json('/api/recipes/'+r.id);const si=withDial.recipe.steps.findIndex(s=>s.cooker==='Smoker'&&s.cook_temp!=null);
assert.ok(si>=0);assert.equal(withDial.dials[si]?.setting,225);assert.ok(!JSON.stringify(withDial.recipe).includes('"setting"'));
// Photo: small JPEG data URL in, picture out by uid. Oversized and wrong types are refused.
const jpeg='data:image/jpeg;base64,'+Buffer.from([0xff,0xd8,0xff,0xd9]).toString('base64');
const ph=await json('/api/recipes/photo',{id:r.id,data:jpeg});assert.ok(ph.photo);
const pic=await call('/recipe-photo/'+r.uid);assert.equal(pic.status,200);assert.equal(pic.headers.get('content-type'),'image/jpeg');assert.equal((await pic.arrayBuffer()).byteLength,4);
assert.equal((await call('/recipe-photo/nope')).status,404);
assert.equal((await call('/api/recipes/photo',{id:r.id,data:'data:text/html;base64,AAAA'})).status,400);
assert.equal((await call('/api/recipes/photo',{id:r.id,data:'data:image/jpeg;base64,'+'A'.repeat(400000)})).status,400);
assert.ok((await json('/api/recipes')).recipes[0].photo);
// Cook this: a new cook with the recipe's piece and target, linked to version 2.
const started=await json('/api/recipes/cook',{id:r.id});assert.equal(started.pieces,1);assert.equal(started.version,2);
const pieces=db.prepare('SELECT name,cut,target FROM pieces WHERE cook_id=?').all(started.cook.id);assert.deepEqual(pieces.map(p=>({...p})),[{name:'Belly',cut:'pork belly',target:200}]);
assert.equal((await call('/api/recipes/cook',{id:r.id})).status,400,'one cook at a time');
// While it cooks, the dashboard knows which recipe it came from, and the recipe page shows the cook as running.
assert.deepEqual((await json('/api/state')).cookRecipe,{id:r.id,title:(await json('/api/recipes/'+r.id)).title});assert.ok((await json('/api/recipes/'+r.id)).cooks.some(c=>!c.ended_at));
assert.equal((await json('/api/recipes/'+r.id)).cooks.length,2);
// Connector.
assert.equal((await tool('list_recipes')).recipes.length,1);
assert.equal((await tool('get_recipe',{id:r.id})).version,2);
const made=await tool('save_recipe',{recipe:{title:'Prime rib',cut:'Rib roast',meta:{doneness:'Medium rare'},steps:[{title:'Low oven',cooker:'Oven',cook_temp:225,minutes:180},{title:'Pull early',cooker:'Oven',meat_temp:122}]}});
assert.equal(made.recipe.methods[0],'Roast');assert.equal(made.card.length,'Half day');
assert.match((await tool('save_recipe',{recipe:{}})).error,/name/);
assert.equal((await json('/api/recipes')).recipes.length,2);
// Profile name and delete.
assert.equal((await json('/api/recipes/profile',{name:'  Mike '})).name,'Mike');
// Seasoning: on a recipe, on a piece of any cook, and carried from a cook into the recipe drafted from it and back onto a new cook.
const zr=await json('/api/recipes',{recipe:{title:'Seasoned ribs',cut:'ribs',seasoning:{rub:'  Money rub ',binder:'Mustard',when:'The night before',junk:'x',sauce:''},pieces:[{name:'Rack',cut:'ribs',target:203}],steps:[{title:'Smoke',cooker:'Smoker',cook_temp:250}]}});
assert.deepEqual({...zr.recipe.seasoning},{rub:'Money rub',binder:'Mustard',when:'The night before'});assert.equal(zr.card.seasoned,'Money rub');
assert.equal((await json('/api/recipes')).recipes.find(r=>r.id===zr.id).seasoned,'Money rub');
{const run=db.prepare('SELECT id FROM cooks WHERE ended_at IS NULL').get();if(run)await json('/api/cook/end',{id:run.id});}
const zc=await json('/api/recipes/cook',{id:zr.id});const zp=db.prepare('SELECT * FROM pieces WHERE cook_id=?').get(zc.cook.id);
assert.equal(zp.rub,'Money rub');assert.equal(zp.binder,'Mustard');assert.equal(zp.seasoned_when,'The night before');
const zs=await json('/api/pieces/seasoning',{id:zp.id,seasoning:{injection:'Apple juice',binder:''}});assert.deepEqual({...zs.seasoning},{rub:'Money rub',injection:'Apple juice',when:'The night before'});
assert.equal((await call('/api/pieces/seasoning',{id:999999,seasoning:{rub:'x'}})).status,400);assert.equal((await call('/api/pieces/seasoning',{id:zp.id,seasoning:{rub:'x'}},'0000')).status,401);
assert.equal((await (await call('/api/state')).json()).pieces[0].injection,'Apple juice','the phone sees it');
await json('/api/cook/end',{id:zc.cook.id});
const zd=await json('/api/recipes/from-cook',{cook:zc.cook.id,fresh:true});assert.equal(zd.recipe.seasoning.injection,'Apple juice');assert.equal(zd.recipe.seasoning.rub,'Money rub');assert.equal(zd.recipe.steps[0].title,'Season');assert.equal(zd.recipe.steps[0].text,'','the page writes step 1 from the seasoning');assert.ok(!zd.recipe.need.some(g=>g.group==='Rub'));
await json('/api/recipes/delete',{id:zd.id});await json('/api/recipes/delete',{id:zr.id});

await json('/api/recipes/delete',{id:made.id});
assert.equal((await json('/api/recipes')).recipes.length,1);assert.equal((await call('/api/recipes/'+made.id)).status,404);
assert.equal(db.prepare('SELECT COUNT(*) n FROM recipe_versions WHERE recipe_id=?').get(made.id).n,0);
console.log('recipes ok');
