import assert from 'node:assert/strict';
import {recordWait,recordStateLabel,recordOfferValidity,recordLinkValidity,recordPaymentDeadlines,recordDeletionLabel,selectRecords,makeRecordRow,updateWaitLabels} from '../angebote/record-overview.mjs';

const signed=(date,extra={})=>({id:date,customer_name:'Mustermann',commission:'AG-2026-11-0110',state:'completed',accepted_at:date,minimum_wait_days:14,...extra});
const start=signed('2026-11-26T14:00:00Z');
const deletionNow=Date.parse('2026-12-03T12:00:00Z');
assert.equal(recordDeletionLabel(start,deletionNow),null);
assert.equal(recordDeletionLabel({...start,state:'trashed'},deletionNow).label,'Löschung nicht freigegeben');
assert.equal(recordDeletionLabel({...start,state:'trashed',deletion:{due_at:deletionNow/1000+30*86400}},deletionNow).label,'Löschung: noch 30 Tage');
assert.equal(recordDeletionLabel({...start,order_status_closed:true,deletion:{due_at:deletionNow/1000+120*86400}},deletionNow).label,'Löschung: noch 120 Tage');
assert.equal(recordDeletionLabel({...start,state:'trashed',deletion:{due_at:deletionNow/1000-1}},deletionNow).label,'Löschung fällig');
assert.equal(recordWait(start,'2026-11-27').label,'Bestellwartezeit (AGB): noch 13 Tage');
assert.equal(recordWait(start,'2026-12-09').label,'Bestellwartezeit (AGB): noch 1 Tag');
assert.equal(recordWait(start,'2026-12-10').label,'Bestellwartezeit (AGB): endet heute');
assert.equal(recordWait(start,'2026-12-11').label,'Bestellwartezeit (AGB): abgelaufen');
assert.equal(recordWait(start,'2026-11-27').endDate,'2026-12-10');
// Contract received Saturday; 14-day end on Saturday becomes Monday.
assert.equal(recordWait(signed('2026-11-28T14:00:00Z'),'2026-11-28').endDate,'2026-12-14');
// Christmas and New Year, Good Friday through Easter Monday, local holiday.
assert.equal(recordWait(signed('2026-12-11T14:00:00Z'),'2026-12-11').endDate,'2026-12-28');
assert.equal(recordWait(signed('2026-12-18T14:00:00Z'),'2026-12-18').endDate,'2027-01-04');
assert.equal(recordWait(signed('2027-03-12T14:00:00Z'),'2027-03-12').endDate,'2027-03-30');
assert.equal(recordWait(signed('2028-08-01T14:00:00Z'),'2028-08-01').endDate,'2028-08-16');
// Berlin rather than UTC date; calculation independent of daylight saving.
assert.equal(recordWait(signed('2026-10-31T23:30:00Z'),'2026-11-01').endDate,'2026-11-16');
assert.equal(recordWait(signed('2026-11-26T14:00:00Z',{state:'archive_pending'}),'2026-11-27').endDate,'2026-12-10');
assert.equal(recordWait({...start,minimum_wait_days:null},'2026-11-27').kind,'unknown');
assert.equal(recordWait({...start,accepted_at:null},'2026-11-27').kind,'unknown');
assert.equal(recordWait({...start,archive_test:true},'2026-11-27'),null);
assert.equal(recordWait({...start,state:'trashed'},'2026-11-27'),null);
assert.equal(recordWait({...start,ordered_on:'2026-12-12'},'2026-12-13'),null);
assert.equal(recordWait({...start,ordered_on:'2026-11-27'},'2026-11-27'),null);
assert.equal(recordWait({...start,order_status_closed:true},'2026-11-27'),null);
assert.equal(recordStateLabel(start),'Unterschrieben am 26.11.2026');
assert.equal(recordStateLabel({...start,signature_date:'2026-11-25'}),'Unterschrieben am 25.11.2026');
assert.equal(recordStateLabel({...start,accepted_at:'2026-11-26T23:30:00Z'}),'Unterschrieben am 27.11.2026');
assert.equal(recordStateLabel({...start,accepted_at:null,signature_date:'2026-11-30'}),'Unterschrieben am 30.11.2026');
assert.equal(recordStateLabel({...start,accepted_at:null}),'Unterschrieben');
assert.equal(recordStateLabel({...start,state:'archive_pending'}),'Unterschrieben am 26.11.2026 · Archivierung ausstehend');
assert.equal(recordStateLabel({...start,order_status_closed:true}),'Auftrag abgeschlossen · Unterschrieben am 26.11.2026');
const rows=[{...start,id:'a',customer_name:'Zeller',commission:'AG-2026-11-0110',created:1},{...start,id:'b',customer_name:'Bär',commission:'AG-2026-11-0112',created:2},{...start,id:'c',customer_name:'Bär',commission:'AG-2026-11-0111',state:'active',accepted_at:null,created:3}];
assert.deepEqual(selectRecords(rows).map(r=>r.id),['b','c','a']);
assert.deepEqual(selectRecords(rows,{sort:'commission'}).map(r=>r.id),['b','c','a']);
assert.deepEqual(selectRecords(rows,{sort:'newest'}).map(r=>r.id),['c','b','a']);
assert.deepEqual(selectRecords(rows,{query:'bär',filter:'open'}).map(r=>r.id),['c']);
assert.deepEqual(selectRecords(rows,{filter:'waiting',today:'2026-11-27'}).map(r=>r.id),['b','a']);
assert.deepEqual(selectRecords(rows,{filter:'elapsed',today:'2026-12-11'}).map(r=>r.id),['b','a']);
assert.deepEqual(selectRecords(rows,{query:'0112'}).map(r=>r.id),['b']);

