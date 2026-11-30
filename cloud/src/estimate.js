// Finish estimates and stall detection per piece. Everything above the "End pure estimate" marker must stay pure
// (no env, no database): the build pastes it into the browser replay so a past moment shows the same numbers it showed live.
// A piece goes by its lowest fresh probe, because the cooler spot is the thickest part and finishes last.
const STALL_HOURS={brisket:[2,6],'pork butt':[2,5],'pork belly':[0,2],ribs:[0,1],chicken:[0,0]};
function trend(history,minutes){
  const last=history.at(-1); if(!last)return null;
  const first=history.find(p=>p.ts>=last.ts-minutes*60000);
  if(!first||last.ts-first.ts<(minutes===30?29:110)*60000)return null;
  return (last.value-first.value)*3600000/(last.ts-first.ts);
}
function stallStep(old,p,ts,value,r30){
  const s={...old};
  if(s.last===ts)return s;
  if(!s.last||ts-s.last>120000){delete s.slow;delete s.fast;}
  s.last=ts;
  if(!s.start){
    if(value>=145&&value<=180&&r30!=null&&r30<3){
      if(s.slow==null){s.slow=ts;s.firstTemp=value;}
      if(ts-s.slow>=1800000){s.start=s.slow;s.startTemp=s.firstTemp;}
    } else delete s.slow;
  }else if(!s.end){
    if(r30>6){if(s.fast==null){s.fast=ts;s.exitTemp=value;}
      if(ts-s.fast>=1200000){s.end=s.fast;s.endTemp=s.exitTemp;s.duration=s.end-s.start;}
    }else delete s.fast;
  }
  return s;
}
function finishEstimate(p,cook,s,history,now){
  const temp=p.low?.value, fast=Math.max(trend(history,30)||0,trend(history,120)||0);
  const off=p.pulled_at&&!p.probes?.length; // pulled but moved to another thermometer (the oven) keeps cooking
  const state=off?'Off the smoker':temp==null?'Waiting for a reading':temp>=p.target?'Done':temp>=p.probe_tender_start?'Probe-tender zone':s.start&&!s.end?'In the stall':s.end?'Past the stall':temp<90?'Warming up':'Cooking';
  const result={state,stall:s,pullBy:cook.eat_at!=null&&p.planned_rest!=null?cook.eat_at-p.planned_rest*60000:null};
  if(off||p.stale||temp==null||state==='Done'||state==='Warming up')return result;
  if(s.start&&!s.end){
    const typical=p.stallHours!==undefined?p.stallHours:STALL_HOURS[p.cut]; result.message="Stalls can't be predicted."+(typical?' Typical for '+p.cut+': '+typical.join('–')+' h.':'');
    if(!typical)return result;
    const post=Math.max(0,p.target-Math.max(temp,180))/Math.max(8,fast);
    const elapsed=(now-s.start)/3600000;
    result.window=typical.map(h=>now+(Math.max(0,h-elapsed)+post)*3600000);
    if(result.window[0]===result.window[1])delete result.window;
  } else if(fast>0){
    const remain=(p.target-temp)/fast*3600000;
    result.window=[now+remain*.8,now+remain*1.2];result.best=now+remain;
  }
  return result;
}
// End pure estimate. (Everything above also runs in the browser, to replay a past cook.)
async function updateEstimates(env,cook,devices){
  if(!cook)return;
  const profiles=await cutProfiles(env);
  for(const p of await getPieces(env,cook.id)){
    const prof=profiles[p.cut];if(prof)p.stallHours=profileStallHours(prof);
    Object.assign(p,pieceTemperature(p.probes,devices,Date.now()));
    const key='estimate/'+p.id;
    const old=await kvGet(env,key,{});
    const signature=JSON.stringify(p.probes.map(x=>[x.device_id,x.channel]).sort());
    let history=signature===old.signature?old.history||[]:[];
    let s=signature===old.signature?old.stall||{}:{};
    if(p.low && !p.stale){
      const ts=p.readingTs;
      if(ts>=cook.started_at && ts>(history.at(-1)?.ts||0)){
        if(ts-(history.at(-1)?.ts||ts)>120000)history=[];
        history=history.filter(x=>x.ts>=ts-7200000);history.push({ts,value:p.low.value});
        const next=stallStep(s,p,ts,p.low.value,trend(history,30));
        if(next.start&&!s.start)await logEvent(env,p.name+' · Stall started at '+Math.round(next.startTemp)+'° ('+tstr(next.start)+')',ts);
        if(next.end&&!s.end){const mins=Math.round(next.duration/60000);await logEvent(env,p.name+' · Out of the stall at '+Math.round(next.endTemp)+'° after '+Math.floor(mins/60)+' h '+mins%60+' min',ts);}
        s=next;
      }
    }
    const estimate=finishEstimate(p,cook,s,history,Date.now());
    const plan=planBack(p.name,estimate,cook,p.planned_rest,p.target,Date.now());if(plan)estimate.plan=plan;
    await kvSet(env,key,{signature,history,stall:s,estimate});
    if(s.start)await env.DB.prepare('INSERT OR REPLACE INTO piece_stalls(piece_id,started_at,start_temp,ended_at,end_temp,duration_ms) VALUES(?,?,?,?,?,?)').bind(p.id,s.start,s.startTemp,s.end??null,s.endTemp??null,s.duration??null).run();
  }
}
