// Shared between the dashboard, extension and full log page.
function mountLogFilters(host, names, update) {
  let saved={};
  try { saved=JSON.parse(localStorage.getItem('cook_log_filters'))||{}; }catch{}
  const filter={kind:saved.kind||'All',name:saved.name||'',query:saved.query||''};
  function apply(){
    try {localStorage.setItem('cook_log_filters',JSON.stringify(filter));}catch{}
    host.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.textContent===filter.kind)));
    update(e=>matchesLogEntry(e,filter));
  }
  host.replaceChildren();
  for(const kind of ['All','Notes','Questions','Alarms','Monitor events','Stall']){
    const button=document.createElement('button');button.textContent=kind;button.onclick=()=>{filter.kind=kind;apply()};host.append(button);
  }
  const select=document.createElement('select');select.setAttribute('aria-label','Filter by probe or piece');select.add(new Option('All probes and pieces',''));
  for(const name of new Set([...names,filter.name].filter(Boolean)))select.add(new Option(name,name));
  select.value=filter.name;select.onchange=()=>{filter.name=select.value;apply()};host.append(select);
  const search=document.createElement('input');search.type='search';search.placeholder='Search log';search.setAttribute('aria-label','Search log');search.value=filter.query;
  search.oninput=()=>{filter.query=search.value;apply()};host.append(search);apply();
}
function matchesLogEntry(e,f){
  const kind=e.source==='question'?'Questions':/stall/i.test(e.text)&&e.kind!=='Note'?'Stall':({Note:'Notes',Alarm:'Alarms',Cleared:'Alarms',Monitor:'Monitor events'})[e.kind];
  const hay=e.text.toLowerCase();
  return (f.kind==='All'||kind===f.kind)&&hay.includes(f.query.toLowerCase())&&hay.includes(f.name.toLowerCase());
}
// End shared log filters.
// The slider on the left of each graph zooms the temperature axis: 50 fits the data, up zooms in, down zooms out.
function sliderScale([lo,hi],level){const f=2**((50-(level??50))/25),mid=(lo+hi)/2,half=Math.max(1,(hi-lo)/2*f);return [mid-half,mid+half];}
function visibleScale(values){
  const sorted=[...values].sort((a,b)=>a-b);if(!sorted.length)return [0,100];
  const quantile=q=>{const pos=(sorted.length-1)*q,i=Math.floor(pos);return sorted[i]+(sorted[Math.ceil(pos)]-sorted[i])*(pos-i);};
  return [quantile(.01)-10,quantile(.99)+10];
}
// End graph scale.
// Appearance is local to the browser, never part of a cook's shared settings.
function smokerAppearance(target, updateMeta) {
  const forest='#233321',cream='#FFE8BA',orange='#D44708',tan='#D4A36D',rust='#AB3D20',ink='#292923';
  const palettes={
    dark:{bg:'#1B1E16',panel:'#23281C',panel2:'#2B3123',line:'#394030',text:'#ECE6D6',muted:'#A39E86',olive:'#8E9A5A',brass:'#C9A13B',ember:'#C9672F',selected:'#2A2A1D',alarmBg:'#3A1F17',alarmText:'#FFCCB8'},
    light:{bg:cream,panel:'#FFFDF7',panel2:'#F2DFBA',line:'#887657',text:forest,muted:'#625542',olive:'#435B36',brass:'#795322',ember:orange,selected:'#FFE3C3',alarmBg:'#FCE1D6',alarmText:rust}
  };
  const media=window.matchMedia?.('(prefers-color-scheme: dark)');
  let choice='dark';
  try{const stored=localStorage.getItem('smoker_appearance');if(['light','dark'].includes(stored))choice=stored;}catch{}
  const apply=()=>{
    const mode=choice==='system'?(media?.matches?'dark':'light'):choice;
    target.dataset.appearance=mode;target.style.colorScheme=mode;
    for(const [key,value] of Object.entries(palettes[mode]))target.style.setProperty('--'+key,value);
    if(updateMeta)document.querySelector('meta[name="theme-color"]')?.setAttribute('content',palettes[mode].bg);
  };
  apply();media?.addEventListener?.('change',apply);
  return {bind(select){select.value=choice;select.onchange=()=>{choice=select.value;try{localStorage.setItem('smoker_appearance',choice);}catch{}apply();};},
    destroy(){media?.removeEventListener?.('change',apply);}};
}
// What to say when a page cannot load its data. r is the server's reply, if there was one. Returns [title, text].
function smokeDownText(r){
  if(r&&r.limit){let t='';try{t=new Date(r.resetAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});}catch{}
    return ['The database is at its daily limit','Smoke Book runs on a free database with a daily cap, and today it ran out. It resets'+(t?' at '+t:' this evening')+'. Until then nothing new is recorded and alarms are paused. Saved cooks are safe. This page tries again on its own.'];}
  return ['Could not reach Smoke Book','Check the connection. This page tries again on its own.'];
}
// The left menu every desktop page shares (dashboard, cook log, history, thermometers, settings).
const SMOKE_ICONS={dash:'<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/>',log:'<path d="M6 3.5h12v17H6z"/><path d="M9 8h6M9 12h6M9 16h4"/>',history:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',eye:'<path d="M2.5 12s3.500-6.500 9.500-6.500 9.500 6.500 9.500 6.500-3.500 6.500-9.500 6.500S2.500 12 2.500 12Z"/><circle cx="12" cy="12" r="2.800"/>',friends:'<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c.6-3.300 3-5 6-5s5.400 1.700 6 5"/><path d="M16 5.600a3.200 3.200 0 0 1 0 5.800M17.500 14.800c2 .6 3.200 2.200 3.600 4.700"/>',book:'<path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10.5"/><path d="M9 8.5h5.5"/>',therm:'<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/>',settings:'<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',phone:'<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>',
  fold:'<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/>',
  smokers:'<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  bell:'<path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',belloff:'<path d="M6 16v-5a6 6 0 0 1 9-5.2M18 11v5l1.5 2h-13"/><path d="M10 20.5a2 2 0 0 0 4 0M4 4l16 16"/>'};
const smokeIcon=(k,cls)=>'<svg class="sb-ic'+(cls?' '+cls:'')+'" viewBox="0 0 24 24" aria-hidden="true">'+SMOKE_ICONS[k]+'</svg>';
function smokeShellNav(active,foot){
  // The live cook log sits on the dashboard, so it has no menu line of its own.
  const items=[['dash','/','Dashboard'],['history','/cooks','Past cooks'],['book','/cookbook','Cookbook'],['friends','/feed','Friends'],['smokers','/smokers','Smokers'],['therm','/thermometers','Thermometers'],['settings','/#settings','Settings']];
  return '<a class="sb-brand" href="/"><img src="/logo.svg" alt="Smoke Book" width="112" height="81"></a><nav class="sb-nav" aria-label="Main menu">'
    +items.map(([k,href,label])=>'<a class="sb-link" href="'+href+'" title="'+label+'"'+(k===active?' aria-current="page"':'')+'>'+smokeIcon(k)+'<span>'+label+'</span>'+(k==='friends'&&typeof window!=='undefined'&&window.__sbFriends?'<i class="sb-new" aria-label="Something new from friends"></i>':'')+'</a>').join('')
    +'</nav><div class="sb-foot">'+(foot||'')+'</div><a class="sb-link sb-quiet" href="/phone" title="Phone view">'+smokeIcon('phone')+'<span>Phone view</span></a>'
    +'<a class="sb-link" href="/public" title="Public view: what anyone sees">'+smokeIcon('eye')+'<span>Public view</span></a>'
    +'<button type="button" class="sb-link sb-fold" data-sb-fold title="Collapse or open the menu" aria-label="Collapse or open the menu">'+smokeIcon('fold')+'<span>Collapse menu</span></button>';
}
// The menu folds down to a narrow strip of icons (the default on a tablet). The choice is remembered.
function smokeShellFold(){
  if(window.__sbFold)return;window.__sbFold=1;
  let v=null;try{v=localStorage.getItem('sb_menu');}catch{}
  let small=false;try{small=matchMedia('(max-width:1180px)').matches;}catch{}
  document.documentElement.classList.toggle('sb-mini',v?v==='mini':small);
  document.addEventListener('click',e=>{if(!e.target.closest?.('[data-sb-fold]'))return;const on=document.documentElement.classList.toggle('sb-mini');try{localStorage.setItem('sb_menu',on?'mini':'full');}catch{}});
}
const SMOKE_SHELL_CSS=`
.sb-side{position:fixed;left:0;top:0;bottom:0;width:216px;z-index:5;background:var(--panel,#23281C);border-right:1px solid var(--line,#394030);padding:18px 12px 14px;display:flex;flex-direction:column;gap:4px;overflow:auto;box-sizing:border-box}
.sb-side *{box-sizing:border-box}
.sb-brand{display:flex;justify-content:center;padding:8px 0 20px}.sb-brand img{height:108px;width:auto;display:block;transition:transform .25s ease}.sb-brand:hover img{transform:rotate(-3deg) scale(1.03)}
.sb-nav{display:grid;gap:2px;border:0!important;padding:0!important}
.sb-link{position:relative;display:flex;align-items:center;gap:11px;min-height:42px;padding:9px 12px;border-radius:10px;color:var(--muted,#A39E86);font:600 14px/1.1 "Barlow",system-ui,sans-serif;letter-spacing:.01em;text-decoration:none;transition:background .15s,color .15s}
.sb-new{width:8px;height:8px;border-radius:50%;background:var(--ember,#C9672F);margin-left:auto;flex:none}
.sb-link:hover{background:var(--panel2,#2B3123);color:var(--text,#ECE6D6)}.sb-link:hover .sb-ic{transform:translateX(2px)}
.sb-link[aria-current=page]{background:var(--panel2,#2B3123);color:var(--text,#ECE6D6)}
.sb-link[aria-current=page]::before{content:"";position:absolute;left:0;top:9px;bottom:9px;width:3px;border-radius:2px;background:var(--ember,#C9672F)}
.sb-link:focus-visible{outline:2px solid var(--brass,#C9A13B);outline-offset:1px}
.sb-ic{width:19px;height:19px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;transition:transform .15s}
.sb-foot{margin-top:auto;padding:12px 12px 8px;display:grid;gap:5px;color:var(--muted,#A39E86);font:400 12px/1.35 "Barlow",system-ui,sans-serif}
.sb-foot b{color:var(--text,#ECE6D6);font:700 20px/1 "League Spartan","Barlow",sans-serif;font-variant-numeric:tabular-nums;letter-spacing:.01em}
.sb-foot .sb-warn{color:var(--brass,#C9A13B)}
.sb-quiet{font-weight:500;border-top:1px solid var(--line,#394030);border-radius:0;margin-top:2px}
button.sb-fold,#bm[data-shell] button.sb-fold{font:500 14px/1.1 "Barlow",system-ui,sans-serif;width:100%;min-height:42px;border:0;border-radius:10px;background:none;box-shadow:none;color:var(--muted,#A39E86);cursor:pointer;justify-content:flex-start;text-align:left;min-width:0;padding:9px 12px}
button.sb-fold:hover,#bm[data-shell] button.sb-fold:hover{background:var(--panel2,#2B3123);color:var(--text,#ECE6D6);transform:none}
body.sb-shell{padding-left:216px}
@media (min-width:901px){
  .sb-mini .sb-side{width:64px;padding:14px 8px}.sb-mini .sb-link span,.sb-mini .sb-foot{display:none}.sb-mini .sb-link,.sb-mini #bm[data-shell] button.sb-fold{justify-content:center;padding:9px 0}
  .sb-mini .sb-brand{padding:2px 0 12px}.sb-mini .sb-brand img{height:auto;width:46px}.sb-mini .sb-quiet{margin-top:auto}
  .sb-mini body.sb-shell,.sb-mini #bm[data-shell]{padding-left:64px}.sb-mini #bm[data-shell] .bm-wrap{max-width:none}
}
@media (max-width:900px){
  .sb-side{position:sticky;top:0;bottom:auto;width:auto;flex-direction:row;align-items:center;padding:8px 12px;border-right:0;border-bottom:1px solid var(--line,#394030);overflow-x:auto}
  .sb-brand{padding:0 8px 0 0}.sb-brand img{height:34px}.sb-nav{display:flex}.sb-link span{display:none}.sb-link{padding:9px 11px}.sb-link[aria-current=page]::before{left:9px;right:9px;top:auto;bottom:3px;width:auto;height:3px}
  .sb-foot,.sb-fold{display:none!important}.sb-quiet{border:0;margin-left:auto}
  body.sb-shell{padding-left:0}
}
@media (prefers-reduced-motion:reduce){.sb-side *{transition:none!important;animation:none!important}}
`;
// For the plain pages (cook log, history, thermometers): add the menu beside the page.
function mountSmokeShell(active){
  if(document.querySelector('.sb-side'))return;
  try{if(matchMedia('(max-width:700px)').matches)return;}catch{}   // phones have their own bar
  const style=document.createElement('style');style.textContent=SMOKE_SHELL_CSS;document.head.append(style);
  const side=document.createElement('aside');side.className='sb-side';side.innerHTML=smokeShellNav(active);
  document.body.prepend(side);document.body.classList.add('sb-shell');smokeShellFold();
}
// End appearance.
// Smoke Book — dashboard for a ThermoWorks Signals (4 channels).
// Two modes:
//  - Extension mode: runs on cloud.thermoworks.com/home, reads the live dashboard, alarms from this computer.
//  - Cloud mode (window.SMOKER_REMOTE set): runs on the Cloudflare website; readings, alarms and phone alerts come from the server.
(() => {
  const VERSION = 7.0;
  const R = window.SMOKER_REMOTE || null; // cloud mode
  const TOPIC = (() => { try { let t = localStorage.getItem('bm_topic'); if (!t) { t = 'smoker-' + Math.random().toString(36).slice(2, 12); localStorage.setItem('bm_topic', t); } return t; } catch (e) { return 'smoker-monitor'; } })();
  const LS = 'bm_settings_v2', LOGK = 'bm_log_v1', HIDE = 'bm_hidden', SEL = 'bm_sel', RANGE = 'bm_range', STALL = 'bm_stall', LEAD = 'bm_leader', NOTES = 'bm_notes', EVK = 'bm_events';
  const STALL_LO = 150, STALL_HI = 170;   // typical brisket stall band (°F)
  const STALL_MIN_H = 2, STALL_MAX_H = 6; // typical stall length (hours)

  const defaults = {
    ch: {
      1: { name: 'Pit', role: 'pit', on: true, hardLow: 180, low: 225, high: 290, hardHigh: 325, target: null },
      2: { name: 'Meat 1', role: 'meat', on: true, hardLow: null, low: null, high: null, hardHigh: 195, target: 203 },
      3: { name: 'Meat 2', role: 'meat', on: true, hardLow: null, low: null, high: null, hardHigh: 195, target: 203 },
      4: { name: 'Meat 3', role: 'meat', on: true, hardLow: null, low: null, high: null, hardHigh: 195, target: 203 },
    },
    sustainMin: 10, staleMin: 10, flameout: true, pushover: { user: '', token: '' }, v4: true,
  };

  const ME = Math.random().toString(36).slice(2);
  const leaderFree = () => { if (R) return true; try { const l = JSON.parse(localStorage.getItem(LEAD)); return !l || l.id === ME || Date.now() - l.t > 20000; } catch (e) { return true; } };
  const beat = () => { if (R) return; try { localStorage.setItem(LEAD, JSON.stringify({ id: ME, t: Date.now() })); } catch (e) {} };
  let otherNote = null;

  function loadSettings() {
    if (R) return R.settings;
    let S; try { S = JSON.parse(localStorage.getItem(LS)); } catch (e) {}
    if (!S || !S.ch) return JSON.parse(JSON.stringify(defaults));
    if (!S.v4) { // one-time upgrade from v3: roles, finish targets, probe 4 becomes the flat
      [1, 2, 3, 4].forEach(n => { S.ch[n] = Object.assign({}, defaults.ch[n], S.ch[n]); S.ch[n].role = defaults.ch[n].role; if (S.ch[n].target == null) S.ch[n].target = defaults.ch[n].target; });
      
      S.pushover = S.pushover || { user: '', token: '' }; S.v4 = true;
    }
    return S;
  }

  function start() {
    if (window.__BM && window.__BM.destroy) window.__BM.destroy();
    if (document.getElementById('bm')) return;
    const S = loadSettings();
    // A past cook being replayed (cloud only): the clock is wherever the timeline is, and nothing live runs.
    const RP = R && R.replay || null, clock = () => RP ? RP.at : Date.now();
    // SH is set when the past cook belongs to someone else (a friend's, or this site's public copy): look, don't touch.
    const SH = RP && RP.shared || null;
    const save = () => { if (R) { R.post('/api/settings', S); return; } try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) {} };
    if (!R) save();

    const st = {
      vals: { 1: null, 2: null, 3: null, 4: null }, lastChange: clock(), lastSig: '',
      alarms: {}, acked: {}, lastPush: {}, lastStatusPush: clock(), since: {}, warn: {},
      audio: null, siren: null, timers: [], wake: null, events: R ? R.events : (() => { try { return JSON.parse(localStorage.getItem(EVK)) || []; } catch (e) { return []; } })(),
      hist: { 1: [], 2: [], 3: [], 4: [] },
      sel: +(localStorage.getItem(SEL) || 1), range: localStorage.getItem(RANGE) || '3h',
      stall: RP ? {} : (() => { try { return JSON.parse(localStorage.getItem(STALL)) || {}; } catch (e) { return {}; } })(),
      pts: [], hard: {},
      notes: R ? R.notes : (() => { try { return JSON.parse(localStorage.getItem(NOTES)) || []; } catch (e) { return []; } })(),
    };
    if (![1, 2, 3, 4].includes(st.sel)) st.sel = 1;
    st.rpTab = 'overview'; st.logOpen = !RP; st.heatOpen = !RP; st.ctlOpen = !RP; // a past cook opens on its Overview, with the dropdowns shut
    if (RP) st.range = 'all';
    if (S.flameout == null) S.flameout = true;
    try {
      const cut = clock() - 3 * 3600e3;
      loadLog().forEach(r => { const t = Date.parse(r[0]); if (t >= cut) [1, 2, 3, 4].forEach(n => { if (r[n] != null) st.hist[n].push({ t, v: r[n] }); }); });
    } catch (e) {}

    // ---------- styles ----------
    const css = `
#bm{--bg:#1B1E16;--panel:#23281C;--panel2:#2B3123;--line:#394030;--text:#ECE6D6;--muted:#A39E86;--olive:#8E9A5A;--brass:#C9A13B;--ember:#C9672F;--maroon:#8E2A24;
  position:fixed;inset:0;z-index:2147483640;background:var(--bg);color:var(--text);overflow:auto;
  font:400 15px/1.45 "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
#bm *{box-sizing:border-box}
#bm .bm-appearance{display:inline-flex;align-items:center;gap:6px;color:var(--muted)}#bm select{font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:7px;padding:5px}
#bm[data-appearance=light] .bm-kind.k-Note{background:#ead69c;color:#3a3020}
#bm[data-appearance=light] .bm-pitlight span{filter:brightness(.55)}
body:has(#bm[data-appearance=light]) dialog:has(form fieldset),body:has(#bm[data-appearance=light]) #bmstart{background:#f5f1e7;color:#262c22;color-scheme:light}
body:has(#bm[data-appearance=light]) #bmstart>div{color:#505440!important}
#bm svg [stroke="#ECE6D6"]{stroke:var(--text)}#bm svg [stroke="#394030"],#bm svg [stroke="#2F3527"]{stroke:var(--line)}
#bm svg [fill="#A39E86"]{fill:var(--muted)}#bm svg [fill="#C9A13B"]{fill:var(--brass)}#bm svg [fill="#8E9A5A"]{fill:var(--olive)}
#bm svg [fill="#C9672F"]{fill:var(--ember)}#bm svg [stroke="#C9672F"]{stroke:var(--ember)}

#bm nav{display:inline-flex;border:1px solid var(--line);border-radius:9px;padding:2px;gap:2px}#bm nav button{border:0;border-radius:7px}#bm nav [aria-pressed=true]{background:var(--panel2);box-shadow:inset 0 -2px 0 var(--ember)}
#bm .bm-pieces{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:12px;align-items:start}
#bm .bm-piece{background:var(--panel);border:1px solid var(--line);border-top:3px solid var(--ember);border-radius:12px;padding:20px}
#bm .bm-piece h2{font:900 clamp(24px,4vw,36px)/1.15 "Fraunces",Georgia,serif;letter-spacing:-.02em;margin:0}#bm .bm-piece h2 strong{font:700 clamp(36px,5vw,52px)/1 "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif}#bm .bm-piece p:empty{display:none}
#bm .bm-cookbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--muted);font-size:14px}#bm .bm-cookbar b{color:var(--text);font-weight:600;font-size:16px;margin-right:4px}
#bm .bm-cookbar button,#bm .bm-cookbar a.bm-btn,#bm .bm-zoom button,#bmfilters button,#bm nav button{padding:6px 11px;font-size:13px;min-height:34px;background:transparent}
#bm .bm-cookbar .bm-right{margin-left:auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
#bm .bm-zoom{display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-top:6px}#bm .bm-zoom details{margin:0 0 0 8px}
#bmfilters button[aria-pressed=true]{background:var(--panel2);border-color:var(--muted)}#bmfilters{margin-bottom:8px}#bmfilters select,#bmfilters input{min-height:34px;font-size:13px;background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:7px;padding:4px 8px}
#bm .bm-card.bm-haspiece{box-shadow:inset 4px 0 0 var(--pc)}#bm .bm-card.bm-haspiece.bm-sel{box-shadow:inset 4px 0 0 var(--pc),inset 0 -3px 0 var(--ember)}
#bm .bm-tag{font-size:13px;font-weight:600;color:var(--pc);margin-top:6px}
#bm .bm-side .bm-piece{background:none;border:0;padding:0}#bm .bm-side .bm-piece h2{font:600 22px/1.15 "Avenir Next Condensed","Barlow",sans-serif}#bm .bm-side .bm-piece h2 strong{font:inherit}#bm .bm-side .bm-piece p{margin:6px 0;font-size:14px}
dialog.bm-dlg{box-sizing:border-box;background:#23281C;color:#ECE6D6;border:1px solid #505943;border-radius:14px;padding:18px 20px;font:15px/1.45 'Avenir Next',Avenir,system-ui,sans-serif;max-width:min(94vw,720px)}dialog.bm-dlg::backdrop{background:rgba(0,0,0,.6)}dialog.bm-dlg h2{margin:0 0 6px}dialog.bm-dlg button,dialog.bm-dlg input,dialog.bm-dlg select{font:inherit;color:#ECE6D6;background:#2E3425;border:1px solid #505943;border-radius:8px;padding:6px 12px;min-height:36px}dialog.bm-dlg label{display:block;margin:6px 0}
#bm .bm-finished{display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;color:var(--muted);font-size:14px}#bm .bm-finished b{color:var(--text)}#bm .bm-finished button{padding:4px 10px;min-height:30px;font-size:13px;background:transparent}
#bm .bm-pitlight{padding:14px 18px;border:1px solid #505943;border-radius:10px;font-size:20px}
#bm [hidden]{display:none!important}#bm .bm-pieces{display:none}
#bm[data-view=simple] .bm-wrap{max-width:760px}#bm .bm-lastalarm{margin:0;color:var(--muted)}
#bm select,#bm input,#bm button{max-width:100%}#bmfilters{display:flex;flex-wrap:wrap;gap:5px}
dialog:has(form fieldset){box-sizing:border-box;max-height:85vh;max-width:min(440px,94vw);overflow:auto;border-radius:14px;border:1px solid #5c634f;background:#272c20;color:#eee6d5;font:16px system-ui}
dialog:has(form fieldset) label{display:block;margin:9px 0}dialog:has(form fieldset) input:not([type=checkbox]),dialog:has(form fieldset) select{max-width:100%;box-sizing:border-box;display:block;width:100%;font:inherit}
#bm .bm-wrap{max-width:1320px;margin:0 auto;padding:26px 32px 90px;display:grid;gap:18px}
#bm header{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
#bm h1{margin:0;font:900 32px/1.05 "Fraunces",Georgia,serif;letter-spacing:-.02em}#bm .bm-logo{height:68px;width:auto;display:block}#bm .bm-logo+h1{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
#bm .bm-clock{color:var(--muted);font-variant-numeric:tabular-nums}
#bm .bm-actions{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap}
#bm button{font:600 14px/1 "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;color:var(--text);background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:10px 14px;cursor:pointer}
#bm button:hover,#bm a.bm-btn:hover{border-color:var(--muted)}
#bm a.bm-btn{font:600 14px/1 "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;color:var(--text);background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:10px 14px;text-decoration:none;display:inline-block}
#bm button:focus-visible,#bm input:focus-visible,#bm .bm-card:focus-visible{outline:2px solid var(--brass);outline-offset:2px}
#bm .bm-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
@media (max-width:1000px){#bm .bm-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:600px){#bm .bm-wrap{padding:16px 14px 70px;gap:14px}#bm .bm-temp{font-size:46px}#bm .bm-card{padding:12px 12px 10px}#bm .bm-actions{margin-left:0}#bm .bm-notebar{max-width:none}#bm svg.bm-big{height:240px}#bm .bm-log li{grid-template-columns:70px 1fr;}#bm .bm-log li span:last-child{grid-column:1/-1}}
#bm .bm-hasslider{display:grid;grid-template-columns:30px minmax(0,1fr);align-items:stretch;gap:6px}#bm .bm-has2{grid-template-columns:30px minmax(0,1fr) 30px}#bm .bm-tslider{accent-color:var(--olive,#8E9A5A)}#bm .bm-yslider{writing-mode:vertical-lr;direction:rtl;width:30px;height:auto;min-height:200px;margin:0;accent-color:var(--ember,#C9672F);cursor:ns-resize}#bm .bm-devrow{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}#bm .bm-rename{padding:4px 10px;min-height:30px;font-size:13px;background:transparent}#bm .bm-devhead{margin:0;color:var(--muted);font-size:14px}#bm .bm-devhead b{color:var(--text)}#bm .bm-allsvg{width:100%;height:auto;display:block}#bm .bm-allprobes{display:block;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:20px 22px}#bm .bm-allprobes .bm-legend{display:flex;flex-wrap:wrap;gap:4px 16px;color:var(--muted);font-size:13px;margin:8px 0 0}#bm .bm-finished small{flex-basis:100%;font-size:12px}#bm .bm-devtabs{margin:0}#bm .bm-devtabs button{min-width:96px}#bm .bm-ovencards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}@media (max-width:1000px){#bm .bm-ovencards{grid-template-columns:repeat(2,minmax(0,1fr))}}#bm .bm-oven .bm-card{cursor:default}#bm .bm-oven .bm-legend{display:flex;flex-wrap:wrap;gap:4px 16px;color:var(--muted);font-size:13px;margin:6px 0 0}#bm .bm-oven svg{width:100%;height:300px;display:block;margin-top:14px;background:var(--panel);border:1px solid var(--line);border-radius:14px}
#bm .bm-card{position:relative;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:16px 18px 14px;cursor:pointer;transition:border-color .15s,background .15s}
#bm .bm-card:hover{border-color:#566048}
#bm .bm-card.bm-sel{border-color:var(--ember);background:var(--selected);box-shadow:inset 0 -3px 0 var(--ember)}
#bm .bm-card.bm-warn .bm-chip{color:var(--brass);border-color:rgba(201,161,59,.5)}
#bm .bm-card.bm-alarm{border-color:#D2553A;background:var(--alarmBg)}
#bm .bm-top{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
#bm .bm-bell{position:absolute;top:10px;right:10px;padding:2px 6px;min-height:28px;font-size:15px;line-height:1;background:transparent;border-color:transparent}#bm .bm-bell[aria-pressed=false]{border-color:var(--brass);background:var(--panel2)}#bm .bm-card .bm-ch{margin-right:42px}#bm .bm-piece{position:relative}#bm .bm-piece h2{padding-right:40px}#bm .bm-alarmctl{display:inline-flex;align-items:center;gap:6px;color:var(--muted);font-size:13px}#bm .bm-alarmsoff{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;background:var(--panel2);border:2px solid var(--brass);border-radius:12px;padding:12px 16px}#bm .bm-alarmsoff b{color:var(--brass);font-size:16px}#bm .bm-alarmsoff button{margin-left:auto}
#bm .bm-ch{color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
#bm input.bm-nm{background:transparent;color:var(--text);border:0;border-bottom:1px dashed transparent;font:600 16px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;padding:0;width:100%;min-width:0}
#bm input.bm-nm:hover,#bm input.bm-nm:focus{border-bottom-color:var(--muted);outline:none}
#bm .bm-temp{font:600 clamp(40px,7vw,64px)/1 "Avenir Next Condensed","DIN Condensed","Barlow","Helvetica Neue",sans-serif;font-variant-numeric:tabular-nums;letter-spacing:-.01em;margin:8px 0 2px}
#bm .bm-temp small{font-size:.42em;color:var(--muted);vertical-align:.95em;margin-left:2px}
#bm .bm-chip{display:inline-block;font-size:13px;color:var(--olive);border:1px solid rgba(142,154,90,.45);border-radius:999px;padding:2px 10px;margin-top:2px}
#bm .bm-line2{color:var(--muted);font-size:13px;margin-top:6px;min-height:19px}
#bm svg.bm-mini{display:block;width:100%;height:42px;margin-top:8px}
#bm .bm-detail{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:18px;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:20px 22px}
@media (max-width:1000px){#bm .bm-detail{grid-template-columns:1fr}}
#bm .bm-dhead{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;margin-bottom:8px}
#bm .bm-dhead h2{margin:0;font:600 22px/1.1 "Avenir Next Condensed","Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif}
#bm .bm-ranges{margin-left:auto;display:flex;gap:4px}
#bm .bm-ranges button{padding:6px 10px;font-size:13px;background:transparent}
#bm .bm-ranges button[aria-pressed=true]{background:var(--panel2);border-color:var(--muted)}
#bm .bm-graph{position:relative}
#bm svg.bm-big{display:block;width:100%;height:320px}
#bm .bm-tip{position:absolute;pointer-events:none;background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-size:13px;white-space:nowrap;transform:translate(-50%,-115%);display:none}
#bm .bm-side h3{margin:0 0 8px;font:600 15px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;color:var(--muted)}
#bm dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0 0 16px;font-size:14px}
#bm dt{color:var(--muted)} #bm dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}
#bm .bm-note{font-size:13px;color:var(--muted);line-height:1.5;border-left:2px solid var(--line);padding-left:10px;margin:0 0 16px}
#bm .bm-eta{font:600 22px/1.2 "Avenir Next Condensed","Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;margin:0 0 4px}
#bm details{margin-top:4px;color:var(--muted);font-size:13px}
#bm summary{cursor:pointer;list-style:none;padding:4px 0}
#bm summary::-webkit-details-marker{display:none}
#bm summary::before{content:"+ "} #bm details[open] summary::before{content:"\\2013 "}
#bm .bm-lims{display:grid;grid-template-columns:1fr auto auto;gap:8px 8px;align-items:center;margin-top:8px}
#bm input[type=number],#bm input.bm-key{width:72px;background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:500 14px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif}
#bm input.bm-key{width:100%}
#bm .bm-notebar{display:flex;gap:8px;align-items:center;flex:1 1 320px;max-width:460px}
#bm input.bm-notein{flex:1;background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:9px 12px;font:500 14px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif}
#bm footer{display:flex;gap:26px;flex-wrap:wrap;color:var(--muted);font-size:13px;border-top:1px solid var(--line);padding-top:14px}
#bm footer .bm-bad{color:var(--brass)}
#bm .bm-tip.bm-tipnote{white-space:normal;width:300px;transform:translate(-50%,0);line-height:1.4;padding:9px 11px}
#bm .bm-tip.bm-tipnote b{color:var(--brass)} #bm .bm-tip.bm-tipnote span{color:var(--muted);font-size:12px}
#bm .bm-log{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px 22px}
#bm .bm-log h2{margin:0 0 10px;font:600 20px/1.1 "Avenir Next Condensed","Barlow",sans-serif}
#bm .bm-log ol{list-style:none;margin:0;padding:0;max-height:380px;overflow:auto}
#bm .bm-log li{display:grid;grid-template-columns:86px 78px 1fr;gap:12px;padding:7px 0;border-top:1px solid var(--line);font-size:14px;align-items:baseline}
#bm .bm-log li:first-child{border-top:0}
#bm .bm-log time{color:var(--muted);font-variant-numeric:tabular-nums}
#bm .bm-kind{font-size:12px;border-radius:999px;padding:1px 8px;justify-self:start;border:1px solid var(--line);color:var(--muted)}
#bm .bm-kind.k-Note{color:#1B1E16;background:var(--brass);border-color:var(--brass)}
#bm .bm-kind.k-Alarm{color:var(--alarmText);border-color:#8E2A24}
#bm .bm-kind.k-Cleared{color:var(--olive);border-color:rgba(142,154,90,.45)}
#bmalarm{position:fixed;left:0;right:0;top:0;z-index:2147483647;background:#8E2A24;color:#fff;display:flex;align-items:center;gap:20px;padding:18px 32px;font:600 22px/1.25 "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;box-shadow:3px 3px 0 #292923}
#bmalarm button{margin-left:auto;font:700 18px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;background:#fff;color:#5A1712;border:0;border-radius:10px;padding:14px 22px;cursor:pointer}
#bmflash{position:fixed;inset:0;z-index:2147483645;pointer-events:none;background:#C4362B;opacity:0;transition:opacity .15s}
#bmstart{position:fixed;inset:0;z-index:2147483647;background:rgba(20,22,16,.94);display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;color:#ECE6D6;font:500 17px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;text-align:center;padding:24px}
#bm :is(button,select,a.bm-btn),#bmstart button{min-height:44px;min-width:44px}
#bm #cook-action,#bmaddnote{background:#233321;color:#FFE8BA;border-color:var(--muted)}
#bmstart button{font:700 22px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;padding:18px 34px;border-radius:12px;border:0;background:#8E9A5A;color:#1C1F17;cursor:pointer}
#bmshow{position:fixed;right:20px;bottom:20px;z-index:2147483647;font:600 14px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;background:#23281C;color:#ECE6D6;border:1px solid #394030;border-radius:999px;padding:10px 16px;cursor:pointer}
#bm .bm-ic{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:block;transform-origin:50% 12%}
#bm .bm-bell{color:var(--brass)}#bm .bm-bell[aria-pressed=false]{color:var(--muted)}
#bm .bm-bell:hover .bm-ic,#bm .bm-alarmctl:hover .bm-ic{animation:bmbell .7s ease-in-out}
@keyframes bmbell{0%,100%{transform:rotate(0)}20%{transform:rotate(14deg)}40%{transform:rotate(-11deg)}60%{transform:rotate(7deg)}80%{transform:rotate(-4deg)}}
#bm dl>div{display:contents}
#bm .bm-about{margin-top:10px}#bm .bm-about .bm-note{margin:8px 0 0}
/* ----- website layout: left menu, top bar, tidy panels (the extension overlay keeps the plain layout) ----- */
${SMOKE_SHELL_CSS}
#bm[data-shell]{padding-left:216px;--head:"League Spartan","Barlow",system-ui,sans-serif;font-family:"Barlow","Avenir Next","Helvetica Neue",system-ui,sans-serif}
#bm[data-shell] .bm-wrap{max-width:1240px;margin:0;padding:22px 34px 70px;gap:16px}
#bm[data-shell][data-view=simple] .bm-wrap{max-width:900px}
#bm[data-shell] .bm-bar{display:flex;align-items:flex-end;gap:14px 20px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid var(--line)}
#bm[data-shell] .bm-title{min-width:0;flex:1 1 260px}
#bm[data-shell] .bm-eyebrow,#bm[data-shell] .bm-side h3,#bm[data-shell] .bm-set h2,#bm[data-shell] .bm-log h2,#bm[data-shell] .bm-devhead b{font:700 12px/1.2 var(--head);letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
#bm[data-shell] .bm-eyebrow{display:flex;align-items:center;gap:8px}#bm[data-shell] .bm-live{width:8px;height:8px;border-radius:50%;background:var(--olive);box-shadow:0 0 0 0 rgba(142,154,90,.5);animation:bmpulse 2.4s ease-out infinite}
@keyframes bmpulse{0%{box-shadow:0 0 0 0 rgba(142,154,90,.45)}70%,100%{box-shadow:0 0 0 9px rgba(142,154,90,0)}}
#bm[data-shell] h1{font:800 30px/1.05 var(--head);letter-spacing:.01em;text-transform:uppercase;margin:6px 0 0;overflow-wrap:anywhere}
#bm[data-shell] .bm-baract{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#bm[data-shell] .bm-hint{color:var(--brass);font-size:14px}
#bm[data-shell] .bm-tools{display:flex;align-items:center;gap:10px 14px;flex-wrap:wrap}
#bm[data-shell] .bm-tools .bm-right{margin-left:auto;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
#bm[data-shell] .bm-notebar{flex:1 1 300px;max-width:560px}
#bm[data-shell] button,#bm[data-shell] a.bm-btn{font:600 14px/1 "Barlow",system-ui,sans-serif;border-radius:999px;padding:10px 16px;background:transparent;border:1px solid var(--line);color:var(--text);transition:border-color .15s,background .15s,color .15s,transform .12s;display:inline-flex;align-items:center;justify-content:center;gap:7px}
#bm[data-shell] button:hover,#bm[data-shell] a.bm-btn:hover{border-color:var(--muted);background:var(--panel2)}
#bm[data-shell] button:active,#bm[data-shell] a.bm-btn:active{transform:scale(.97)}
#bm[data-shell] button:disabled{opacity:.45;cursor:default}
#bm[data-shell] .bm-primary,#bm[data-shell] #bmaddnote{background:var(--text);color:var(--bg);border-color:var(--text);font-weight:700}
#bm[data-shell] .bm-primary:hover,#bm[data-shell] #bmaddnote:hover{background:var(--text);filter:brightness(1.08)}
#bm[data-shell] #cook-action:not(.bm-primary){background:transparent;color:var(--text);border-color:var(--line)}
#bm[data-shell] .bm-attn{border-color:var(--brass);color:var(--brass)}
#bm[data-shell] input.bm-notein{border-radius:999px;padding:11px 16px;background:var(--panel);min-height:44px;transition:border-color .15s}
#bm[data-shell] input.bm-notein:focus{border-color:var(--muted);outline:none}
#bm[data-shell] nav:not(.sb-nav){border-radius:999px;padding:3px}#bm[data-shell] nav:not(.sb-nav) button{border:0;border-radius:999px;min-height:36px;padding:6px 14px}
#bm[data-shell] nav:not(.sb-nav) [aria-pressed=true]{background:var(--text);color:var(--bg);box-shadow:none}
#bm[data-shell] .bm-alarmctl{gap:8px;color:var(--brass)}#bm[data-shell] .bm-alarmctl select{border-radius:999px;padding:8px 12px;min-height:40px;color:var(--text)}
#bm[data-shell] select{border-radius:10px;padding:8px 10px}
#bm .bm-strip{display:flex;flex-wrap:wrap;align-items:center;gap:10px 22px;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:12px 18px}#bm .bm-stripname{display:flex;align-items:center;gap:10px;color:var(--text);text-decoration:none;margin-right:auto}#bm .bm-stripname:hover b{text-decoration:underline;text-underline-offset:3px}#bm .bm-stripname .bm-ic{width:26px;height:26px;color:var(--ember,#C9672F)}#bm .bm-stripname span,#bm .bm-stripbit{display:flex;flex-direction:column;line-height:1.2}#bm .bm-stripname b{font-size:18px}#bm .bm-strip small{color:var(--muted);font-size:12px}#bm .bm-stripbit b{font-size:17px}#bm .bm-addthermo{position:relative}#bm .bm-addthermo summary{cursor:pointer;color:var(--muted);font-size:14px;list-style:none;padding:4px 8px}#bm .bm-addthermo summary::-webkit-details-marker{display:none}#bm .bm-addthermo[open] summary{color:var(--text)}#bm .bm-addthermo>div{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}#bm .bm-addthermo small{color:var(--muted);font-weight:400}
#bm[data-shell] .bm-devrow{gap:8px 14px}#bm[data-shell] .bm-rename{border:0;padding:4px 8px;min-height:30px;min-width:0;color:var(--muted);text-decoration:underline;text-underline-offset:3px;font-weight:500}
#bm[data-shell] .bm-devhead{font-size:13px}
#bm[data-shell] .bm-card{border-radius:18px;padding:16px 18px 14px;transition:border-color .15s,background .15s,transform .18s ease,box-shadow .18s}
#bm[data-shell] .bm-card:hover{transform:translateY(-2px);box-shadow:0 8px 20px -14px #000}
#bm[data-shell] .bm-card.bm-sel:hover{box-shadow:inset 0 -3px 0 var(--ember),0 8px 20px -14px #000}#bm[data-shell] .bm-card.bm-haspiece.bm-sel:hover{box-shadow:inset 4px 0 0 var(--pc),inset 0 -3px 0 var(--ember),0 8px 20px -14px #000}#bm[data-shell] .bm-card.bm-haspiece:hover{box-shadow:inset 4px 0 0 var(--pc),0 8px 20px -14px #000}
#bm[data-shell] input.bm-nm{font:700 13px/1.2 var(--head);letter-spacing:.1em;text-transform:uppercase}
#bm[data-shell] .bm-temp{font:700 clamp(40px,5vw,58px)/1 var(--head);letter-spacing:0;margin:10px 0 4px}#bm[data-shell] .bm-temp small{font:600 15px/1 "Barlow",sans-serif;vertical-align:1.5em;margin-left:4px}
#bm .sb-nav{display:grid}#bm[data-shell] .bm-devhead{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0}
#bm[data-shell] .bm-card small{color:var(--muted);font-size:12px}
#bm[data-shell] .bm-card .bm-bell,#bm[data-shell] .bm-piece .bm-bell{border:0;min-width:34px;min-height:34px;padding:0;border-radius:50%;top:10px;right:10px}
#bm[data-shell] .bm-bell[aria-pressed=false]{background:var(--panel2)}
#bm[data-shell] .bm-detail{border-radius:20px;padding:20px 22px;grid-template-columns:minmax(0,1fr) 320px;gap:22px}
@media (max-width:1180px){#bm[data-shell] .bm-detail{grid-template-columns:1fr}}
#bm[data-shell] .bm-dhead h2{font:800 22px/1.1 var(--head);letter-spacing:.03em;text-transform:uppercase}
#bm[data-shell] .bm-ranges button,#bm[data-shell] .bm-zoom button{padding:6px 12px;min-height:34px;font-size:13px}
#bm[data-shell] .bm-ranges button[aria-pressed=true]{background:var(--text);color:var(--bg);border-color:var(--text)}
#bm[data-shell] .bm-side{border-left:1px solid var(--line);padding-left:22px;display:grid;gap:14px;align-content:start}
@media (max-width:1180px){#bm[data-shell] .bm-side{border-left:0;padding-left:0;border-top:1px solid var(--line);padding-top:16px}}
#bm[data-shell] .bm-side h3{margin:0}#bm[data-shell] .bm-side p{margin:0}
#bm[data-shell] dl{grid-template-columns:1fr 1fr;gap:8px;margin:0}
#bm[data-shell] dl>div{display:grid;gap:3px;background:var(--panel2);border-radius:12px;padding:9px 12px;min-width:0}
#bm[data-shell] dt{font-size:12px}#bm[data-shell] dd{text-align:left;font:700 19px/1.1 var(--head)}#bm[data-shell] dd small{font:400 12px "Barlow",sans-serif;color:var(--muted)}
#bm[data-shell] .bm-setnow{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}#bm[data-shell] .bm-setnow span{color:var(--muted);font-size:13px}#bm[data-shell] .bm-setnow button{margin-left:auto;padding:6px 14px;min-height:34px;font-size:13px;align-self:center}
#bm[data-shell] .bm-eta{font:700 26px/1.1 var(--head);margin:0}
#bm[data-shell] .bm-setstats{list-style:none;padding:0!important;margin:0!important;display:grid;gap:8px}
#bm[data-shell] .bm-setstats li{background:var(--panel2);border-radius:12px;padding:10px 12px;display:grid;gap:4px;font-size:14px}
#bm[data-shell] .bm-setstats small{color:var(--muted);font-size:12.5px;line-height:1.45}
#bm[data-shell] .bm-setstats .bm-chip{margin:0 0 0 6px}
#bm[data-shell] details{margin:0}#bm[data-shell] summary{font-size:13px;color:var(--muted);transition:color .15s}#bm[data-shell] summary:hover{color:var(--text)}
#bm[data-shell] .bm-note{border-left:0;padding-left:0;font-size:13px}
/* piece cards */
#bm[data-shell] .bm-pieces{gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr))}
#bm[data-shell] .bm-piece{border:1px solid var(--line);border-top:1px solid var(--line);border-radius:20px;padding:18px;display:grid;gap:12px;transition:transform .18s ease,border-color .15s}
#bm[data-shell] .bm-pieces .bm-piece:hover{transform:translateY(-2px);border-color:var(--muted)}
#bm[data-shell] .bm-side .bm-piece{border:0;padding:0;border-radius:0}
#bm[data-shell] .bm-phead{display:flex;align-items:center;gap:16px;padding-right:34px}
#bm[data-shell] .bm-piece h2,#bm[data-shell] .bm-side .bm-piece h2{font:800 20px/1.1 var(--head);letter-spacing:.04em;text-transform:uppercase;margin:0 0 6px;padding:0}
#bm[data-shell] .bm-pdone{margin:8px 0 0;font:600 15px/1.3 "Barlow",sans-serif}#bm[data-shell] .bm-sub{margin:2px 0 0;color:var(--muted);font-size:13px}
#bm[data-shell] .bm-facts{list-style:none;margin:0;padding:0;display:grid;gap:5px;color:var(--muted);font-size:13.5px;line-height:1.4}
#bm[data-shell] .bm-facts li{padding-left:14px;position:relative}#bm[data-shell] .bm-facts li::before{content:"";position:absolute;left:0;top:.6em;width:5px;height:5px;border-radius:50%;background:var(--line)}
#bm[data-shell] .bm-facts b{color:var(--text)}
#bm[data-shell] .bm-pact{display:flex;gap:8px;flex-wrap:wrap;margin:0}#bm[data-shell] .bm-pact button{padding:8px 14px;min-height:38px;font-size:13px}#bm[data-shell] .bm-pact .bm-ghost{border-color:transparent;color:var(--muted);margin-left:auto}
#bm .bm-ring{position:relative;flex:none;width:92px;height:92px;display:grid;place-items:center;text-align:center}
#bm .bm-ring svg{position:absolute;inset:0;width:100%;height:100%}#bm .bm-ring circle{fill:none;stroke-width:7}#bm .bm-ring .t{stroke:var(--line)}
#bm .bm-ring .v{stroke:var(--ember);stroke-linecap:round;stroke-dasharray:var(--c);stroke-dashoffset:var(--o);transition:stroke-dashoffset .8s ease}
#bm .bm-ring b{position:relative;font:700 25px/1 "League Spartan","Barlow",sans-serif;font-variant-numeric:tabular-nums;margin-top:-8px}#bm .bm-ring b i{position:absolute;left:100%;top:0;font-style:normal}#bm .bm-ring small{position:absolute;left:0;right:0;bottom:26px;color:var(--muted);font-size:9.5px;line-height:1;margin:0}
#bm[data-shell] .bm-pitlight{border-radius:16px;border-color:var(--line);background:var(--panel);font:600 18px/1.3 "Barlow",sans-serif;padding:16px 20px}
#bm[data-shell] .bm-finished{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:10px 16px}
/* cook log */
#bm[data-shell] .bm-log{border-radius:20px;padding:18px 22px}
#bm[data-shell] .bm-loghead{display:flex;align-items:center;gap:12px;margin-bottom:12px}#bm[data-shell] .bm-loghead h2{margin:0}#bm[data-shell] .bm-loghead a{margin-left:auto;color:var(--muted);font-size:13px;text-underline-offset:3px}#bm[data-shell] .bm-loghead a:hover{color:var(--text)}
#bm[data-shell] #bmfilters{gap:6px;margin-bottom:10px}#bm[data-shell] #bmfilters button{padding:6px 13px;min-height:34px;font-size:13px}
#bm[data-shell] #bmfilters button[aria-pressed=true]{background:var(--text);color:var(--bg);border-color:var(--text)}
#bm[data-shell] #bmfilters select,#bm[data-shell] #bmfilters input{border-radius:999px;padding:6px 12px;background:var(--panel)}
#bm[data-shell] .bm-log li{grid-template-columns:74px 76px 1fr;padding:9px 8px;border-top:1px solid var(--line);border-radius:0;transition:background .12s;line-height:1.4}
#bm[data-shell] .bm-log li:hover{background:var(--panel2)}
#bm[data-shell] .bm-log li.k-row-Cleared,#bm[data-shell] .bm-log li.k-row-Monitor{color:var(--muted)}
#bm[data-shell] .bm-kind{font:700 10.5px/1.6 var(--head);letter-spacing:.08em;text-transform:uppercase;padding:2px 9px 0}
/* settings page */
#bm[data-shell] .bm-setgrid{columns:2 400px;column-gap:16px}#bm[data-shell] .bm-setgrid .bm-set{break-inside:avoid;margin:0 0 16px}
#bm[data-shell] .bm-set{background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:20px 22px;display:grid;gap:12px;align-content:start}
#bm[data-shell] .bm-set h2{margin:0 0 2px;color:var(--text)}#bm[data-shell] .bm-set p{margin:0;line-height:1.9}#bm[data-shell] .bm-set .bm-sub{line-height:1.45}
#bm[data-shell] .bm-set input[type=number]{border-radius:8px;text-align:center;margin:0 2px}
#bm[data-shell] .bm-set .bm-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#bm[data-shell] .bm-limbox{border-top:1px solid var(--line);padding-top:12px}#bm[data-shell] .bm-limbox h3{margin:0 0 4px;font:700 13px var(--head);letter-spacing:.08em;text-transform:uppercase}
#bm[data-shell] .bm-set output{color:var(--olive);font-size:13px}
#bm[data-shell] footer{display:none}
#bm[data-shell] .bm-alarmsoff{border-width:1px;border-radius:16px}
#bm .bm-rptabs{display:flex;gap:4px;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:0;margin:-4px 0 0}
#bm[data-shell] .bm-rptabs button{border:0;border-radius:0;background:transparent;box-shadow:none;padding:10px 16px 12px;min-height:0;font:700 13px/1 var(--head,"League Spartan",system-ui,sans-serif);letter-spacing:.1em;text-transform:uppercase;color:var(--muted);border-bottom:3px solid transparent;margin-bottom:-1px}
#bm[data-shell] .bm-rptabs button:hover{color:var(--text);background:transparent;transform:none}#bm[data-shell] .bm-rptabs button[aria-pressed=true]{color:var(--text);border-bottom-color:var(--ember);background:transparent;box-shadow:none}
#bm .bm-replay{position:sticky;top:0;z-index:5;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:8px 12px 8px 16px;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:14px;box-shadow:0 10px 24px -18px #000}
#bm .bm-rpnow{display:grid;gap:2px;min-width:92px}#bm .bm-rpnow b{font:800 19px/1 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums}#bm .bm-rpnow span{color:var(--muted);font-size:12px}
#bm .bm-rpbtns{display:inline-flex;gap:4px}#bm .bm-rpbtns button{min-height:30px;min-width:0;padding:3px 10px;font-size:13px}#bm .bm-rpbtns button[disabled]{opacity:.45;cursor:default}
#bm .bm-rptrack{position:relative;height:34px;border-radius:9px;background:var(--panel2);cursor:grab;touch-action:none;user-select:none;outline-offset:3px}
#bm .bm-rptrack svg{position:absolute;inset:2px 0;width:100%;height:calc(100% - 4px);display:block}
#bm .bm-rpall{fill:none;stroke:var(--muted);stroke-opacity:.45;stroke-width:1.5;vector-effect:non-scaling-stroke}#bm .bm-rpdone{fill:none;stroke:var(--ember);stroke-width:2;vector-effect:non-scaling-stroke}
#bm .bm-rphandle{position:absolute;top:-3px;bottom:-3px;width:3px;margin-left:-1.5px;border-radius:3px;background:var(--text);pointer-events:none}
#bm .bm-rphandle::after{content:"";position:absolute;left:50%;top:-4px;width:11px;height:11px;margin-left:-5.5px;border-radius:50%;background:var(--text);box-shadow:0 0 0 3px var(--panel)}
#bm[data-shell] .bm-rptrack button.bm-rppin{position:absolute;bottom:2px;width:10px;height:10px;min-width:0;min-height:0;margin:0 0 0 -5px;padding:0;border:2px solid var(--panel2);border-radius:50%;background:var(--brass);cursor:pointer;box-shadow:none}
#bm[data-shell] .bm-rptrack button.bm-rppin:hover,#bm[data-shell] .bm-rptrack button.bm-rppin:focus-visible{transform:scale(1.5)}
#bm[data-shell] .bm-rptrack button.bm-rppin.k-set,#bm i.k-set{background:var(--ember)}#bm[data-shell] .bm-rptrack button.bm-rppin.k-wrap,#bm i.k-wrap{background:var(--olive)}#bm[data-shell] .bm-rptrack button.bm-rppin.k-pull,#bm i.k-pull{background:var(--text)}#bm i.k-note{background:var(--brass)}
#bm .bm-back{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:var(--panel);color:var(--text);margin-right:14px;text-decoration:none}#bm .bm-back:hover{background:var(--panel2)}#bm .bm-back+.bm-title{margin-right:auto}
#bm .bm-whnums i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px}#bm .bm-ovmoments{border-top:1px solid var(--line);padding-top:8px}#bm .bm-ovmoments summary{cursor:pointer;color:var(--muted);font-size:13.5px}
#bm .bm-ovfacts{display:flex;flex-wrap:wrap;gap:6px 22px;margin:0;color:var(--muted);font-size:14px}#bm .bm-ovfacts b{color:var(--text);font-weight:700;margin-left:4px}
#bm .bm-over{background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:16px 18px 10px;display:grid;gap:8px}
#bm .bm-ovhead{display:flex;align-items:center;justify-content:space-between;gap:10px 18px;flex-wrap:wrap;min-height:44px}
#bm .bm-ovwhen{display:grid;gap:3px;min-width:0}#bm .bm-ovwhen b{font:800 22px/1 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums}#bm .bm-ovwhen span{color:var(--muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46ch}
#bm .bm-ovkey{display:flex;flex-wrap:wrap;gap:6px}#bm[data-shell] .bm-ovkey button{display:inline-flex;align-items:center;gap:7px;min-height:34px;padding:5px 12px;border-radius:999px;background:var(--panel2);font-size:13.5px;font-weight:500}
#bm .bm-ovkey i{width:10px;height:10px;border-radius:50%;display:inline-block}#bm .bm-ovkey b{font-variant-numeric:tabular-nums;font-weight:800;min-width:3.2ch;text-align:right}
#bm .bm-ovsvg{width:100%;height:auto;display:block;touch-action:pan-y}#bm .bm-ovsvg [data-ovhit]{cursor:crosshair}#bm .bm-ovsvg [data-ovcur]{pointer-events:none}#bm .bm-ovpin{cursor:pointer}#bm .bm-ovpin line{pointer-events:none}#bm .bm-ovpin:hover circle{stroke:#ECE6D6;stroke-width:2.5}#bm .bm-ovpin:hover line{stroke-opacity:1}#bm .bm-ovmoments .bm-whlist li{grid-template-columns:22px 70px minmax(0,1fr) auto;gap:12px}#bm .bm-ovnum{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;color:#1B1E16;font-size:12px;font-weight:800}#bm .bm-ovnum.k-note{background:var(--brass)}#bm .bm-ovnum.k-set{background:var(--ember)}#bm .bm-ovnum.k-wrap{background:var(--olive)}#bm .bm-ovnum.k-pull{background:var(--text)}
#bm .bm-ovfoot{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0;color:var(--muted);font-size:12.5px}#bm .bm-ovfoot i,#bm .bm-whlist i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}#bm .bm-ovtip{margin-left:auto}
#bm .bm-revhead{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}#bm .bm-revgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}
#bm .bm-whnums{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:18px;overflow:hidden}
#bm .bm-whnums>div{background:var(--panel);padding:14px 18px;display:grid;gap:4px;align-content:start}#bm .bm-whnums span{font:700 11.5px/1.2 var(--head,"League Spartan",system-ui,sans-serif);letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
#bm .bm-whnums b{font:800 32px/1.05 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums}#bm .bm-whnums small{color:var(--muted);font-size:12.5px;min-height:1em}
#bm .bm-whpieces{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
#bm .bm-whpiece{background:var(--panel);border:1px solid var(--line);border-top:3px solid var(--pc);border-radius:18px;padding:16px 18px;display:grid;gap:10px;align-content:start}
#bm .bm-whpiece header{display:flex;align-items:baseline;justify-content:space-between;gap:10px}#bm .bm-whpiece header b{font-size:17px}#bm .bm-whpiece header span{color:var(--muted);font-size:13px}
#bm .bm-whbig{margin:0;font:800 40px/1 "League Spartan",system-ui,sans-serif;font-variant-numeric:tabular-nums;display:flex;align-items:baseline;gap:10px}#bm .bm-whbig small{font:400 13px/1.2 system-ui,sans-serif;color:var(--muted)}
#bm .bm-whpiece dl{margin:0;display:grid}#bm .bm-whpiece dl div{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-top:1px solid var(--line);font-size:14px}#bm .bm-whpiece dt{color:var(--muted)}#bm .bm-whpiece dd{margin:0;text-align:right;font-weight:600}#bm .bm-whpiece dd small{display:block;font-weight:400;color:var(--muted);font-size:12.5px}
#bm .bm-whcols{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px;align-items:start}
#bm .bm-whlist{list-style:none;margin:0;padding:0}#bm .bm-whlist li{display:grid;grid-template-columns:70px 14px minmax(0,1fr) auto;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line);font-size:14px}#bm .bm-whlist li:first-child{border-top:0}
#bm .bm-whlist time{color:var(--muted);font-variant-numeric:tabular-nums}#bm[data-shell] .bm-whlist button{min-height:26px;padding:2px 10px;font-size:12.5px;background:transparent}
#bm .bm-whtext p{margin:0 0 10px;line-height:1.55;max-width:68ch}#bm .bm-acard details summary{cursor:pointer;color:var(--muted);font-size:13.5px}
#bm .bm-recipe{max-width:720px}#bm .bm-arecipe li{display:grid;grid-template-columns:110px 1fr;gap:10px;padding:6px 0;border-top:1px solid var(--line)}#bm .bm-arecipe{list-style:none;margin:0;padding:0}#bm .bm-arecipe b{color:var(--muted);font-weight:600;font-variant-numeric:tabular-nums}
#bm details.bm-fold>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px}#bm details.bm-fold>summary::-webkit-details-marker{display:none}
#bm details.bm-fold>summary h3,#bm details.bm-fold>summary h2{margin:0}#bm details.bm-fold>summary>b{font-variant-numeric:tabular-nums}#bm details.bm-fold[open]>summary{margin-bottom:10px}
#bm details.bm-log>summary a{margin-left:auto}#bm[data-shell] .bm-stars button{min-width:0}#bm[data-shared] .bm-log summary a{display:none}#bm[data-shared] details[data-d=lim],#bm[data-shared] .bm-limbox{display:none}#bm[data-shared] .bm-stars button:disabled{opacity:1;cursor:default}#bm .bm-foldn{color:var(--muted);font-size:13px}
#bm[data-shell] details.bm-log:not([open]) .bm-loghead{margin-bottom:0}#bm[data-replay] .bm-log ol{max-height:none;overflow:visible}
@media (max-width:700px){#bm .bm-replay{grid-template-columns:1fr auto}#bm .bm-rptrack{grid-column:1/-1;order:3}#bm .bm-ovtip{display:none}#bm .bm-rptabs{overflow-x:auto}#bm .bm-rptabs button{padding:10px 11px 12px;white-space:nowrap}}
#bm[data-replay] .bm-card>small,#bm[data-replay] [data-setpoint],#bm[data-replay] [data-spdel],#bm[data-replay] .bm-pact,#bm[data-replay] .bm-bell,#bm[data-replay] .bm-rename,#bm[data-replay] footer,#bm[data-replay] .bm-live{display:none}
#bm .bm-acard{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:18px 20px;display:grid;gap:12px}#bm .bm-acard h3{font:700 17px/1.2 "League Spartan",system-ui,sans-serif;letter-spacing:.03em;text-transform:uppercase;margin:0}
#bm .bm-acard label{display:grid;gap:5px;font-weight:600;font-size:13.5px}#bm .bm-acard label small{font-weight:400;color:var(--muted)}
#bm .bm-acard textarea,#bm .bm-acard input{font:inherit;font-weight:400;color:var(--text);background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:9px 11px;width:100%;resize:vertical}
#bm .bm-acard pre{white-space:pre-wrap;font:inherit;font-size:14px;line-height:1.55;margin:0}
#bm .bm-stars{display:flex;align-items:center;gap:4px}#bm .bm-stars button{min-height:30px;padding:0 5px;border:0;background:none;font-size:20px;color:var(--line)}#bm .bm-stars button[aria-pressed=true]{color:var(--brass)}#bm .bm-stars span{margin-left:8px;color:var(--muted);font-size:13px}
#bm .bm-season ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}#bm .bm-season li{display:grid;grid-template-columns:minmax(120px,180px) 1fr auto;gap:14px;align-items:start;padding-top:10px;border-top:1px solid var(--line)}#bm .bm-season li:first-child{border-top:0;padding-top:0}#bm .bm-season b i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px}#bm .bm-season dl{margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:6px 18px}#bm .bm-season dt{font-size:11.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}#bm .bm-season dd{margin:0}.bm-seasonform{display:grid;gap:10px;min-width:min(86vw,460px)}.bm-seasonform label{display:grid;gap:4px;font-size:13.5px}.bm-seasonform input{font:inherit;padding:8px 10px}#bm .bm-rcpick{margin-top:10px}#bm .bm-rcpick label{display:flex;gap:8px;align-items:center}
#bm .bm-arow{display:flex;align-items:center;gap:10px;margin:0;flex-wrap:wrap}#bm .bm-arow button[disabled]{opacity:.5;cursor:default}#bm .bm-asaved{color:var(--olive);font-size:13.5px}
#bm .bm-asteps,#bm .bm-arecipe{margin:0;padding:0;list-style:none;display:grid;gap:0}#bm .bm-asteps li{display:grid;grid-template-columns:76px 1fr auto;gap:10px;align-items:center;padding:7px 0;border-top:1px solid var(--line);font-size:14px}#bm .bm-asteps li:first-child{border-top:0}
#bm .bm-asteps time{color:var(--muted);font-variant-numeric:tabular-nums}#bm .bm-asteps button{min-height:28px;padding:2px 10px;font-size:12.5px}
#bm .bm-arecipe li{padding:6px 0;border-top:1px solid var(--line);font-size:14px}#bm .bm-arecipe li:first-child{border-top:0}#bm .bm-arecipe b{display:inline-block;min-width:96px;color:var(--muted);font-weight:600}
#bm .bm-ask{display:flex;gap:8px;align-items:center;margin:0}#bm .bm-ask code{flex:1;min-width:0;background:var(--panel2);border-radius:10px;padding:9px 11px;font:400 13px/1.45 ui-monospace,Menlo,monospace;user-select:all}
/* small motion: only right after a click or on first load, never on the 20 second refresh */
@keyframes bmrise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes bmring{from{stroke-dashoffset:var(--c)}to{stroke-dashoffset:var(--o)}}
#bm[data-anim] :is(.bm-card,.bm-piece,.bm-set,.bm-detail,.bm-log,.bm-pitlight){animation:bmrise .38s ease-out both}
#bm[data-anim] :is(.bm-card,.bm-piece,.bm-set):nth-child(2){animation-delay:.05s}#bm[data-anim] :is(.bm-card,.bm-piece,.bm-set):nth-child(3){animation-delay:.1s}#bm[data-anim] :is(.bm-card,.bm-piece,.bm-set):nth-child(4){animation-delay:.15s}
#bm[data-anim] .bm-detail,#bm[data-anim] .bm-log{animation-delay:.12s}
#bm[data-anim] .bm-ring .v{animation:bmring 1s cubic-bezier(.3,.7,.3,1) .15s both}
@media (max-width:900px){#bm .sb-nav{display:flex}#bm[data-shell]{padding-left:0}#bm[data-shell] .bm-wrap{padding:16px 16px 60px}#bm[data-shell] .sb-side{position:sticky}}
@media (prefers-reduced-motion:reduce){#bm *,#bm *::before{animation:none!important;transition:none!important}}
`;
    const style = el('style', { id: 'bmstyle' }); style.textContent = css; document.head.appendChild(style);
    const root = el('div', { id: 'bm' }); document.body.appendChild(root); const appearance=smokerAppearance(root,!!R); const oldTitle = document.title; const titleTimer = setInterval(() => { if (!st.siren && document.title !== 'Smoke Book') document.title = 'Smoke Book'; }, 2000); document.title = 'Smoke Book';
    const flash = el('div', { id: 'bmflash' }); document.body.appendChild(flash);
    let banner = null;

    function el(tag, attrs) { const e = document.createElement(tag); Object.assign(e, attrs || {}); return e; }
    const ii = k => window.smokeInfo ? window.smokeInfo(k) : ''; // an info bubble (cloud/src/info.js). The extension has none.
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const f1 = v => (v == null ? '—' : v.toFixed(1));
    const numOrNull = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
    const tstr = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const dur = ms => { const m = Math.max(0, Math.round(ms / 60e3)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
    function loadLog() { if (R) return R.log; try { return JSON.parse(localStorage.getItem(LOGK)) || []; } catch (e) { return []; } }

    // series for a channel from t0 → now: minute log for older data, 15-second memory for recent
    function series(n, t0) {
      const h = st.hist[n]; const firstMem = h.length ? h[0].t : Infinity; const out = [];
      if (t0 < firstMem) loadLog().forEach(r => { const t = Date.parse(r[0]); if (t >= t0 && t < firstMem && r[n] != null) out.push({ t, v: r[n] }); });
      h.forEach(p => { if (p.t >= t0) out.push(p); });
      return out;
    }
    // A probe can move to a new piece mid-cook: its earlier readings belong to the old piece.
    function since(n) { const p = typeof assignedPiece === 'function' ? assignedPiece(n) : null; return p?.on_at || 0; }
    function avg(n, mins) { const xs = series(n, clock() - mins * 60e3).map(p => p.v); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; }
    function rate(n, mins) { // °F per hour over the window, null if not enough data
      const s = series(n, Math.max(since(n), clock() - mins * 60e3)); if (s.length < 2) return null;
      const a = s[0], b = s[s.length - 1]; if (b.t - a.t < mins * 60e3 * 0.7) return null;
      return (b.v - a.v) / ((b.t - a.t) / 3600e3);
    }

    // ---------- stall tracking + finish estimate (meat channels) ----------
    function trackStall(n) {
      const c = S.ch[n], v = st.vals[n]; if (c.role !== 'meat' || v == null) return;
      const s = st.stall[n] || (st.stall[n] = {}); const r30 = rate(n, 30), now = clock();
      if (v < 120 && (s.start || s.end)) { delete s.start; delete s.end; } // probe moved to a new piece
      if (!s.start && v >= STALL_LO - 5 && v < STALL_HI + 10 && r30 != null && r30 < 4) {
        // backdate to when the temperature first flattened near this level
        const ser = series(n, Math.max(since(n), now - 8 * 3600e3)); let t = now;
        for (let i = ser.length - 1; i >= 0 && Math.abs(ser[i].v - v) <= 4; i--) t = ser[i].t;
        s.start = t;
      }
      if (s.start && !s.end && ((r30 != null && r30 >= 6 && v > STALL_LO) || v >= STALL_HI + 8)) s.end = now;
      if (!s.start && v >= STALL_LO && r30 != null && r30 >= 6) {
        // Opened on a new device or address mid-cook: find a stall that already happened in the history.
        const band = series(n, Math.max(since(n), now - 12 * 3600e3)).filter(p => p.v >= STALL_LO - 5 && p.v <= STALL_HI);
        if (band.length > 1 && band[band.length - 1].t - band[0].t >= 3600e3) { s.start = band[0].t; s.end = band[band.length - 1].t; }
      }
      if (!RP) try { localStorage.setItem(STALL, JSON.stringify(st.stall)); } catch (e) {}
    }
    function meatInfo(n) {
      const c = S.ch[n], v = st.vals[n], tgt = c.target || 203, s = st.stall[n] || {}, now = clock();
      const r = rate(n, 30), r60 = rate(n, 60);
      const climb = Math.max((r60 != null ? r60 : r) || 0, 8);            // post-stall climb, floor 8°/h
      const out = { phase: '', chip: '', eta: null, rate: r };
      if (R?.staleDevices?.some(d=>R.primaryId===d.id)) {out.chip='Last reading';out.phase='Estimate paused until fresh readings arrive.';return out;}
      if (v == null) { out.chip = 'No reading'; return out; }
      if (v < 90) { out.chip = 'Warming up'; out.phase = 'Cold meat climbs fast at first, then slows. A finish estimate shows once it passes 90°.'; return out; }
      if (v >= tgt) { out.chip = 'At finish temp'; out.phase = 'At finish temp. Probe for tenderness: it should slide in like butter.'; return out; }
      if (c.hardHigh != null && v >= c.hardHigh) { out.chip = 'Start probing'; }
      const post = (from) => (tgt - Math.max(from, STALL_HI)) / climb;    // hours from stall exit to finish
      let lo, hi;
      if (s.start && !s.end) {
        const e = (now - s.start) / 3600e3;
        out.chip = out.chip || `In the stall ${dur(now - s.start)}`;
        out.phase = `Stalled since ${tstr(s.start)}. Unwrapped brisket usually sits here 2 to 6 hours.`;
        lo = Math.max(0.25, STALL_MIN_H - e) + post(v); hi = Math.max(1, STALL_MAX_H - e) + post(v);
      } else if (s.end || v > STALL_HI) {
        out.chip = out.chip || 'Past the stall';
        out.phase = s.end ? `Broke out of the stall at ${tstr(s.end)} after ${dur(s.end - s.start)}.` : 'Above the usual stall range.';
        const rr = Math.max(r || 0, 3); lo = (tgt - v) / rr * 0.8; hi = (tgt - v) / rr * 1.25;
      } else {
        out.chip = out.chip || (v < STALL_LO - 15 ? 'Climbing' : 'Nearing the stall');
        out.phase = `The stall usually starts around ${STALL_LO}°.`;
        const r120 = rate(n, 120), rb = Math.max(r || 0, r120 || 0); const rr = rb > 2 ? rb : null; // a lid-open or fire dip shouldn't wreck the estimate
        if (rr) { const to = (STALL_LO - v) / rr; lo = to + STALL_MIN_H + post(STALL_HI) * 0.85; hi = to + STALL_MAX_H + post(STALL_HI) * 1.2; }
      }
      if (lo != null) out.eta = [now + lo * 3600e3, now + hi * 3600e3];
      return out;
    }
    function pitInfo() {
      if (VIEW) return { cls: '', chip: VIEW.label + ' temp' };
      const c = S.ch[1], v = st.vals[1];
      if (st.alarms.ch1) return { cls: 'bm-alarm', chip: 'Alarm' };
      if (st.warn.ch1) return { cls: 'bm-warn', chip: st.warn.ch1.startsWith('Running hot') ? 'Running hot' : 'Running cool' };
      if (v == null) return { cls: 'bm-warn', chip: 'No reading' };
      if (c.low == null && c.high == null) return { cls: '', chip: 'Pit' }; // a shared public cook carries no alarm limits
      return { cls: '', chip: `In range ${c.low}–${c.high}°` };
    }

    // ---------- drawing ----------
    function mini(n) {
      const s = series(n, Math.max(since(n), clock() - 3 * 3600e3)); if (s.length < 2) return '<svg class="bm-mini"></svg>';
      const W = 300, H = 42, t0 = s[0].t, t1 = s[s.length - 1].t || t0 + 1, vs = s.map(p => p.v);
      const lo = Math.min(...vs) - 2, hi = Math.max(...vs) + 2;
      const pts = s.map(p => `${((p.t - t0) / Math.max(1, t1 - t0) * W).toFixed(1)},${(H - (p.v - lo) / (hi - lo) * H).toFixed(1)}`).join(' ');
      const col = channelColor(n) || (n === st.sel ? '#C9672F' : '#A39E86');
      return `<svg class="bm-mini" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="${col}" stroke-width="1.6" points="${pts}"/></svg>`;
    }
    function ySlider(){return `<input type="range" class="bm-yslider" min="0" max="100" step="1" value="${st.yLevel??50}" data-ylevel aria-label="Zoom the temperature scale: up zooms in, down zooms out">`;}
    function bigGraph(n) {
      const c = S.ch[n], now = clock();
      const spans = { '1h': 3600e3, '3h': 3 * 3600e3, '12h': 12 * 3600e3, 'all': 72 * 3600e3 };
      // A probe that moved to a new piece starts fresh there; the old piece keeps its own graph under Finished.
      let base0 = Math.max(now - spans[st.range], since(n));
      const full = series(n, base0);
      if (st.range === 'all' && full.length) base0 = full[0].t;
      if (full.length && st.range !== 'all') base0 = Math.max(base0, Math.min(full[0].t, now - 30 * 60e3));
      // The right slider and dragging the graph pick a window inside the chosen range. A window that ends "now" keeps following the cook.
      st.timeBase = [base0, now];
      if (st.timeZoom && st.timeLive) { const sp = st.timeZoom[1] - st.timeZoom[0]; st.timeZoom = [Math.max(base0, now - sp), now]; }
      let t0 = st.timeZoom ? st.timeZoom[0] : base0; const end = st.timeZoom?.[1] ?? now;
      const i0 = full.findIndex(p => p.t >= t0), i1 = full.findLastIndex(p => p.t <= end);
      const s = i0 < 0 || i1 < i0 ? [] : full.slice(Math.max(0, i0 - 1), i1 + 2); // one reading past each edge, so the line runs off the side
      const SP = window.SMOKER_REMOTE?.setpoints || []; // R is the right margin inside this function
      const W = 900, H = 320, L = 10, R = 52, T = 14, B = 28, iw = W - L - R, ih = H - T - B;
      // On the pit graph, keep the smoker setting line in view too.
      const spIn = c.role === 'pit' ? SP.filter((p, i, a) => p.t <= end && (a[i + 1]?.t ?? Infinity) >= t0).map(p => p.temp) : [];
      let [lo,hi]=st.yZoom||visibleScale(s.map(p=>p.v));
      if(!st.yZoom&&spIn.length){lo=Math.min(lo,Math.min(...spIn)-8);hi=Math.max(hi,Math.max(...spIn)+8);}
      if(!st.yZoom)[lo,hi]=sliderScale([lo,hi],st.yLevel);
      st.graphBounds={lo,hi,t0,end};
      const step=Math.max(1,Math.ceil((hi-lo)/8));
      const x=t=>L+(t-t0)/Math.max(1,end-t0)*iw,y=v=>T+ih-(v-lo)/(hi-lo)*ih;
      let g = '';
      for (let v = Math.ceil(lo/step)*step; v <= hi; v += step) g += `<line x1="${L}" x2="${L + iw}" y1="${y(v)}" y2="${y(v)}" stroke="#394030" stroke-width="1"/><text x="${W - 8}" y="${y(v) + 4}" text-anchor="end" fill="#A39E86" font-size="12">${v}°</text>`;
      const hr = 3600e3, tickEvery = (end - t0) > 8 * hr ? 2 * hr : (end - t0) > 2 * hr ? hr : 15 * 60e3;
      for (let t = Math.ceil(t0 / tickEvery) * tickEvery; t <= end; t += tickEvery) g += `<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${T + ih}" stroke="#2F3527" stroke-width="1"/><text x="${x(t)}" y="${H - 8}" text-anchor="middle" fill="#A39E86" font-size="12">${tstr(t)}</text>`;
      let bands = '';
      if (c.role === 'pit' && c.low != null && c.high != null) bands += `<rect x="${L}" width="${iw}" y="${y(c.high)}" height="${y(c.low) - y(c.high)}" fill="#8E9A5A" opacity=".13"/><text x="${L + 6}" y="${y(c.high) + 15}" fill="#8E9A5A" font-size="12">safe range ${c.low}–${c.high}°</text>`;
      if (c.role === 'meat') {
        bands += `<rect x="${L}" width="${iw}" y="${y(STALL_HI)}" height="${y(STALL_LO) - y(STALL_HI)}" fill="#C9A13B" opacity=".12"/><text x="${L + 6}" y="${y(STALL_HI) + 15}" fill="#C9A13B" font-size="12">usual stall ${STALL_LO}–${STALL_HI}°</text>`;
        const tg = c.target || 203; bands += `<line x1="${L}" x2="${L + iw}" y1="${y(tg)}" y2="${y(tg)}" stroke="#C9672F" stroke-dasharray="6 6"/><text x="${L + 6}" y="${y(tg) - 6}" fill="#C9672F" font-size="12">finish ${tg}°</text>`;
      }
      if (c.role === 'pit' && SP.length) {
        const sp = SP.slice().sort((a, b) => a.t - b.t); let d = '', labels = '';
        sp.forEach((p, i) => { const a = Math.max(t0, p.t), b = Math.min(end, sp[i + 1]?.t ?? end); if (b <= a) return;
          d += `${d ? 'L' : 'M'}${x(a).toFixed(1)},${y(p.temp).toFixed(1)}L${x(b).toFixed(1)},${y(p.temp).toFixed(1)}`;
          if (x(b) - x(a) > 60) labels += `<text x="${x(a) + 4}" y="${y(p.temp) - 5}" fill="#7FB3C8" font-size="12">set ${Math.round(p.temp)}°</text>`; });
        if (d) bands += `<path d="${d}" fill="none" stroke="#7FB3C8" stroke-width="1.6" stroke-dasharray="7 5"/>${labels}`;
      }
      let marks = '';
      st.marks = [];
      st.notes.slice().sort((a, b) => a.t - b.t).forEach((m, i) => { if (m.t < t0 || m.t > end) return; const mx = x(m.t); st.marks.push({ x: mx, n: i + 1, t: m.t, text: m.text }); marks += `<g><line x1="${mx}" x2="${mx}" y1="${T + 10}" y2="${T + ih}" stroke="#C9A13B" stroke-dasharray="3 4" stroke-opacity=".7"/><circle cx="${mx}" cy="${T + 9}" r="9" fill="#C9A13B"/><text x="${mx}" y="${T + 13}" text-anchor="middle" fill="#1B1E16" font-size="11" font-weight="700">${i + 1}</text></g>`; });
      let line = '', area = '';
      st.pts = s.map(p => ({ x: x(p.t), y: y(Math.max(lo,Math.min(hi,p.v))), t: p.t, v: p.v }));
      if (s.length > 1) {
        const d = st.pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('');
        area = `<path d="${d}L${st.pts[st.pts.length - 1].x.toFixed(1)},${T + ih}L${st.pts[0].x.toFixed(1)},${T + ih}Z" fill="url(#bmgrad)"/>`;
        line = `<path d="${d}" fill="none" stroke="${channelColor(n)||'#ECE6D6'}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
        const l = st.pts[st.pts.length - 1]; line += `<circle cx="${l.x}" cy="${l.y}" r="5" fill="#C9672F" stroke="#1B1E16" stroke-width="2"/>`;
      }
      const empty = s.length < 2 ? `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#A39E86" font-size="14">Collecting readings — the graph fills in over the next few minutes</text>` : '';
      return `<div class="bm-graph bm-hasslider bm-has2">${ySlider()}<svg class="bm-big" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(c.name)} temperature graph">
        <defs><linearGradient id="bmgrad" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#C9672F" stop-opacity=".28"/><stop offset="1" stop-color="#C9672F" stop-opacity="0"/></linearGradient></defs>
        <defs><clipPath id="bmclip"><rect x="${L}" y="${T}" width="${iw}" height="${ih}"/></clipPath></defs>${g}<g clip-path="url(#bmclip)">${bands}${area}${line}</g>${st.pts.filter(p=>p.v<lo||p.v>hi).map(p=>`<path d="M${p.x-4},${p.y+(p.v>hi?6:-6)} l4,${p.v>hi?-6:6} l4,${p.v>hi?6:-6}Z" fill="#edbd77"><title>${p.v}° outside graph range</title></path>`).join('')}${marks}${empty}
        <line id="bmcx" x1="0" x2="0" y1="${T}" y2="${T + ih}" stroke="#ECE6D6" stroke-opacity=".5" visibility="hidden"/><circle id="bmcd" r="4.5" fill="#ECE6D6" visibility="hidden"/>
      </svg>${tSlider()}<div class="bm-tip" id="bmtip"></div></div>`;
    }
    const T_MIN = 600e3; // the shortest window the time slider goes to: 10 minutes
    function tSlider(){
      const [b0,b1]=st.timeBase, total=Math.max(T_MIN*1.01,b1-b0), span=st.timeZoom?st.timeZoom[1]-st.timeZoom[0]:total;
      const v=st.timeZoom?Math.max(0,Math.min(99,Math.round(100*Math.log(Math.max(T_MIN,span)/T_MIN)/Math.log(total/T_MIN)))):100;
      return `<input type="range" class="bm-yslider bm-tslider" min="0" max="100" step="1" value="${v}" data-tlevel aria-label="How much time the graph shows: up shows more, down shows less" title="How much time the graph shows">`;
    }
    function setTimeLevel(v){
      const [b0,b1]=st.timeBase||[];if(b0==null)return;
      if(v>=100){st.timeZoom=null;return;}
      const total=Math.max(T_MIN*1.01,b1-b0), span=Math.min(total,T_MIN*Math.pow(total/T_MIN,v/100)), end=Math.min(b1,st.timeZoom?.[1]??b1), a=Math.max(b0,end-span);
      st.timeZoom=[a,Math.min(b1,a+span)];st.timeLive=st.timeZoom[1]>=b1-30e3;
    }
    // The graph that is on screen now, for redrawing just the graph while a slider or a drag moves.
    function graphNow(){const dt=devTab();if(dt==='all')return allGraph(false);const d=R?.others?.find(x=>x.id===dt),f=()=>R&&st.unitAll?allGraph(true):bigGraph(st.sel);return d?asDevice(d,f):f();}
    function wireGraph() {
      const svg = root.querySelector('svg.bm-big'), tip = root.querySelector('#bmtip'); if (!svg) return;
      const bounds=st.graphBounds;
      const zoomY=factor=>{const mid=(bounds.lo+bounds.hi)/2, half=Math.max(.5,Math.min(2000,(bounds.hi-bounds.lo)*factor/2));st.yZoom=[mid-half,mid+half];render();};
      svg.style.touchAction='pan-y'; // no pinch or scroll-wheel zoom: the sliders and Fit do that
      // Drag the graph sideways to move through the cook. It only moves when the time slider shows less than everything.
      let drag=null, frame=false;
      const canPan=()=>{const b=st.graphBounds,[b0,b1]=st.timeBase;return (b.end-b.t0)<(b1-b0)-1000;};
      svg.style.cursor=canPan()?'grab':'';
      svg.onpointerdown=e=>{if(e.button||!canPan())return;const b=st.graphBounds;drag={x:e.clientX,win:[b.t0,b.end],moved:false};try{svg.setPointerCapture(e.pointerId);}catch{}};
      svg.onpointermove=e=>{if(!drag)return;const dx=e.clientX-drag.x;if(!drag.moved&&Math.abs(dx)<5)return;drag.moved=true;svg.style.cursor='grabbing';
        const w=Math.max(1,svg.getBoundingClientRect().width),span=drag.win[1]-drag.win[0],[b0,b1]=st.timeBase;
        const a=Math.max(b0,Math.min(b1-span,drag.win[0]-dx/w*(900/838)*span));st.timeZoom=[a,a+span];st.timeLive=a+span>=b1-30e3;
        if(frame)return;frame=true;requestAnimationFrame(()=>{frame=false;const tmp=document.createElement('div');tmp.innerHTML=graphNow();const next=tmp.querySelector('svg.bm-big');if(next)svg.innerHTML=next.innerHTML;});};
      svg.onpointerup=svg.onpointercancel=()=>{const moved=drag?.moved;drag=null;if(moved)render();};
      root.querySelectorAll('[data-yzoom]').forEach(b=>b.onclick=()=>zoomY(+b.dataset.yzoom));
      root.querySelector('[data-resetzoom]').onclick=()=>{st.timeZoom=null;st.yZoom=null;st.yLevel=50;render();};
      root.querySelector('[data-apply-y]').onclick=()=>{const min=root.querySelector('[data-ymin]'),max=root.querySelector('[data-ymax]');if(!min.value||!max.value||+min.value>=+max.value){min.setCustomValidity('Enter a minimum below the maximum.');min.reportValidity();min.setCustomValidity('');return;}st.yZoom=[+min.value,+max.value];render();};
      let cx, cd;
      svg.addEventListener('mousemove', e => {
        cx = svg.querySelector('#bmcx'); cd = svg.querySelector('#bmcd');
        if (!st.pts.length || !cx) return; const r = svg.getBoundingClientRect(); const vx = (e.clientX - r.left) / r.width * 900;
        let best = st.pts[0]; for (const p of st.pts) if (Math.abs(p.x - vx) < Math.abs(best.x - vx)) best = p;
        cx.setAttribute('x1', best.x); cx.setAttribute('x2', best.x); cx.setAttribute('visibility', 'visible');
        cd.setAttribute('cx', best.x); cd.setAttribute('cy', best.y); cd.setAttribute('visibility', 'visible');
        const mk = (st.marks || []).reduce((b, m) => Math.abs(m.x - vx) < 10 && (!b || Math.abs(m.x - vx) < Math.abs(b.x - vx)) ? m : b, null);
        tip.style.display = 'block'; tip.style.left = (best.x / 900 * r.width) + 'px'; tip.style.top = (best.y / 320 * r.height) + 'px';
        if (mk) { tip.classList.add('bm-tipnote'); tip.style.left = (mk.x / 900 * r.width) + 'px'; tip.style.top = '30px'; tip.innerHTML = `<b>${mk.n}. ${esc(tstr(mk.t))}</b><br>${esc(mk.text)}<br><span>${best.v.toFixed(1)}° at ${esc(tstr(best.t))}</span>`; }
        else { tip.classList.remove('bm-tipnote'); tip.textContent = `${best.v.toFixed(1)}°  at ${tstr(best.t)}`; }
      });
      svg.addEventListener('mouseleave', () => { tip.style.display = 'none'; if (!cx) return; cx.setAttribute('visibility', 'hidden'); cd.setAttribute('visibility', 'hidden'); });
    }

    const PIECE_COLORS=['#7FB3D5','#E0B84F','#B79BDB','#8FC27A','#E58FA0'];
    function pieceColor(p){const i=(R?.pieces||[]).findIndex(x=>x.id===p.id);return PIECE_COLORS[(i<0?0:i)%PIECE_COLORS.length];}
    function channelColor(n){const p=assignedPiece(n);return p?pieceColor(p):null;}
    function assignedPiece(n){
      if(!R || (n===1&&!VIEW))return null;
      return R.pieces?.find(p=>p.probes.some(x=>x.device_id===R.primaryId && x.channel===n));
    }
    function card(n) {
      const c = S.ch[n], v = st.vals[n];
      let cls = '', chip = '', line2 = '';
      if (c.role === 'pit') { const p = pitInfo(); cls = p.cls; chip = p.chip; const a = avg(1, 10), sp = smokerSetting(); line2 = [sp ? `Set ${Math.round(sp.temp)}°` : '', a == null ? '' : `10-min average ${a.toFixed(0)}°`].filter(Boolean).join('  ·  '); }
      else { const m = meatInfo(n); chip = m.chip; if (st.alarms['ch' + n]) cls = 'bm-alarm'; line2 = [m.rate != null ? `${m.rate >= 0 ? '+' : ''}${m.rate.toFixed(0)}°/hr` : '', m.eta ? `done ~${tstr(m.eta[0])}–${tstr(m.eta[1])}` : ''].filter(Boolean).join('  ·  '); }
      const piece=assignedPiece(n);
      if (piece && c.role !== 'pit') { const e = piece.estimate || {}, r = rate(n, 30);
        chip = e.state || 'Waiting for readings';
        line2 = [r != null ? `${r >= 0 ? '+' : ''}${r.toFixed(0)}°/hr` : '', e.window ? `done ~${tstr(e.window[0])}–${tstr(e.window[1])}` : ''].filter(Boolean).join('  ·  '); }
      if (st.alarms['ch' + n]) cls = 'bm-alarm';
      const alertsOn = piece && R ? !R.pieceAlarmsOff?.[piece.id] : c.on;
      if (!alertsOn) chip = 'Alerts off';
      if(piece&&piece.stale)chip='Last reading';
      const tag=piece?`<div class="bm-tag">● ${esc(piece.name)}${(()=>{const sp=piece.probes.find(x=>x.device_id===R.primaryId&&x.channel===n)?.spot;return sp&&sp!==piece.name&&sp!==c.name?' · '+esc(sp):''})()}</div>`:'';
      return `<section class="bm-card ${cls} ${n === st.sel ? 'bm-sel' : ''} ${piece?'bm-haspiece':''}" ${piece?`style="--pc:${pieceColor(piece)}"`:''} data-card="${n}" tabindex="0" role="button" aria-pressed="${n === st.sel}">
        <div class="bm-top"><input class="bm-nm" type="text" data-n="${n}" data-k="name" value="${esc(c.name)}" aria-label="Name for channel ${n}"${VIEW?' readonly':''}><span class="bm-ch">CH ${n}</span>${R && (piece || !VIEW) ? `<button class="bm-bell" data-bell="${n}" ${piece ? `data-bellpiece="${piece.id}"` : ''} aria-pressed="${alertsOn}" aria-label="${alertsOn ? 'Turn off alarms for' : 'Turn on alarms for'} ${esc(piece ? piece.name : c.name)}" title="${alertsOn ? 'Alarms on. Tap to turn off.' : 'Alarms off. Tap to turn on.'}">${smokeIcon(alertsOn?'bell':'belloff','bm-ic')}</button>` : ''}</div>
        <div class="bm-temp">${f1(v)}<small>°F</small></div>
        <span class="bm-chip">${esc(chip)}</span>${tag}
        <div class="bm-line2">${esc(line2)}</div>
        ${R?.latestTs ? `<small>${Math.max(0,Math.floor((clock()-(n===1?(R.devices.find(d=>d.id===R.pit?.device_id)?.times[R.pit?.channel]||R.latestTs):(R.devices.find(d=>d.id===R.primaryId)?.times[n]||R.latestTs)))/60000))} min old</small>` : ''}
        ${mini(n)}
      </section>`;
    }

    // ---------- other thermometers (for example a second Signals in the oven) ----------
    function devTab(){return st.devTab==='all'&&R?.others?.length?'all':R?.others?.some(d=>d.id===st.devTab)?st.devTab:'smoker';}
    function devPiece(d,n){return R.pieces?.find(p=>p.probes.some(x=>x.device_id===d.id&&x.channel===n));}
    function devRate(h){const now=clock(),w=h.filter(x=>x[0]>=now-30*60e3);if(w.length<5)return null;const dt=(w[w.length-1][0]-w[0][0])/3600e3;return dt>0.15?(w[w.length-1][1]-w[0][1])/dt:null;}
    function devColor(d,n){const p=devPiece(d,n);return p?pieceColor(p):d.signals&&n===1?'#C9672F':['#A39E86','#8FA3B0','#B7A38A','#9DB39A'][n%4];}
    function devName(d,n){const p=devPiece(d,n),spot=p?.probes.find(x=>x.device_id===d.id&&x.channel===n)?.spot;
      return p?p.name+(spot&&spot!==p.name?' · '+spot:''):d.signals&&n===1?d.label+' temp':'CH '+n;}
    // Another thermometer's tab is drawn by the very same cards, graph and panels as the smoker:
    // its readings, probe names and pieces are swapped in for the moment the page is drawn.
    const devState={};
    function devCtx(d){
      const vals={},hist={},ch={};
      for(const n of [1,2,3,4]){
        vals[n]=d.vals[n]??null; hist[n]=(d.hist?.[n]||[]).map(([t,v])=>({t,v}));
        const p=devPiece(d,n), pit=!p&&d.signals&&n===1;
        ch[n]={...S.ch[n],name:devName(d,n),role:pit?'pit':'meat',on:true,low:null,high:null,hardLow:null,hardHigh:p?.probe_tender_start??null,target:p?.target??null};
      }
      return {vals,hist,ch};
    }
    function asDevice(d,fn){
      const ds=devState[d.id]||(devState[d.id]={sel:2,stall:{}}), c=devCtx(d);
      const save=[st.vals,st.hist,st.stall,st.alarms,st.warn,st.sel,S.ch,R.primaryId,R.pit,R.log,R.setpoints,R.alarms,R.warn,R.staleDevices];
      st.vals=c.vals;st.hist=c.hist;st.stall=ds.stall;st.alarms={};st.warn={};st.sel=ds.sel;S.ch=c.ch;
      R.primaryId=d.id;R.pit={device_id:d.id,channel:1};R.log=[];R.setpoints=[];R.alarms={};R.warn={};R.staleDevices=(save[13]||[]).filter(x=>x.id===d.id);VIEW=d;
      try{return fn();}finally{[st.vals,st.hist,st.stall,st.alarms,st.warn,st.sel,S.ch,R.primaryId,R.pit,R.log,R.setpoints,R.alarms,R.warn,R.staleDevices]=save;VIEW=null;}
    }
    function wifiWord(w){return w==null?'':w>=-67?'Wi-Fi strong':w>=-78?'Wi-Fi OK':'Wi-Fi weak';}
    function devHead(){
      const d=R?.devices?.find(x=>x.id===R.primaryId); if(!d)return '';
      const label=VIEW?VIEW.label:(R.primaryLabel||'Smoker');
      const bits=[d.name,d.battery!=null?`battery ${Math.round(d.battery)}%`:'battery not reported',wifiWord(d.wifi)].filter(Boolean);
      return `<p class="bm-devhead"><b>${esc(label)}</b> · ${bits.map(esc).join(' · ')}${R.others?.length?'':` <button class="bm-rename" data-rename="${esc(R.primaryId||'')}">Rename</button>`}</p>`;
    }
    // Every probe on every multi-probe thermometer on one graph, colored by piece. Not the default view.
    // unit=true: every live probe on the thermometer whose tab is open. unit=false: every live probe on every thermometer.
    // A probe with no current reading (unplugged) is left out.
    function unitLines(t0){
      const out=[], label=VIEW?VIEW.label:(R.primaryLabel||'Smoker');
      for(const n of [1,2,3,4]){if(st.vals[n]==null)continue;const pc=assignedPiece(n),pit=S.ch[n].role==='pit';
        const sp=pc?.probes.find(x=>x.device_id===R.primaryId&&x.channel===n)?.spot;
        out.push({name:pit?label+' temp':pc?pc.name+(sp&&sp!==pc.name?' · '+sp:''):S.ch[n].name,color:pit?(VIEW?'#D9A066':'#C9672F'):pc?pieceColor(pc):'#A39E86',dash:pit,
          pts:series(n,Math.max(t0,since(n))).map(p=>[p.t,p.v])});}
      return out;
    }
    function allGraph(unit){
      const now=clock(), spans={'1h':3600e3,'3h':3*3600e3,'12h':12*3600e3,'all':72*3600e3};
      const t0=st.timeZoom?.[0]??now-spans[st.range], lines=unitLines(t0);
      if(!unit)for(const d of R.others||[])asDevice(d,()=>{for(const l of unitLines(t0))lines.push({...l,name:l.name.startsWith(d.label)?l.name:d.label+' · '+l.name});});
      const ls=lines.filter(l=>l.pts.length>1);
      if(!ls.length)return `<section class="bm-allprobes"><p>No live probes to show yet.</p>${unit?'<button data-unitall aria-pressed="true">Back to one probe</button>':''}</section>`;
      const ts=ls.flatMap(l=>l.pts.map(p=>p[0])),vs=ls.flatMap(l=>l.pts.map(p=>p[1]));
      const a=Math.min(...ts),b=Math.max(now,a+60e3),fit=visibleScale(vs),[zlo,zhi]=sliderScale(fit,st.yLevel),lo=Math.floor(zlo/10)*10,hi=Math.ceil(zhi/10)*10;
      const W=900,H=360,L=10,Rm=52,T=14,B=28,iw=W-L-Rm,ih=H-T-B,x=t=>L+(t-a)/(b-a)*iw,y=v=>T+ih-(v-lo)/(hi-lo||1)*ih;
      const step=Math.max(10,Math.ceil((hi-lo)/6/10)*10);let g='';
      for(let v=lo;v<=hi;v+=step)g+=`<line x1="${L}" x2="${L+iw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#A39E86" stroke-opacity=".18"/><text x="${L+iw+6}" y="${(y(v)+4).toFixed(1)}" fill="#A39E86" font-size="12">${v}°</text>`;
      for(let i=0;i<=4;i++){const t=a+(b-a)*i/4;g+=`<text x="${x(t).toFixed(1)}" y="${H-8}" text-anchor="${i===0?'start':i===4?'end':'middle'}" fill="#A39E86" font-size="12">${esc(tstr(t))}</text>`;}
      const paths=ls.map(l=>`<polyline fill="none" stroke="${l.color}" stroke-width="${l.dash?2:1.8}"${l.dash?' stroke-dasharray="6 4"':''} points="${l.pts.map(p=>x(p[0]).toFixed(1)+','+y(p[1]).toFixed(1)).join(' ')}"><title>${esc(l.name)}</title></polyline>`).join('');
      return `<section class="bm-allprobes"><div><div class="bm-dhead"><h2>${unit?esc(VIEW?VIEW.label:(R.primaryLabel||'Smoker'))+' · all probes':'All probes'}</h2><span class="bm-ch">${unit?'every live probe on this thermometer':'every live probe on every thermometer'}</span>
        <div class="bm-ranges">${['1h','3h','12h','all'].map(r=>`<button data-range="${r}" aria-pressed="${st.range===r}">${r==='all'?'Whole cook':r.replace('h',' hr')}</button>`).join('')}${unit?'<button data-unitall aria-pressed="true">All probes</button>':''}</div></div>
        <div class="bm-hasslider">${ySlider()}<svg class="bm-allsvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="All probes"><defs><clipPath id="bmallclip"><rect x="${L}" y="${T}" width="${iw}" height="${ih}"/></clipPath></defs>${g}<g clip-path="url(#bmallclip)">${paths}</g></svg></div><div class="bm-zoom"><button data-fitall>Fit</button></div>
        <p class="bm-legend">${ls.map(l=>`<span><span style="color:${l.color}">${l.dash?'┅':'●'}</span> ${esc(l.name)} <b>${f1(l.pts.at(-1)[1])}°</b></span>`).join('')}</p></div></section>`;
    }
    // ---------- the smoker strip (PiFire-first, 2026-12-02) ----------
    // The smoker this cook is on, in one line at the top: what it is doing, the pit, pellets, and the way into its page.
    // Why: the dashboard was built around Signals. Most cooks are now the smoker's own thermometer (PiFire's pit and two
    // probes), so the smoker comes first. Hidden on a past cook and a shared one.
    function smokerStrip(){
      if(!R||RP||SH||!R.smoker)return '';
      const sm=R.smoker, g=R.grill, ctl=g&&(g.controller==='pifire'||g.can_control), sp=smokerSetting(), a=avg(1,10), pel=R.pellets, xc=R.crossCheck;
      const mode=ctl?(GRILL_MODE[g.mode]||g.mode||'')+(g.mode==='Hold'&&g.setpoint?' '+g.setpoint+'°':''):sp?'Set '+Math.round(sp.temp)+'°':'';
      const tm=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
      const bits=[
        ['Pit',st.vals[1]!=null?f1(st.vals[1])+'°':'—',a!=null?'10-min avg '+a.toFixed(0)+'°':''],
        mode?[ctl?'Grill':'Set',mode,ctl&&g.control&&!g.control.online?'Pi not reachable':'']:null,
        pel?.tracking&&pel.lb_left!=null?['Pellets',pel.lb_left+' lb',pel.refill_by?'refill by '+tm(pel.refill_by):pel.empty_at?'empty ~'+tm(pel.empty_at):'']:null,
        xc?.pairs?.length?['Cross-check',xc.pairs.map(p=>p.this_cook?.enough?(p.this_cook.diff>0?'+':'')+p.this_cook.diff+'°':'…').join(' / '),xc.pairs.map(p=>p.label).join(' / ')]:null,
      ].filter(Boolean);
      return `<section class="bm-strip" aria-label="Smoker"><a class="bm-stripname" href="/smokers#${sm.active}" title="Everything about this smoker">${smokeIcon('smokers','bm-ic')}<span><b>${esc(sm.name)}</b><small>${esc(R.primaryLabel&&R.primaryLabel!=='Smoker'?R.primaryLabel:(R.devices?.find(d=>d.id===R.primaryId)?.name||'Thermometer'))}</small></span></a>
        ${bits.map(([k,v,sub])=>`<div class="bm-stripbit"><small>${esc(k)}</small><b>${esc(v)}</b>${sub?`<small>${esc(sub)}</small>`:''}</div>`).join('')}
        ${ctl&&!RP?'<button class="bm-stripctl" data-strip-ctl>Control</button>':''}</section>`;
    }
    // Other thermometers join a cook only when added. The row shows their tabs, and the way to add or take one out.
    function thermoRow(){
      if(!R)return '';
      const others=R.others||[], add=RP||SH?[]:(R.addable||[]), cur=devTab();
      const tabs=others.length?`<nav class="bm-devtabs" aria-label="Thermometer">${[['smoker',R.primaryLabel||'Smoker'],...others.map(d=>[d.id,d.label]),['all','All probes']].map(([id,l])=>`<button data-devtab="${esc(id)}" aria-pressed="${cur===id}">${esc(l)}</button>`).join('')}</nav>${cur!=='all'?`<button class="bm-rename" data-rename="${esc(cur==='smoker'?R.primaryId:cur)}">Rename tab</button>`:''}`:'';
      const out=!RP&&!SH&&cur!=='smoker'&&cur!=='all'&&!R.pieces?.some(p=>p.probes.some(x=>x.device_id===cur))?`<button class="bm-rename" data-thermo-out="${esc(cur)}">Take out of this cook</button>`:'';
      const picker=add.length?`<details class="bm-addthermo" data-d="addthermo"><summary>+ Add a thermometer${ii('addThermo')}</summary><div>${add.map(d=>`<button data-thermo-add="${esc(d.id)}">${esc(d.name)}${d.probes?` <small>${d.probes} probe${d.probes===1?'':'s'}</small>`:''}</button>`).join('')}</div></details>`:'';
      return tabs||picker?`<div class="bm-devrow">${tabs}${out}${picker}</div>`:'';
    }
    // Which channel cards to draw. Signals always has 4. A thermometer that sends its own readings (PiFire) shows the
    // channels it has: the pit and the probes plugged in, plus any a piece still uses.
    function chanList(){
      const d=R?.devices?.find(x=>x.id===R.primaryId);
      if(!d||d.signals||VIEW)return [1,2,3,4];
      return [1,2,3,4].filter(n=>n===1||d.vals?.[n]!=null||st.vals[n]!=null||assignedPiece(n));
    }
    function spotChecks(){
      const list=R?.spotChecks||[]; if(!list.length)return '';
      return `<section class="bm-finished" aria-label="Spot-check thermometers"><b>Spot checks</b> ${list.map(d=>{const n=Object.keys(d.vals)[0],t=d.times[n];
        return `<span>${esc(d.label)} · <b>${f1(d.vals[n])}°</b>${t?' · '+esc(tstr(t)):''}${d.battery!=null?' · battery '+Math.round(d.battery)+'%':''} <button data-rename="${esc(d.id)}" aria-label="Rename ${esc(d.label)}">Rename</button></span>`;}).join('')}
        <small>These only reach the cloud while the ThermoWorks app on your phone is nearby, so they come and go.</small></section>`;
    }

    function pieceCard(p) {
      const low=p.low,high=p.high;
      const missing=p.spots.filter(s=>s.value==null).map(s=>`<p>${esc(s.spot)} probe not reading</p>`).join('');
      const pOn=!R?.pieceAlarmsOff?.[p.id], pBell=R&&!p.pulled_at?`<button class="bm-bell" data-bell="0" data-bellpiece="${p.id}" aria-pressed="${pOn}" aria-label="${pOn?'Turn off alarms for':'Turn on alarms for'} ${esc(p.name)}" title="${pOn?'Alarms on. Tap to turn off.':'Alarms off. Tap to turn on.'}">${smokeIcon(pOn?'bell':'belloff','bm-ic')}</button>`:'';
      const v=low?low.value:null, C=2*Math.PI*34, pct=v==null?0:Math.max(0,Math.min(1,(v-40)/Math.max(1,p.target-40)));
      const facts=[
        low&&p.readingCount>1?`${esc(low.spot)} is coolest${high&&p.spread?', '+esc(high.spot)+' is '+Math.round(p.spread)+'° hotter':high?', the probes agree':''}`:'',
        ...p.spots.filter(x=>x.value==null).map(x=>esc(x.spot)+' probe not reading'),
        p.stale?'Last reading '+(p.readingTs?Math.max(0,Math.floor((clock()-p.readingTs)/60000))+' min ago':'waiting for a probe')+'. Estimate paused until fresh readings arrive.':esc(p.estimate?.message||''),
        p.estimate?.plan?esc(p.estimate.plan.line)+ii('pullBy'):p.estimate?.pullBy!=null?`Pull by ${esc(tstr(p.estimate.pullBy))} to rest and hold in the cooler (keep above 140°)${ii('pullBy')}`:'',
        p.estimate?.plan?.advice?`<b>${esc(p.estimate.plan.advice)}</b>`:'',
        p.wrapped_at?`Wrapped at ${esc(tstr(p.wrapped_at))}`:'',
        p.pulled_at?`Pulled at ${esc(tstr(p.pulled_at))}${p.pulled_temp!=null?' · '+Math.round(p.pulled_temp)+'°':''}`:'',
        pOn?'':'<b>Alarms off for this piece</b>'].filter(Boolean);
      const win=!p.stale&&p.estimate?.window;
      return `<article class="bm-piece" style="--pc:${pieceColor(p)}">${pBell}
        <div class="bm-phead"><span class="bm-ring" style="--c:${C.toFixed(1)};--o:${(C*(1-pct)).toFixed(1)}" title="${v==null?'No reading yet':Math.round(pct*100)+'% of the way to '+Math.round(p.target)+'°'}"><svg viewBox="0 0 80 80" aria-hidden="true"><circle class="t" cx="40" cy="40" r="34"/><circle class="v" cx="40" cy="40" r="34" style="stroke:${pieceColor(p)}" transform="rotate(-90 40 40)"/></svg><b>${v==null?'—':Math.round(v)+'<i>°</i>'}</b><small>goal ${Math.round(p.target)}°</small></span>
          <div><h2>${esc(p.name)}${ii('piece')}</h2><span class="bm-chip">${esc(p.estimate?.state || 'Waiting for readings')}</span>${/stall/i.test(p.estimate?.state || '') ? ii('stall') : ''}
          ${win?`<p class="bm-pdone">Done ${esc(tstr(win[0]))}–<span style="white-space:nowrap">${esc(tstr(win[1]))}${ii('doneWindow')}</span></p>${p.estimate.best?`<p class="bm-sub">Best guess ${esc(tstr(p.estimate.best))}</p>`:''}`:''}</div></div>
        ${facts.length?`<ul class="bm-facts">${facts.map(f=>`<li>${f}</li>`).join('')}</ul>`:''}
        <p class="bm-pact">${p.wrapped_at?'':`<button data-wrapped="${p.id}">Wrapped</button>`}${p.pulled_at?'':`<button data-pulled="${p.id}">Pulled</button>`}<button class="bm-ghost" data-piece="${p.id}">Options</button></p></article>`;
    }
    function finishedDialog(id){
      const p=R.pieces.find(x=>x.id===id);if(!p)return;
      const probes=[...p.probes,...(p.past_probes||[])].filter(x=>x.device_id===R.primaryId);
      const from=p.on_at||R.cook.started_at, to=p.pulled_at||clock();
      const cols=['#ECE6D6','#C9672F','#7FB3C8','#8E9A5A'];
      const lines=probes.map((x,i)=>({x,col:cols[i%cols.length],pts:series(x.channel,from).filter(q=>q.t<=to)}));
      const all=lines.flatMap(l=>l.pts.map(q=>q.v));
      const W=900,H=300,L=10,Rm=52,T=12,B=28,iw=W-L-Rm,ih=H-T-B;
      let body='<p>No readings saved for this piece.</p>';
      if(all.length){const lo=Math.min(...all)-5,hi=Math.max(...all,p.target||0)+5,step=Math.max(5,Math.ceil((hi-lo)/6/5)*5);
        const xf=t=>L+(t-from)/Math.max(1,to-from)*iw,yf=v=>T+ih-(v-lo)/(hi-lo)*ih;let g='';
        for(let v=Math.ceil(lo/step)*step;v<=hi;v+=step)g+=`<line x1="${L}" x2="${L+iw}" y1="${yf(v)}" y2="${yf(v)}" stroke="#394030"/><text x="${W-8}" y="${yf(v)+4}" text-anchor="end" fill="#A39E86" font-size="12">${v}°</text>`;
        const every=(to-from)>8*3600e3?2*3600e3:3600e3;for(let t=Math.ceil(from/every)*every;t<=to;t+=every)g+=`<text x="${xf(t)}" y="${H-8}" text-anchor="middle" fill="#A39E86" font-size="12">${tstr(t)}</text>`;
        if(p.target)g+=`<line x1="${L}" x2="${L+iw}" y1="${yf(p.target)}" y2="${yf(p.target)}" stroke="#C9672F" stroke-dasharray="6 6"/><text x="${L+6}" y="${yf(p.target)-6}" fill="#C9672F" font-size="12">target ${p.target}°</text>`;
        g+=lines.filter(l=>l.pts.length>1).map(l=>`<path d="${l.pts.map((q,i)=>(i?'L':'M')+xf(q.t).toFixed(1)+','+yf(q.v).toFixed(1)).join('')}" fill="none" stroke="${l.col}" stroke-width="2"/>`).join('');
        body=`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="${esc(p.name)} graph">${g}</svg><p>${lines.map(l=>`<span style="color:${l.col}">●</span> CH ${l.x.channel}${l.x.spot?' '+esc(l.x.spot):''}`).join(' &nbsp; ')}</p>`;}
      const dialog=Object.assign(document.createElement('dialog'),{className:'bm-dlg'});dialog.style.maxWidth='96vw';dialog.style.width='min(96vw,960px)';
      dialog.innerHTML=`<form method="dialog"><h2>${esc(p.name)}</h2><p>On ${esc(tstr(from))} · off ${esc(tstr(to))}${p.pulled_temp!=null?' at '+Math.round(p.pulled_temp)+'°':''}</p>${body}<p><button value="close">Done</button></p></form>`;
      document.body.append(dialog);dialog.showModal();dialog.onclose=()=>dialog.remove();
    }
    function questionsDialog(){
      const dialog=Object.assign(document.createElement('dialog'),{className:'bm-dlg'});
      const draw=()=>{dialog.innerHTML=`<form method="dialog"><fieldset style="border:0;padding:0;margin:0"><h2>What happened here?${ii('questions')}</h2><p>Smoke Book noticed these moments. Your answer becomes a note on the graph at that time. Nothing here sends a phone alert.</p>
        ${(R.questions||[]).map(q=>`<section style="border-top:1px solid #5c634f;padding:8px 0"><p><b>${esc(tstr(q.ts))}</b> · ${esc(q.question)}</p>
          <p>${q.options.map(o=>`<button type="button" data-q="${q.id}" data-a="${esc(o)}">${esc(o)}</button>`).join(' ')} <button type="button" data-q="${q.id}" data-a="Not sure">Not sure</button></p>
          <p><input data-custom="${q.id}" placeholder="Something else…" aria-label="Your own answer"> <button type="button" data-save="${q.id}">Save</button> <button type="button" data-dismiss="${q.id}">Dismiss</button></p></section>`).join('')||'<p>No open questions.</p>'}
        <p><button value="close">Done</button></p></fieldset></form>`;
        const after=async res=>{if(res.status>=400){alert((await res.json()).error);return;}await pollRemote();if(!R.questions?.length)dialog.close();else draw();};
        dialog.querySelectorAll('[data-a]').forEach(b=>b.onclick=async()=>after(await R.post('/api/questions/answer',{id:+b.dataset.q,answer:b.dataset.a})));
        dialog.querySelectorAll('[data-save]').forEach(b=>b.onclick=async()=>{const v=dialog.querySelector(`[data-custom="${b.dataset.save}"]`).value.trim();if(v)after(await R.post('/api/questions/answer',{id:+b.dataset.save,answer:v}));});
        dialog.querySelectorAll('[data-dismiss]').forEach(b=>b.onclick=async()=>after(await R.post('/api/questions/dismiss',{id:+b.dataset.dismiss})));
      };
      draw();document.body.append(dialog);dialog.showModal();dialog.onclose=()=>{dialog.remove();render();};
    }
    function cutProfilesDialog(){
      const dialog=Object.assign(document.createElement('dialog'),{className:'bm-dlg'}),cuts=Object.values(R.cutProfiles||{});
      const f=(c,k,step='any')=>`<input type="number" min="0" step="${step}" name="${k}" value="${c[k]??''}" style="width:64px">`;
      dialog.innerHTML=`<form><fieldset style="border:0;padding:0;margin:0"><h2>Cut profiles${ii('setMeat')}</h2><p>Starting values for new pieces. Pieces already on the smoker keep their own numbers. Stall hours assume no wrap.</p>
        ${cuts.map(c=>`<section data-cut="${esc(c.cut)}" style="border-top:1px solid #5c634f;padding:6px 0"><b>${esc(c.label)}</b>
          <div style="display:flex;flex-wrap:wrap;gap:6px 12px;font-size:14px"><span>Target ${f(c,'target')}°</span><span>Start probing ${f(c,'probe_tender_start')}°</span><span>Stall ${f(c,'stall_min_h')}–${f(c,'stall_max_h')} h</span><span>Rest ${f(c,'rest_min',1)} min</span></div>
          ${c.notes?`<small>${esc(c.notes)}</small>`:''}</section>`).join('')}
        <p role="alert"></p><button>Save</button> <button type="button" data-close>Cancel</button></fieldset></form>`;
      document.body.append(dialog);dialog.showModal();dialog.onclose=()=>dialog.remove();
      dialog.querySelector('[data-close]').onclick=()=>dialog.close();
      dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();
        for(const sec of dialog.querySelectorAll('[data-cut]')){const c=R.cutProfiles[sec.dataset.cut],fields={};
          for(const i of sec.querySelectorAll('input')){const v=i.value===''?null:+i.value;if(v!==(c[i.name]??null))fields[i.name]=v;}
          if(!Object.keys(fields).length)continue;
          const res=await R.post('/api/cut-profiles',{cut:c.cut,fields});
          if(res.status>=400){dialog.querySelector('[role=alert]').textContent=c.label+': '+(await res.json()).error;return;}}
        dialog.close();await pollRemote();};
    }
    function editPiece(id) {
      const p=R.pieces.find(x=>x.id===id)||{name:'',cut:'brisket',planned_rest:120,target:203,probe_tender_start:195,probes:[]};
      const dialog=Object.assign(document.createElement('dialog'),{className:'bm-dlg'});
      const opts=(xs,val)=>xs.map(x=>`<option ${x===val?'selected':''}>${esc(x)}</option>`).join('');
      const input=(label,key,type='text')=>`<label>${label}<input type="${type}" name="${key}" value="${esc(String(p[key]??''))}" ${type==='number'?'min="0" step="any"':''}></label>`;
      const probes=R.devices.flatMap(d=>Object.keys(d.vals).map(n=>({device_id:d.id,channel:+n,label:d.name+' · CH '+n})));
      const pitIndex=probes.findIndex(x=>x.device_id===R.pit?.device_id && x.channel===R.pit?.channel);
      dialog.innerHTML=`<form><h2>Piece options</h2>${input('Piece name','name')}<label>Cut<select name="cut">${Object.values(R.cutProfiles||{}).map(c=>`<option value="${esc(c.cut)}" ${c.cut===p.cut?'selected':''}>${esc(c.label)}</option>`).join('')||opts(['brisket','pork butt','pork belly','ribs','chicken','other'],p.cut)}</select></label>
        ${input('Weight (lb)','weight_lb','number')}${input('Thickness (in)','thickness_in','number')}${input('Start probing (°F)','probe_tender_start','number')}${input('Target (°F)'+ii('probing'),'target','number')}
        ${input('Planned rest (minutes)'+ii('pullBy'),'planned_rest','number')}<label>Wrap${ii('wrapped')}<select name="wrap_plan">${opts(['none','foil boat','foil','paper'],p.wrap_plan)}</select></label>${input('Wrap at (°F, plan)','wrap_at_temp','number')}${input('Rub','rub')}${input('Injection','injection')}${input('Spritz','spritz')}${input('Pit setting','pit_setting')}${input('Notes','notes')}
        <label>Pit probe<select name="pit">${probes.map((x,i)=>`<option value="${i}" ${i===pitIndex?'selected':''}>${esc(x.label)}</option>`).join('')}</select></label><fieldset><legend>Probes in this piece${ii('piece')}</legend>
        ${probes.map((x,i)=>{const spot=p.probes.find(a=>a.device_id===x.device_id && a.channel===x.channel);return `<label><input type="checkbox" name="probe" value="${i}" ${spot?'checked':''}>${esc(x.label)}</label><input name="spot${i}" aria-label="Spot for ${esc(x.label)}" placeholder="Spot (flat, point…)" value="${esc(spot?.spot||'')}">`;}).join('')}</fieldset>
        <p role="alert"></p><button>Save piece</button> <button type="button">Cancel</button></form>`;
      document.body.append(dialog);dialog.showModal();dialog.onclose=()=>dialog.remove();
      const form=dialog.querySelector('form');form.elements.namedItem('name').required=true;
      form.elements.cut.onchange=()=>{const c=R.cutProfiles?.[form.elements.cut.value];if(!c)return;form.elements.planned_rest.value=c.rest_min??'';form.elements.target.value=c.target;form.elements.probe_tender_start.value=c.probe_tender_start;};
      form.querySelector('[type=button]').onclick=()=>dialog.close();
      form.onsubmit=async e=>{e.preventDefault();const data=new FormData(form),piece={...p};
        for(const k of ['name','cut','notes','wrap_plan','target','probe_tender_start','weight_lb','thickness_in','planned_rest','wrap_at_temp','rub','injection','spritz','pit_setting'])piece[k]=data.get(k)||null;
        piece.probes=data.getAll('probe').map(i=>({...probes[i],spot:data.get('spot'+i)}));
        const pieces=p.id?R.pieces.map(x=>x.id===p.id?piece:x):[...R.pieces,piece];
        const res=await R.post('/api/pieces',{pieces,pit:probes[data.get('pit')]});
        if(res.status>=400){form.querySelector('[role=alert]').textContent=(await res.json()).error;return;}
        dialog.close();await pollRemote();
      };
    }

    function limits(n, flat) {
      const c = S.ch[n];
      const meat = c.role === 'meat';
      return `${flat?`<div class="bm-limbox"><h3>${esc(c.name)}</h3>`:`<details data-d="lim"><summary>Alert limits for ${esc(c.name)}${ii('setProbe')}</summary>`}<div class="bm-lims">
          <label style="grid-column:1/-1"><input type="checkbox" data-n="${n}" data-k="on" ${c.on ? 'checked' : ''}> Alerts on</label>
          <span>Alarm right away</span><span>below <input type="number" data-n="${n}" data-k="hardLow" value="${c.hardLow ?? ''}"></span><span>above <input type="number" data-n="${n}" data-k="hardHigh" value="${c.hardHigh ?? ''}"></span>
          ${meat ? '' : `<label style="grid-column:1/-1"><input type="checkbox" data-flame="1" ${S.flameout ? 'checked' : ''}> Warn early if the fire looks like it is going out</label>`}
          ${meat ? '' : `<span>Alarm after ${S.sustainMin} min</span><span>below <input type="number" data-n="${n}" data-k="low" value="${c.low ?? ''}"></span><span>above <input type="number" data-n="${n}" data-k="high" value="${c.high ?? ''}"></span>`}
          ${meat ? `<span>Finish temp for estimate</span><span></span><span><input type="number" data-n="${n}" data-k="target" value="${c.target ?? 203}"></span>` : ''}
        </div>${flat?'</div>':'</details>'}`;
    }
    function phoneSettings(flat) {
      if(R&&flat)return `${[['Pushover','rings through silent mode',R.pushover],['ntfy','free backup',R.ntfyTopic]].filter(x=>x[0]==='Pushover'||x[2]).map(([name,what,on])=>`<div class="bm-row"><span><b>${name}</b> · ${on?'on':'not set up'} <span class="bm-sub">(${what})</span></span><button data-test-channel="${name.toLowerCase()}" ${on?'':'disabled'} style="margin-left:auto">Test ${name}</button></div>`).join('')}<output aria-live="polite"></output>`;
      if(R)return `<details data-d="phone"><summary>Phone alerts</summary>${[['Pushover',R.pushover],['ntfy',R.ntfyTopic]].map(([name,on])=>`<p>${name}: ${on?'on':'not set up'} <button data-test-channel="${name.toLowerCase()}" ${on?'':'disabled'}>Test ${name}</button></p>`).join('')}<output aria-live="polite"></output></details>`;
      const p = S.pushover || {}; const on = p.user && p.token;
      return `<details data-d="phone"><summary>Phone alerts: ${on ? 'Pushover + ntfy' : 'ntfy only'}</summary>
        <p class="bm-note" style="margin-top:8px">Pushover can ring through silent mode and Sleep focus. Paste your user key and app token from pushover.net. Free alerts also go to the ntfy app, topic: ${esc(TOPIC)}</p>
        <div style="display:grid;gap:8px"><input class="bm-key" data-p="user" placeholder="Pushover user key" value="${esc(p.user || '')}"><input class="bm-key" data-p="token" placeholder="Pushover app token" value="${esc(p.token || '')}"></div>
      </details>`;
    }

    function alarmsPanel(flat){
      const c=S.ch[1];const field=k=>`<input type="number" aria-label="${k} pit limit" data-n="1" data-k="${k}" value="${c[k]??''}" style="width:5em">`;
      const healthField=k=>`<input type="number" data-health="${k}" aria-label="${k} threshold" value="${S.health?.[k]??''}" style="width:4em">`;
      const duration=k=>`<input type="number" min="1" data-duration="${k}" aria-label="${k} minutes" value="${S[k]}" style="width:4em">`;
      return `${flat?'':'<details data-d="alarms"><summary>Alarms</summary>'}
        <p>Alarm if the pit stays under ${field('low')}° or over ${field('high')}° for ${duration('sustainMin')} minutes.</p>
        <p>Alarm right away if the pit drops under ${field('hardLow')}° or goes over ${field('hardHigh')}°.</p>
        ${R?`<p>Warn if no signal arrives for ${healthField('lostWarn')} minutes.${ii('signal')}</p><p>Warn if battery is below ${healthField('battery')}% or Wi-Fi is below ${healthField('wifi')} dBm for ${healthField('weakMin')} minutes.</p><p>Alarm if the thermometer service fails ${healthField('apiFailures')} checks in a row.</p>`:''}
        <p>Alarm if there is no signal for ${duration('staleMin')} minutes.</p>
        <label><input type="checkbox" data-flame="1" ${S.flameout?'checked':''}> Warn if the fire appears to be going out.${ii('fireOut')}</label>
        ${(R?.pieces||[]).map(p=>`<p>Tell me when ${esc(p.name)} reaches ${p.probe_tender_start}° (start probing) and ${p.target}° (target). <button data-piece="${p.id}">Edit</button></p>`).join('')}
        ${flat?'':phoneSettings()+'</details>'}`;
    }
    // ---------- website layout (cloud mode): top bar, tools row, settings page ----------
    const page = () => R && location.hash === '#settings' ? 'settings' : 'dash';
    function sideFoot(ageTxt, late, po) {
      return `<b id="bmclock"></b><span class="${late ? 'sb-warn' : ''}">Last reading ${ageTxt}</span>${R.statusText ? `<span class="sb-warn">${esc(R.statusText)}</span>` : ''}<span class="${po ? '' : 'sb-warn'}">${po ? 'Phone alerts on' : R.ntfyTopic ? 'Phone: ntfy only (may not ring)' : 'Phone alerts not set up'}</span>${st.wake ? '' : '<span class="sb-warn">Screen may sleep: click anywhere</span>'}`;
    }
    function shellTop() {
      if (RP) return `<header class="bm-bar"><a class="bm-back" href="${SH ? esc(SH.home) : '/cooks'}" title="${SH ? 'Back' : 'All past cooks'}" aria-label="${SH ? 'Back' : 'Back to all past cooks'}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></a><div class="bm-title"><span class="bm-eyebrow">${SH ? esc(SH.name) + '’s cook' : 'Past cook'} · ${esc(new Date(RP.start).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</span><h1>${esc(R.cook.title)}</h1></div>${SH ? `<div class="bm-baract"><a class="bm-btn" href="${esc(SH.back)}" data-simple>Simple view</a></div>` : `<div class="bm-baract"><a class="bm-btn" href="/feed#share-cook-${RP.cook.id}">Share</a></div>`}</header>`;
      const c = R.cook, q = R.questions?.length, set = page() === 'settings';
      return `<header class="bm-bar"><div class="bm-title"><span class="bm-eyebrow">${set ? 'Smoke Book' : c ? '<i class="bm-live"></i>Cooking now · started ' + esc(tstr(c.started_at)) : 'No cook running'}</span><h1>${set ? 'Settings' : esc(c ? c.title : 'Ready when you are')}</h1></div>
        <div class="bm-baract">${set ? '<a class="bm-btn" href="#">Back to the dashboard</a>' : `${R.endPrompt ? '<span class="bm-hint">Looks like the cook is over.</span>' : ''}${c ? `${q ? `<button id="bmquestions" class="bm-attn">Questions (${q})</button>` : ''}${R.cookRecipe ? `<a class="bm-btn" href="/cookbook#recipe-${R.cookRecipe.id}">Recipe</a>` : ''}<button id="bmpieces">Pieces</button><button id="cook-edit">Edit cook</button>` : ''}<button id="cook-action" class="${c ? '' : 'bm-primary'}">${c ? 'End cook' : 'Start cook'}</button>`}</div></header>`;
    }
    // The menu beside a past cook. A visitor to the public copy gets no app menu, only the way back.
    const rpSide = () => !SH ? smokeShellNav('history', '<b>Past cook</b><span>Nothing here changes a live cook</span>')
      : SH.kind === 'public' ? `<a class="sb-brand" href="${esc(SH.home)}"><img src="/logo.svg" alt="Smoke Book" width="112" height="81"></a><nav class="sb-nav" aria-label="Menu"><a class="sb-link" href="${esc(SH.home)}">${smokeIcon('book')}<span>${esc(SH.name)}’s Smoke Book</span></a></nav><div class="sb-foot"><b>Shared cook</b><span>You are looking at ${esc(SH.name)}’s cook. Nothing here can be changed.</span></div>`
      : smokeShellNav('friends', `<b>${esc(SH.name)}’s cook</b><span>Shared with you. Nothing here can be changed.</span>`);
    function shellTools() {
      if (SH) return '';
      if (RP) return `<section class="bm-tools"><div class="bm-notebar"><input class="bm-notein" id="bmnote" placeholder="Add a note at ${esc(tstr(RP.at))}, like: opened the lid here" aria-label="Add a note at the moment showing"><button id="bmaddnote">Add note</button></div></section>`;
      return `<section class="bm-tools"><div class="bm-notebar"><input class="bm-notein" id="bmnote" placeholder="Add a note, like: stirred pellets" aria-label="Cook note"><button id="bmaddnote">Add note</button>${ii('notes')}</div>
        <span class="bm-right">${alarmsAllOff() ? '' : `<label class="bm-alarmctl">${smokeIcon('bell','bm-ic')}<select id="bmoffpick" aria-label="Alarms are on. Turn all alarms off"><option value="">Alarms on</option><option value="forever">Off until I turn them back on</option><option value="30">Off for 30 min</option><option value="60">Off for 1 hour</option><option value="120">Off for 2 hours</option><option value="240">Off for 4 hours</option><option value="480">Off for 8 hours</option></select></label>${ii('alarmSwitch')}`}</span></section>`;
    }
    // ---------- past cook: a menu bar, then one section at a time ----------
    // Overview (one graph of everything, then the review card), Replay (the dashboard at any moment), What happened, Recipe.
    const RPTABS = [['overview', 'Overview'], ['replay', 'Replay'], ['recipe', 'Recipe']];
    const rpTabs = () => `<div class="bm-rptabs" role="navigation" aria-label="Sections of this cook">${RPTABS.map(([k, l]) => `<button data-rptab="${k}" aria-pressed="${st.rpTab === k}">${l}</button>`).join('')}${ii('pastCook')}</div>`;
    const rpColor = l => l.kind === 'pit' ? '#C9672F' : l.kind === 'piece' ? PIECE_COLORS[l.index % PIECE_COLORS.length] : ['#7FB3D5', '#E0B84F', '#B79BDB'][l.index % 3];
    const deg = v => v == null ? '—' : Math.round(v) + '°';
    // The timeline is a slim strip: the pit line, a dot for each moment worth jumping to, and a handle.
    function replayBar() {
      const a = RP.start, b = RP.end, t = RP.at, span = Math.max(1, b - a), pc = x => ((x - a) / span * 100).toFixed(2);
      const line = RP.pitLine(), vs = line.map(p => p[1]), lo = Math.min(...vs, 0) , hi = Math.max(...vs, 1), W = 1000, H = 30;
      const pts = line.map(p => ((p[0] - a) / span * W).toFixed(1) + ',' + (H - 3 - (p[1] - lo) / Math.max(1, hi - lo) * (H - 6)).toFixed(1)).join(' ');
      const atEnd = t >= b - 30000, marks = RP.marks();
      const word = { note: 'Note', set: 'Setting', wrap: 'Wrapped', pull: 'Pulled' };
      return `<section class="bm-replay" aria-label="Cook timeline">
        <div class="bm-rpnow"><b>${esc(tstr(t))}</b><span>${atEnd ? 'end of the cook' : esc(dur(t - a)) + ' in'}</span>${ii('timeline')}</div>
        <div class="bm-rptrack" data-rptrack tabindex="0" role="slider" title="Drag to see any moment of the cook" aria-label="Time in the cook. Arrow keys move one minute." aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pc(t))}" aria-valuetext="${esc(tstr(t))}">
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="bmrpclip"><rect x="0" y="0" width="${((t - a) / span * W).toFixed(1)}" height="${H}"/></clipPath></defs>
            <polyline class="bm-rpall" points="${pts}"/><polyline class="bm-rpdone" points="${pts}" clip-path="url(#bmrpclip)"/></svg>
          ${marks.map(m => `<button class="bm-rppin k-${m.kind}" style="left:${pc(m.t)}%" data-rpat="${m.t}" title="${esc(tstr(m.t))} · ${esc(m.text)}" aria-label="${esc(word[m.kind])} at ${esc(tstr(m.t))}: ${esc(m.text)}"></button>`).join('')}
          <i class="bm-rphandle" style="left:${pc(t)}%"></i></div>
        <span class="bm-rpbtns"><button data-rpjump="-1" title="Previous moment" aria-label="Previous moment">‹</button><button data-rpjump="1" title="Next moment" aria-label="Next moment">›</button><button data-rpend${atEnd ? ' disabled' : ''}>End</button></span>
      </section>`;
    }
    // Overview graph: the pit and every piece on one graph, for the whole cook. Pointing at it reads every line at that moment.
    const OV = { W: 1000, H: 400, L: 8, R: 46, T: 12, B: 46 };
    function overGraph() {
      const ls = RP.lines().map(l => ({ ...l, color: rpColor(l) })), a = RP.start, b = Math.max(RP.end, a + 60e3);
      st.ov = { ls, a, b };
      if (!ls.length) return '<section class="bm-over"><p class="bm-sub">No readings were saved for this cook.</p></section>';
      const { W, H, L, R: Rm, T, B } = OV, iw = W - L - Rm, ih = H - T - B, vs = ls.flatMap(l => l.pts.map(p => p[1]));
      const lo = Math.floor(Math.min(...vs) / 50) * 50, hi = Math.max(lo + 50, Math.ceil(Math.max(...vs) / 50) * 50), step = hi - lo > 300 ? 100 : 50;
      const x = t => L + (t - a) / (b - a) * iw, y = v => T + ih - (v - lo) / (hi - lo) * ih;
      Object.assign(st.ov, { lo, hi });
      let g = '';
      for (let v = lo; v <= hi; v += step) g += `<line x1="${L}" x2="${L + iw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#A39E86" stroke-opacity=".16"/><text x="${L + iw + 8}" y="${(y(v) + 4).toFixed(1)}" fill="#A39E86" font-size="12">${v}°</text>`;
      for (let i = 0; i <= 4; i++) { const t = a + (b - a) * i / 4; g += `<text x="${x(t).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}" fill="#A39E86" font-size="12">${esc(tstr(t))}</text>`; }
      const targets = ls.filter(l => l.target).map(l => `<line x1="${L}" x2="${L + iw}" y1="${y(l.target).toFixed(1)}" y2="${y(l.target).toFixed(1)}" stroke="${l.color}" stroke-opacity=".5" stroke-dasharray="2 5"/>`).join('');
      const paths = ls.map((l, i) => `<polyline data-ovline="${i}" fill="none" stroke="${l.color}" stroke-width="${l.kind === 'pit' ? 1.6 : 2.4}" stroke-linejoin="round"${l.kind === 'pit' ? ' stroke-opacity=".85"' : ''} points="${l.pts.map(p => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' ')}"/>`).join('');
      const kc = { note: 'var(--brass)', set: 'var(--ember)', wrap: 'var(--olive)', pull: 'var(--text)' };
      // Every note and event sits on the graph as a numbered flag with a line down to the moment, the same numbers as the list under it.
      // Flags that would sit on top of each other step down a row, so every number stays readable.
      const rows = []; const pins = RP.marks().map((m, i) => { const px = x(m.t), r = rows.findIndex(e => px - e > 22); const row = r < 0 ? rows.length : r; rows[row] = px; const fy = T + 9 + row * 21, sx = px.toFixed(1);
        return `<g class="bm-ovpin" data-rpat="${m.t}"><line x1="${sx}" x2="${sx}" y1="${fy + 9}" y2="${T + ih}" stroke="${kc[m.kind]}" stroke-dasharray="3 4" stroke-opacity=".55"/><circle cx="${sx}" cy="${fy}" r="9" fill="${kc[m.kind]}" stroke="#1B1E16" stroke-width="1.5"/><text x="${sx}" y="${fy + 4}" text-anchor="middle" fill="#1B1E16" font-size="11" font-weight="700">${i + 1}</text><title>${i + 1} · ${esc(tstr(m.t))} · ${esc(m.text)}</title></g>`; }).join('');
      const end = l => l.pts.at(-1)[1];
      return `<section class="bm-over" aria-label="The whole cook on one graph">
        <div class="bm-ovhead"><div class="bm-ovwhen"><b data-ovtime>Whole cook</b><span data-ovnote>Point at the graph to read every probe at that moment.</span></div>
          <div class="bm-ovkey">${ls.map((l, i) => `<button data-ovopen="${i}" title="Open ${esc(l.name)} on its own in Replay"><i style="background:${l.color}"></i>${esc(l.name)} <b data-ovval="${i}">${deg(end(l))}</b></button>`).join('')}</div></div>
        <svg class="bm-ovsvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pit and meat temperatures across the whole cook">${g}${targets}${paths}
          <g data-ovcur hidden><line data-ovx y1="${T}" y2="${T + ih}" stroke="#ECE6D6" stroke-opacity=".55"/>${ls.map((l, i) => `<circle data-ovdot="${i}" r="5" fill="${l.color}" stroke="#1B1E16" stroke-width="2"/>`).join('')}<g data-ovtag><rect rx="8" height="30" fill="#1B1E16" stroke-width="1.5"/><text y="20" font-size="15" font-weight="700" fill="#ECE6D6"></text></g></g>
          <rect data-ovhit x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent"/>${pins}</svg>
        <p class="bm-ovfoot"><span><i class="k-note"></i>Note</span><span><i class="k-set"></i>Setting</span><span><i class="k-wrap"></i>Wrapped</span><span><i class="k-pull"></i>Pulled</span><span class="bm-ovtip">Point at a number to read it. Click to open that moment in Replay.</span></p>
        ${momentsFold()}</section>`;
    }
    // Overview: the key numbers up top (the cook, the pit, then each piece), the one graph, then my review beside the AI review.
    function overviewPage() {
      const f = RP.facts(), n = (x, w) => x + ' ' + w + (x === 1 ? '' : 's');
      const cells = [['Cook time', dur(f.duration), `${tstr(f.start)} to ${tstr(f.end)}`, ''],
        ['Pit average', deg(f.pitAvg), f.pitLow == null ? '' : `low ${deg(f.pitLow)} · high ${deg(f.pitHigh)} once warm`, ''],
        ['Smoker set to', f.settings.length ? f.settings.map(x => x + '°').join(', ') : 'Not logged', f.settings.length ? (f.settingChanges ? n(f.settingChanges, 'change') : 'never changed') : '', ''],
        ...f.pieces.map(p => [p.name, deg(p.pulled ? p.pulledTemp : p.peak), [p.pulled ? 'came off after ' + dur(p.time) : 'highest reading, ' + dur(p.time) + ' on',
          p.wrappedAt ? 'wrapped at ' + deg(p.wrappedTemp) : 'not wrapped', p.stall ? 'stalled at ' + deg(p.stall.temp) + (p.stall.duration ? ' for ' + dur(p.stall.duration) : '') : 'no stall'].join(' · '), PIECE_COLORS[p.index % PIECE_COLORS.length]])];
      return `<div class="bm-whnums">${cells.map(([k, v, x, col]) => `<div><span>${col ? `<i style="background:${col}"></i>` : ''}${esc(k)}</span><b>${esc(v)}</b><small>${esc(x)}</small></div>`).join('')}</div>
        ${overGraph()}${seasonCard()}<div class="bm-whcols">${reviewCard()}${aiCard()}</div>`;
    }
    // How each piece was seasoned. The owner can fill it in or fix it after the cook; a visitor only sees what was shared.
    const SEASON = [['rub', 'Rub or seasoning', 'rub', 'Money rub, heavy on the fat side'], ['binder', 'Binder', 'binder', 'Yellow mustard'], ['brine', 'Brine or marinade', 'brine', 'Dry brine overnight'], ['injection', 'Injection', 'injection', 'Apple juice and butter'], ['spritz', 'Spritz or mop', 'spritz', 'Apple cider vinegar, every hour'], ['sauce', 'Sauce or glaze', 'sauce', 'Thin coat for the last 30 min'], ['seasoned_when', 'When it was seasoned', 'when', 'The night before']];
    function seasonCard() {
      const ps = RP.data.pieces, has = p => SEASON.some(x => p[x[0]]); if (!ps.length || (SH && !ps.some(has))) return '';
      return `<section class="bm-acard bm-season" aria-label="Seasoning"><h3>Seasoning</h3><ul>${ps.filter(p => !SH || has(p)).map(p => `<li><b><i style="background:${PIECE_COLORS[ps.indexOf(p) % PIECE_COLORS.length]}"></i>${esc(p.name)}</b>
        ${has(p) ? `<dl>${SEASON.filter(x => p[x[0]]).map(x => `<div><dt>${x[1]}</dt><dd>${esc(p[x[0]])}</dd></div>`).join('')}</dl>` : '<span class="bm-sub">Not written down yet.</span>'}
        ${SH ? '' : `<button data-season="${p.id}">${has(p) ? 'Edit' : 'Add'}</button>`}</li>`).join('')}</ul></section>`;
    }
    function seasonDialog(id) {
      const p = RP.data.pieces.find(x => String(x.id) === String(id)); if (!p || SH) return;
      const dialog = Object.assign(document.createElement('dialog'), { className: 'bm-dlg' });
      dialog.innerHTML = `<form method="dialog" class="bm-seasonform"><h2>Seasoning: ${esc(p.name)}</h2><p class="bm-sub">Fill in what you used. Leave the rest empty. It goes into the recipe when you build one from this cook.</p>
        ${SEASON.map(x => `<label>${x[1]}<input data-seasonin="${x[2]}" value="${esc(p[x[0]] || '')}" maxlength="300" placeholder="${esc(x[3])}"></label>`).join('')}
        <p class="bm-arow"><button type="button" class="bm-primary" data-seasonsave>Save</button><button value="cancel">Cancel</button><span class="bm-asaved" role="status"></span></p></form>`;
      dialog.querySelector('[data-seasonsave]').onclick = async () => {
        const seasoning = Object.fromEntries([...dialog.querySelectorAll('[data-seasonin]')].map(i => [i.dataset.seasonin, i.value]));
        const res = await R.post('/api/pieces/seasoning', { id: p.id, seasoning }), out = await res.json().catch(() => ({}));
        if (res.status >= 400 || out.error) { dialog.querySelector('.bm-asaved').textContent = out.error || 'Could not save. Try again.'; return; }
        RP.setPiece(p.id, Object.fromEntries(SEASON.map(x => [x[0], String(seasoning[x[2]] || '').replace(/\s+/g, ' ').trim() || null]))); dialog.close(); render();
      };
      document.body.append(dialog); dialog.showModal(); dialog.onclose = () => dialog.remove();
    }
    // My review: a card to fill in. Stars, how it ate, and one thing for next time.
    function reviewCard() {
      if (SH) { const c = RP.cook; if (!c.rating && !c.outcome && !c.next_time) return '';
        return `<section class="bm-acard bm-review" aria-label="${esc(SH.name)}’s review"><div class="bm-revhead"><h3>${esc(SH.name)}’s review</h3>${c.rating ? `<div class="bm-stars" aria-label="${c.rating} out of 5">${[1, 2, 3, 4, 5].map(n => `<button disabled aria-pressed="${c.rating >= n}">●</button>`).join('')}<span>${c.rating} of 5</span></div>` : ''}</div>
          ${c.outcome ? `<div class="bm-whtext"><p>${esc(c.outcome).replace(/\n/g, '<br>')}</p></div>` : ''}${c.next_time ? `<p class="bm-sub"><b>Next time:</b> ${esc(c.next_time)}</p>` : ''}</section>`; }
      const c = RP.cook, d = st.after || (st.after = { rating: c.rating || 0, outcome: c.outcome || '', next_time: c.next_time || '' });
      return `<section class="bm-acard bm-review" aria-label="My review"><div class="bm-revhead"><h3>My review${ii('review')}</h3>
          <div class="bm-stars" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map(n => `<button data-rate="${n}" aria-pressed="${d.rating >= n}" aria-label="${n} out of 5">●</button>`).join('')}<span>${d.rating ? d.rating + ' of 5' : 'Not rated yet'}</span></div></div>
        <div class="bm-revgrid"><label>How it turned out<textarea data-after="outcome" rows="3" maxlength="2000" placeholder="Bark, tenderness, smoke, what people said">${esc(d.outcome)}</textarea></label>
          <label>Next time <small>One thing to change. It shows up when you cook this again.</small><textarea data-after="next_time" rows="3" maxlength="300" placeholder="Wrap an hour sooner">${esc(d.next_time)}</textarea></label></div>
        <p class="bm-arow"><button class="bm-primary" data-aftersave>Save</button><span class="bm-asaved" role="status">${esc(st.afterMsg || '')}</span></p></section>`;
    }
    const rpSteps = () => { const c = RP.cook, t0 = RP.start; return [...RP.data.setpoints.map(p => [p.t, `Set the smoker to ${Math.round(p.temp)}°`]),
      ...RP.data.pieces.flatMap(p => [[p.on_at || t0, `${p.name} goes on`], p.wrapped_at ? [p.wrapped_at, `Wrap ${p.name}`] : null, p.pulled_at ? [p.pulled_at, `Pull ${p.name}${p.pulled_temp != null ? ' at ' + Math.round(p.pulled_temp) + '°' : ''}`] : null]),
      c.served_at ? [c.served_at, 'Serve'] : null].filter(Boolean).sort((x, y) => x[0] - y[0]); };
    // Every logged moment, folded under the graph. Each one opens in Replay.
    function momentsFold() {
      const word = { note: 'Note', set: 'Setting', wrap: 'Wrapped', pull: 'Pulled' }, marks = RP.marks(); if (!marks.length) return '';
      return `<details class="bm-ovmoments" data-d="moments" open><summary>Notes and events (${marks.length})</summary><ul class="bm-whlist">${marks.map((m, i) => `<li><b class="bm-ovnum k-${m.kind}" title="${word[m.kind]}">${i + 1}</b><time>${esc(tstr(m.t))}</time><span>${esc(m.text)}</span><button data-rpat="${m.t}">Show</button></li>`).join('')}</ul></details>`;
    }
    function aiCard() {
      const c = RP.cook, ask = `Review my "${c.title}" cook in Smoke Book (cook ${c.id}) and save your review to it.`;
      const paras = t => String(t).split(/\n\s*\n/).map(x => `<p>${esc(x.trim()).replace(/\n/g, '<br>')}</p>`).join('');
      if (SH) return c.review || c.summary ? `<section class="bm-acard"><h3>AI review</h3>${c.review ? `<div class="bm-whtext">${paras(c.review)}</div>` : ''}${c.summary ? `<details data-d="summary"${c.review ? '' : ' open'}><summary>Written summary</summary><div class="bm-whtext">${paras(c.summary)}</div></details>` : ''}</section>` : '';
      return `<section class="bm-acard"><h3>AI review${ii('aiReview')}</h3>${c.review ? `<div class="bm-whtext">${paras(c.review)}</div><p class="bm-sub">Saved ${esc(new Date(c.review_at).toLocaleDateString([], { month: 'short', day: 'numeric' }))}. Ask again to replace it.</p>` : '<p class="bm-sub">No review yet. Paste this into your AI chat. It reads the whole cook and writes what went well, what went wrong and what to change.</p>'}
        <p class="bm-ask"><code>${esc(ask)}</code><button data-copy="${esc(ask)}">Copy</button></p>
        ${c.summary ? `<details data-d="summary"><summary>Written summary</summary><div class="bm-whtext">${paras(c.summary)}</div></details>` : ''}</section>`;
    }
    function recipePage() {
      const steps = rpSteps(), t0 = RP.start;
      return `<section class="bm-acard bm-recipe"><h3>${SH ? 'How this cook went' : 'Recipe from this cook'}</h3><p class="bm-sub">${SH ? 'The steps ' + esc(SH.name) + ' followed, in order.' : 'The steps this cook followed. Build a recipe from them, or add this cook to a recipe you already have.'}</p>
        <ol class="bm-arecipe">${steps.map(([x, text]) => `<li><b>${esc(dur(x - t0))} in</b><span>${esc(text)}</span></li>`).join('') || '<li>No steps were logged.</li>'}</ol>
        ${SH ? '' : recipeActs()}</section>`;
    }
    // Build a recipe from this cook, or tie the cook to a recipe already in the cookbook. Both end on the cookbook page.
    function recipeActs() {
      const rc = st.rc || (st.rc = {});
      return `<p class="bm-arow"><button class="bm-primary" data-rcbuild${rc.busy ? ' disabled' : ''}>Build a recipe</button><button data-rcupdate${rc.busy ? ' disabled' : ''}>Update a recipe</button><span class="bm-asaved" role="status">${esc(rc.msg || '')}</span></p>
        ${rc.list ? (rc.list.length ? `<p class="bm-arow bm-rcpick"><label>Which recipe?<select data-rcpick>${rc.list.map(r => `<option value="${r.id}">${esc(r.title)}</option>`).join('')}</select></label><button class="bm-primary" data-rclink>Add this cook and edit</button></p>`
          : '<p class="bm-sub">Your cookbook has no recipes yet. Build one from this cook first.</p>') : ''}`;
    }
    function wireRecipe() {
      const rc = st.rc || (st.rc = {}), fail = (out, res) => { rc.busy = false; rc.msg = (out && out.error) || (res && res.status >= 400 ? 'Could not save. Try again.' : ''); render(); return !!rc.msg; };
      const b = root.querySelector('[data-rcbuild]'), u = root.querySelector('[data-rcupdate]'), l = root.querySelector('[data-rclink]');
      if (b) b.addEventListener('click', async () => { rc.busy = true; rc.msg = 'Building the recipe…'; render();
        const res = await R.post('/api/recipes/from-cook', { cook: RP.cook.id }), out = await res.json().catch(() => ({}));
        if (fail(out, res) || !out.id) { if (!rc.msg) { rc.msg = 'Could not build the recipe. Try again.'; render(); } return; } location.href = '/cookbook#recipe-' + out.id; });
      if (u) u.addEventListener('click', async () => { if (rc.list) { rc.list = null; return render(); }
        try { rc.list = (await fetch('/api/recipes', { cache: 'no-store' }).then(r => r.json())).recipes || []; rc.msg = ''; } catch (e) { rc.msg = 'Could not read your cookbook. Try again.'; } render(); });
      if (l) l.addEventListener('click', async () => { const id = Number(root.querySelector('[data-rcpick]').value); rc.busy = true; render();
        const res = await R.post('/api/recipes/link', { id, cook: RP.cook.id }), out = await res.json().catch(() => ({}));
        if (fail(out, res) || !out.ok) return; location.href = '/cookbook#edit-' + id; });
      root.querySelectorAll('[data-season]').forEach(x => x.addEventListener('click', () => seasonDialog(x.dataset.season)));
    }
    // Read every line at the moment under the pointer. Edits the page in place, so nothing is redrawn while the pointer moves.
    function wireOver() {
      const svg = root.querySelector('.bm-ovsvg'), o = st.ov; if (!svg || !o) return;
      const { W, H, L, R: Rm, T, B } = OV, iw = W - L - Rm, ih = H - T - B, cur = svg.querySelector('[data-ovcur]');
      const tAt = e => { const r = svg.getBoundingClientRect(); return o.a + Math.max(0, Math.min(1, ((e.clientX - r.left) / r.width * W - L) / iw)) * (o.b - o.a); };
      const near = (pts, t) => { let lo = 0, hi = pts.length - 1; if (t < pts[0][0] - 300000 || t > pts[hi][0] + 300000) return null; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m][0] <= t) lo = m; else hi = m; } return Math.abs(pts[hi][0] - t) < Math.abs(pts[lo][0] - t) ? pts[hi] : pts[lo]; };
      const marks = RP.marks(), word = { note: 'Note', set: 'Setting', wrap: 'Wrapped', pull: 'Pulled' };
      const show = e => { const t = tAt(e), x = L + (t - o.a) / (o.b - o.a) * iw; st.ovT = t; cur.removeAttribute('hidden');
        const rr = svg.getBoundingClientRect(), py = (e.clientY - rr.top) / rr.height * H; let best = null;
        const ln = cur.querySelector('[data-ovx]'); ln.setAttribute('x1', x.toFixed(1)); ln.setAttribute('x2', x.toFixed(1));
        o.ls.forEach((l, i) => { const p = near(l.pts, t), dot = cur.querySelector(`[data-ovdot="${i}"]`), val = root.querySelector(`[data-ovval="${i}"]`);
          dot.style.display = p ? '' : 'none'; if (p) { dot.setAttribute('cx', x.toFixed(1)); const cy = T + ih - (p[1] - o.lo) / (o.hi - o.lo) * ih; dot.setAttribute('cy', cy.toFixed(1)); dot.setAttribute('r', 5); if (!best || Math.abs(cy - py) < Math.abs(best.cy - py)) best = { cy, l, p, dot }; } val.textContent = p ? deg(p[1]) : '—'; });
        // The line closest to the pointer says its own number, right at the point.
        const tag = cur.querySelector('[data-ovtag]'); tag.style.display = best ? '' : 'none';
        if (best) { best.dot.setAttribute('r', 7.5); const tx = tag.querySelector('text'), bx = tag.querySelector('rect'); tx.textContent = best.l.name + '  ' + deg(best.p[1]);
          const w = Math.max(60, tx.getComputedTextLength?.() + 24 || best.l.name.length * 9 + 60), left = x + 14 + w > L + iw ? x - 14 - w : x + 14, top = Math.max(T, Math.min(T + ih - 30, best.cy - 38));
          bx.setAttribute('width', w); bx.setAttribute('stroke', best.l.color); tx.setAttribute('x', 12); tag.setAttribute('transform', `translate(${left.toFixed(1)},${top.toFixed(1)})`); }
        const m = marks.filter(k => Math.abs(k.t - t) < (o.b - o.a) / 60).sort((p, q) => Math.abs(p.t - t) - Math.abs(q.t - t))[0];
        root.querySelector('[data-ovtime]').textContent = tstr(t); root.querySelector('[data-ovnote]').textContent = dur(t - o.a) + ' in' + (m ? ' · ' + word[m.kind] + ': ' + m.text : ''); };
      const hide = () => { cur.setAttribute('hidden', ''); st.ovT = null; root.querySelector('[data-ovtime]').textContent = 'Whole cook'; root.querySelector('[data-ovnote]').textContent = 'Point at the graph to read every probe at that moment.';
        o.ls.forEach((l, i) => { root.querySelector(`[data-ovval="${i}"]`).textContent = deg(l.pts.at(-1)[1]); }); };
      svg.querySelectorAll('.bm-ovpin').forEach((g, i) => { const k = marks[i]; if (!k) return;
        g.addEventListener('pointerenter', () => { root.querySelector('[data-ovtime]').textContent = (i + 1) + ' · ' + tstr(k.t); root.querySelector('[data-ovnote]').textContent = word[k.kind] + ': ' + k.text; }); });
      const hit = svg.querySelector('[data-ovhit]');
      hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show); hit.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
      hit.addEventListener('click', e => { if (e.detail === 0) return; const t = tAt(e); st.rpTab = 'replay'; st.range = 'all'; st.timeZoom = null; RP.seek(t); pollRemote(); });
      root.querySelectorAll('[data-ovopen]').forEach(b => b.addEventListener('click', () => { const l = o.ls[+b.dataset.ovopen], pc = l.kind === 'piece' ? RP.data.pieces.find(p => p.id === l.id) : null;
        const pr = l.kind === 'pit' ? R.pit : pc?.probes?.[0];
        if (pr && pr.device_id === R.primaryId) { st.devTab = 'smoker'; st.sel = +pr.channel || 1; } else if (pr) st.devTab = pr.device_id;
        st.unitAll = false; st.range = 'all'; st.timeZoom = null; st.rpTab = 'replay'; RP.seek(st.ovT ?? RP.end); pollRemote(); }));
    }
    function wireReplay() {
      const seek = t => { RP.seek(t); pollRemote(); };
      root.querySelectorAll('[data-rptab]').forEach(b => b.addEventListener('click', () => { st.rpTab = b.dataset.rptab; render(); root.scrollTo?.({ top: 0 }); window.scrollTo?.({ top: 0 }); }));
      wireOver();
      const track = root.querySelector('[data-rptrack]');
      if (track) {
        const tAt = x => { const r = root.querySelector('[data-rptrack]').getBoundingClientRect(); return RP.start + Math.max(0, Math.min(1, (x - r.left) / Math.max(1, r.width))) * (RP.end - RP.start); };
        track.addEventListener('pointerdown', e => {
          if (e.target.closest('[data-rpat]')) return; e.preventDefault();
          let frame = false, x = e.clientX; const go = () => { frame = false; seek(tAt(x)); };
          const move = ev => { x = ev.clientX; if (!frame) { frame = true; requestAnimationFrame(go); } };
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); document.documentElement.style.cursor = ''; };
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
          document.documentElement.style.cursor = 'grabbing'; seek(tAt(x));
        });
        track.addEventListener('keydown', e => {
          const step = (e.shiftKey ? 10 : 1) * 60000, to = { ArrowLeft: RP.at - step, ArrowRight: RP.at + step, Home: RP.start, End: RP.end }[e.key];
          if (to == null) return; e.preventDefault(); st.rpFocus = true; seek(to);
        });
        if (st.rpFocus) { st.rpFocus = false; track.focus({ preventScroll: true }); }
      }
      root.querySelectorAll('[data-rpat]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); const jump = st.rpTab !== 'replay'; st.rpTab = 'replay'; seek(+b.dataset.rpat); if (jump) { root.scrollTo?.({ top: 0 }); window.scrollTo?.({ top: 0 }); } }));
      root.querySelectorAll('[data-rpjump]').forEach(b => b.addEventListener('click', () => seek(RP.jump(+b.dataset.rpjump))));
      const end = root.querySelector('[data-rpend]'); if (end) end.addEventListener('click', () => seek(RP.end));
      root.querySelectorAll('[data-simple]').forEach(b => b.addEventListener('click', () => { try { localStorage.setItem('sb_cookview', 'simple'); } catch (e) {} }));
      root.querySelectorAll('[data-after]').forEach(i => i.addEventListener('input', () => { st.after[i.dataset.after] = i.value; st.afterMsg = ''; }));
      root.querySelectorAll('[data-rate]').forEach(b => b.addEventListener('click', () => { const n = +b.dataset.rate; st.after.rating = st.after.rating === n ? 0 : n; st.afterMsg = ''; render(); }));
      wireRecipe();
      const sv = root.querySelector('[data-aftersave]');
      if (sv) sv.addEventListener('click', async () => {
        const d = st.after, body = { id: RP.cook.id, rating: d.rating || null, outcome: d.outcome, next_time: d.next_time };
        const res = await R.post('/api/cooks/after', body), out = await res.json().catch(() => ({}));
        if (res.status >= 400 || out.error) st.afterMsg = out.error || 'Could not save. Try again.'; else { RP.setCook({ rating: body.rating, outcome: d.outcome, next_time: d.next_time }); st.afterMsg = 'Saved'; }
        render();
      });
      root.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; } catch (e) { b.textContent = 'Select the text and copy it'; } }));
    }
    function settingsPage() {
      return `<div class="bm-setgrid">
        <section class="bm-set"><h2>Pit alarms${ii('setPit')}</h2>${alarmsPanel(true)}</section>
        <section class="bm-set"><h2>Phone alerts${ii('setPhone')}</h2>${phoneSettings(true)}<div class="bm-row"><button id="bmtest">Test the alarm on this screen</button></div></section>
        <section class="bm-set"><h2>Probe limits${ii('setProbe')}</h2>${[1, 2, 3, 4].map(n => limits(n, true)).join('')}</section>
        ${smokersSection()}
        <section class="bm-set"><h2>Meat${ii('setMeat')}</h2><p class="bm-sub">Starting numbers for each cut: target, probing temperature, stall hours and rest.</p><div class="bm-row"><button data-cutsopen>Cut profiles</button>${R.cook ? '<button id="bmpieces">Pieces on this cook</button>' : ''}</div></section>
        <section class="bm-set"><h2>Look</h2><div class="bm-row"><label class="bm-appearance">Colors <select data-appearance-choice><option value="system">Match this computer</option><option value="light">Light</option><option value="dark">Dark</option></select></label></div><div class="bm-row"><span class="bm-sub">Layout</span><nav aria-label="Layout"><button aria-pressed="true">Desktop</button><a class="bm-btn" href="/phone">Phone</a></nav></div>${window.smokeInfo ? `<div class="bm-row"><span class="bm-sub">Info bubbles</span><nav aria-label="Info bubbles"><button data-infoshow="1" aria-pressed="${!window.smokeInfo.hidden()}">Show</button><button data-infoshow="0" aria-pressed="${window.smokeInfo.hidden()}">Hide</button></nav></div>` : ''}</section>
        <section class="bm-set"><h2>Logs and devices</h2><div class="bm-row"><a class="bm-btn" href="/log">Full cook log</a><a class="bm-btn" href="/cooks">Past cooks</a><button id="bmdl">Download log</button></div><div class="bm-row"><a class="bm-btn" href="/thermometers">Thermometers</a></div></section>
      </div>`;
    }
    const smokerHow = o => Math.abs(o) <= 3 ? 'right on it' : o > 0 ? Math.round(o) + '° hot' : Math.round(-o) + '° cool';
    const smokerSrc = p => p.source === 'learned' ? `learned from ${p.cooks} cook${p.cooks === 1 ? '' : 's'}` : p.source === 'claude' ? 'set by Claude' : 'typed in';
    // Settings: pick the smoker this cook is on, and see or type how each dial setting runs on it.
    function smokersSection() {
      const sm = R.smoker; if (!sm) return '';
      return `<section class="bm-set" data-smokers><h2>Smokers${ii('setSmokers')}</h2>
        <div class="bm-row"><label>Cooking on <select data-smoker-pick aria-label="The smoker this cook is on">${sm.list.map(s => `<option value="${s.id}" ${s.id === sm.active ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label><button data-smoker="rename">Rename</button><button data-smoker="add">Add a smoker</button>${sm.list.length > 1 ? '<button data-smoker="delete">Remove</button>' : ''}</div>
        ${sm.profile.length ? sm.profile.map(p => `<div class="bm-row"><span><b>Set ${p.temp}°</b> · runs ${smokerHow(p.offset)} <span class="bm-sub">(${smokerSrc(p)})</span></span><button data-smoker-offset="${p.temp}" style="margin-left:auto">Change</button></div>`).join('') : '<p class="bm-sub">Nothing learned yet. It fills in at the end of each cook.</p>'}
        <div class="bm-row"><button data-smoker-offset="">Type in a setting</button><button data-smoker="relearn">Learn from past cooks</button></div>
        <p class="bm-sub">Each cook teaches this smoker how it really runs at each dial setting. A number you type in is used until there are enough readings. Its thermometer, probes, calibration, pellets and upkeep are on <a href="/smokers#${sm.active}">the Smokers page</a>.</p></section>`;
    }
    function smokerSetting() { return R?.setpoints?.length ? R.setpoints.slice().sort((a, b) => a.t - b.t).at(-1) : null; }
    // Smoker control: a PiFire grill run from here (cloud/src/grillcontrol.js). Shown only when a controller is linked
    // for control, and never in a replay or on a shared cook. The buttons only ask; the grill's own link does the work
    // and reports back, so the line under the buttons says what really happened.
    const GRILL_MODE = { Stop: 'Off', Startup: 'Lighting', Reignite: 'Relighting', Smoke: 'Smoke', Hold: 'Holding', Shutdown: 'Shutting down', Prime: 'Priming', Error: 'Error', Monitor: 'Monitor', Manual: 'Manual', Recipe: 'PiFire recipe', 'No answer': 'PiFire not answering' };
    function controlPanel() {
      const g = R && R.grill; if (!g || (g.controller !== 'pifire' && !g.can_control) || RP) return '';
      const c = g.control || { online: false, minutes_old: g.minutes_old, commands: [] }, m = g.mode || '';
      const now = (GRILL_MODE[m] || m) + (m === 'Hold' && g.setpoint ? ' ' + g.setpoint + '°' : '');
      const on = ['Startup', 'Reignite', 'Smoke', 'Hold', 'Recipe'].includes(m), b = (act, label, extra = '') => `<button data-grill="${act}"${extra}>${label}</button>`;
      const last = c.commands.at(-1), how = { waiting: 'waiting for the grill', sent: 'the grill is doing it', done: 'done', failed: 'did not happen', expired: 'dropped, the grill never checked in', unconfirmed: 'no answer from the grill' };
      const buttons = !g.can_control ? '' : g.set_only ? b('set_temp', 'Set temperature') : m === 'Stop' ? b('start', 'Start the grill') + b('prime', 'Prime pellets')
        : m === 'Error' ? b('stop', 'Clear the error') + b('relight', 'Relight')
        : on ? b('set_temp', 'Set temperature') + b('smoke', 'Smoke') + b('smoke_plus', 'Smoke Plus: ' + (g.smoke_plus ? 'on' : 'off'), ` data-on="${g.smoke_plus ? 0 : 1}"`) + b('relight', 'Relight') + b('shutdown', 'Shut down')
        : b('stop', 'Stop');
      return `<details class="bm-fold" data-d="ctl" data-keep="ctlOpen"${st.ctlOpen ? ' open' : ''}><summary><h3>Smoker control${ii('control')}</h3><b>${esc(now)}</b></summary>
        <div class="bm-setnow"><b class="bm-eta">${esc(now)}</b><span>${[g.grill_temp != null ? 'grill reads ' + g.grill_temp + '°' : '', g.after_start ? 'going to ' + g.after_start + '° after lighting' : '', g.startup_left ? 'about ' + Math.ceil(g.startup_left / 60) + ' min of lighting left' : '', g.pellets != null ? 'pellets ' + g.pellets + '%' : '', R.pellets?.empty_at && !RP ? 'empty about ' + new Date(R.pellets.empty_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''].filter(Boolean).map(esc).join(' · ')}</span></div>
        ${g.error ? `<p class="bm-note" role="alert"><b>${esc(g.error)}</b></p>` : ''}
        ${c.online ? '' : `<p class="bm-note" role="status"><b>The grill's Pi last checked in ${c.minutes_old} min ago.</b> The grill keeps its last setting on its own. Changes can't reach it until the Pi is back.</p>`}
        ${c.online && buttons ? `<div class="bm-ctlrow" style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">${buttons}</div>` : ''}
        ${last ? `<p class="bm-sub" style="margin:4px 0 0">Last change: ${esc(last.words)}, ${last.by === 'claude' ? 'by Claude' : 'from here'}: <b>${how[last.status] || last.status}</b>${last.error ? '. ' + esc(last.error) : ''}</p>` : ''}
        <p class="bm-note">${g.can_control ? 'Changes reach the grill in about 15 seconds. Each one is written in the cook log. The buttons on the grill still work, and what you do there shows here.' : 'This grill\'s link is set to read only.'}</p></details>`;
    }
    function smokerPanel() {
      if (!R) return '';
      const sp = smokerSetting(), stats = R.setpointStats?.by_setting || [], segs = R.setpointStats?.segments || [];
      const row = g => { const s = g.stats; if (!s) return `<li><span><b>Set ${g.temp}°</b></span><small>Not enough settled readings yet.</small></li>`;
        const off = Math.round(s.offset), how = Math.abs(off) <= 3 ? 'right on it' : off > 0 ? off + '° hot' : -off + '° cool';
        return `<li><span><b>Set ${g.temp}°</b><span class="bm-chip" title="Measured from the pit probe during this cook">runs ${how} this cook</span></span><small>Average ${Math.round(s.average)}° · usually ${Math.round(s.usual_low)}–${Math.round(s.usual_high)}° · swing ±${Math.round(s.swing)}°</small>
          <details data-d="set${g.temp}"><summary>More</summary><small>Typical ${Math.round(s.typical)}° · peaks ${Math.round(s.low)}° / ${Math.round(s.high)}° · within ${R.setpointStats.band}° of the setting ${s.near_pct}% of the time · ${dur(g.minutes * 60000)} at this setting${g.typical_reach_min != null ? ' · gets there in about ' + g.typical_reach_min + ' min' : ''}</small></details></li>`; };
      const sm = R.smoker, exp = sp && sm?.profile?.find(p => p.temp === Math.round(sp.temp));
      const usual = exp ? `<p class="bm-sub" style="margin:4px 0 0">${esc(sm.name)} usually runs ${smokerHow(exp.offset)} at ${exp.temp}° <span>(${smokerSrc(exp)})</span>${ii('runsHot')}</p>` : '';
      return `<details class="bm-fold" data-d="heat" data-keep="heatOpen"${st.heatOpen ? ' open' : ''}><summary><h3>${sm ? esc(sm.name) + ' · heat setting' : 'Smoker heat setting'}${ii('heat')}</h3><b>${sp ? Math.round(sp.temp) + '°' : 'Not set'}</b></summary><div class="bm-setnow"><b class="bm-eta">${sp ? Math.round(sp.temp) + '°' : 'Not set'}</b>${sp ? '<span>since ' + esc(tstr(sp.t)) + '</span>' : ''}<button data-setpoint>${sp ? 'Change' : 'Set it'}</button></div>
        ${usual}
        ${stats.length ? `<ul class="bm-setstats" style="padding-left:18px;margin:6px 0">${stats.map(row).join('')}</ul>` : ''}
        ${segs.length > 1 ? `<details data-d="setlog"><summary>Setting changes this cook (${segs.length})</summary><ol style="padding-left:18px">${segs.map(s => `<li>${esc(tstr(s.from))} · ${s.temp}° for ${dur(s.to - s.from)}${s.reached_after_min != null ? ', got there in ' + s.reached_after_min + ' min' : ''} <button data-setpoint-del="${s.id}" aria-label="Remove this setting change" style="min-height:0;min-width:0;padding:0 6px">×</button></li>`).join('')}</ol></details>` : ''}
        <p class="bm-note">Stats leave out the first ${R.setpointStats?.settle_minutes ?? 20} minutes after each change, so the climb or drop doesn't count. “Runs hot” or “runs cool” is measured from the pit probe on this cook. Nothing is typed in. Tell Claude when you change it, or use Change.</p></details>`;
    }
    function detail(n) {
      const c = S.ch[n], now = clock();
      let side = '';
      if (c.role === 'pit' && VIEW) {
        const s = series(1, now - 3600e3).map(p => p.v);
        side = `${RP ? '' : `<h3>Last hour</h3><dl>
          <dt>Now</dt><dd>${f1(st.vals[1])}°</dd>
          <dt>10-min average</dt><dd>${f1(avg(1, 10))}°</dd>
          <dt>Hour average</dt><dd>${f1(avg(1, 60))}°</dd>
          <dt>Low / high</dt><dd>${s.length ? Math.min(...s).toFixed(0) + '° / ' + Math.max(...s).toFixed(0) + '°' : '—'}</dd></dl>`}
          <p class="bm-note">CH 1 is the air probe on this thermometer. Put it on a piece under Pieces to use it as a meat probe instead.</p>`;
      } else if (c.role === 'pit') {
        const s = series(1, now - 3600e3).map(p => p.v);
        const out = s.length ? s.filter(v => v < c.low || v > c.high).length / s.length : null;
        side = `${RP ? '' : `<h3>Last hour</h3><dl>
          <dt>Now</dt><dd>${f1(st.vals[1])}°</dd>
          <dt>10-min average${ii('pitAvg')}</dt><dd>${f1(avg(1, 10))}°</dd>
          <dt>Hour average</dt><dd>${f1(avg(1, 60))}°</dd>
          <dt>Low / high</dt><dd>${s.length ? Math.min(...s).toFixed(0) + '° / ' + Math.max(...s).toFixed(0) + '°' : '—'}</dd>
          <dt>In range${ii('inRange')}</dt><dd>${out == null ? '—' : Math.round((1 - out) * 100) + '%'}</dd></dl><p class="bm-note">In range is how much of the last hour the pit stayed between ${c.low}° and ${c.high}°.</p>`}
          ${smokerPanel()}
          ${controlPanel()}
          <p class="bm-note">Short swings are normal on a pellet grill. A brisket follows the average over hours, so the alarm waits ${S.sustainMin} minutes before calling a pit too hot or too cool. Below ${c.hardLow}° or above ${c.hardHigh}° it alarms right away.</p>`;
      } else {
        const m = meatInfo(n);
        side = `<h3>Finish estimate${ii('doneWindow')}</h3>
          <p class="bm-eta">${m.eta ? `${tstr(m.eta[0])} – ${tstr(m.eta[1])}` : (m.chip === 'At finish temp' ? 'Ready to probe' : 'Needs ~30 min of readings')}</p>
          <p class="bm-note">${esc(m.phase)} The estimate assumes ${STALL_MIN_H}–${STALL_MAX_H} hours in the stall and narrows once it breaks. Probe-tender is the real test, around 200–205°.</p>
          <dl><dt>Rising</dt><dd>${m.rate == null ? '—' : (m.rate >= 0 ? '+' : '') + m.rate.toFixed(1) + '°/hr'}</dd>
          <dt>Stall${ii('stall')}</dt><dd>${(st.stall[n] || {}).start ? (st.stall[n].end ? dur(st.stall[n].end - st.stall[n].start) + ', done' : 'in it, ' + dur(now - st.stall[n].start)) : 'not yet'}</dd>
          <dt>Probing alarm${ii('probing')}</dt><dd>${c.hardHigh ?? '—'}°</dd></dl>
          <p class="bm-note">Unwrapped, the stall runs on the long side: nothing slows the surface evaporation, and a cold night adds time. Keep the lid shut and skip spritzing to shorten it.</p>`;
      }
      // Numbers first. The explanations fold into one "About these numbers" line.
      const about=[];side=side.replace(/<p class="bm-note"[^>]*>[\s\S]*?<\/p>/g,m=>{about.push(m);return '';}).replace(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g,'<div><dt>$1</dt><dd>$2</dd></div>');
      if(about.length)side+=`<details class="bm-about" data-d="about"><summary>About these numbers</summary>${about.join('')}</details>`;
      const piece=assignedPiece(n);
      if(piece)side=pieceCard(piece);
      return `<section class="bm-detail" aria-live="polite">
        <div><div class="bm-dhead"><h2>${esc(c.name)}${c.role === 'pit' ? ii('pit') : ''}</h2><span class="bm-ch">${f1(st.vals[n])}° now${since(n) ? ' · since ' + esc(piece.name) + ' went on at ' + esc(tstr(since(n))) : ''}</span>
          <div class="bm-ranges">${['1h', '3h', '12h', 'all'].map(r => `<button data-range="${r}" aria-pressed="${st.range === r}">${r === 'all' ? 'Whole cook' : r.replace('h', ' hr')}</button>`).join('')}${R ? '<button data-unitall aria-pressed="false">All probes</button>' : ''}</div></div>
          ${bigGraph(n)}<div class="bm-zoom"><button data-resetzoom>Fit</button>${ii('graph')}
        <details data-d="axis"><summary>Set temperature range</summary><label>Min °F <input type="number" data-ymin></label> <label>Max °F <input type="number" data-ymax></label> <button data-apply-y>Apply</button></details></div></div>
        <div class="bm-side">${side}${piece?'':limits(n)}</div>
      </section>`;
    }

    let VIEW=null, animNext=true; // animNext: the small entrance motion plays once, when the page first loads. Never on a click.
    try { st.unitAll = localStorage.getItem('unit_all') === '1'; } catch {} // VIEW: the other thermometer being drawn, while its tab is open

    function alarmsAllOff() { const a = R?.alarmsOff; return !!a && (a.until == null || a.until > clock()); }
    function render() {
      const ae = document.activeElement;
      if (ae && root.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && !st.rpFocus) { tick(); return; }
      const open = [...root.querySelectorAll('details[open]')].map(d => d.dataset.d); const logScroll = root.querySelector('.bm-log ol')?.scrollTop || 0;
      const age = Math.round((clock() - st.lastChange) / 1000);
      const ageTxt = age < 60 ? `${age} s ago` : `${Math.round(age / 60)} min ago`;
      const po = R ? R.pushover : (S.pushover && S.pushover.user && S.pushover.token);
      if(R){root.dataset.shell='';smokeShellFold();}
      if(RP)root.dataset.replay='';if(SH)root.dataset.shared='';
      if(animNext){root.dataset.anim='';animNext=false;}else delete root.dataset.anim;
      const alarmsOffBar = R && alarmsAllOff() ? `<section class="bm-alarmsoff" role="status"><b>All alarms are off</b><span>${R.alarmsOff.until ? 'until ' + esc(tstr(R.alarmsOff.until)) : 'until you turn them back on'}. No sound here and no phone alerts.</span><button id="bmalarmson">Turn alarms back on</button></section>` : '';
      if (R && page() === 'settings') {
        root.innerHTML = `<aside class="sb-side">${smokeShellNav('settings', sideFoot(ageTxt, age > 180, po))}</aside><div class="bm-wrap">${shellTop()}${alarmsOffBar}${settingsPage()}</div>`;
      } else if (RP && st.rpTab !== 'replay') {
        root.innerHTML = `<aside class="sb-side">${rpSide()}</aside><div class="bm-wrap">${shellTop()}${rpTabs()}${st.rpTab === 'recipe' ? recipePage() : overviewPage()}</div>`;
        open.forEach(d => { const x = root.querySelector(`details[data-d="${d}"]:not([data-keep])`); if (x) x.open = true; });
        wireReplay(); return;
      } else
      root.innerHTML = `${R ? `<aside class="sb-side">${RP ? rpSide() : smokeShellNav('dash', sideFoot(ageTxt, age > 180, po))}</aside>` : ''}<div class="bm-wrap">
        ${R ? `${shellTop()}${RP ? rpTabs() + replayBar() : alarmsOffBar}
        ${R.staleDevices?.map(d => `<aside role="status" style="background:#4b4d48;color:white;padding:12px 16px;border-radius:14px">No signal from ${esc(d.name)} since ${esc(tstr(d.since))}</aside>`).join('') || ''}
        ${shellTools()}${smokerStrip()}` : `<header><h1>Smoke Book</h1><span class="bm-clock" id="bmclock"></span>
          <div class="bm-notebar"><input class="bm-notein" id="bmnote" placeholder="Add a note, like: stirred pellets" aria-label="Cook note"><button id="bmaddnote">Add note</button></div>
          <div class="bm-actions"><button id="bmtest">Test alarm</button><button id="bmdl">Download log</button><button id="bmhide">Hide monitor</button></div></header>
        <label class="bm-appearance">Look <select data-appearance-choice><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>`}
        ${R?.cook&&R.pieces?.some(p=>p.pulled_at)?`<section class="bm-finished" aria-label="Finished pieces"><b>Finished</b> ${R.pieces.filter(p=>p.pulled_at).map(p=>`<span><span style="color:${pieceColor(p)}">●</span> ${esc(p.name)} · off ${esc(tstr(p.pulled_at))}${p.pulled_temp!=null?' at '+Math.round(p.pulled_temp)+'°':''} <button data-finished="${p.id}">Graph</button></span>`).join('')}</section>`:''}
        ${R?.cook?`<div class="bm-pieces">${R.pieces.map(pieceCard).join('')}</div>`:''}
        ${R?Object.entries(R.warn||{}).filter(([k])=>k.includes('/')).map(([,m])=>`<p role="status">${esc(m)}</p>`).join(''):''}
        ${spotChecks()}
        ${thermoRow()}
        ${devTab()==='all'?allGraph(false):(()=>{const main=()=>`${R?devHead():''}
        <div class="bm-cards">${(VIEW?[1,2,3,4]:chanList()).map(card).join('')}</div>
        ${R&&st.unitAll?allGraph(true):detail(st.sel)}`;const d=R?.others?.find(x=>x.id===devTab());return d?asDevice(d,main):main();})()}
        ${R ? '' : alarmsPanel()}
        <details class="bm-log bm-fold" data-d="log" data-keep="logOpen"${st.logOpen ? ' open' : ''} aria-label="Cook log"><summary class="bm-loghead"><h2>Cook log${ii('cookLog')}</h2><span class="bm-foldn">${cookLog().length || ''}</span>${R ? '<a href="/log">Open the full log</a>' : ''}</summary><div id="bmfilters"></div><ol>${cookLog().map(e => `<li class="k-row-${e.kind}"><time>${esc(tstr(e.t))}</time><span class="bm-kind k-${e.kind}">${e.kind === 'Note' ? 'Note ' + e.num : e.kind}</span><span>${esc(e.text)}</span></li>`).join('') || '<li><span></span><span></span><span>Nothing logged yet. Add a note above.</span></li>'}</ol></details>
        <footer>
          <span class="${age > 180 ? 'bm-bad' : ''}">Last reading ${ageTxt}</span>${R && R.statusText ? `<span class="bm-bad">${esc(R.statusText)}</span>` : ''}
          <span class="${po ? '' : 'bm-bad'}">${po ? 'Phone: Pushover (rings through silent) + ntfy' : 'Phone: ntfy only (may not ring)'}${R ? ' · alarms run in the cloud' : ''}</span>
          <span class="${st.wake ? '' : 'bm-bad'}">${st.wake ? 'Screen stays awake' : 'Screen may sleep: click anywhere here'}</span>
        </footer>
        
      </div>`;
      open.forEach(d => { const x = root.querySelector(`details[data-d="${d}"]:not([data-keep])`); if (x) x.open = true; }); const lo = root.querySelector('.bm-log ol'); if (lo) lo.scrollTop = logScroll;
      if (RP) wireReplay();
      root.querySelectorAll('details[data-keep]').forEach(d => d.addEventListener('toggle', () => { st[d.dataset.keep] = d.open; }));
      root.querySelectorAll('input[data-k]').forEach(i => i.addEventListener('change', onEdit));
      root.querySelectorAll('[data-bell]').forEach(b => b.addEventListener('click', e => {
        e.stopPropagation(); const n = +b.dataset.bell, pid = b.dataset.bellpiece, on = b.getAttribute('aria-pressed') !== 'true';
        if (pid) { R.pieceAlarmsOff = R.pieceAlarmsOff || {}; if (on) delete R.pieceAlarmsOff[pid]; else R.pieceAlarmsOff[pid] = true; R.post('/api/alarms/piece', { id: Number(pid), on }); }
        else { S.ch[n].on = on; save(); note(`${S.ch[n].name}: ${on ? 'alerts on' : 'alerts off'}`); }
        render();
      }));
      const offPick = root.querySelector('#bmoffpick');
      if (offPick) offPick.addEventListener('change', () => { const v = offPick.value; if (!v) return; const minutes = v === 'forever' ? null : +v;
        R.alarmsOff = { at: clock(), until: minutes ? clock() + minutes * 60e3 : null }; sirenOff(); if (banner) { banner.remove(); banner = null; } render(); R.post('/api/alarms', { off: true, minutes }); });
      const backOn = root.querySelector('#bmalarmson');
      if (backOn) backOn.addEventListener('click', async () => { R.alarmsOff = null; render(); await R.post('/api/alarms', { off: false }); pollRemote(); });
      root.querySelectorAll('input[data-p]').forEach(i => i.addEventListener('change', onPhone));
      root.querySelectorAll('input[data-flame]').forEach(i => i.addEventListener('change', e => { S.flameout = e.target.checked; save(); note('Fire-out warning ' + (S.flameout ? 'on' : 'off')); e.target.blur(); evaluate(); render(); }));
      root.querySelectorAll('input.bm-nm').forEach(i => { i.addEventListener('click', e => e.stopPropagation()); i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); }); });
      root.querySelectorAll('[data-card]').forEach(cd => {
        const pick = () => { st.unitAll = false; try { localStorage.setItem('unit_all', '') } catch {} const dt = devTab(); if (dt !== 'smoker' && dt !== 'all') { (devState[dt] ||= { sel: 2, stall: {} }).sel = +cd.dataset.card; render(); return; } st.sel = +cd.dataset.card; localStorage.setItem(SEL, st.sel); render(); };
        cd.addEventListener('click', pick); cd.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === cd) { e.preventDefault(); pick(); } });
      });
      root.querySelectorAll('[data-range]').forEach(b => b.addEventListener('click', () => { st.timeZoom=null;st.range = b.dataset.range; if (!RP) localStorage.setItem(RANGE, st.range); render(); }));
      const ni = root.querySelector('#bmnote'), addNote = () => { const t = ni.value.trim(); if (!t) return; const nt = clock(); st.notes.push({ t: nt, text: t }); if (RP) { RP.addNote({ t: nt, text: t, source: 'web' }); R.post('/api/notes', { text: t, t: nt }); } else if (R) R.post('/api/notes', { text: t }); else { try { localStorage.setItem(NOTES, JSON.stringify(st.notes)); } catch (e) {} note('Note: ' + t); } ni.value = ''; ni.blur(); render(); };
      if (ni) { root.querySelector('#bmaddnote').onclick = addNote; ni.addEventListener('keydown', e => { if (e.key === 'Enter') addNote(); }); }
      { const tb = root.querySelector('#bmtest'); if (tb) tb.onclick = testAll; }
      { const db = root.querySelector('#bmdl'); if (db) db.onclick = downloadLog; }
      root.querySelectorAll('[data-cutsopen]').forEach(b => b.onclick = cutProfilesDialog);
      const hb = root.querySelector('#bmhide'); if (hb) hb.onclick = hide;
      root.querySelectorAll('[data-piece]').forEach(b=>b.onclick=e=>{e.stopPropagation();editPiece(+b.dataset.piece);});
      const pb=root.querySelector('#bmpieces');if(pb)pb.onclick=()=>{
        const dialog=Object.assign(document.createElement('dialog'),{className:'bm-dlg'});
        dialog.innerHTML=`<form method="dialog"><fieldset style="border:0;padding:0;margin:0"><h2>Pieces${ii('piece')}</h2><p>Each piece of meat owns its probes. Its color shows on the probe cards and the graph.</p>
          ${(R.pieces||[]).map(p=>`<p><span style="color:${pieceColor(p)}">●</span> <b>${esc(p.name)}</b> · ${esc(p.cut)} · ${p.probes.map(x=>'CH '+x.channel+(x.spot?' '+esc(x.spot):'')).join(', ')||'no probes'} <button type="button" data-edit="${p.id}">Edit</button></p>`).join('')||'<p>No pieces yet.</p>'}
          <p><button type="button" data-edit="0">Add a piece</button> <button type="button" data-cuts>Cut profiles</button> ${R.cook.served_at?'':'<button type="button" data-served>Served now</button>'} <button value="close">Done</button></p></fieldset></form>`;
        document.body.append(dialog);dialog.showModal();dialog.onclose=()=>dialog.remove();
        dialog.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{dialog.close();editPiece(+b.dataset.edit);});
        const sv=dialog.querySelector('[data-served]');if(sv)sv.onclick=async()=>{await R.post('/api/cook/served',{});dialog.close();await pollRemote();};
        dialog.querySelector('[data-cuts]').onclick=()=>{dialog.close();cutProfilesDialog();};
      };
      const qb=root.querySelector('#bmquestions');if(qb)qb.onclick=questionsDialog;
      root.querySelectorAll('[data-finished]').forEach(b=>b.onclick=e=>{e.stopPropagation();finishedDialog(+b.dataset.finished);});
      root.querySelectorAll('[data-setpoint]').forEach(b=>b.onclick=async e=>{e.stopPropagation();
        const cur=smokerSetting();const temp=prompt('What is the smoker set to now? (°F)',cur?Math.round(cur.temp):'225');if(temp===null||!temp.trim())return;
        const when=prompt('When did you change it? Leave blank for now, or type a time like 9:57 AM.','');if(when===null)return;
        const res=await R.post('/api/setpoint',{temp:+temp,time:when.trim()||null});if(res.status>=400)alert((await res.json()).error);await pollRemote();});
      // Smoker control buttons. Starting asks once (the owner's rule for lighting a fire from away); shutting down asks
      // once so a slip of the mouse cannot end a cook. Temperature changes go straight through.
      root.querySelectorAll('[data-grill]').forEach(b=>b.onclick=async e=>{e.stopPropagation();
        const act=b.dataset.grill,g=R.grill||{},body={action:act};
        if(act==='set_temp'||act==='start'){const t=prompt(act==='start'?'Start the grill. What temperature should it go to after lighting? (°F) Leave blank for Smoke.':'Set the grill to what temperature? (°F)',act==='start'?'225':g.setpoint||'225');if(t===null)return;if(t.trim())body.temp=+t;else if(act==='set_temp')return;}
        if(act==='start'){if(!confirm('Start the grill'+(body.temp?' at '+body.temp+'°':' in Smoke')+'?\n\nPellets in, lid closed, nothing on or against it?'))return;body.confirmed=true;}
        if(act==='prime'){const gr=prompt('Feed how many grams of pellets into the firepot?','30');if(gr===null||!gr.trim())return;body.grams=+gr;}
        if(act==='smoke_plus')body.on=b.dataset.on==='1';
        if(act==='shutdown'&&!confirm('Shut the grill down? The fan runs for a few minutes, then it turns off.'))return;
        if(act==='stop'&&g.mode!=='Error'&&!confirm('Stop the grill right now? Everything turns off with no cool-down.'))return;
        const res=await R.post('/api/grill/command',body);if(res.status>=400)alert((await res.json()).error);await pollRemote();});
      root.querySelectorAll('[data-setpoint-del]').forEach(b=>b.onclick=async e=>{e.stopPropagation();if(!confirm('Remove this setting change?'))return;
        const res=await R.post('/api/setpoint/delete',{id:+b.dataset.setpointDel});if(res.status>=400)alert((await res.json()).error);await pollRemote();});
      const smPost = async body => { const res = await R.post('/api/smokers', body); if (res.status >= 400) alert((await res.json()).error); await pollRemote(); };
      root.querySelectorAll('[data-smoker-pick]').forEach(s => s.onchange = () => smPost({ action: 'select', id: +s.value }));
      root.querySelectorAll('[data-smoker]').forEach(b => b.onclick = () => { const act = b.dataset.smoker, sm = R.smoker;
        if (act === 'add') { const n = prompt('Name for the new smoker (for example Traeger Tailgater).', ''); if (n === null || !String(n).trim()) return; return smPost({ action: 'add', name: n }); }
        if (act === 'rename') { const n = prompt('Name for this smoker.', sm.name); if (n === null || !String(n).trim()) return; return smPost({ action: 'rename', id: sm.active, name: n }); }
        if (act === 'delete') { if (!confirm('Remove ' + sm.name + ' and what it has learned?')) return; return smPost({ action: 'delete', id: sm.active }); }
        if (act === 'relearn') { if (!confirm('Rebuild what ' + sm.name + ' has learned from its past cooks? Numbers you typed in are kept.')) return; return smPost({ action: 'relearn', id: sm.active }); } });
      root.querySelectorAll('[data-smoker-offset]').forEach(b => b.onclick = () => { let t = b.dataset.smokerOffset;
        if (!t) { t = prompt('Which dial setting? (°F)', '225'); if (t === null || !String(t).trim()) return; }
        const o = prompt('At ' + t + '°, how many degrees hot does it run? Type a minus number for cool, or 0 for right on it. Leave blank to clear your number.', ''); if (o === null) return;
        smPost({ action: 'offset', temp: +t, offset: String(o).trim() === '' ? null : +o }); });
      root.querySelectorAll('[data-wrapped]').forEach(b=>b.onclick=async e=>{e.stopPropagation();const res=await R.post('/api/pieces/wrapped',{id:+b.dataset.wrapped});if(res.status>=400)alert((await res.json()).error);await pollRemote();});
      root.querySelectorAll('[data-pulled]').forEach(b=>b.onclick=async e=>{e.stopPropagation();if(!confirm('Mark this piece as pulled off the smoker now?'))return;const res=await R.post('/api/pieces/pulled',{id:+b.dataset.pulled});if(res.status>=400)alert((await res.json()).error);await pollRemote();});
      root.querySelectorAll('[data-health]').forEach(i=>i.onchange=()=>{S.health[i.dataset.health]=Number(i.value);save();i.blur();render();});
      root.querySelectorAll('[data-duration]').forEach(i=>i.onchange=()=>{if(+i.value>0){S[i.dataset.duration]=+i.value;save();}i.blur();render()});
      root.querySelectorAll('[data-test-channel]').forEach(b=>b.onclick=async()=>{const res=await R.post('/api/test',{channel:b.dataset.testChannel});(b.closest('details')||b.closest('section')).querySelector('output').textContent=res.status<400?'Test sent.':(await res.json()).error;});
      { const ap = root.querySelector('[data-appearance-choice]'); if (ap) appearance.bind(ap); }
      root.querySelectorAll('[data-infoshow]').forEach(b => b.onclick = () => { window.smokeInfo.show(b.dataset.infoshow === '1'); render(); });
      // The slider redraws just the graph while it moves (once per frame), then the whole page when let go.
      let sliderFrame=false;
      const graphHTML=()=>{const dt=devTab();if(dt==='all')return allGraph(false);const d=R?.others?.find(x=>x.id===dt),f=()=>R&&st.unitAll?allGraph(true):bigGraph(st.sel);return d?asDevice(d,f):f();};
      root.querySelectorAll('[data-ylevel]').forEach(i=>{
        i.oninput=()=>{st.yLevel=+i.value;st.yZoom=null;if(sliderFrame)return;sliderFrame=true;
          requestAnimationFrame(()=>{sliderFrame=false;const tmp=document.createElement('div');tmp.innerHTML=graphHTML();
            const next=tmp.querySelector('svg.bm-big,svg.bm-allsvg'),cur=root.querySelector('svg.bm-big,svg.bm-allsvg');if(next&&cur){cur.replaceWith(next);if(next.matches('svg.bm-big'))wireGraph();}});};
        i.onchange=()=>{st.yLevel=+i.value;st.yZoom=null;i.blur();render();};});
      root.querySelectorAll('[data-tlevel]').forEach(i=>{
        i.oninput=()=>{setTimeLevel(+i.value);if(sliderFrame)return;sliderFrame=true;
          requestAnimationFrame(()=>{sliderFrame=false;const tmp=document.createElement('div');tmp.innerHTML=graphNow();const next=tmp.querySelector('svg.bm-big'),cur=root.querySelector('svg.bm-big');if(next&&cur)cur.innerHTML=next.innerHTML;});};
        i.onchange=()=>{setTimeLevel(+i.value);i.blur();render();};});
      root.querySelectorAll('[data-unitall]').forEach(b=>b.onclick=()=>{st.unitAll=!st.unitAll;try{localStorage.setItem('unit_all',st.unitAll?'1':'')}catch{}render();});
      root.querySelectorAll('[data-fitall]').forEach(b=>b.onclick=()=>{st.yLevel=50;st.yZoom=null;render();});
      root.querySelectorAll('[data-rename]').forEach(b=>b.onclick=async()=>{const id=b.dataset.rename;if(!id)return;const d=R.devices?.find(x=>x.id===id);
        const cur=id===R.primaryId?(R.primaryLabel||'Smoker'):([...(R.others||[]),...(R.spotChecks||[])].find(x=>x.id===id)?.label||d?.name||'');
        const name=prompt('Name for this thermometer (for example Smoker or Oven). Leave blank for the default.',cur);if(name===null)return;
        const res=await R.post('/api/device-label',{id,label:name});if(res.status>=400)alert((await res.json()).error);await pollRemote();});
      root.querySelectorAll('[data-thermo-add],[data-thermo-out]').forEach(b=>b.onclick=async()=>{const add=b.dataset.thermoAdd,id=add||b.dataset.thermoOut;
        const res=await R.post('/api/cook/thermometers',{action:add?'add':'remove',device_id:id});if(res.status>=400){alert((await res.json()).error);return;}
        if(add)st.devTab=id;else st.devTab='smoker';await pollRemote();});
      root.querySelectorAll('[data-strip-ctl]').forEach(b=>b.onclick=()=>{st.devTab='smoker';st.sel=1;st.ctlOpen=true;render();root.querySelector('[data-d="ctl"]')?.scrollIntoView({behavior:'smooth',block:'center'});});
      root.querySelectorAll('[data-devtab]').forEach(b=>b.onclick=()=>{st.devTab=b.dataset.devtab;try{localStorage.setItem('device_tab',st.devTab)}catch{}render();});
      const filterHost=root.querySelector('#bmfilters'),entries=cookLog();
      if(filterHost)mountLogFilters(filterHost,[...Object.values(S.ch).map(c=>c.name),...(R?.pieces||[]).flatMap(p=>[p.name,...p.probes.map(x=>x.spot)])],match=>{
        const list=root.querySelector('.bm-log ol');if(!list)return;[...list.children].forEach((li,i)=>{li.hidden=entries[i]?!match(entries[i]):false;});
      });
      const editCook=root.querySelector('#cook-edit');
      if(editCook)editCook.onclick=async()=>{
        const c=R.cook,title=prompt('Cook name',c.title);if(!title)return;
        const local=c.eat_at?new Date(c.eat_at-new Date(c.eat_at).getTimezoneOffset()*60000).toISOString().slice(0,16):'';
        const eat=prompt('Planned eating time (local date and time)',local);if(eat===null)return;
        if(eat && !Number.isFinite(Date.parse(eat))){alert('Enter a valid date and time.');return;}
        const notes=prompt('Cook notes',c.notes||'');if(notes===null)return;
        const res=await R.post('/api/cook/edit',{id:c.id,title,eat_at:eat?Date.parse(eat):null,notes});if(res.status>=400)alert('Could not save cook details.');await pollRemote();
      };
      const action=root.querySelector('#cook-action');
      if(action) action.onclick=async()=>{let res;
        if(R.cook){if(!confirm('End this cook?'))return;res=await R.post('/api/cook/end',{id:R.cook.id});}
        else {const title=prompt('Cook name','Untitled cook');if(title===null)return;const eat=prompt('Planned eating time (optional, for example 2026-11-26T18:00)');if(eat && !Number.isFinite(Date.parse(eat))){alert('Enter a valid date and time.');return;}res=await R.post('/api/cook/start',{title,eat_at:eat?Date.parse(eat):null});}
        if(res.status>=400)alert('Could not save the cook.');await pollRemote();
      };
      wireGraph(); tick();
    }
    function onEdit(e) {
      const n = e.target.dataset.n, k = e.target.dataset.k;
      if (k === 'on') S.ch[n].on = e.target.checked;
      else if (k === 'name') S.ch[n].name = e.target.value.trim() || S.ch[n].name;
      else S.ch[n][k] = numOrNull(e.target.value);
      save(); note(`${S.ch[n].name}: ${k === 'on' ? (S.ch[n].on ? 'alerts on' : 'alerts off') : k === 'name' ? 'renamed' : k + ' set to ' + e.target.value}`);
      e.target.blur(); evaluate(); render();
    }
    function onPhone(e) { S.pushover = S.pushover || {}; S.pushover[e.target.dataset.p] = e.target.value.trim(); save(); note('Phone alert settings saved'); e.target.blur(); render(); }
    function tick() { const c = document.getElementById('bmclock'); if (c) c.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    function note(m) { if (R) { R.post('/api/events', { text: m }); st.events.push({ t: clock(), text: m }); return; } st.events.push({ t: clock(), text: m }); if (st.events.length > 600) st.events.shift(); try { localStorage.setItem(EVK, JSON.stringify(st.events)); } catch (e) {} }
    // Everything that happened, newest first: notes, monitor events, and alarm history rebuilt from the minute log
    function cookLog() {
      const out = [], notes = st.notes.slice().sort((a, b) => a.t - b.t);
      notes.forEach((m, i) => out.push({ t: m.t, kind: 'Note', num: i + 1, text: m.text, source: m.source }));
      const evs = st.events.filter(e => e && typeof e === 'object' && !/^Note: /.test(e.text));
      evs.forEach(e => out.push({ t: e.t, kind: /^Alarm/.test(e.text) ? 'Alarm' : /^Cleared/.test(e.text) ? 'Cleared' : 'Monitor', text: e.text.replace(/^(Alarm|Cleared): /, '') }));
      const first = evs.length ? evs[0].t : Infinity; let prev = '';
      loadLog().forEach(r => { const t = Date.parse(r[0]); const a = r[5] || ''; if (t < first && a !== prev) { if (a) out.push({ t, kind: 'Alarm', text: a.split(' | ')[0] }); else if (prev) out.push({ t, kind: 'Cleared', text: 'Back in range' }); } prev = a; });
      return out.sort((a, b) => b.t - a.t);
    }

    // ---------- reading ----------
    function read() {
      const row = [...document.querySelectorAll('tr, mat-row, [role=row]')].find(r => !root.contains(r) && /\bSignals\b/.test(r.innerText) && /CH\s*\d/.test(r.innerText));
      if (!row) return null;
      const txt = row.innerText.replace(/\s+/g, ' ');
      const out = { 1: null, 2: null, 3: null, 4: null };
      const re = /(-?\d+(?:\.\d+)?|[A-Z\-]{2,}(?: [A-Z]+)?)\s*CH\s*(\d)/g; let m;
      while ((m = re.exec(txt))) { const v = parseFloat(m[1]); out[m[2]] = isNaN(v) ? null : v; }
      return { out, sig: txt };
    }
    async function pollRemote() {
      try { await R.refresh(); } catch (e) {}
      const L = R.latest; st.lastChange = R.latestTs || st.lastChange; if (RP) st.stall = {};
      [1, 2, 3, 4].forEach(n => { st.vals[n] = L ? L[n] : null; const h = st.hist[n]; h.length = 0; trackStall(n); });
      st.alarms = Object.assign({}, R.alarms); st.warn = Object.assign({}, R.warn);
      const quiet = alarmsAllOff() || (R.silencedUntil && R.silencedUntil > clock());
      if (RP) { if (!root.hidden) render(); return; }
      if (Object.keys(st.alarms).length && !quiet) sirenOn(Object.values(st.alarms)); else { sirenOff(); if (banner && Object.keys(st.alarms).length) { banner.remove(); banner = null; } }
      if (!root.hidden) render();
    }
    function poll() {
      if (R) return pollRemote();
      const r = read(), now = clock();
      if (r) {
        if (r.sig !== st.lastSig) { st.lastSig = r.sig; st.lastChange = now; }
        [1, 2, 3, 4].forEach(n => {
          const v = r.out[n]; st.vals[n] = v;
          if (v != null) { const h = st.hist[n]; if (!h.length || now - h[h.length - 1].t > 14e3) h.push({ t: now, v }); while (h.length && now - h[0].t > 3 * 3600e3) h.shift(); }
          trackStall(n);
        });
      }
      evaluate(); if (!root.hidden) render(); statusPush();
    }

    // ---------- alarms ----------
    function evaluate() {
      if (R) return;
      const now = clock(), next = {}, warn = {}, lim = S.sustainMin * 60e3;
      const stale = (now - st.lastChange) / 60e3;
      if (stale >= S.staleMin) next.stale = `No new readings for ${Math.round(stale)} min. Check the Signals Wi-Fi and battery.`;
      [1, 2, 3, 4].forEach(n => {
        const c = S.ch[n], k = 'ch' + n, v = st.vals[n];
        if (!c.on) { delete st.since[k + 'hi']; delete st.since[k + 'lo']; return; }
        if (v == null) { if ([c.low, c.high, c.hardLow, c.hardHigh].some(x => x != null)) next[k] = `${c.name}: no reading from the probe`; return; }
        const H = 3, was = st.hard[k];
        const hh = c.hardHigh != null && (v >= c.hardHigh || (was === 'hi' && v > c.hardHigh - H));
        const hl = c.hardLow != null && (v <= c.hardLow || (was === 'lo' && v < c.hardLow + H));
        st.hard[k] = hh ? 'hi' : hl ? 'lo' : null;
        if (hh) next[k] = c.role === 'meat' ? `${c.name} is ${v.toFixed(0)}°. Time to start probing for tenderness.` : `${c.name} is ${v.toFixed(0)}°, over ${c.hardHigh}°`;
        else if (hl) next[k] = `${c.name} is ${v.toFixed(0)}°, under ${c.hardLow}°`;
        const hi = c.high != null && v >= c.high, lo = c.low != null && v <= c.low;
        if (hi) st.since[k + 'hi'] = st.since[k + 'hi'] || now; else delete st.since[k + 'hi'];
        if (lo) st.since[k + 'lo'] = st.since[k + 'lo'] || now; else delete st.since[k + 'lo'];
        if (!next[k]) {
          if (hi) { const m = (now - st.since[k + 'hi']) / 60e3; if (m * 60e3 >= lim) next[k] = `${c.name} has been over ${c.high}° for ${Math.round(m)} min (now ${v.toFixed(0)}°)`; else warn[k] = `Running hot: over ${c.high}° for ${Math.floor(m)} of ${S.sustainMin} min`; }
          if (lo) { const m = (now - st.since[k + 'lo']) / 60e3; if (m * 60e3 >= lim) next[k] = `${c.name} has been under ${c.low}° for ${Math.round(m)} min (now ${v.toFixed(0)}°)`; else warn[k] = `Running cool: under ${c.low}° for ${Math.floor(m)} of ${S.sustainMin} min`; }
        }
      });
      if (S.flameout && S.ch[1].on) {
        if (st.alarms.fire) {
          if (keepFire(series(1,now-12*60e3).map(p=>p.v),S.ch[1])) next.fire=st.alarms.fire;
        } else {
          const warning=flameOut();
          if(warning) next.fire=warning;
        }
      }
      st.warn = warn;
      Object.keys(next).forEach(k => { if (!st.alarms[k]) note('Alarm: ' + next[k]); });
      Object.keys(st.alarms).forEach(k => { if (!next[k]) { note('Cleared: ' + st.alarms[k]); push('Back in range', st.alarms[k].split(' (now')[0] + ' — cleared', 'clear'); delete st.acked[k]; } });
      const fresh = Object.keys(next).filter(k => !st.alarms[k]);
      st.alarms = next;
      const active = Object.keys(next).filter(k => !(st.acked[k] && st.acked[k] > now));
      if (active.length) {
        sirenOn(active.map(k => next[k]));
        active.forEach(k => { if (!st.lastPush[k] || now - st.lastPush[k] > 5 * 60e3) { const first = fresh.includes(k) || !st.lastPush[k]; st.lastPush[k] = now; push('Alarm', next[k], first ? 'alarm' : 'repeat'); } });
      } else sirenOff();
      Object.keys(st.lastPush).forEach(k => { if (!next[k]) delete st.lastPush[k]; });
    }
    // Fire-out early warning: a pellet fire that is dying shows a steady, continued pit decline
    function keepFire(values, limits) {
      const latest = values.at(-1);
      if (latest != null && (limits.low != null || limits.high != null) &&
          latest >= (limits.low ?? -Infinity) && latest <= (limits.high ?? Infinity)) return false;
      const tail = values.slice(-4);
      const rising = tail.length === 4 && tail.every((v,i) => v != null && (!i || v > tail[i-1]));
      return !rising;
    }
    function flameOut() {
      const now = clock(), v = st.vals[1], c = S.ch[1]; if (v == null) return null;
      const s = series(1, now - 12 * 60e3); if (s.length < 8) return null;
      const ref = s.find(p => p.t >= now - 10 * 60e3); if (!ref || now - ref.t < 8 * 60e3) return null;
      const drop = ref.v - v, last = s.slice(-6);
      const falling = last.every((p, i) => !i || p.v <= last[i - 1].v + 1) && last[0].v - last[last.length - 1].v >= 3;
      if (drop >= 30 && falling && v < (c.low ?? 225) + 15) return `Pit dropped ${drop.toFixed(0)}° in 10 min and is still falling (now ${v.toFixed(0)}°). The fire may be going out: check the firepot and pellets.`;
      return null;
    }
    function silence() { if (R) { R.silencedUntil = clock() + 10 * 60e3; R.post('/api/silence', {}); sirenOff(); if (banner) { banner.remove(); banner = null; } render(); return; } const until = clock() + 10 * 60e3; Object.keys(st.alarms).forEach(k => st.acked[k] = until); note('Silenced for 10 min'); sirenOff(); render(); }

    // ---------- sound + flash ----------
    function ensureAudio() {
      if (!st.audio) { st.audio = new (window.AudioContext || window.webkitAudioContext)(); const o = st.audio.createOscillator(), g = st.audio.createGain(); g.gain.value = 0.0001; o.frequency.value = 30; o.connect(g).connect(st.audio.destination); o.start(); }
      if (st.audio.state !== 'running') st.audio.resume();
    }
    function sirenOn(msgs) {
      if (!banner) { banner = el('div', { id: 'bmalarm' }); document.body.appendChild(banner); }
      banner.innerHTML = `<span>${msgs.map(esc).join('<br>')}</span><button id="bmsil">Silence for 10 min</button>`;
      banner.querySelector('#bmsil').onclick = silence;
      if (st.siren) return; ensureAudio();
      const ctx = st.audio, o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
      o.type = 'square'; o.frequency.value = 900; lfo.frequency.value = 2; lg.gain.value = 450; lfo.connect(lg).connect(o.frequency);
      g.gain.value = 0.9; o.connect(g).connect(ctx.destination); o.start(); lfo.start();
      let on = false; const fl = setInterval(() => { on = !on; flash.style.opacity = on ? '0.8' : '0'; document.title = on ? 'Smoke Book · ALARM' : 'Smoke Book'; }, 400);
      st.siren = { o, lfo, fl };
    }
    function sirenOff() {
      if (banner && !Object.keys(st.alarms).length) { banner.remove(); banner = null; }
      if (!st.siren) return; try { st.siren.o.stop(); st.siren.lfo.stop(); } catch (e) {}
      clearInterval(st.siren.fl); flash.style.opacity = '0'; document.title = 'Smoke Book'; st.siren = null;
    }
    function testAll() {
      if (R) { ensureAudio(); sirenOn(['Test alarm. If you hear this and your phone rings, you are set.']); R.post('/api/test', {}); setTimeout(() => { sirenOff(); if (banner) { banner.remove(); banner = null; } }, 4000); return; }
      ensureAudio(); sirenOn(['Test alarm. If you hear this and your phone rings, you are set.']);
      push('Test alarm', 'Smoke Book test. Phone alerts are working.', 'test'); note('Test alarm');
      setTimeout(() => { if (!Object.keys(st.alarms).length) { sirenOff(); if (banner) { banner.remove(); banner = null; } } }, 4000);
    }

    // ---------- phone push ----------
    // kind: alarm (first), repeat (every 5 min while active), clear, test, status, info
    function push(title, message, kind) {
      title = 'Smoke Book · ' + title;
      const ntfyP = { alarm: 5, repeat: 5, test: 5, clear: 3, info: 3, status: 2 }[kind] || 3;
      const tag = { alarm: 'rotating_light', repeat: 'rotating_light', test: 'rotating_light', clear: 'white_check_mark', info: 'white_check_mark', status: 'fire' }[kind];
      fetch('https://ntfy.sh/', { method: 'POST', body: JSON.stringify({ topic: TOPIC, title, message, priority: ntfyP, tags: [tag] }) })
        .then(r => { if (!r.ok) note('ntfy push failed: ' + r.status); }).catch(e => note('ntfy push error: ' + e.message));
      const p = S.pushover || {};
      if (p.user && p.token && kind !== 'repeat') { // Pushover emergency alerts repeat on their own until acknowledged
        const f = new FormData();
        f.append('token', p.token); f.append('user', p.user); f.append('title', title); f.append('message', message);
        const pr = { alarm: 2, test: 1, clear: 0, info: 0, status: -1 }[kind] ?? 0; f.append('priority', pr);
        if (pr === 2) { f.append('retry', '60'); f.append('expire', '3600'); f.append('sound', 'siren'); }
        if (pr === 1) f.append('sound', 'siren');
        fetch('https://api.pushover.net/1/messages.json', { method: 'POST', body: f })
          .then(r => { if (!r.ok) note('Pushover push failed: ' + r.status); }).catch(e => note('Pushover error: ' + e.message));
      }
    }
    function statusPush() {
      if (R) return;
      const now = clock(); if (now - st.lastStatusPush < 3600e3) return; st.lastStatusPush = now;
      const parts = [1, 2, 3, 4].map(n => { const c = S.ch[n]; let s = `${c.name} ${f1(st.vals[n])}°`; if (c.role === 'meat') { const m = meatInfo(n); if (m.eta) s += ` (done ~${tstr(m.eta[0])}–${tstr(m.eta[1])})`; } return s; });
      push('Hourly check-in', parts.join(', ') + '. Monitor running.', 'status');
    }

    // ---------- log ----------
    function rec() { if (R) return; const a = loadLog(), v = st.vals; a.push([new Date().toISOString(), v[1], v[2], v[3], v[4], Object.values(st.alarms).join(' | ')]); while (a.length > 4300) a.shift(); try { localStorage.setItem(LOGK, JSON.stringify(a)); } catch (e) {} }
    function downloadLog() {
      const head = ['time', ...[1, 2, 3, 4].map(n => `CH${n} ${S.ch[n].name}`), 'alarms', 'notes'];
      const rows = loadLog().map(r => { const t = Date.parse(r[0]); const nt = st.notes.filter(m => m.t >= t - 30e3 && m.t < t + 30e3).map(m => m.text).join(' | '); return [new Date(r[0]).toLocaleString().replace(',', ''), ...r.slice(1, 5).map(x => x ?? ''), `"${(r[5] || '').replace(/"/g, '""')}"`, `"${nt.replace(/"/g, '""')}"`]; });
      const csv = [head.join(','), ...rows.map(r => r.join(','))].join('\n');
      el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'smoker-log-' + new Date().toISOString().slice(0, 10) + '.csv' }).click();
    }

    // ---------- hide / show ----------
    let showBtn = null;
    function hide() { root.hidden = true; sessionStorage.setItem(HIDE, '1'); showBtn = el('button', { id: 'bmshow', textContent: 'Show Smoke Book' }); showBtn.onclick = show; document.body.appendChild(showBtn); }
    function show() { root.hidden = false; sessionStorage.removeItem(HIDE); if (showBtn) { showBtn.remove(); showBtn = null; } render(); }

    // ---------- wake lock ----------
    async function wake() { if (st.wake) return; try { st.wake = await navigator.wakeLock.request('screen'); st.wake.addEventListener('release', () => { st.wake = null; }); } catch (e) { st.wake = null; } }
    const vis = () => { if (document.visibilityState === 'visible') wake(); };
    document.addEventListener('visibilitychange', vis);
    root.addEventListener('click', () => { ensureAudio(); wake(); });
    // A click that changes what is on screen gets the small entrance motion; the timed refresh never does.
    const onHash = () => { root.scrollTop = 0; render(); };
    if (R) window.addEventListener('hashchange', onHash);

    // ---------- start ----------
    const go = () => { ensureAudio(); wake(); if (gate) gate.remove(); gate = null; if (!R) { note('Monitor started'); } if (!R) push('Monitor running', `Watching ${[1, 2, 3, 4].map(n => S.ch[n].name).join(', ')}.`, 'info'); poll(); };
    let gate = el('div', { id: 'bmstart' });
    gate.innerHTML = '<div style="font:600 24px Avenir Next Condensed,Avenir Next,sans-serif">Smoke Book</div><button id="bmgo">Turn on alarm sound</button><div style="color:#A39E86;max-width:420px">Phone alerts are already running. Click once so this device can sound the alarm too.</div>';
    document.body.appendChild(gate);
    gate.querySelector('#bmgo').onclick = go;
    try { ensureAudio(); } catch (e) {}
    setTimeout(() => { if (gate && st.audio && st.audio.state === 'running') go(); }, 300);
    if (RP) { gate.remove(); gate = null; } // a past cook makes no sound, so there is nothing to turn on

    beat(); st.timers.push(setInterval(beat, 5000));
    if (!RP) st.timers.push(setInterval(poll, R ? 20000 : 15000));
    st.timers.push(setInterval(rec, 60000));
    st.timers.push(setInterval(() => { tick(); if (document.visibilityState === 'visible') wake(); if (st.audio && st.audio.state !== 'running') st.audio.resume(); }, 5000));
    const unload = e => { e.preventDefault(); e.returnValue = ''; };
    if (!R) window.addEventListener('beforeunload', unload);
    if (sessionStorage.getItem(HIDE)) hide();
    poll();

    window.__BM = {
      version: VERSION, st, S, poll, push, render,
      destroy() {
        st.timers.forEach(clearInterval); clearInterval(titleTimer); document.title = oldTitle; sirenOff(); if (banner) banner.remove();
        window.removeEventListener('hashchange', onHash); appearance.destroy(); [root, flash, style, gate, showBtn].forEach(x => x && x.remove());
        document.removeEventListener('visibilitychange', vis); window.removeEventListener('beforeunload', unload);
        try { st.audio && st.audio.close(); } catch (e) {}
        try { const l = JSON.parse(localStorage.getItem(LEAD)); if (l && l.id === ME) localStorage.removeItem(LEAD); } catch (e) {}
        delete window.__BM;
      },
    };
  }

  if (R) { R.start = start; return; }
  const check = () => {
    const onHome = location.host === 'cloud.thermoworks.com' && location.pathname.startsWith('/home');
    if (onHome && !document.getElementById('bm')) {
      if (leaderFree()) { if (otherNote) { otherNote.remove(); otherNote = null; } start(); }
      else if (!otherNote) {
        otherNote = document.createElement('div');
        otherNote.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;font:600 14px "Avenir Next","Barlow","Helvetica Neue",system-ui,sans-serif;background:#23281C;color:#ECE6D6;border:1px solid #394030;border-radius:999px;padding:10px 16px';
        otherNote.textContent = 'Smoke Book is running in another tab';
        document.body.appendChild(otherNote);
      }
    }
    if (!onHome && window.__BM) window.__BM.destroy();
  };
  if (window.__BMWATCH) clearInterval(window.__BMWATCH);
  window.__BMWATCH = setInterval(check, 2000);
  check();
})();