const now=Date.parse('2026-11-30T10:00:00Z'),today='2026-11-30';
const opened={id:'open',customer_name:'Beispiel',commission:'AG-MUSTER',revision:1,state:'active',offer_date:'2026-11-20',offer_valid_until:'2026-12-20',offer_validity_basis:'agb_default',expires:Date.parse('2026-12-04T23:30:00Z')/1000,links:[{active:true}]};
assert.equal(recordOfferValidity(opened,today).label,'Angebotsgültigkeit: noch 20 Tage');
assert.match(recordOfferValidity(opened,today).detail,/30 Kalendertage/);
assert.equal(recordOfferValidity(opened,'2026-12-19').label,'Angebotsgültigkeit: noch 1 Tag');
assert.equal(recordOfferValidity(opened,'2026-12-20').label,'Angebotsgültigkeit: endet heute');
assert.equal(recordOfferValidity(opened,'2026-12-21').label,'Angebotsgültigkeit: abgelaufen');
assert.equal(recordOfferValidity({...opened,offer_valid_until:'2026-02-30'},today).kind,'unknown');
assert.equal(recordOfferValidity({...opened,offer_valid_until:null},today).kind,'unknown');
assert.equal(recordOfferValidity({...opened,state:'completed'},today),null);
assert.equal(recordOfferValidity({...opened,state:'revoked'},today),null);
assert.equal(recordOfferValidity({...opened,archive_test:true},today),null);
assert.equal(recordLinkValidity(opened,today,now).label,'Link: noch 5 Tage');
assert.match(recordLinkValidity(opened,today,now).detail,/05\.12\.2026, 00:30:00/);
assert.equal(recordLinkValidity(opened,'2026-12-05',Date.parse('2026-12-04T23:15:00Z')).label,'Link endet heute');
assert.equal(recordLinkValidity(opened,'2026-12-05',Date.parse('2026-12-04T23:45:00Z')).label,'Link abgelaufen');
assert.equal(recordLinkValidity({...opened,links:[{active:false}]},today,now).label,'Link nicht aktiv');
assert.equal(recordLinkValidity({...opened,state:'insurance_pending'},today,now).detail.startsWith('Versicherungslink'),true);
assert.equal(recordLinkValidity({...opened,state:'completed'},today,now),null);
assert.equal(recordLinkValidity({...opened,expires:null},today,now),null);
assert.equal(recordLinkValidity({...opened,link_permanent:true},'2027-01-01',Date.parse('2027-01-01T12:00:00Z')).label,'Link dauerhaft aktiv');
assert.equal(recordLinkValidity({...opened,link_permanent:true,expires:null},today,now).label,'Link dauerhaft aktiv');
assert.equal(recordLinkValidity({...opened,link_permanent:true,links:[{active:false}]},today,now).label,'Link nicht aktiv');
assert.equal(recordLinkValidity({...opened,link_permanent:true,state:'revoked'},today,now),null);
assert.equal(recordOfferValidity({...opened,offer_valid_until:'2026-12-25',acceptance_deadline:'2026-12-28'},'2026-12-26').label,'Angebotsgültigkeit: noch 2 Tage');
assert.deepEqual(selectRecords([opened,start],{sort:'deadline',today,now}).map(r=>r.id),['open',start.id]);
assert.deepEqual(selectRecords([opened,start],{filter:'offer_soon',today:'2026-12-17',now}).map(r=>r.id),['open']);
assert.deepEqual(selectRecords([opened,start],{filter:'offer_expired',today:'2026-12-21',now}).map(r=>r.id),['open']);

