const activeCook = env => env.DB.prepare('SELECT * FROM cooks WHERE ended_at IS NULL').first();
async function startCook(env,title,eat,automatic=false,startedAt=null) {
  let now=Date.now();
  if (eat != null && !Number.isFinite(eat)) throw Error('Choose a valid eating time.');
  // A cook can be started late and backdated (up to 3 days) so its earlier readings belong to it.
  if (startedAt != null) {
    if (!Number.isFinite(startedAt) || startedAt > now || now - startedAt > 3 * 864e5) throw Error('Choose a start time in the last 3 days.');
    now = startedAt;
  }
  const r=await env.DB.prepare('INSERT OR IGNORE INTO cooks(title,started_at,eat_at) VALUES(?,?,?)')
    .bind(String(title || 'Untitled cook').slice(0,120),now,eat ?? null).run();
  if (r.meta.changes) await logEvent(env,automatic?'Cook started automatically at '+tstr(now):'Cook started at '+tstr(now),now);
  // The cook belongs to the smoker picked in Settings, so it teaches that one when it ends.
  if (r.meta.changes) try { await env.DB.prepare('UPDATE cooks SET smoker_id=? WHERE ended_at IS NULL').bind(activeSmoker(await smokerBook(env)).id).run(); } catch {}
  return activeCook(env);
}
async function endCook(env,id,rating,outcome) {
  if (rating!=null && (!Number.isInteger(rating)||rating<1||rating>5)) throw Error('Choose a rating from 1 to 5.');
  const changed=await env.DB.prepare('UPDATE cooks SET ended_at=?,rating=?,outcome=? WHERE id=? AND ended_at IS NULL')
    .bind(Date.now(),rating??null,String(outcome||'').slice(0,2000),id).run();
  if(!changed.meta.changes)return env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  await kvSet(env,'pitCycle',{blocked:true});
  await kvSet(env,'endPrompt',false);
  const ended=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  try { await learnFromCook(env,ended); } catch (e) { console.log('Smoker profile was not updated',e); }
  // Pounds and cost for this cook, and the pellet burn model learns from it (pellets.js).
  try { await pelletEndCook(env,ended); } catch (e) { console.log('Pellet record was not saved',e); }
  // Thermometers added to this cook are kept on it; the live list starts empty for the next one (pieces.js).
  try { await closeAddedDevices(env,ended); } catch (e) { console.log('Added thermometers were not closed',e); }
  // The Signals cross-check result for this cook, if pairs were set (crosscheck.js).
  try { await crossCheckEndCook(env,ended); } catch (e) { console.log('Cross-check was not saved',e); }
  return saveSummary(env,id);
}
// Start a new cook from a saved one: same name and the same pieces (cut, target, weight, wrap plan, rub). Probes are left off
// on purpose, because they will not be in the same meat this time.
async function cookAgain(env,id) {
  const old=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  if (!old) throw Error('That cook was not found.');
  if (await activeCook(env)) throw Error('Finish the cook that is running first.');
  const cook=await startCook(env,old.title,null);
  // The same extra thermometers as last time (Signals, for example), when they are reporting.
  try { const ids=JSON.parse(old.extra_devices||'[]'); if (ids.length) await setAddedDevices(env,cook,ids); } catch {}
  const pieces=(await getPieces(env,id)).map(p=>({name:p.name,cut:p.cut,weight_lb:p.weight_lb,thickness_in:p.thickness_in,target:p.target,probe_tender_start:p.probe_tender_start,
    wrap_plan:p.wrap_plan,planned_rest:p.planned_rest,rub:p.rub??'',spritz:p.spritz??'',injection:p.injection??'',probes:[]}));
  if (pieces.length) await savePieces(env,cook,pieces);
  return {ok:true,cook,pieces:pieces.length};
}
// Remove a finished cook from history. Readings and notes are a plain timeline and stay; only the cook, its pieces and its questions go.
async function deleteCook(env,id) {
  const cook=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  if (!cook) throw Error('That cook was not found.');
  if (cook.ended_at==null) throw Error('That cook is still running. Finish it first.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM piece_probes WHERE piece_id IN (SELECT id FROM pieces WHERE cook_id=?)').bind(id),
    env.DB.prepare('DELETE FROM pieces WHERE cook_id=?').bind(id),
    env.DB.prepare('DELETE FROM questions WHERE cook_id=?').bind(id),
    env.DB.prepare('DELETE FROM cooks WHERE id=?').bind(id),
  ]);
  await logEvent(env,'Saved cook deleted: '+cook.title);
  return {ok:true};
}
function pitCycle(old,reading,active,now) {
  const s={...old}, ts=reading?.ts, value=reading?.value;
  if (!ts || value==null || now-ts>120000) return {blocked:s.blocked};
  if (ts===s.ts) return s;
  if (!s.ts || ts-s.ts>120000) {delete s.hot;delete s.cold;}
  s.ts=ts;
  if (value<=150) {s.blocked=false;delete s.hot;} else s.hot??=ts;
  if (active && value<120) s.cold??=ts; else delete s.cold;
  return s;
}
async function checkCook(env,pit) {
  const active=await activeCook(env);
  const s=pitCycle(await kvGet(env,'pitCycle',{}),pit,active,Date.now());
  if (!active && !s.blocked && s.ts-s.hot>=600000) await startCook(env,'Untitled cook',null,true);
  await kvSet(env,'pitCycle',s);
  await kvSet(env,'endPrompt',!!active && s.ts-s.cold>=1800000);
}
function archiveMinutes(value, fallback) {
  if (value == null) return fallback;
  const minutes=Number(value);
  if (!Number.isSafeInteger(minutes) || minutes>Number.MAX_SAFE_INTEGER/60000) throw Error('every_minutes must be a whole number of minutes.');
  return Math.max(1,minutes);
}

