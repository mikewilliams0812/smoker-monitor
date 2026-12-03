// The smoker panel (9.26): the front of the smoker, drawn the same on the Smokers page (its first tab), in the
// dashboard's Control pop-up and on the phone. Browser code, pasted into each page by build.mjs (/* GRILL_PANEL */).
//
// Why (owner, 2026-12-02): "You go to Smokers, and that's it... almost as if you're just looking at the front of a
// smoker panel." One place to turn it on, set the temperature, see the temperatures and the pellets. It replaces the
// dashboard's "Smoker control" fold.
//
// - Reads /api/state only (grill, pit, probes, pieces, pellets, setpoints), so every page can draw it from what it has.
// - With PiFire (or any controller) the buttons ask the grill through /api/grill/command, the same rules as before:
//   starting asks once, shutting down and stopping ask once, a temperature goes straight through.
// - Without a controller, "Set" tells Smoke Book what the dial is on (/api/setpoint). Nothing is sent anywhere.
// - No prompt() or confirm(): every question is asked inside the panel, so it works on the phone and in a frame.
// - Hidden in a replay and on a shared cook: the host page doesn't call it there.
(function(){
  const MODE={Stop:'Off',Startup:'Lighting',Reignite:'Relighting',Smoke:'Smoke',Hold:'Holding',Shutdown:'Shutting down',Prime:'Priming',Error:'Error',Monitor:'Monitor',Manual:'Manual',Recipe:'PiFire recipe','No answer':'Not answering'};
  const ON=['Startup','Reignite','Smoke','Hold','Recipe'];
  const HOW={waiting:'waiting for the grill',sent:'the grill is doing it',done:'done',failed:'did not happen',expired:'dropped, the grill never checked in',unconfirmed:'no answer from the grill'};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const f0=v=>v==null||!isFinite(v)?'—':String(Math.round(v));
  const tm=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  const U={want:null,confirm:null,brand:false,busy:false,msg:'',assign:null};
  const CSS=`.gp{container-type:inline-size;background:#12150F;color:#ECE6D6;border:1px solid #394030;border-radius:22px;padding:16px;display:grid;gap:14px;font-family:Barlow,system-ui,sans-serif;box-shadow:inset 0 1px 0 #ffffff10}
.gp *{box-sizing:border-box;min-width:0}
.gp h3{font:800 17px/1.1 "League Spartan",system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;margin:0;color:#ECE6D6}
.gp-name{font:800 20px/1.1 "League Spartan",system-ui,sans-serif;margin:0}
.gp-win{background:#070806;border:1px solid #2B3123;border-radius:16px;padding:16px 18px;display:grid;gap:8px;align-content:start}
.gp-top{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.gp-pit{grid-template-rows:auto 1fr auto;align-content:stretch}.gp-pit .gp-num{align-self:center}
.gp-num{font:800 clamp(64px,22cqi,128px)/.9 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums;color:#F0802B;text-shadow:0 0 26px #F0802B38;letter-spacing:-.03em;white-space:nowrap}
.gp-num sup{font-size:.36em;vertical-align:1.25em;margin-left:3px;letter-spacing:0}
.gp-target{justify-items:center;text-align:center}
.gp-target .gp-num{font-size:clamp(48px,13cqi,68px);color:#5FB4E0;text-shadow:0 0 22px #5FB4E040}
.gp-sub{font-size:13px;color:#A39E86}
.gp-mode{display:inline-flex;align-items:center;gap:8px;font:700 13px/1 Barlow,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#ECE6D6}
.gp-led{flex:none;width:11px;height:11px;border-radius:50%;background:#555b4a}.gp-led.on{background:#F0802B;box-shadow:0 0 10px #F0802B;animation:gp-pulse 2.4s ease-in-out infinite}.gp-led.ok{background:#8E9A5A}.gp-led.bad{background:#d24a3a;box-shadow:0 0 10px #d24a3a}
@keyframes gp-pulse{50%{box-shadow:0 0 3px #F0802B;opacity:.75}}
.gp-chead{display:flex;justify-content:space-between;align-items:center;gap:8px 14px;flex-wrap:wrap;font-size:16px}.gp-chead b{font-weight:700}
.gp-chart{margin-top:6px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 8px;font-size:12px;color:#A39E86;font-variant-numeric:tabular-nums}
.gp-yax{position:relative;width:38px}.gp-yax span{position:absolute;right:0;transform:translateY(-50%);white-space:nowrap}.gp-yax .t{color:#5FB4E0;font-weight:700;background:#070806}
.gp-plot{position:relative;height:clamp(130px,26cqi,200px);border:1px solid #2B3123}
.gp-plot svg{position:absolute;inset:0;width:100%;height:100%;display:block}
.gp-dot{position:absolute;width:10px;height:10px;border-radius:50%;background:#F0802B;box-shadow:0 0 8px #F0802B;transform:translate(-50%,-50%)}
.gp-leg{position:absolute;right:8px;bottom:6px;color:#5FB4E0;background:#070806cc;padding:0 4px;border-radius:4px}
.gp-xax{grid-column:2;display:flex;justify-content:space-between}
.gp-dialrow{display:flex;align-items:center;justify-content:center;gap:12px}
.gp-knob{position:relative;width:120px;height:120px;flex:none;border-radius:50%;cursor:grab;touch-action:none;outline:0}
.gp-knob:active{cursor:grabbing}.gp-knob:focus-visible .gp-cap{outline:2px solid #C9A13B;outline-offset:3px}
.gp-knob svg{position:absolute;inset:0;width:100%;height:100%}
.gp-cap{position:absolute;inset:20px;border-radius:50%;background:radial-gradient(circle at 35% 28%,#3a3d36,#17191400 60%),conic-gradient(from 0deg,#23261f,#111310,#2a2d26,#111310,#23261f);box-shadow:0 6px 14px #000c,inset 0 1px 0 #ffffff22,inset 0 -2px 4px #0009;transition:transform .18s ease-out}
.gp-cap::after{content:"";position:absolute;left:50%;top:6px;width:4px;height:24px;margin-left:-2px;border-radius:2px;background:#5FB4E0;box-shadow:0 0 8px #5FB4E0}
.gp-knob.drag .gp-cap{transition:none}
.gp button{display:inline-flex;align-items:center;justify-content:center;gap:8px;font:700 15px Barlow,system-ui,sans-serif;color:#ECE6D6;background:#23281C;border:1px solid #4a513e;border-radius:10px;min-height:44px;padding:8px 14px;cursor:pointer;transition:background-color .15s,border-color .15s,transform .08s}
.gp button:hover{border-color:#8a917a}.gp button:focus-visible{outline:2px solid #C9A13B;outline-offset:2px}.gp button:active{transform:scale(.97)}
.gp button:disabled{opacity:.45;cursor:default}
.gp button.gp-round{width:46px;padding:0;font-size:24px;line-height:1}
.gp button.gp-go{background:#E0651F;border-color:#E0651F;color:#1B1E16}
.gp button.gp-on{border-color:#5FB4E0;color:#5FB4E0;background:#0f1a20}
.gp button.gp-quiet{background:transparent;border-color:transparent;color:#ECE6D6;text-decoration:underline;text-underline-offset:3px;padding:6px 4px;min-height:32px}
.gp-chips{display:flex;gap:8px;justify-content:center}
.gp-chips button{min-height:40px;padding:4px 14px}
.gp-bar{display:flex;align-items:center;gap:12px 18px;flex-wrap:wrap;background:#070806;border:1px solid #2B3123;border-radius:16px;padding:12px 18px}
.gp-bar h3{font-size:15px}.gp-bar .gp-sp{flex:1}
.gp-grp{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.gp-end{margin-left:auto}
.gp-seg{display:inline-flex;border:1px solid #4a513e;border-radius:10px;overflow:hidden}
.gp-seg button{border:0;border-radius:0;background:transparent;min-width:104px}
.gp-seg button[aria-pressed=true]{background:#2a1a10;color:#fff;box-shadow:inset 0 0 0 2px #E0651F;border-radius:10px}
.gp button.gp-sw{width:60px;min-height:32px;height:32px;padding:0;border-radius:99px;background:#1a1d16;justify-content:flex-start}
.gp-sw i{width:24px;height:24px;border-radius:50%;background:#ECE6D6;margin:0 3px;transition:transform .18s ease-out}
.gp-sw[aria-checked=true]{background:#E0651F;border-color:#E0651F}.gp-sw[aria-checked=true] i{transform:translateX(28px)}
.gp-two{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.gp-tbl{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto auto;align-items:stretch;column-gap:0;font-size:16px}
.gp-tbl>*{padding:10px 16px 10px 0;border-top:1px solid #2B3123;display:flex;align-items:center}.gp-tbl .f{display:block}
.gp-tbl .h{font-size:14px;color:#A39E86}.gp-tbl>:nth-child(5n){padding-right:0}
.gp-tbl .n{display:inline-flex;align-items:center;gap:10px;color:#A39E86;font-variant-numeric:tabular-nums}
.gp-tbl .v{font:700 20px Barlow,sans-serif;font-variant-numeric:tabular-nums}
.gp-tbl .f b{display:block;font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.gp-tbl .f small{color:#A39E86;font-size:13px}
.gp-tbl button{min-height:36px;padding:4px 12px}
.gp-tbl .wide{grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap;align-items:center;border-top:0;padding-top:0}
.gp select,.gp input{font:inherit;color:#ECE6D6;background:#12150F;border:1px solid #4a513e;border-radius:10px;padding:6px 10px;min-height:40px;max-width:100%}
.gp-hbig{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}
.gp-hbig b{font:800 clamp(30px,8cqi,40px)/1 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums}
.gp-hbig span{font-size:19px;padding-left:14px;border-left:1px solid #394030}
.gp-lvl{height:16px;border-radius:99px;border:1px solid #4a513e;background:#12150F;overflow:hidden}
.gp-lvl i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#C9A13B,#F0A64A);transition:width .6s ease}
.gp-kv{display:flex;gap:6px 22px;flex-wrap:wrap;font-size:16px;color:#A39E86}.gp-kv b{color:#ECE6D6;margin-left:6px;font-variant-numeric:tabular-nums}
.gp-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.gp-ask{background:#2c2618;border:1px solid #5a4a22;border-radius:14px;padding:14px;display:grid;gap:10px;animation:gp-in .18s ease-out}
@keyframes gp-in{from{opacity:0;transform:translateY(4px)}}
.gp-foot{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;align-items:center;border-top:1px solid #2B3123;padding-top:12px}
.gp-foot svg{grid-row:span 2;align-self:start;color:#A39E86}
.gp-note{font-size:13.5px;color:#A39E86;margin:0}.gp-note b{color:#ECE6D6}
.gp-warn{background:#3a1e17;border:1px solid #7a3626;border-radius:12px;padding:10px 12px;font-size:14px}
@container (min-width:560px){.gp-top{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.gp-chartw{grid-column:1/-1;order:3}.gp-two{grid-template-columns:minmax(0,1.15fr) minmax(0,1fr)}}
@container (min-width:900px){.gp-top{grid-template-columns:minmax(0,1fr) minmax(0,2fr) minmax(0,1.1fr)}.gp-chartw{grid-column:auto;order:0}.gp-num{font-size:clamp(84px,11cqi,128px)}.gp-target .gp-num{font-size:64px}}
@container (max-width:559px){.gp-pit{grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto;align-items:center}.gp-pit .gp-sub{grid-column:1/-1}.gp-pit .gp-num{font-size:64px}.gp-bar{padding:12px}.gp-seg button{min-width:0}.gp-tbl .h.t,.gp-tbl .tg{display:none}.gp-tbl{grid-template-columns:auto minmax(0,1fr) auto auto}}
@media (max-width:420px){.gp{padding:10px;gap:10px;border-radius:18px}.gp-win{padding:12px}}
@media (prefers-reduced-motion:reduce){.gp *{animation:none!important;transition:none!important}}`;
  function css(){if(document.getElementById('gp-css'))return;const s=document.createElement('style');s.id='gp-css';s.textContent=CSS;document.head.appendChild(s);}
  function pitOf(st){const p=st.pit;if(!p)return st.latest?.[1]??null;if(p.device_id===st.primaryId)return st.latest?.[p.channel]??null;return st.devices?.find(d=>d.id===p.device_id)?.vals?.[p.channel]??null;}
  function probesOf(st){
    const d=st.devices?.find(x=>x.id===st.primaryId), pit=st.pit, out=[];
    const chans=d?Object.keys(d.vals||{}).map(Number):[2,3,4];
    for(const n of chans){
      if(pit&&pit.device_id===st.primaryId&&pit.channel===n)continue;
      const piece=st.pieces?.find(p=>p.probes.some(x=>x.device_id===st.primaryId&&x.channel===n)), v=d?d.vals?.[n]:st.latest?.[n];
      if(v==null&&!piece)continue;
      out.push({n,piece:!!piece,name:piece?piece.name:(st.settings?.ch?.[n]?.name||'Probe '+n),v,target:piece?piece.target:null});
    }
    return out;
  }
  // The last hour of the pit as a real graph (owner's mockup, 2026-12-03): degrees up the side, minutes along the
  // bottom, the target as a dashed line. o.spark = [[t, temp], ...] from the page, else the state's own rows when
  // channel 1 of the main thermometer is the pit. Labels are HTML so they stay readable at any width.
  function hour(st,o){
    let pts=o.spark;
    if(!pts&&Array.isArray(st.rows)&&(!st.pit||(st.pit.device_id===st.primaryId&&st.pit.channel===1)))pts=st.rows.map(r=>[Date.parse(r[0]),r[1]]);
    pts=(pts||[]).filter(p=>p[1]!=null);if(!pts.length)return [];
    const end=pts.at(-1)[0];return pts.filter(p=>p[0]>=end-3600e3);
  }
  function chart(pts,set){
    if(pts.length<5)return '<p class="gp-note">The graph fills in after a few minutes of readings.</p>';
    const end=pts.at(-1)[0],t0=end-3600e3,vs=pts.map(p=>p[1]).concat(set!=null?[set]:[]),mn=Math.min(...vs)-2,mx=Math.max(...vs)+2;
    let step=5,lo=0;for(const s of [5,10,20,25,50,100,200]){step=s;lo=Math.floor(mn/s)*s;if(lo+4*s>=mx)break;}
    const hi=lo+4*step,W=600,H=200,x=t=>(t-t0)/3600e3*W,y=v=>H-(v-lo)/(hi-lo)*H,pc=v=>(100-(v-lo)/(hi-lo)*100).toFixed(1);
    const ticks=[0,1,2,3,4].map(i=>lo+i*step),lastP=pts.at(-1);
    return `<div class="gp-chart" role="img" aria-label="Pit temperature over the last hour${set!=null?', target '+set+' degrees':''}">
      <div class="gp-yax">${ticks.filter(v=>set==null||Math.abs(v-set)>step*0.3).map(v=>`<span style="top:${pc(v)}%">${v}°F</span>`).join('')}${set!=null?`<span class="t" style="top:${pc(set)}%">${set}°F</span>`:''}</div>
      <div class="gp-plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        ${[1,2,3].map(i=>`<line x1="0" x2="${W}" y1="${H*i/4}" y2="${H*i/4}" stroke="#2B3123" vector-effect="non-scaling-stroke"/><line y1="0" y2="${H}" x1="${W*i/4}" x2="${W*i/4}" stroke="#2B3123" vector-effect="non-scaling-stroke"/>`).join('')}
        ${set!=null?`<line x1="0" x2="${W}" y1="${y(set).toFixed(1)}" y2="${y(set).toFixed(1)}" stroke="#5FB4E0" stroke-width="1.5" stroke-dasharray="7 6" vector-effect="non-scaling-stroke"/>`:''}
        <polyline fill="none" stroke="#F0802B" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${pts.map(p=>x(p[0]).toFixed(1)+','+y(p[1]).toFixed(1)).join(' ')}"/></svg>
        <i class="gp-dot" style="left:100%;top:${pc(lastP[1])}%"></i>${set!=null?`<span class="gp-leg">- - - ${set}°F target</span>`:''}</div>
      <div class="gp-xax"><span>60 min</span><span>45 min</span><span>30 min</span><span>15 min</span><span>Now</span></div></div>`;
  }
  const ang=t=>Math.max(-135,Math.min(135,(t-225)/75*135));
  const TICKS=Array.from({length:19},(_,i)=>{const a=(-135+i*15)*Math.PI/180,r1=i%3?46:44,r2=50;return `<line x1="${(52+r1*Math.sin(a)).toFixed(1)}" y1="${(52-r1*Math.cos(a)).toFixed(1)}" x2="${(52+r2*Math.sin(a)).toFixed(1)}" y2="${(52-r2*Math.cos(a)).toFixed(1)}"/>`;}).join('');
  const ICON={probe:'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 21l9.5-9.5"/><path d="M12 12l3-3 4.5-4.5a1.4 1.4 0 0 1 2 2L17 11l-3 3z"/></svg>',
    fire:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/></svg>',
    power:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v9"/><path d="M6.5 7a8 8 0 1 0 11 0"/></svg>',
    ok:'<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M8 12.5l3 3 5-6"/></svg>'};
  function setNow(st){const g=st.grill;if(g&&(g.controller==='pifire'||g.can_control))return g.mode==='Hold'?g.setpoint:null;const s=(st.setpoints||[]).slice().sort((a,b)=>a.t-b.t).at(-1);return s?Math.round(s.temp):null;}
  const ii=k=>window.smokeInfo?window.smokeInfo(k):'';
  function html(st,o={}){
    css();
    const g=st.grill, ctl=!!(g&&(g.controller==='pifire'||g.can_control)), m=g?.mode||'', on=ctl&&ON.includes(m), online=!ctl||g.control?.online!==false;
    const set=setNow(st), pit=pitOf(st), pel=st.pellets, name=o.name||st.smoker?.name||'Smoker';
    if(U.want==null)U.want=set||225;
    const mode=ctl?(m==='Hold'?'Holding temperature':MODE[m]||m||'—'):set?'Dial on '+set+'°':'Dial not set';
    const led=!ctl?'ok':m==='Error'?'bad':on?'on':'';
    const canCmd=ctl&&g.can_control&&online, want=U.want, changed=want!==set;
    const last=g?.control?.commands?.at(-1);
    let bar='';
    if(U.confirm){
      const words={start:`Start the grill at ${want}°? Pellets in, lid closed, nothing on or against it.`,shutdown:'Shut the grill down? The fan runs for a few minutes, then it turns off.',stop:'Stop the grill right now? Everything turns off with no cool-down.',pi_off:'Turn off the Pi? Wait about 30 seconds, then flip the grill\'s switch off. Smoke Book can\'t reach the grill until you switch it back on.'}[U.confirm];
      bar=`<div class="gp-ask" role="alertdialog" aria-label="Are you sure"><b>${esc(words)}</b><div class="gp-row"><button class="gp-go" data-gp="yes">${U.confirm==='start'?'Yes, start it':U.confirm==='shutdown'?'Yes, shut down':U.confirm==='pi_off'?'Yes, turn off the Pi':'Yes, stop'}</button><button data-gp="no">Cancel</button></div></div>`;
    }else if(canCmd){
      bar=m==='Stop'?`<button class="gp-go" data-gp="start">${ICON.fire}Start at ${want}°</button><span class="gp-sp"></span><div class="gp-grp"><button data-gp="prime">Prime 30 g</button>${ii('prime')}</div><div class="gp-grp"><button data-gp="pioff">${ICON.power}Turn off the Pi</button>${ii('piOff')}</div>`
        :m==='Error'?`<button data-gp="clear">Clear the error</button><button data-gp="relight">${ICON.fire}Relight</button>`
        :on?`<div class="gp-grp"><h3>Cook mode${ii('cookMode')}</h3><div class="gp-seg" role="group" aria-label="Cook mode"><button data-gp="hold" aria-pressed="${m!=='Smoke'}">Temperature</button><button data-gp="smoke" aria-pressed="${m==='Smoke'}">Smoke</button></div></div>
          <div class="gp-grp"><h3 id="gp-spl">Smoke Plus${ii('smokePlus')}</h3><button class="gp-sw" role="switch" aria-checked="${!!g.smoke_plus}" aria-labelledby="gp-spl" data-gp="smoke_plus" data-on="${g.smoke_plus?0:1}"><i></i></button><span>${g.smoke_plus?'On':'Off'}</span></div>
          <div class="gp-grp gp-end"><button data-gp="relight">${ICON.fire}Relight</button><button data-gp="shutdown">${ICON.power}Shut down</button>${ii('relight')}</div>`
        :`<span class="gp-sp"></span><button data-gp="stopnow">${ICON.power}Stop</button>`;
      bar=`<div class="gp-bar">${bar}</div>`;
    }
    const setBtn=!ctl?(changed?`<button class="gp-go" data-gp="dial">Dial is on ${want}°</button>`:'')
      :canCmd&&on&&changed?`<button class="gp-go" data-gp="set">Set ${want}°</button>`:'';
    const probes=probesOf(st), canAssign=!!st.cook&&Array.isArray(st.pieces);
    const pts=o.noSpark?[]:hour(st,o), hv=pts.map(p=>p[1]);
    const held=m==='Hold'&&hv.length>20?`${Math.round(Math.min(...hv))}° to ${Math.round(Math.max(...hv))}°`:'';
    const lb=pel?.lb_left, lvl=pel?.level!=null?pel.level:lb!=null&&pel?.hopper_lb?Math.round(100*lb/pel.hopper_lb):null, brand=pel?.cfg?.brand||'';
    const hopper=pel?.tracking||lvl!=null?`<div class="gp-win"><div class="gp-chead"><h3>Pellet hopper${ii('hopper')}</h3><span class="gp-sub">${pel?.left_from==='last fill'?'Counted since the last fill':pel?.level!=null?'Level sensor':''}</span></div>
      <div class="gp-hbig"><b>${lvl!=null?lvl+'% full':lb!=null?lb+' lb':'—'}</b>${lvl!=null&&lb!=null?`<span>${lb} lb remaining</span>`:''}</div>
      <div class="gp-lvl" aria-hidden="true"><i style="width:${Math.max(0,Math.min(100,lvl??0))}%"></i></div>
      <div class="gp-kv">${pel?.burning_lb_hr?`<span>Burn rate<b>${pel.burning_lb_hr} lb/hr</b></span>`:''}${pel?.refill_by?`<span>Refill by<b>${esc(tm(pel.refill_by))}</b></span>`:pel?.empty_at?`<span>Empty about<b>${esc(tm(pel.empty_at))}</b></span>`:''}</div>
      ${U.brand?`<div class="gp-row"><input id="gp-brand" value="${esc(brand)}" placeholder="Brand and wood, like Lumberjack hickory" aria-label="Pellets in the hopper"><button data-gp="brandsave">Save</button><button class="gp-quiet" data-gp="brandno">Cancel</button></div>`
        :`<div class="gp-kv"><span>${brand?esc(brand):'Pellets unnamed'}</span><button class="gp-quiet" data-gp="brand">${brand?'Change':'Name pellets'}</button></div>`}</div>`:'';
    const prow=(p,i)=>`<span class="n">${ICON.probe}${String(i+1).padStart(2,'0')}</span><span class="f"><b>${p.piece?esc(p.name):'Unassigned'}</b>${p.piece?'':`<small>${esc(p.name)}</small>`}</span><span class="v">${f0(p.v)}°F</span><span class="v tg">${p.target?p.target+'°F':'—'}</span><span>${canAssign&&!p.piece&&U.assign!==p.n?`<button data-gp-assign="${p.n}">Assign</button>`:''}</span>
      ${U.assign===p.n?`<span class="wide"><select data-gp-piece="${p.n}" aria-label="What this probe is in"><option value="">Pick the food…</option>${st.pieces.filter(x=>!x.pulled_at).map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('')}<option value="new">+ New piece</option></select><button class="gp-quiet" data-gp="assignno">Cancel</button></span>`:''}`;
    const meat=probes.length?`<div class="gp-win"><h3>Meat probes${ii('panelProbes')}</h3><div class="gp-tbl"><span class="h">Probe</span><span class="h">Food</span><span class="h">Current</span><span class="h t">Target</span><span class="h"></span>${probes.map(prow).join('')}</div></div>`:'';
    return `<section class="gp" aria-label="${esc(name)} panel">
      ${o.hideName?'':`<p class="gp-name">${esc(name)}</p>`}
      ${g?.error?`<div class="gp-warn" role="alert"><b>${esc(g.error)}</b></div>`:''}
      ${ctl&&!online?`<div class="gp-warn" role="status"><b>The grill's Pi last checked in ${g.control.minutes_old} min ago.</b> The grill keeps its last setting on its own. Changes can't reach it until the Pi is back.</div>`:''}
      <div class="gp-top">
        <div class="gp-win gp-pit"><h3>Pit temperature</h3><div class="gp-num">${f0(pit)}<sup>°F</sup></div>${[o.noSpark?mode:'',held?'Held '+held+' this hour':'',g?.after_start?'going to '+g.after_start+'° after lighting':'',g?.startup_left?'about '+Math.ceil(g.startup_left/60)+' min of lighting left':''].filter(Boolean).map(t=>`<span class="gp-sub">${esc(t)}</span>`).join('')}</div>
        ${o.noSpark?'':`<div class="gp-win gp-chartw"><div class="gp-chead"><span><b>Pit temperature</b> · Last hour${ii('panelGraph')}</span><span class="gp-mode"><span class="gp-led ${led}"></span>${esc(mode)}</span></div>${chart(pts,set)}</div>`}
        <div class="gp-win gp-target"><h3>${ctl?'Target pit temp':'Dial setting'}${ii('control')}</h3><div class="gp-num">${f0(want)}<sup>°F</sup></div>
          <div class="gp-dialrow"><button class="gp-round" data-gp="down" aria-label="5 degrees lower">−</button>
            <div class="gp-knob" data-gp-knob role="slider" tabindex="0" aria-label="Target temperature" aria-valuemin="150" aria-valuemax="500" aria-valuenow="${want}" aria-valuetext="${want} degrees"><svg viewBox="0 0 104 104" stroke="#8d8873" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">${TICKS}</svg><div class="gp-cap" style="transform:rotate(${ang(want).toFixed(1)}deg)"></div></div>
            <button class="gp-round" data-gp="up" aria-label="5 degrees higher">+</button></div>
          <div class="gp-chips">${[180,225,250].map(t=>`<button data-gp-t="${t}"${t===want?' class="gp-on"':''}>${t}°</button>`).join('')}</div>
          ${setBtn}${changed&&set!=null?`<span class="gp-sub">The grill is on ${set}° now</span>`:''}</div>
      </div>
      ${bar}
      ${meat||hopper?`<div class="gp-two">${meat}${hopper}</div>`:''}
      <div class="gp-foot">${ICON.ok}<p class="gp-note">${U.msg?`<b>${esc(U.msg)}</b>`:last?`<b>Last change</b> · ${esc(last.words)}, ${last.by==='claude'?'by Claude':last.by==='grill'?'at the grill':'from Smoke Book'} · <b>${esc(HOW[last.status]||last.status)}</b>${last.error?'. '+esc(last.error):''}`:'<b>No changes yet</b>'}</p>
      <p class="gp-note">${ctl?(g.can_control?'Changes reach the grill in about 15 seconds and appear in the cook log. The controls on the grill still work.':'This grill\'s link is set to read only.'):'No controller on this smoker. "Dial is on" tells Smoke Book what you set at the grill.'}</p></div>
    </section>`;
  }
  // root: where the panel is drawn. o: {state(), redraw(), post(path, body) -> json, refresh(), toast(text)}
  function bind(root,o){
    const st=()=>o.state(), say=t=>{U.msg=t;o.toast?.(t);};
    const send=async body=>{U.busy=true;const j=await o.post('/api/grill/command',body);U.busy=false;say(j?.error||'Sent. The grill answers in about 15 seconds.');U.confirm=null;await o.refresh();};
    const clampT=t=>Math.max(150,Math.min(st().grill?.max_temp||500,t));
    root.querySelectorAll('[data-gp],[data-gp-t],[data-gp-assign]').forEach(b=>b.onclick=async e=>{e.preventDefault();e.stopPropagation();
      const a=b.dataset.gp, g=st().grill||{};U.msg='';
      if(b.dataset.gpT){U.want=+b.dataset.gpT;return o.redraw();}
      if(b.dataset.gpAssign){U.assign=+b.dataset.gpAssign;return o.redraw();}
      if(a==='assignno'){U.assign=null;return o.redraw();}
      if(a==='up'||a==='down'){U.want=clampT((U.want||225)+(a==='up'?5:-5));return o.redraw();}
      if(a==='start'){U.confirm='start';return o.redraw();}
      if(a==='shutdown'){U.confirm='shutdown';return o.redraw();}
      if(a==='stopnow'){U.confirm='stop';return o.redraw();}
      if(a==='pioff'){U.confirm='pi_off';return o.redraw();}
      if(a==='no'){U.confirm=null;return o.redraw();}
      if(a==='yes'){const c=U.confirm;return send(c==='start'?{action:'start',temp:U.want,confirmed:true}:c==='pi_off'?{action:'pi_off',confirmed:true}:{action:c==='shutdown'?'shutdown':'stop'});}
      if(a==='set')return send({action:'set_temp',temp:U.want});
      if(a==='hold'){if(g.mode==='Smoke')return send({action:'set_temp',temp:U.want});return;}
      if(a==='smoke'){if(g.mode!=='Smoke')return send({action:'smoke'});return;}
      if(a==='smoke_plus')return send({action:'smoke_plus',on:b.dataset.on==='1'});
      if(a==='relight')return send({action:'relight'});
      if(a==='prime')return send({action:'prime',grams:30});
      if(a==='clear')return send({action:'stop'});
      if(a==='dial'){const j=await o.post('/api/setpoint',{temp:U.want});say(j?.error||'Noted: the dial is on '+U.want+'°.');return o.refresh();}
      if(a==='brand'){U.brand=true;return o.redraw();}
      if(a==='brandno'){U.brand=false;return o.redraw();}
      if(a==='brandsave'){const v=root.querySelector('#gp-brand')?.value||'';const j=await o.post('/api/pellets/settings',{brand:v});U.brand=false;say(j?.error||'Saved.');return o.refresh();}
    });
    root.querySelectorAll('[data-gp-piece]').forEach(sel=>sel.onchange=async()=>{if(!sel.value)return;
      const j=await o.post('/api/pieces/probe',{device_id:st().primaryId,channel:+sel.dataset.gpPiece,piece_id:sel.value});U.assign=null;say(j?.error||'Saved.');await o.refresh();o.redraw();});
    // The dial: drag around it, or use the arrow keys. It only moves the target; "Set" (or Start) sends it, so a
    // slip of the finger never changes the fire. Listeners sit on the document so a timed redraw can't drop a drag.
    const knob=root.querySelector('[data-gp-knob]');
    if(knob){
      knob.onkeydown=e=>{const d={ArrowUp:5,ArrowRight:5,ArrowDown:-5,ArrowLeft:-5,PageUp:25,PageDown:-25}[e.key];if(!d)return;e.preventDefault();U.want=clampT((U.want||225)+d);o.redraw();root.querySelector('[data-gp-knob]')?.focus();};
      knob.onpointerdown=e=>{e.preventDefault();
        const move=ev=>{const k=document.querySelector('.gp [data-gp-knob]');if(!k)return;const r=k.getBoundingClientRect(),dx=ev.clientX-(r.left+r.width/2),dy=ev.clientY-(r.top+r.height/2);
          let a=Math.atan2(dx,-dy)*180/Math.PI;a=Math.max(-135,Math.min(135,a));const t=clampT(Math.round((225+a/135*75)/5)*5);
          if(t!==U.want){U.want=t;k.classList.add('drag');k.querySelector('.gp-cap').style.transform=`rotate(${ang(t).toFixed(1)}deg)`;const n=k.closest('.gp-target')?.querySelector('.gp-num');if(n)n.firstChild.nodeValue=String(t);}};
        const up=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',up);U.msg='';o.redraw();};
        document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);document.addEventListener('pointercancel',up);move(e);};
    }
  }
  // After the grill reports a new setting, the stepper follows it again unless the cook is in the middle of choosing.
  function sync(st){const s=setNow(st);if(!U.confirm&&s!=null&&U.lastSet!==s){U.want=s;U.lastSet=s;}}
  window.GrillPanel={html,bind,sync,state:U};
})();