// Exercise the right-hand badge and details against a small in-memory DOM.
class Element {
 constructor(tag,doc){this.tag=tag;this.ownerDocument=doc;this.dataset={};this.children=[];this.hidden=false;this.textContent='';}
 append(...elements){this.children.push(...elements);}
 prepend(...elements){this.children.unshift(...elements);}
 replaceChildren(...elements){this.children=elements;}
 querySelectorAll(selector){const key=selector.slice(6,-1).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase());return this.children.flatMap(child=>[...(key in child.dataset?[child]:[]),...child.querySelectorAll(selector)]);}
}
const doc={createElement:tag=>new Element(tag,doc)},row=makeRecordRow(doc,opened,doc.createElement('article'));
updateWaitLabels(row,[opened],today,now);
assert.equal(row.querySelectorAll('[data-wait-record]')[0].textContent,'Angebotsgültigkeit: noch 20 Tage');
assert.equal(row.querySelectorAll('[data-link-record]')[0].textContent,'Link: noch 5 Tage');
assert.equal(row.querySelectorAll('[data-offer-detail]')[0].hidden,false);
assert.equal(row.querySelectorAll('[data-link-detail]')[0].hidden,false);
updateWaitLabels(row,[opened],'2026-12-21',Date.parse('2026-12-21T12:00:00Z'));
assert.equal(row.querySelectorAll('[data-wait-record]')[0].dataset.waitKind,'offer_expired');
assert.equal(row.querySelectorAll('[data-link-record]')[0].textContent,'Link abgelaufen');
const withBills={...start,invoice_deadlines:[
 {kind:'advance',name:'Anzahlung.pdf',due_date:'2026-12-08',paid:true},
 {kind:'final',name:'Schluss.pdf',due_date:'2026-12-14',paid:false},
 {kind:'interim',name:'Abschlag.pdf',due_date:'2026-11-28',paid:false},
]};
assert.deepEqual(recordPaymentDeadlines(withBills,today).map(p=>p.kind),['payment_elapsed','payment_waiting']);
assert.equal(recordPaymentDeadlines(withBills,today)[1].label,'Zahlungsfrist: Schlussrechnung · Fällig in 14 Tagen');
assert.equal(recordPaymentDeadlines(withBills,today)[0].label,'Zwischenrechnung · Zahlungsfrist abgelaufen seit 29.11.2026 · Noch nicht gemahnt');
const remindedBill={...withBills,invoice_deadlines:[{kind:'invoice',name:'Rechnung',due_date:'2026-11-25',reminded_on:'2026-12-03',reminder_due_date:'2026-12-10',paid:false,internal_only:true}]};
assert.equal(recordPaymentDeadlines(remindedBill,'2026-12-03')[0].label,'Zahlungsfrist: Rechnung · Fällig in 7 Tagen · Gemahnt am 03.12.2026 · Neue Frist bis 10.12.2026');
assert.equal(recordPaymentDeadlines(remindedBill,'2026-12-11')[0].label,'Rechnung · Zahlungsfrist abgelaufen seit 11.12.2026 · Gemahnt am 03.12.2026 · Neue Frist bis 10.12.2026');
assert.equal(recordPaymentDeadlines(remindedBill,'2026-12-03')[0].endDate,'2026-12-10');
assert.equal(recordPaymentDeadlines({...remindedBill,invoice_deadlines:[{...remindedBill.invoice_deadlines[0],paid:true}]},'2026-12-11').length,0);
assert.equal(recordPaymentDeadlines({...withBills,ordered_on:today},today).length,2);
assert.equal(recordPaymentDeadlines({...withBills,order_status_closed:true},today).length,0);
assert.equal(selectRecords([withBills],{filter:'payment_elapsed',today}).length,1);
assert.equal(selectRecords([withBills],{filter:'waiting',today}).length,1);
assert.equal(selectRecords([{...withBills,ordered_on:today}],{filter:'waiting',today}).length,0);
const signedRow=makeRecordRow(doc,withBills,doc.createElement('article'));
updateWaitLabels(signedRow,[withBills],today);
assert.equal(signedRow.querySelectorAll('[data-wait-record]')[0].hidden,false);
assert.equal(signedRow.querySelectorAll('[data-payment-record]')[0].children.length,2);
updateWaitLabels(signedRow,[{...withBills,ordered_on:today}],today);
assert.equal(signedRow.querySelectorAll('[data-wait-record]')[0].hidden,true);
assert.equal(signedRow.querySelectorAll('[data-wait-panel]')[0].hidden,true);
assert.equal(signedRow.querySelectorAll('[data-payment-record]')[0].children.length,2);
updateWaitLabels(signedRow,[withBills],today);
assert.equal(signedRow.querySelectorAll('[data-wait-record]')[0].hidden,false);
assert.equal(signedRow.querySelectorAll('[data-wait-panel]')[0].hidden,false);
const paidBills={...withBills,invoice_deadlines:withBills.invoice_deadlines.map(file=>({...file,paid:true}))};
updateWaitLabels(signedRow,[paidBills],today);
assert.equal(signedRow.querySelectorAll('[data-payment-record]')[0].hidden,true);
assert.equal(signedRow.querySelectorAll('[data-wait-record]')[0].hidden,false);
console.log('Record overview: calendar boundaries, local holidays, offer and link deadlines, rendered badges, sorting, searching and status filters passed.');