async function cookArchive(env,id,minutes=1) {
  const cook=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  if (!cook) return null;
  const limit=3000;
  let remaining=limit-1, capped=false; // The cook record also counts.
  const range=[cook.started_at,cook.ended_at??Date.now()];
  async function take(sql,args) {
    const {results}=await env.DB.prepare(sql+' LIMIT ?').bind(...args,remaining+1).all();
    if (results.length>remaining) capped=true;
    const rows=results.slice(0,remaining);
    remaining-=rows.length;
    return rows;
  }

  const pieces=await take('SELECT * FROM pieces WHERE cook_id=? ORDER BY id',[id]);
  const probes=await take('SELECT pp.* FROM piece_probes pp JOIN pieces p ON p.id=pp.piece_id WHERE p.cook_id=? ORDER BY p.id,pp.device_id,pp.channel',[id]);
  for (const piece of pieces) piece.probes=probes.filter(p=>p.piece_id===piece.id);
  const stalls=await take('SELECT s.* FROM piece_stalls s JOIN pieces p ON p.id=s.piece_id WHERE p.cook_id=? ORDER BY s.started_at,s.piece_id',[id]);
  const notes=await take('SELECT * FROM notes WHERE ts BETWEEN ? AND ? ORDER BY ts,id',range);
  const events=await take('SELECT * FROM events WHERE ts BETWEEN ? AND ? ORDER BY ts,id',range);
  const setpoints=await take('SELECT * FROM setpoints WHERE ts BETWEEN ? AND ? ORDER BY ts,id',range);

  // Select the first point in each cook-relative interval, independently for
  // every probe. Merge the two timelines before applying the shared row cap.
  const interval=minutes*60000;
  const points=await take(`
    WITH reading_buckets AS (
      SELECT MIN(ts) AS ts FROM readings WHERE ts BETWEEN ? AND ?
      GROUP BY CAST((ts-?)/? AS INTEGER)
    ), sample_buckets AS (
      SELECT device_id,channel,MIN(ts) AS ts FROM samples WHERE ts BETWEEN ? AND ?
      GROUP BY device_id,channel,CAST((ts-?)/? AS INTEGER)
    )
    SELECT r.ts AS ts,0 AS kind,NULL AS device_id,NULL AS channel,NULL AS value,r.c1,r.c2,r.c3,r.c4,r.alarms
    FROM reading_buckets b JOIN readings r USING(ts)
    UNION ALL
    SELECT s.ts,1,s.device_id,s.channel,s.value,NULL,NULL,NULL,NULL,NULL
    FROM sample_buckets b JOIN samples s USING(device_id,channel,ts)
    ORDER BY ts,kind,device_id,channel`,[...range,range[0],interval,...range,range[0],interval]);
  const rows=[],samples=[];
  for (const {kind,ts,device_id,channel,value,c1,c2,c3,c4,alarms} of points) {
    if (kind===0) rows.push({ts,c1,c2,c3,c4,alarms});
    else samples.push({device_id,channel,ts,value});
  }
  let smoker=null; try { const st=await cookSetpointStats(env,cook); smoker=st?{...st,lines:st.by_setting.map(setpointLine)}:null; } catch(e) {}
  return {cook,pieces,stalls,notes,events,setpoints,smoker,rows,samples,every_minutes:minutes,
    row_count:limit-remaining,row_limit:limit,capped,
    ...(capped?{message:'Cook history capped at 3,000 rows. Increase every_minutes for a wider view.'}:{})};
}

