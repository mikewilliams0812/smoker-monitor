// Shared by the cookbook, the public page and the Friends page: the part of a recipe you cook from.
// One flow in cooking order. Seasoning is not its own block: what it is made of sits in "What you need",
// and putting it on is step 1. Spritz and sauce show on the step where they happen.
const SEAS=[['brine','Brine or marinade','Dry brine, 1/2 tsp salt per lb'],['binder','Binder','Yellow mustard'],['rub','Rub or seasoning','Money rub, heavy on the fat side'],['injection','Injection','Apple juice and butter'],['spritz','Spritz or mop','Apple cider vinegar, every hour'],['sauce','Sauce or glaze','Thin coat for the last 30 min'],['when','When it went on','The night before, uncovered in the fridge']];
function recipeFlow(r,dialHtml){
  const z=r.seasoning||{},used=SEAS.filter(x=>x[0]!=='when'&&z[x[0]]);
  // What you need: the recipe's own list, then the seasoning. A hand-typed "Rub" or "Seasoning" group wins over the automatic one.
  const typed=r.need.some(g=>/^(rub|seasoning|season)/i.test(g.group||''));
  const need=[...r.need,...(used.length&&!typed?[{group:'Seasoning',items:used.map(x=>({name:z[x[0]],amount:x[1].split(' or ')[0]}))}]:[])];
  // Steps: seasoning goes on first.
  let steps=r.steps.map((s,n)=>({...s,n}));
  const first=['brine','binder','rub','injection'].filter(k=>z[k]);
  if(first.length||z.notes){
    const say={brine:'Brine: ',binder:'Binder first: ',rub:'Then the rub: ',injection:'Inject: '};
    const text=first.map((k,i)=>(k==='rub'&&!z.binder?'Season with ':say[k])+z[k].replace(/[.\s]*$/,'')+'.').join(' ')+(z.notes?(first.length?' ':'')+z.notes:'');
    const own=steps[0]&&/^season/i.test(steps[0].title)?steps.shift():null;
    steps.unshift({title:'Season',text,time_note:z.when||'',tip:own?.tip||'',n:-1});
  }
  const heat=steps.filter(s=>s.cook_temp!=null),has=(re)=>steps.some(s=>re.test(s.title+' '+s.text));
  const spritzOn=z.spritz&&!has(/spritz|mop/i)?(heat.find(s=>!/going|preheat|heat up/i.test(s.title))||heat[0]):null,sauceOn=z.sauce&&!has(/sauce|glaze/i)?heat[heat.length-1]:null;
  return `${need.length?`<div class="sec"><h2>What you need</h2>${need.map(g=>`${g.group?`<div class="lab">${esc(g.group)}</div>`:''}<ul class="ing">${g.items.map(i=>`<li><span>${esc(i.name)}</span><span class="q">${esc(i.amount)}</span></li>`).join('')}</ul>`).join('')}</div>`:''}
 ${steps.length?`<div class="sec"><h2>Steps${typeof smokeInfo==='function'?smokeInfo('steps'):''}</h2><div>${steps.map((s,i)=>{const t=s.time_note||dur(s.minutes);return `<div class="step"><div class="n">${i+1}</div><div class="b"><div class="ti">${esc(s.title)}</div>
   ${(s.cooker||s.cook_temp!=null||s.meat_temp!=null||t)?`<div class="badges">${s.cooker?`<span class="bdg">${esc(s.cooker)}</span>`:''}${s.cook_temp!=null?`<span class="bdg heat">${I.flame}Cook at ${Math.round(s.cook_temp)}°</span>`:''}${s.meat_temp!=null?`<span class="bdg meat">${I.probe}Meat ${Math.round(s.meat_temp)}°</span>`:''}${t?`<span class="bdg">${I.clock}${esc(t)}</span>`:''}</div>`:''}
   ${s.text?`<div class="pre">${esc(s.text)}</div>`:''}
   ${s===spritzOn?`<div class="pre"><b>Spritz:</b> ${esc(z.spritz)}</div>`:''}${s===sauceOn?`<div class="pre"><b>Sauce:</b> ${esc(z.sauce)}</div>`:''}
   ${s.n>=0&&dialHtml?dialHtml(s,s.n):''}
   ${s.tip?`<div class="tip"><b>From the cook.</b> ${esc(s.tip)}</div>`:''}</div></div>`}).join('')}</div></div>`:''}`;
}
// The default faces: three little guys in three colors. A profile photo, when there is one, sits on top.
// 0 (nothing picked) gets one from the name, so the same person always has the same guy.
function guySvg(n,name){
 n=[1,2,3].includes(Number(n))?Number(n):1+[...String(name||'')].reduce((a,c)=>a+c.charCodeAt(0),0)%3;
 const g=[null,
  ['#5D6B3A','#E2B48C','#23281C','<path d="M49 66c-3-30 14-42 31-42s34 12 31 42c-6-14-14-20-31-20s-25 6-31 20z" fill="#3A2A1C"/><path d="M56 84c4 22 14 26 24 26s20-4 24-26c-6 8-14 10-24 10s-18-2-24-10z" fill="#3A2A1C"/>'],
  ['#A8542A','#DCAE88','#2F3A57','<path d="M50 62c0-24 14-36 30-36s30 12 30 36c-5-10-13-16-30-16s-25 6-30 16z" fill="#D8D2C4"/><rect x="56" y="62" width="20" height="14" rx="5" fill="none" stroke="#1B1E16" stroke-width="3"/><rect x="84" y="62" width="20" height="14" rx="5" fill="none" stroke="#1B1E16" stroke-width="3"/><path d="M76 68h8" stroke="#1B1E16" stroke-width="3"/><path d="M64 93c8 6 24 6 32 0" stroke="#D8D2C4" stroke-width="6" fill="none" stroke-linecap="round"/>'],
  ['#C9A13B','#C99A6E','#7A2E22','<path d="M48 58c0-22 14-34 32-34s32 12 32 34z" fill="#1B1E16"/><path d="M46 58h52c12 0 22 3 28 8H46z" fill="#1B1E16"/><path d="M68 96c6 5 18 5 24 0" stroke="#5A3A22" stroke-width="4" fill="none" stroke-linecap="round"/>']][n];
 return `<svg viewBox="0 0 160 160" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"><rect width="160" height="160" fill="${g[0]}"/><path d="M20 170c0-40 26-58 60-58s60 18 60 58z" fill="${g[2]}"/><rect x="68" y="92" width="24" height="26" rx="10" fill="${g[1]}"/><ellipse cx="80" cy="70" rx="30" ry="35" fill="${g[1]}"/>${g[3]}</svg>`;
}
