const $=id=>document.getElementById(id),root=$('visit-content'),msg=$('visit-message');
const token=new URLSearchParams(location.hash.slice(1)).get('termin')||'';
let csrf='',appointment;
const money=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(c/100);
const date=r=>r.date.split('-').reverse().join('.')+' · '+r.time+' Uhr';
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
const button=(text,fn,cls='secondary')=>{const b=node('button',text,cls);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){msg.textContent=e.message;msg.className='visit-error';}finally{b.disabled=false;}};return b;};
async function api(action,body){
 const r=await fetch('server/api.php?action='+action,{method:body===undefined?'GET':'POST',headers:{'X-Offer-Token':token,'X-CSRF-Token':csrf,...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});
 if(!r.ok){let data;try{data=await r.json();}catch{}throw Error(data?.error||'Der Termin konnte nicht geladen werden. Bitte versuchen Sie es erneut.');}
 return r;
}
async function download(role,name){const r=await api('visit-document&role='+encodeURIComponent(role)),url=URL.createObjectURL(await r.blob()),a=node('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function check(f,text,required=false){const label=node('label',null,'check'),input=node('input');input.type='checkbox';input.required=required;label.append(input,node('span',text));f.append(label);return input;}
function field(f,text,type='text'){const l=node('label',text),i=node('input');i.type=type;i.required=true;i.maxLength=254;l.append(i);f.append(l);return i;}
function costs(r){const b=node('div',null,'visit-block');b.append(node('h2','Ihre Kosten'));for(const [label,value,cls] of [['Aufmaß- und Technikpauschale',r.fee_cents,''],['Fahrtkosten',r.travel_cents,''],['Gesamtbetrag (inkl. MwSt.)',r.total_cents,'visit-total']]){const row=node('div',null,'visit-fee '+cls);row.append(node('span',label),node('strong',money(value)));b.append(row);}return b;}
function render(r){
 appointment=r;root.replaceChildren();root.hidden=false;msg.textContent='';msg.className='';
 const t=r.terms,b=node('div',null,'visit-block');b.append(node('p',r.customer_name),node('div',date(r),'visit-appointment'),node('p',r.address),node('p','Kommission: '+r.commission,'visit-muted visit-small'));root.append(b);
 if(r.state==='confirmed'){
  root.append(node('p','✓ Termin verbindlich bestätigt','visit-status'),node('p','Vielen Dank. Der Vor-Ort-Termin ist vereinbart. Ein späteres Angebot erhalten Sie separat.'),costs(r),node('p',r.copy_state==='submitted'?'Ihre Vertragskopie wurde an den E-Mail-Versand übergeben.':r.copy_state==='manual_delivered'?'Ihre Vertragskopie wurde als übergeben bestätigt.':'Ihre vollständige Vertragskopie wird Ihnen über den vereinbarten Weg übermittelt.'));
  const actions=node('div',null,'visit-actions');actions.append(button('Vertragsunterlagen herunterladen (ZIP)',()=>download('package','Vertragsbestaetigung_Vor-Ort-Termin.zip')));for(const [role,file] of Object.entries(r.files))actions.append(button(role==='receipt'?'Terminbestätigung laden':role==='agb'?'AGB laden':'Widerrufsunterlagen laden',()=>download(role,file.name)));root.append(actions);return;
 }
 if(r.state==='declined'){root.append(node('p','Termin abgelehnt – kein Auftrag erteilt.','visit-status visit-warning'),node('p','Bitte vereinbaren Sie einen anderen Termin mit Sichtwerk – Neubauer.'));return;}
 if(!r.can_confirm){root.append(node('p','Der vorgeschlagene Termin kann nicht mehr angenommen werden.','visit-status visit-warning'),node('p','Bitte kontaktieren Sie Sichtwerk – Neubauer für einen neuen Vorschlag.'));return;}
 root.append(node('h2','Das ist beim Termin enthalten'),node('p',t.service),costs(r),node('p',t.credit),node('p','Anbieter: Swen Neubauer, Sichtwerk – Neubauer, Winterberg 2, 96361 Steinbach am Wald · Telefon 0151 11546112 · sichtwerk.neubauer@gmx.de','visit-small visit-muted'));
 const why=node('details',null,'visit-block');why.append(node('summary','Warum wird eine Aufmaßpauschale berechnet?'),node('p',t.reason));root.append(why,node('p',t.payment,'visit-small'));
 const docs=node('div',null,'visit-actions');for(const [role,file] of Object.entries(r.files))docs.append(button(role==='agb'?'AGB herunterladen':'Widerrufsbelehrung & Musterformular',()=>download(role,file.name)));root.append(node('h2','Vertragsunterlagen'),docs);
 const f=node('form',null,'visit-form');root.append(f);const name=field(f,'Ihr vollständiger Name');name.autocomplete='name';
 const consent=check(f,t.consent,true);
 const withdrawal=r.customer_kind==='consumer'?check(f,t.withdrawal_notice,true):null;
 let early,earlyAck;
 if(r.early_required){const e=node('div',null,'visit-block');e.append(node('strong','Termin innerhalb der möglichen Widerrufsfrist'),node('p','Wenn Sie nicht vorzeitig beginnen möchten, vereinbaren Sie bitte einen späteren Termin.'));early=check(e,t.early,true);earlyAck=check(e,t.early_ack,true);f.append(e);}
 const l=node('label','Wie möchten Sie Ihre Vertragskopie erhalten?'),select=node('select');select.required=true;
 for(const [v,txt] of [['','Bitte auswählen'],['whatsapp','WhatsApp (durch Sichtwerk)'],['email','E-Mail (automatisch)'],['paper','Papier']]){const opt=node('option',txt);opt.value=v;select.append(opt);}l.append(select);f.append(l);
 const emails=node('div',null,'visit-form'),email=field(emails,'E-Mail-Adresse','email'),confirm=field(emails,'E-Mail-Adresse wiederholen','email');emails.hidden=true;email.disabled=confirm.disabled=true;f.append(emails);
 const copyWrap=node('div'),copy=check(copyWrap,'Ich stimme zu, die vollständige Vertragskopie als speicherbare Dateien über den ausgewählten digitalen Weg zu erhalten.',true);copyWrap.hidden=true;copy.disabled=true;f.append(copyWrap);
 select.onchange=()=>{emails.hidden=select.value!=='email';email.disabled=confirm.disabled=emails.hidden;copyWrap.hidden=!['email','whatsapp'].includes(select.value);copy.disabled=copyWrap.hidden;copy.checked=false;};
 // Repeat the complete price and service immediately before the binding button.
 f.append(node('h2','Verbindliche Terminbestätigung'),node('p',t.service),node('p',date(r)),costs(r),node('p',t.credit,'visit-small'),node('p',t.payment,'visit-small'));
 const submit=node('button',t.button,'primary wide');submit.type='submit';f.append(submit);
 const decline=button('Termin passt nicht','', 'secondary wide');decline.onclick=async()=>{if(!window.confirm('Diesen Terminvorschlag ohne Auftrag ablehnen?'))return;decline.disabled=true;try{render(await(await api('visit-decline',{})).json());}catch(e){msg.textContent=e.message;decline.disabled=false;}};root.append(decline);
 f.onsubmit=async e=>{e.preventDefault();submit.disabled=true;decline.disabled=true;msg.textContent='Bestätigung wird gespeichert …';try{render(await(await api('visit-confirm',{version:t.version,name:name.value,consent:consent.checked,withdrawal:withdrawal?.checked===true,early:early?.checked===true,early_ack:earlyAck?.checked===true,delivery:select.value,copy_consent:copy.checked,email:email.value.trim(),email_confirm:confirm.value.trim()})).json());window.scrollTo({top:0,behavior:'instant'});}catch(e){msg.textContent=e.message;msg.className='visit-error';submit.disabled=false;decline.disabled=false;}};
}
try{if(!/^[0-9a-f]{64}$/.test(token))throw Error('Bitte öffnen Sie den persönlichen Terminlink von Sichtwerk.');const r=await(await api('visit-view')).json();csrf=r.csrf;render(r);}catch(e){msg.textContent=e.message;msg.className='visit-error';}
