import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {visitTravelCents} from '../angebote/vorort-admin.mjs';

const html=readFileSync(new URL('../angebote/index.html',import.meta.url),'utf8');
const prices=[
 ['bis15',1785,'17,85 € brutto (15,00 € netto)'],
 ['16-30',3570,'35,70 € brutto (30,00 € netto)'],
 ['31-50',5950,'59,50 € brutto (50,00 € netto)'],
 ['51-80',8330,'83,30 € brutto (70,00 € netto)']
];
for(const [tier,cents,label] of prices){
 assert.equal(visitTravelCents(tier),cents);
 assert.equal(visitTravelCents(tier,'999,99'),cents,'a stale individual amount must not override the selected tariff');
 assert.ok(html.match(new RegExp('<option value="'+tier+'">[^<]*'+label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'</option>')),'tariff label matches '+tier);
}
assert.ok(html.includes('<option value="" selected disabled>Bitte Fahrtkosten auswählen</option>'));
assert.ok(html.includes('<option value="individuell">Individuell vereinbarte Fahrtkosten</option>'));
assert.equal(visitTravelCents('individuell','0,00'),0);
assert.equal(visitTravelCents('individuell','25,5'),2550);
assert.equal(visitTravelCents('individuell','25.09'),2509);
assert.equal(visitTravelCents('individuell',' 10000,00 '),1000000);
for(const invalid of ['', '-1', '12,345', '1e2','10000,01','1.000,00','NaN']) assert.throws(()=>visitTravelCents('individuell',invalid));
for(const invalid of ['',undefined,'unknown']) assert.throws(()=>visitTravelCents(invalid,'15,00'));
console.log('Lexware-Fahrtkosten: alle vier Bruttostufen, individuelle Preise und Pflichtauswahl geprüft.');