// ---------- replay: one past cook, in the same shape the live dashboard reads ----------
// Read once when a past cook is opened. The page then replays it on its own, with no further reads.
const REPLAY_MAX = 4000; // readings sent for one cook; longer cooks are thinned evenly
async function replayData(env,id){
  const cook=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  if(!cook)return null;
  const start=cook.started_at, end=cook.ended_at??Date.now(), every=Math.max(1,Math.ceil((end-start)/REPLAY_MAX));
  const rows=(await env.DB.prepare('SELECT r.* FROM readings r JOIN (SELECT MIN(ts) ts FROM readings WHERE ts BETWEEN ? AND ? GROUP BY CAST((ts-?)/? AS INTEGER)) b USING(ts) ORDER BY r.ts').bind(start,end,start,every).all()).results;
  const samples=(await env.DB.prepare('SELECT s.device_id,s.channel,s.ts,s.value FROM samples s JOIN (SELECT device_id,channel,MIN(ts) ts FROM samples WHERE ts BETWEEN ? AND ? AND value IS NOT NULL GROUP BY device_id,channel,CAST((ts-?)/? AS INTEGER)) b USING(device_id,channel,ts) ORDER BY s.ts').bind(start,end,start,Math.max(every,60000)).all()).results;
  const pieces=(await env.DB.prepare('SELECT * FROM pieces WHERE cook_id=? ORDER BY id').bind(id).all()).results;
  const probes=(await env.DB.prepare('SELECT pp.* FROM piece_probes pp JOIN pieces p ON p.id=pp.piece_id WHERE p.cook_id=?').bind(id).all()).results;
  for(const p of pieces){p.probes=probes.filter(x=>x.piece_id===p.id);try{p.past_probes=JSON.parse(p.past_probes||'[]');}catch{p.past_probes=[];}}
  const notes=(await env.DB.prepare('SELECT id,ts,text,source FROM notes WHERE ts BETWEEN ? AND ? ORDER BY ts,id').bind(start-60000,end).all()).results;
  const events=(await env.DB.prepare('SELECT id,ts,text FROM events WHERE ts BETWEEN ? AND ? ORDER BY ts,id').bind(start,end).all()).results;
  const setpoints=await listSetpoints(env,start,end);
  const S=await getSettings(env); S.health=healthLimits(S);
  const devices=(await kvGet(env,'deviceHealth',{devices:[]})).devices, labels=await deviceLabels(env);
  const primaryId=(await primaryDevice(env,devices))?.id;
  let stats=null; try{stats=await cookSetpointStats(env,cook);}catch(e){}
  return {cook,start,end,settings:S,primaryId,pit:await pitProbe(env,devices),primaryLabel:labels[primaryId]||'Smoker',
    devices:devices.map(d=>({id:d.id,name:d.name,signals:d.signals,label:labels[d.id]||d.name})),
    rows:rows.map(r=>[new Date(r.ts).toISOString(),r.c1,r.c2,r.c3,r.c4,r.alarms||'']),samples:samples.map(s=>[s.device_id,s.channel,s.ts,Math.round(s.value*10)/10]),
    pieces,notes:notes.map(n=>({id:n.id,t:n.ts,text:n.text,source:n.source})),events:events.map(e=>({id:e.id,t:e.ts,text:e.text})),
    setpoints:setpoints.map(p=>({id:p.id,t:Math.max(p.ts,start),temp:p.temp,source:p.source})),setpointStats:stats,
    smoker:smokerView(await smokerBook(env)),cutProfiles:await cutProfiles(env),pinRequired:!!env.ADMIN_PIN};
}
// What the cook says afterwards: how it turned out, and the one thing to change next time.
async function saveAfterCook(env,body){
  const id=Number(body.id), cook=await env.DB.prepare('SELECT id FROM cooks WHERE id=?').bind(id).first();
  if(!cook)throw Error('That cook was not found.');
  const rating=body.rating==null||body.rating===''?null:Number(body.rating);
  if(rating!=null&&!(Number.isInteger(rating)&&rating>=1&&rating<=5))throw Error('Rating is 1 to 5.');
  const txt=(v,n)=>{const t=String(v??'').trim().slice(0,n);return t||null;};
  await env.DB.prepare('UPDATE cooks SET rating=?,outcome=?,next_time=? WHERE id=?').bind(rating,txt(body.outcome,2000),txt(body.next_time,300),id).run();
  return {ok:true};
}
// Claude's review of a cook, written through the connector and kept with the cook.
async function saveCookReview(env,id,text){
  const cook=await env.DB.prepare('SELECT id FROM cooks WHERE id=?').bind(Number(id)).first();
  if(!cook)throw Error('That cook was not found.');
  const t=String(text??'').trim().slice(0,6000); if(!t)throw Error('Write the review text.');
  await env.DB.prepare('UPDATE cooks SET review=?,review_at=? WHERE id=?').bind(t,Date.now(),Number(id)).run();
  return {ok:true,cook_id:Number(id)};
}
