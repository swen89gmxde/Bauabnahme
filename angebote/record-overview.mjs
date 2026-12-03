import {berlinCalendarDate, invoiceDueText, INVOICE_LABELS} from './order-status.mjs?v=20261203-mahnstatus';

const DAY = 86400000;
const names = {trashed:'Papierkorb',insurance_pending:'Versichererzusage ausstehend',active:'Angebot offen',completed:'Unterschrieben',archive_pending:'Unterschrieben · Archivierung ausstehend',revoked:'Gesperrt',replaced:'Ersetzt'};
const compare = new Intl.Collator('de-DE',{numeric:true,sensitivity:'base'}).compare;
const dateText = value => value.split('-').reverse().join('.');
const asDay = value => Date.parse(value+'T00:00:00Z');
const iso = value => new Date(value).toISOString().slice(0,10);

// Gregorian Easter calculation. The calendar is for Sichtwerk's business location
// in Steinbach am Wald, Bavaria (including 15 August; not Augsburg's local holiday).
function easterSunday(y){
 const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114;
 return Date.UTC(y,Math.floor(n/31)-1,n%31+1);
}
function nonWorkingDay(ms){
 const date=new Date(ms),weekday=date.getUTCDay(),fixed=iso(ms).slice(5);
 if(weekday===0||weekday===6||['01-01','01-06','05-01','08-15','10-03','11-01','12-25','12-26'].includes(fixed))return true;
 const diff=(ms-easterSunday(date.getUTCFullYear()))/DAY;
 return [-2,1,39,50,60].includes(diff);
}

export function recordWait(record,today=berlinCalendarDate()){
 if(record.archive_test||record.state==='trashed'||record.order_status_closed||calendarDay(record.ordered_on))return null;
 if(!record.accepted_at)return ['completed','archive_pending'].includes(record.state)?{kind:'unknown',label:'Bestellwartezeit: Annahmedatum prüfen',detail:'Für diese ältere Freigabe ist kein eindeutiger Zeitpunkt der Kundenannahme gespeichert. Bitte die Unterlagen prüfen.'}:null;
 if(record.minimum_wait_days!==14)return {kind:'unknown',label:'Bestellwartezeit: AGB prüfen',detail:'Für diese Freigabe ist noch keine geprüfte Mindestwartezeit hinterlegt. Bitte den vereinbarten AGB-Stand prüfen.'};
 const accepted=new Date(record.accepted_at);
 if(!Number.isFinite(accepted.getTime()))return {kind:'unknown',label:'Bestellwartezeit: Annahmedatum prüfen',detail:'Der Zeitpunkt des Vertragsschlusses ist nicht eindeutig gespeichert.'};
 const start=berlinCalendarDate(accepted);let end=asDay(start)+14*DAY;
 while(nonWorkingDay(end))end+=DAY;
 const endDate=iso(end),earliest=iso(end+DAY),remaining=(end-asDay(today))/DAY;
 const detail=`Annahme: ${dateText(start)} · Wartezeit bis einschließlich ${dateText(endDate)} · zeitlich frühestens ab ${dateText(earliest)}. Feiertagskalender: Steinbach am Wald.`;
 if(remaining<0)return {kind:'elapsed',label:'Bestellwartezeit (AGB): abgelaufen',detail,endDate,remaining};
 return {kind:'waiting',label:remaining===0?'Bestellwartezeit (AGB): endet heute':`Bestellwartezeit (AGB): noch ${remaining} ${remaining===1?'Tag':'Tage'}`,detail,endDate,remaining};
}

const isOpenOffer=record=>!record.archive_test&&['active','insurance_pending'].includes(record.state)&&!record.accepted_at;
const calendarDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(asDay(value))&&iso(asDay(value))===value;

