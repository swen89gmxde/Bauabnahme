import assert from 'node:assert/strict';
import fs from 'node:fs';
import {mountFlowReturn} from '../angebote/ablauf-navigation.mjs';

const origin='https://example.test/angebote/';
function fixture(search,options={}){
  const url=origin+'ablauf.html'+search;
  const button={hidden:true,addEventListener(_,fn){this.click=fn;}};
  const help={hidden:true};
  let back=0;
  const browser={location:{href:url,search},history:{length:2,back(){back++;}},...options};
  mountFlowReturn(button,help,browser);
  return {button,help,back:()=>back};
}
const direct=fixture('');assert.equal(direct.button.hidden,true);
const oldBrowser=fixture('?von=status');assert.equal(oldBrowser.button.hidden,false);oldBrowser.button.click();assert.equal(oldBrowser.back(),1);
const syntheticStatus=origin+'status.html#'+('a'.repeat(64)+'.'+'b'.repeat(64));
const current=fixture('?von=status',{navigation:{currentEntry:{index:1},entries:()=>[{url:syntheticStatus},{url:origin+'ablauf.html?von=status'}]}});
current.button.click();assert.equal(current.back(),1);assert.equal(current.help.hidden,true);
const unrelated=fixture('?von=status',{navigation:{currentEntry:{index:1},entries:()=>[{url:origin+'info.html'},{url:origin+'ablauf.html?von=status'}]}});
unrelated.button.click();assert.equal(unrelated.back(),0);assert.equal(unrelated.help.hidden,false);
const noHistory=fixture('?von=status',{history:{length:1,back(){assert.fail('Cannot go back');}}});noHistory.button.click();assert.equal(noHistory.help.hidden,false);

const status=fs.readFileSync(new URL('../angebote/status.html',import.meta.url),'utf8');
const guide=fs.readFileSync(new URL('../angebote/ablauf.html',import.meta.url),'utf8');
assert.match(status,/class="primary compact status-guide-button" href="ablauf\.html\?von=status">So geht es weiter/);
assert.doesNotMatch(guide,/Musterangebot ansehen|href="\.\/"/);
assert.match(guide,/id="back-to-status"[^>]+>Zurück zum Auftragsstatus/);
assert.match(guide,/widerruf\.php/);
console.log('Guide navigation: same-tab history return, no customer token transfer, safe standalone fallback and retained legal links verified.');
