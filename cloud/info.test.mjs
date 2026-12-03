// Info bubbles: every "i" a page draws has words behind it, every page carries the bubble code,
// and a tap opens one bubble without reaching whatever the "i" sits in. Run on its own: node cloud/info.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const r=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
const src=r('./src/info.js');

const dom=new JSDOM('<!doctype html><body><div id="card"><h2>Pit<span id="slot"></span></h2></div><details id="fold"><summary>More<span id="slot2"></span></summary>x</details></body>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://example.invalid/'});
const {window}=dom,{document}=window;
window.eval(src);
const INFO=window.smokeInfo.all,keys=Object.keys(INFO);
assert.ok(keys.length>=40,'the list of bubbles is there');

// The words stay short and plain: a title and two to four sentences that fit a phone.
for(const k of keys){const [title,text]=INFO[k];
  assert.ok(title&&title.length<=32,k+': short title');
  assert.ok(text.length>=60&&text.length<=260,k+': '+text.length+' characters');
  assert.ok(!/[—–]/.test(text),k+': no dashes');}

// Every key a page asks for exists, and every bubble is used somewhere.
const used=new Set();
for(const f of ['../shared/monitor.js','./src/phone.html','./src/cookbook.html','./src/feed.html','./src/thermometers.html','./src/smokers.html','./src/cooks.html','./src/log.html','./src/recipe-view.js','./src/grillpanel.js']){
  const t=r(f);
  for(const m of t.matchAll(/(?:\bii|smokeInfo)\('([A-Za-z]+)'\)/g))used.add(m[1]);
  for(const m of t.matchAll(/head\([^()]*(?:\([^()]*\)[^()]*)*,'([A-Za-z]+)'\)/g))used.add(m[1]);}
used.add('wrapped');used.add('pulled'); // the phone's wrap and pull sheets pass their own name as the key
for(const k of used)assert.ok(INFO[k],'no words for the bubble "'+k+'"');
for(const k of keys)assert.ok(used.has(k),'the bubble "'+k+'" is not on any page');
assert.equal(window.smokeInfo('nope'),'','an unknown key draws nothing');

// Every page the worker serves carries the bubble code, once.
const worker=r('../worker.js');
for(const name of ['PAGE_HTML','COOKS_HTML','THERMOMETERS_HTML','COOKBOOK_HTML','FEED_HTML','PUBLIC_HTML','PHONE_HTML','LOG_HTML']){
  const line=worker.split('\nconst '+name+' = ')[1].split('\n')[0];
  assert.equal(line.split('window.smokeInfo = key').length-1,1,name+' has the bubble code once');
  assert.ok(!line.includes('/* INFO */'),name+': the placeholder was filled');}
assert.equal(r('../extension/monitor.js'),r('../shared/monitor.js'),'the extension copy matches');

// A tap opens the bubble and does not reach the card it sits in.
let cardClicks=0;document.getElementById('card').addEventListener('click',()=>cardClicks++);
document.getElementById('slot').innerHTML=window.smokeInfo('pit');
document.getElementById('slot2').innerHTML=window.smokeInfo('stall');
const b=document.querySelector('#slot .sbi');
assert.equal(b.getAttribute('aria-label'),'About: Pit temperature');
b.click();
let pop=document.querySelector('.sbi-pop');
assert.ok(pop,'the bubble opened');assert.equal(pop.querySelector('b').textContent,'Pit temperature');
assert.equal(b.getAttribute('aria-expanded'),'true');assert.equal(cardClicks,0,'the card did not get the tap');
// An "i" in a fold opens its bubble, closes the other one, and leaves the fold shut.
document.querySelector('#slot2 .sbi').click();
assert.equal(document.querySelectorAll('.sbi-pop').length,1);assert.match(document.querySelector('.sbi-pop').textContent,/^The stall/);
assert.equal(document.getElementById('fold').open,false,'the fold stayed shut');assert.equal(b.getAttribute('aria-expanded'),'false');
// A tap anywhere else closes it, and so does Escape.
document.body.click();assert.equal(document.querySelector('.sbi-pop'),null);
b.click();window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}));assert.equal(document.querySelector('.sbi-pop'),null);
// Tapping the same "i" again closes it.
b.click();b.click();assert.equal(document.querySelector('.sbi-pop'),null);

// The cook can hide them all. The choice is kept on the device.
window.smokeInfo.show(false);assert.ok(document.documentElement.classList.contains('sb-noinfo'));assert.equal(window.smokeInfo.hidden(),true);
assert.equal(window.localStorage.getItem('sb_info'),'off');
window.smokeInfo.show(true);assert.ok(!document.documentElement.classList.contains('sb-noinfo'));
console.log('info ok');