// Offer validity is an internal calendar indication based on the frozen original.
// Permanent links stay available independently of this calendar indication.
export function recordOfferValidity(record,today=berlinCalendarDate()){
 if(!isOpenOffer(record))return null;
 const declared=record.offer_valid_until;
 if(!calendarDay(declared))return {kind:'unknown',label:'Angebotsgültigkeit prüfen',detail:'Die Angebotsgültigkeit konnte aus dem eingefrorenen Originalangebot nicht eindeutig ermittelt werden. Bitte das Angebot prüfen.'};
 const endDate=calendarDay(record.acceptance_deadline)&&record.acceptance_deadline>=declared?record.acceptance_deadline:declared;
 const remaining=(asDay(endDate)-asDay(today))/DAY;
 const basis=record.offer_validity_basis==='pdf_date'?'Datum aus der Angebots-PDF':record.offer_validity_basis==='pdf_days'?'Angegebene Dauer aus der Angebots-PDF':'AGB-Richtwert: 30 Kalendertage ab Angebotsdatum';
 const detail=`${calendarDay(record.offer_date)?'Angebotsdatum: '+dateText(record.offer_date)+' · ':''}Angebotsgültigkeit bis ${dateText(declared)} (${basis}).${endDate!==declared?' Portal-Annahmefrist bis '+dateText(endDate)+' (nächster Werktag am Betriebsort).':''} Maßgeblich sind das Originalangebot und gegebenenfalls abweichende Vereinbarungen.`;
 return {kind:remaining<0?'offer_expired':remaining<=7?'offer_soon':'offer_valid',label:remaining<0?'Angebotsgültigkeit: abgelaufen':remaining===0?'Angebotsgültigkeit: endet heute':`Angebotsgültigkeit: noch ${remaining} ${remaining===1?'Tag':'Tage'}`,detail,endDate,remaining};
}

export function recordPaymentDeadlines(record,today=berlinCalendarDate()){
 if(record.state!=='completed'||record.archive_test||record.order_status_closed)return [];
 return (record.invoice_deadlines||[]).filter(file=>!file.paid).map(file=>{
  const label=INVOICE_LABELS[file.kind]||'Rechnung';
  const name=label+(file.audience==='insurer'?' (Versicherung)':'');
  const reminded=calendarDay(file.reminded_on)&&calendarDay(file.reminder_due_date);
  const endDate=reminded?file.reminder_due_date:file.due_date;
  if(!calendarDay(endDate))return {kind:'unknown',name,file:file.name,label:'Zahlungsfrist: '+name+' · Datum fehlt'};
  const remaining=(asDay(endDate)-asDay(today))/DAY;
  const deadline=remaining<0?'Zahlungsfrist abgelaufen seit '+dateText(iso(asDay(endDate)+DAY)):invoiceDueText(endDate,today);
  const reminder=reminded?' · Gemahnt am '+dateText(file.reminded_on)+' · Neue Frist bis '+dateText(endDate):remaining<0?' · Noch nicht gemahnt':'';
  return {kind:remaining<0?'payment_elapsed':remaining===0?'payment_today':'payment_waiting',
   name,file:file.name,endDate,remaining,label:(remaining<0?'':'Zahlungsfrist: ')+name+' · '+deadline+reminder};
 }).sort((a,b)=>compare(a.endDate||'9999-99-99',b.endDate||'9999-99-99'));
}

export function recordDeletionLabel(record,now=Date.now()){
 if(record.state!=='trashed'&&!record.order_status_closed)return null;
 const due=record.deletion?.due_at;
 if(!Number.isInteger(due)||due<=0)return {label:'Löschung nicht freigegeben',kind:'unknown'};
 const remaining=Math.ceil((due*1000-now)/DAY),date=berlinCalendarDate(new Date(due*1000));
 return {label:remaining<=0?'Löschung fällig':`Löschung: noch ${remaining} ${remaining===1?'Tag':'Tage'}`,kind:remaining<=0?'payment_elapsed':remaining<=7?'payment_today':'payment_waiting',detail:'Vorgemerkt ab '+dateText(date)};
}

export function recordLinkValidity(record,today=berlinCalendarDate(),now=Date.now()){
 if(!isOpenOffer(record))return null;
 const role=record.state==='insurance_pending'?'Versicherungslink':'Kundenlink';
 const inactive=Array.isArray(record.links)&&record.links.length>0&&!record.links.some(link=>link.active);
 if(record.link_permanent===true)return {kind:inactive?'unknown':'offer_valid',label:inactive?'Link nicht aktiv':'Link dauerhaft aktiv',detail:inactive?`${role}: derzeit nicht aktiv.`:`${role}: kein automatisches Ablaufdatum. Der Zugang bleibt bis zur Sperrung, einer neuen Freigabe oder zum jeweiligen Abschluss erreichbar. Nach Ablauf einer eindeutig ermittelten Angebotsfrist bleibt das Angebot einsehbar; für die Annahme ist eine neue Freigabe erforderlich.`};
 if(typeof record.expires!=='number'||!Number.isFinite(record.expires)||record.expires<=0)return null;
 const expires=new Date(record.expires*1000);
 if(!Number.isFinite(expires.getTime()))return null;
 const endDate=berlinCalendarDate(expires),remaining=(asDay(endDate)-asDay(today))/DAY;
 const clock=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(expires);
 const expired=expires.getTime()<now;
 const label=expired?'Link abgelaufen':inactive?'Link nicht aktiv':remaining<=0?'Link endet heute':`Link: noch ${remaining} ${remaining===1?'Tag':'Tage'}`;
 return {kind:expired?'offer_expired':inactive?'unknown':remaining<=7?'offer_soon':'offer_valid',label,detail:`${role}: ${expired?'abgelaufen am':inactive?'derzeit nicht aktiv; hinterlegter Ablauf':'nutzbar bis'} ${dateText(endDate)}, ${clock} Uhr (deutsche Ortszeit). Die Gültigkeit des Links ist nicht die vertragliche Angebotsgültigkeit.`,endDate,remaining};
}

