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
  const U={want:null,confirm:null,brand:false,busy:false,msg:''};
  const CSS=`.gp{background:#12150F;color:#ECE6D6;border:1px solid #394030;border-radius:22px;padding:18px;display:grid;gap:14px;font-family:Barlow,system-ui,sans-serif;box-shadow:inset 0 1px 0 #ffffff10}
.gp *{box-sizing:border-box;min-width:0}
.gp-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.gp-name{font:800 20px/1.1 "League Spartan",system-ui,sans-serif;letter-spacing:.01em;margin:0}
.gp-mode{display:inline-flex;align-items:center;gap:8px;font:700 13px/1 Barlow,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#A39E86}
.gp-led{width:10px;height:10px;border-radius:50%;background:#555b4a}.gp-led.on{background:#E0651F;box-shadow:0 0 10px #E0651F}.gp-led.ok{background:#8E9A5A}.gp-led.bad{background:#d24a3a;box-shadow:0 0 10px #d24a3a}
.gp-face{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
.gp-win{background:#070806;border:1px solid #2B3123;border-radius:16px;padding:12px 14px;display:grid;gap:2px;align-content:start}
.gp-win small{font:700 12px/1 Barlow,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#8d8873}
.gp-num{font:800 clamp(44px,9vw,64px)/1 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums;color:#F0A64A;text-shadow:0 0 18px #F0A64A40;letter-spacing:-.02em}
.gp-num.set{color:#7FB3C8;text-shadow:0 0 18px #7FB3C840}
.gp-num sup{font-size:.45em;vertical-align:.9em;margin-left:2px}
.gp-sub{font-size:13px;color:#A39E86}
.gp-step{display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap}
.gp button{display:inline-flex;align-items:center;justify-content:center;font:700 15px Barlow,system-ui,sans-serif;color:#ECE6D6;background:#23281C;border:1px solid #394030;border-radius:12px;min-height:44px;padding:8px 14px;cursor:pointer}
.gp button:hover{border-color:#6b7255}.gp button:focus-visible{outline:2px solid #C9A13B;outline-offset:2px}
.gp button:disabled{opacity:.45;cursor:default}
.gp button.gp-round{width:44px;padding:0;font-size:22px;line-height:1}
.gp button.gp-go{background:#E0651F;border-color:#E0651F;color:#1B1E16}
.gp button.gp-on{border-color:#7FB3C8;color:#7FB3C8}
.gp button.gp-quiet{background:transparent;border-color:transparent;color:#A39E86;text-decoration:underline;text-underline-offset:3px;padding:6px 4px;min-height:32px}
.gp-chips{display:flex;gap:6px;flex-wrap:wrap}
.gp-chips button{min-height:36px;padding:4px 12px;font-size:14px;border-radius:99px}
.gp-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.gp-probes{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
.gp-probe{background:#070806;border:1px solid #2B3123;border-radius:14px;padding:10px 12px;display:grid;gap:2px}
.gp-probe b{font:800 30px/1 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums;color:#ECE6D6}
.gp-probe span{font-size:13px;color:#A39E86;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gp-pel{display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:center;background:#070806;border:1px solid #2B3123;border-radius:14px;padding:10px 12px}
.gp-hop{width:30px;height:54px;border:2px solid #555b4a;border-radius:4px 4px 10px 10px;position:relative;overflow:hidden}
.gp-hop i{position:absolute;left:0;right:0;bottom:0;background:#C9A13B}
.gp-pel input{font:inherit;color:#ECE6D6;background:#12150F;border:1px solid #394030;border-radius:10px;padding:6px 10px;min-height:38px;width:min(220px,100%)}
.gp-spark{display:block;width:100%;height:46px;margin-top:6px}
.gp-led.on{animation:gp-pulse 2.4s ease-in-out infinite}
@keyframes gp-pulse{50%{box-shadow:0 0 3px #E0651F;opacity:.75}}
.gp-hop i{transition:height .6s ease}
.gp button{transition:background-color .15s,border-color .15s,transform .08s}.gp button:active{transform:scale(.97)}
.gp-ask{animation:gp-in .18s ease-out}
@keyframes gp-in{from{opacity:0;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){.gp *,.gp-ask{animation:none!important;transition:none!important}}
.gp-ask{background:#2c2618;border:1px solid #5a4a22;border-radius:14px;padding:12px;display:grid;gap:10px}
.gp-note{font-size:13px;color:#A39E86;margin:0}
.gp-warn{background:#3a1e17;border:1px solid #7a3626;border-radius:12px;padding:10px 12px;font-size:14px}
@media (max-width:420px){.gp{padding:12px;gap:10px}.gp-win{padding:10px}.gp-face{gap:8px}}@media (max-width:520px){.gp-face{grid-template-columns:minmax(0,1fr)}.gp-win{grid-template-columns:auto minmax(0,1fr);align-items:center;column-gap:12px}.gp-win small,.gp-win .gp-sub,.gp-win svg{grid-column:1/-1}.gp-step{margin-top:0;justify-content:flex-end}.gp-chips{flex-wrap:nowrap}.gp-chips button{padding:4px 10px}}`;
  function css(){if(document.getElementById('gp-css'))return;const s=document.createElement('style');s.id='gp-css';s.textContent=CSS;document.head.appendChild(s);}
  function pitOf(st){const p=st.pit;if(!p)return st.latest?.[1]??null;if(p.device_id===st.primaryId)return st.latest?.[p.channel]??null;return st.devices?.find(d=>d.id===p.device_id)?.vals?.[p.channel]??null;}
  function probesOf(st){
    const d=st.devices?.find(x=>x.id===st.primaryId), pit=st.pit, out=[];
    const chans=d?Object.keys(d.vals||{}).map(Number):[2,3,4];
    for(const n of chans){
      if(pit&&pit.device_id===st.primaryId&&pit.channel===n)continue;
      const piece=st.pieces?.find(p=>p.probes.some(x=>x.device_id===st.primaryId&&x.channel===n)), v=d?d.vals?.[n]:st.latest?.[n];
      if(v==null&&!piece)continue;
      out.push({n,name:piece?piece.name:(st.settings?.ch?.[n]?.name||'Probe '+n),v,target:piece?piece.target:null});
    }
    return out;
  }
  // The last hour of the pit, with the setting as a dashed line. o.spark = [[t, temp], ...] from the page, else the
  // state's own rows when channel 1 of the main thermometer is the pit.
  function spark(st,o,set){
    let pts=o.spark;
    if(!pts&&Array.isArray(st.rows)&&(!st.pit||(st.pit.device_id===st.primaryId&&st.pit.channel===1)))pts=st.rows.map(r=>[Date.parse(r[0]),r[1]]);
    pts=(pts||[]).filter(p=>p[1]!=null);if(pts.length<5)return '';
    const end=pts.at(-1)[0];pts=pts.filter(p=>p[0]>=end-3600e3);if(pts.length<5)return '';
    const vs=pts.map(p=>p[1]).concat(set!=null?[set]:[]),lo=Math.min(...vs)-4,hi=Math.max(...vs)+4,W=300,H=46,t0=pts[0][0];
    const x=t=>(t-t0)/(end-t0||1)*W,y=v=>H-(v-lo)/(hi-lo)*H;
    return `<svg class="gp-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Grill temperature, last hour">${set!=null?`<line x1="0" x2="${W}" y1="${y(set).toFixed(1)}" y2="${y(set).toFixed(1)}" stroke="#7FB3C8" stroke-width="1" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>`:''}<polyline fill="none" stroke="#F0A64A" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="${pts.map(p=>x(p[0]).toFixed(1)+','+y(p[1]).toFixed(1)).join(' ')}"/></svg>`;
  }
  function setNow(st){const g=st.grill;if(g&&(g.controller==='pifire'||g.can_control))return g.mode==='Hold'?g.setpoint:null;const s=(st.setpoints||[]).slice().sort((a,b)=>a.t-b.t).at(-1);return s?Math.round(s.temp):null;}
  function html(st,o={}){
    css();
    const g=st.grill, ctl=!!(g&&(g.controller==='pifire'||g.can_control)), m=g?.mode||'', on=ctl&&ON.includes(m), online=!ctl||g.control?.online!==false;
    const set=setNow(st), pit=pitOf(st), pel=st.pellets, name=o.name||st.smoker?.name||'Smoker';
    if(U.want==null)U.want=set||225;
    const mode=ctl?(MODE[m]||m||'—')+(m==='Hold'&&g.setpoint?' '+g.setpoint+'°':''):set?'Dial on '+set+'°':'Dial not set';
    const led=!ctl?'ok':m==='Error'?'bad':on?'on':'';
    const canCmd=ctl&&g.can_control&&online, want=U.want, changed=want!==set;
    const last=g?.control?.commands?.at(-1);
    let main='';
    if(U.confirm){
      const words={start:`Start the grill at ${want}°? Pellets in, lid closed, nothing on or against it.`,shutdown:'Shut the grill down? The fan runs for a few minutes, then it turns off.',stop:'Stop the grill right now? Everything turns off with no cool-down.'}[U.confirm];
      main=`<div class="gp-ask" role="alertdialog" aria-label="Are you sure"><b>${esc(words)}</b><div class="gp-row"><button class="gp-go" data-gp="yes">${U.confirm==='start'?'Yes, start it':U.confirm==='shutdown'?'Yes, shut down':'Yes, stop'}</button><button data-gp="no">Cancel</button></div></div>`;
    }
    const setBtn=!ctl?(changed?`<button class="gp-go" data-gp="dial">Dial is on ${want}°</button>`:'')
      :!canCmd?'':m==='Stop'?`<button class="gp-go" data-gp="start">Start at ${want}°</button>`
      :on&&changed?`<button class="gp-go" data-gp="set">Set ${want}°</button>`:'';
    const modeBtns=!canCmd?'':m==='Stop'?`<button data-gp="prime">Prime 30 g</button>`
      :m==='Error'?`<button data-gp="clear">Clear the error</button><button data-gp="relight">Relight</button>`
      :on?`<button data-gp="smoke"${m==='Smoke'?' class="gp-on" aria-pressed="true"':''}>Smoke</button><button data-gp="smoke_plus" data-on="${g.smoke_plus?0:1}"${g.smoke_plus?' class="gp-on" aria-pressed="true"':''}>Smoke Plus ${g.smoke_plus?'on':'off'}</button><button data-gp="relight">Relight</button><button data-gp="shutdown">Shut down</button>`
      :`<button data-gp="stopnow">Stop</button>`;
    const probes=probesOf(st);
    const lb=pel?.lb_left, lvl=pel?.level!=null?pel.level:lb!=null&&pel?.hopper_lb?Math.round(100*lb/pel.hopper_lb):null, brand=pel?.cfg?.brand||'';
    const pellets=pel?.tracking||lvl!=null?`<div class="gp-pel"><div class="gp-hop" aria-hidden="true"><i style="height:${Math.max(0,Math.min(100,lvl??0))}%"></i></div><div>
      <div><b>${lb!=null?lb+' lb':lvl!=null?lvl+'%':'—'}</b> <span class="gp-sub">${[lvl!=null&&lb!=null?lvl+'% full':'',pel?.burning_lb_hr?'burning '+pel.burning_lb_hr+' lb/hr':'',pel?.refill_by?'refill by '+tm(pel.refill_by):pel?.empty_at?'empty about '+tm(pel.empty_at):''].filter(Boolean).map(esc).join(' · ')}</span></div>
      ${U.brand?`<div class="gp-row" style="margin-top:6px"><input id="gp-brand" value="${esc(brand)}" placeholder="Brand and wood, like Lumberjack hickory" aria-label="Pellets in the hopper"><button data-gp="brandsave">Save</button><button class="gp-quiet" data-gp="brandno">Cancel</button></div>`
        :`<div class="gp-sub">${brand?esc(brand):'Pellets not named yet'} <button class="gp-quiet" data-gp="brand">${brand?'Change':'Name them'}</button></div>`}</div></div>`:'';
    return `<section class="gp" aria-label="${esc(name)} panel">
      <div class="gp-head">${o.hideName?'<span></span>':`<p class="gp-name">${esc(name)}</p>`}<span class="gp-mode"><span class="gp-led ${led}"></span>${esc(mode)}${window.smokeInfo?window.smokeInfo('control'):''}</span></div>
      ${g?.error?`<div class="gp-warn" role="alert"><b>${esc(g.error)}</b></div>`:''}
      ${ctl&&!online?`<div class="gp-warn" role="status"><b>The grill's Pi last checked in ${g.control.minutes_old} min ago.</b> The grill keeps its last setting on its own. Changes can't reach it until the Pi is back.</div>`:''}
      <div class="gp-face">
        <div class="gp-win"><small>Grill</small><div class="gp-num">${f0(pit)}<sup>°</sup></div>${[g?.after_start?'going to '+g.after_start+'° after lighting':'',g?.startup_left?'about '+Math.ceil(g.startup_left/60)+' min of lighting left':''].filter(Boolean).map(t=>`<span class="gp-sub">${esc(t)}</span>`).join('')}${o.noSpark?'':(sp=>sp?sp+'<span class="gp-sub">last hour</span>':'')(spark(st,o,set))}</div>
        <div class="gp-win"><small>${ctl?'Set':'Dial'}</small><div class="gp-num set">${f0(want)}<sup>°</sup></div>
          <div class="gp-step"><button class="gp-round" data-gp="down" aria-label="5 degrees lower">−</button><button class="gp-round" data-gp="up" aria-label="5 degrees higher">+</button><div class="gp-chips">${[180,225,250].map(t=>`<button data-gp-t="${t}"${t===want?' class="gp-on"':''}>${t}</button>`).join('')}</div></div>
          ${changed&&set!=null?`<span class="gp-sub">now ${set}°</span>`:''}</div>
      </div>
      ${main||`<div class="gp-row">${setBtn}${modeBtns}</div>`}
      ${probes.length?`<div class="gp-probes">${probes.map(p=>`<div class="gp-probe"><span>${esc(p.name)}</span><b>${f0(p.v)}°</b><span>${p.target?'to '+p.target+'°':'not in a piece'}</span></div>`).join('')}</div>`:''}
      ${pellets}
      ${U.msg?`<p class="gp-note" role="status"><b>${esc(U.msg)}</b></p>`:''}
      ${last?`<p class="gp-note">Last change: ${esc(last.words)}, ${last.by==='claude'?'by Claude':last.by==='grill'?'at the grill':'from Smoke Book'}: <b>${esc(HOW[last.status]||last.status)}</b>${last.error?'. '+esc(last.error):''}</p>`:''}
      <p class="gp-note">${ctl?(g.can_control?'Changes reach the grill in about 15 seconds and go in the cook log. The knob and buttons on the grill still work.':'This grill\'s link is set to read only.'):'No controller on this smoker. "Dial is on" tells Smoke Book what you set at the grill.'}</p>
    </section>`;
  }
  // root: where the panel is drawn. o: {post(path, body) -> json, refresh(), toast(text)}
  function bind(root,o){
    const st=()=>o.state(), say=t=>{U.msg=t;o.toast?.(t);};
    const send=async body=>{U.busy=true;const j=await o.post('/api/grill/command',body);U.busy=false;say(j?.error||'Sent. The grill answers in about 15 seconds.');U.confirm=null;await o.refresh();};
    root.querySelectorAll('[data-gp],[data-gp-t]').forEach(b=>b.onclick=async e=>{e.preventDefault();e.stopPropagation();
      const a=b.dataset.gp, g=st().grill||{};U.msg='';
      if(b.dataset.gpT){U.want=+b.dataset.gpT;return o.redraw();}
      if(a==='up'||a==='down'){U.want=Math.max(150,Math.min(500,(U.want||225)+(a==='up'?5:-5)));return o.redraw();}
      if(a==='start'){U.confirm='start';return o.redraw();}
      if(a==='shutdown'){U.confirm='shutdown';return o.redraw();}
      if(a==='stopnow'){U.confirm='stop';return o.redraw();}
      if(a==='no'){U.confirm=null;return o.redraw();}
      if(a==='yes'){const c=U.confirm;return send(c==='start'?{action:'start',temp:U.want,confirmed:true}:{action:c==='shutdown'?'shutdown':'stop'});}
      if(a==='set')return send({action:'set_temp',temp:U.want});
      if(a==='smoke')return send({action:'smoke'});
      if(a==='smoke_plus')return send({action:'smoke_plus',on:b.dataset.on==='1'});
      if(a==='relight')return send({action:'relight'});
      if(a==='prime')return send({action:'prime',grams:30});
      if(a==='clear')return send({action:'stop'});
      if(a==='dial'){const j=await o.post('/api/setpoint',{temp:U.want});say(j?.error||'Noted: the dial is on '+U.want+'°.');return o.refresh();}
      if(a==='brand'){U.brand=true;return o.redraw();}
      if(a==='brandno'){U.brand=false;return o.redraw();}
      if(a==='brandsave'){const v=root.querySelector('#gp-brand')?.value||'';const j=await o.post('/api/pellets/settings',{brand:v});U.brand=false;say(j?.error||'Saved.');return o.refresh();}
    });
  }
  // After the grill reports a new setting, the stepper follows it again unless the cook is in the middle of choosing.
  function sync(st){const s=setNow(st);if(!U.confirm&&s!=null&&U.lastSet!==s){U.want=s;U.lastSet=s;}}
  window.GrillPanel={html,bind,sync,state:U};
})();
