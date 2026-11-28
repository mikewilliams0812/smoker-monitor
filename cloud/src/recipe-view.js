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
 ${steps.length?`<div class="sec"><h2>Steps</h2><div>${steps.map((s,i)=>{const t=s.time_note||dur(s.minutes);return `<div class="step"><div class="n">${i+1}</div><div class="b"><div class="ti">${esc(s.title)}</div>
   ${(s.cooker||s.cook_temp!=null||s.meat_temp!=null||t)?`<div class="badges">${s.cooker?`<span class="bdg">${esc(s.cooker)}</span>`:''}${s.cook_temp!=null?`<span class="bdg heat">${I.flame}Cook at ${Math.round(s.cook_temp)}°</span>`:''}${s.meat_temp!=null?`<span class="bdg meat">${I.probe}Meat ${Math.round(s.meat_temp)}°</span>`:''}${t?`<span class="bdg">${I.clock}${esc(t)}</span>`:''}</div>`:''}
   ${s.text?`<div class="pre">${esc(s.text)}</div>`:''}
   ${s===spritzOn?`<div class="pre"><b>Spritz:</b> ${esc(z.spritz)}</div>`:''}${s===sauceOn?`<div class="pre"><b>Sauce:</b> ${esc(z.sauce)}</div>`:''}
   ${s.n>=0&&dialHtml?dialHtml(s,s.n):''}
   ${s.tip?`<div class="tip"><b>From the cook.</b> ${esc(s.tip)}</div>`:''}</div></div>`}).join('')}</div></div>`:''}`;
}