export function recordStateLabel(record){
 if(['completed','archive_pending'].includes(record.state)){
  const accepted=record.accepted_at?new Date(record.accepted_at):null;
  const signatureDate=calendarDay(record.signature_date)?record.signature_date:accepted&&Number.isFinite(accepted.getTime())?berlinCalendarDate(accepted):null;
  const signed=signatureDate?'Unterschrieben am '+dateText(signatureDate):'Unterschrieben';
  if(record.order_status_closed&&record.state==='completed')return 'Auftrag abgeschlossen · '+signed;
  return record.state==='archive_pending'?signed+' · Archivierung ausstehend':signed;
 }
 return names[record.state]||record.state;
}

export function selectRecords(records,{query='',filter='all',sort='customer',today=berlinCalendarDate(),now=Date.now()}={}){
 const q=query.trim().toLocaleLowerCase('de-DE');
 const selected=records.filter(r=>{
  if(q&&!`${r.customer_name} ${r.customer_id||''} ${r.commission} ${r.title||''}`.toLocaleLowerCase('de-DE').includes(q))return false;
  const wait=recordWait(r,today);
  if(filter==='open')return ['active','insurance_pending'].includes(r.state);
  if(filter==='signed')return !!r.accepted_at&&!r.archive_test;
  if(filter==='waiting')return wait?.kind==='waiting'&&!r.order_status_closed;
  if(filter==='elapsed')return wait?.kind==='elapsed'&&!r.order_status_closed;
  if(filter==='payment_waiting')return recordPaymentDeadlines(r,today).some(p=>['payment_waiting','payment_today'].includes(p.kind));
  if(filter==='payment_elapsed')return recordPaymentDeadlines(r,today).some(p=>p.kind==='payment_elapsed');
  if(filter==='offer_expired')return recordOfferValidity(r,today)?.kind==='offer_expired';
  if(filter==='offer_soon')return recordOfferValidity(r,today)?.kind==='offer_soon';
  if(filter==='closed')return r.order_status_closed||['revoked','replaced'].includes(r.state);
  return true;
 });
 const latest=(a,b)=>(b.created||0)-(a.created||0)||(b.revision||0)-(a.revision||0)||compare(a.customer_name,b.customer_name);
 return selected.sort((a,b)=>{
  if(sort==='newest')return latest(a,b);
  if(sort==='commission')return compare(b.commission,a.commission)||latest(a,b);
  if(sort==='deadline'){
   const deadline=r=>{const wait=recordWait(r,today),offer=recordOfferValidity(r,today),link=recordLinkValidity(r,today,now);return [wait?.kind==='waiting'?wait.endDate:null,offer?.endDate,link?.endDate,...recordPaymentDeadlines(r,today).map(p=>p.endDate)].filter(Boolean).sort()[0]||'9999-99-99';};
   const ad=deadline(a),bd=deadline(b);
   return compare(ad,bd)||latest(a,b);
  }
  return compare(a.customer_name,b.customer_name)||compare(b.commission,a.commission)||latest(a,b);
 });
}

export function updateWaitLabels(root,records,today=berlinCalendarDate(),now=Date.now()){
 const byId=new Map(records.map(r=>[r.id,r]));
 for(const span of root.querySelectorAll('[data-deletion-record]')){
  const record=byId.get(span.dataset.deletionRecord),deletion=record&&recordDeletionLabel(record,now);
  span.hidden=!deletion;if(deletion){span.textContent=deletion.label;span.dataset.waitKind=deletion.kind;span.title=deletion.detail||'';}
 }
 for(const span of root.querySelectorAll('[data-wait-record]')){
  const record=byId.get(span.dataset.waitRecord),wait=record&&(recordWait(record,today)||recordOfferValidity(record,today));
  span.hidden=!wait;if(wait){span.textContent=wait.label;span.dataset.waitKind=wait.kind;}
 }
 for(const span of root.querySelectorAll('[data-wait-detail]')){
  const record=byId.get(span.dataset.waitDetail),wait=record&&recordWait(record,today);
  span.hidden=!wait;if(wait)span.textContent=wait.detail;
 }
 for(const panel of root.querySelectorAll('[data-wait-panel]')){
  const record=byId.get(panel.dataset.waitPanel);
  panel.hidden=!record||!recordWait(record,today);
 }
 for(const container of root.querySelectorAll('[data-payment-record]')){
  const record=byId.get(container.dataset.paymentRecord),payments=record?recordPaymentDeadlines(record,today):[];
  container.replaceChildren(...payments.map(payment=>{
   const badge=container.ownerDocument.createElement('span');
   badge.className='record-payment-days';badge.dataset.waitKind=payment.kind;badge.textContent=payment.label;
   badge.title=payment.file+(payment.endDate?' · Zahlungsfrist bis '+dateText(payment.endDate):'');
   return badge;
  }));
  container.hidden=!payments.length;
 }
 for(const span of root.querySelectorAll('[data-offer-detail]')){
  const record=byId.get(span.dataset.offerDetail),validity=record&&recordOfferValidity(record,today);
  span.hidden=!validity;if(validity)span.textContent=validity.detail;
 }
 for(const span of root.querySelectorAll('[data-link-record]')){
  const record=byId.get(span.dataset.linkRecord),link=record&&recordLinkValidity(record,today,now);
  span.hidden=!link;if(link){span.textContent=link.label;span.dataset.waitKind=link.kind;}
 }
 for(const span of root.querySelectorAll('[data-link-detail]')){
  const record=byId.get(span.dataset.linkDetail),link=record&&recordLinkValidity(record,today,now);
  span.hidden=!link;if(link)span.textContent=link.detail;
 }
}

export function makeRecordRow(document,record,card){
 const row=document.createElement('details');row.className='record-row';row.dataset.recordId=record.id;
 const summary=document.createElement('summary'),identity=document.createElement('span'),customer=document.createElement('strong'),commission=document.createElement('span'),status=document.createElement('span'),badges=document.createElement('span'),wait=document.createElement('span'),link=document.createElement('span');
 identity.className='record-identity';customer.textContent=record.customer_name;commission.className='record-commission';commission.textContent=record.commission+' · Freigabe '+record.revision;identity.append(customer,commission);
 status.className='record-status';status.textContent=recordStateLabel(record);wait.className='record-wait';wait.dataset.waitRecord=record.id;wait.hidden=true;
 const payments=document.createElement('span');payments.className='record-payment-list';payments.dataset.paymentRecord=record.id;payments.hidden=true;
 const deletion=document.createElement('span');deletion.className='record-payment-days';deletion.dataset.deletionRecord=record.id;deletion.hidden=true;
 badges.className='record-deadlines';link.className='record-link-days';link.dataset.linkRecord=record.id;link.hidden=true;badges.append(wait,payments,link,deletion);
 if(record.customer_mail_sent){
  const mail=document.createElement('span');mail.className='record-mail-sent';
  mail.textContent='Per Mail gesendet';badges.append(mail);
 }
 summary.append(identity,status,badges);row.append(summary,card);
 if(['completed','archive_pending'].includes(record.state)&&!record.archive_test){
  const section=document.createElement('section');section.className='record-wait-panel';section.dataset.waitPanel=record.id;section.hidden=!recordWait(record);const title=document.createElement('strong'),detail=document.createElement('p'),note=document.createElement('p');title.textContent='Bestellwartezeit gemäß AGB';detail.dataset.waitDetail=record.id;note.className='hint';note.textContent='Vor der Bestellung zusätzlich prüfen: erforderliche Vorauszahlung eingegangen, technische Klärung, gegebenenfalls ordnungsgemäß begonnene gesetzliche Widerrufsfrist abgelaufen, kein rechtzeitig erklärter Widerruf und keine abweichende Vereinbarung.';section.append(title,detail,note);card.prepend(section);
 }
 if(recordOfferValidity(record)){
  const section=document.createElement('section');section.className='record-wait-panel';const title=document.createElement('strong'),detail=document.createElement('p'),linkDetail=document.createElement('p');title.textContent='Angebotsgültigkeit und Kundenlink';detail.dataset.offerDetail=record.id;linkDetail.dataset.linkDetail=record.id;section.append(title,detail,linkDetail);card.prepend(section);
 }
 return row;
}
