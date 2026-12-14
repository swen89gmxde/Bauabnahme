const $=id=>document.getElementById(id),root=$('visit-content'),msg=$('visit-message');
const token=new URLSearchParams(location.hash.slice(1)).get('termin')||'';
let csrf='';
const money=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(c/100);
const date=r=>r.date.split('-').reverse().join('.')+' · '+r.time+' Uhr';
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
const error=e=>{msg.textContent=e.message;msg.className='visit-error';};
const button=(text,fn,cls='secondary compact')=>{const b=node('button',text,cls);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){error(e);}finally{b.disabled=false;}};return b;};
async function api(action,body){
 const r=await fetch('server/api.php?action='+action,{method:body===undefined?'GET':'POST',headers:{'X-Offer-Token':token,'X-CSRF-Token':csrf,...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});
 if(!r.ok){let data;try{data=await r.json();}catch{}throw Error(data?.error||'Der Termin konnte nicht geladen werden. Bitte versuchen Sie es erneut.');}
 return r;
}
async function download(role,name){const r=await api('visit-document&role='+encodeURIComponent(role)),url=URL.createObjectURL(await r.blob()),a=node('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function check(f,text){const label=node('label',null,'check visit-confirm-check'),input=node('input');input.type='checkbox';input.required=true;const span=node('span',text);label.append(input,span);f.append(label);return {input,span};}
function field(f,text,type='text'){const l=node('label',text),i=node('input');i.type=type;i.required=true;i.maxLength=254;l.append(i);f.append(l);return i;}
function details(title){const element=node('details',null,'visit-disclosure');element.append(node('summary',title));return element;}
function costs(r){const b=node('div',null,'visit-price');for(const [label,value,cls] of [['Aufmaß & Technik',r.fee_cents,''],['Fahrtkosten',r.travel_cents,''],['Gesamtbetrag inkl. MwSt.',r.total_cents,'visit-total']]){const row=node('div',null,'visit-fee '+cls);row.append(node('span',label),node('strong',money(value)));b.append(row);}return b;}
function documentDetails(r,confirmed=false){
 const d=details('Vertragsunterlagen'+(r.customer_kind==='consumer'?' · AGB & Widerruf':' · AGB'));
 const a=node('div',null,'visit-actions');
 for(const [role,file] of Object.entries(r.files))if(role!=='receipt')a.append(button(role==='agb'?'AGB (PDF)':'Widerrufsbelehrung & Formular (PDF)',()=>download(role,file.name)));
 if(confirmed&&r.files.receipt)a.append(button('Bestätigung einzeln laden',()=>download('receipt',r.files.receipt.name)));
 d.append(a);return d;
}
function render(r){
 root.replaceChildren();root.hidden=false;msg.textContent='';msg.className='';
 const t=r.terms,b=node('div',null,'visit-hero');b.append(node('p',r.customer_name,'visit-name'),node('div',date(r),'visit-appointment'),node('p',r.address,'visit-address'));root.append(b);
 if(r.state==='confirmed'){
  root.append(node('p','✓ Termin verbindlich bestätigt','visit-status'),node('p','Vielen Dank! Ihr Termin ist vereinbart.'),costs(r),button('Vertragsbestätigung & Unterlagen laden',()=>download('package','Vertragsbestaetigung_Vor-Ort-Termin.zip'),'primary wide'),documentDetails(r,true),node('p',r.copy_state==='submitted'?'Die Vertragskopie wurde an den E-Mail-Versand übergeben.':r.copy_state==='manual_delivered'?'Die vollständige Vertragskopie wurde als übergeben bestätigt.':'Die Vertragskopie erhalten Sie zusätzlich über den vereinbarten Weg.','hint'));return;
 }
 if(r.state==='declined'){root.append(node('p','Termin abgelehnt – kein Auftrag erteilt.','visit-status visit-warning'),node('p','Bitte vereinbaren Sie einen anderen Termin mit Sichtwerk – Neubauer.'));return;}
 if(!r.can_confirm){root.append(node('p','Der Terminvorschlag ist nicht mehr offen.','visit-status visit-warning'),node('p','Bitte einen neuen Termin anfragen.'));return;}
 // Optional information is collapsed; the actual service, price, credit and
 // payment terms appear once, clearly and directly before the binding button.
 const why=details('Warum die Aufmaßpauschale?');why.append(node('p',t.reason));root.append(why);
 root.append(documentDetails(r));
 const contact=details('Anbieter & Kontakt');contact.append(node('p','Swen Neubauer, Sichtwerk – Neubauer, Winterberg 2, 96361 Steinbach am Wald · Telefon 0151 11546112 · sichtwerk.neubauer@gmx.de'));root.append(contact);
 const f=node('form',null,'visit-form visit-compact');root.append(f);
 const name=field(f,'Ihr Name');name.autocomplete='name';if(r.customer_kind==='consumer')name.value=r.customer_name;
 const l=node('label','Vertragskopie erhalten per'),select=node('select');
 for(const [v,txt] of [['whatsapp','WhatsApp'],['email','E-Mail (automatisch)'],['paper','Papier']]){const opt=node('option',txt);opt.value=v;select.append(opt);}l.append(select);f.append(l);
 const emails=node('div',null,'visit-form'),email=field(emails,'E-Mail-Adresse','email'),confirm=field(emails,'E-Mail-Adresse wiederholen','email');emails.hidden=true;email.disabled=confirm.disabled=true;f.append(emails);
 const mainText=()=>t.consent+(r.customer_kind==='consumer'?' '+t.withdrawal_notice:'')+(select.value==='paper'?'':' Ich stimme der Übermittlung der vollständigen Vertragskopie als speicherbare Dateien per '+(select.value==='email'?'E-Mail':'WhatsApp')+' zu.');
 const consent=check(f,mainText());
 select.onchange=()=>{emails.hidden=select.value!=='email';email.disabled=confirm.disabled=emails.hidden;consent.input.checked=false;consent.span.textContent=mainText();};
 let early;
 if(r.early_required){
  const e=node('div',null,'visit-early');e.append(node('strong','Kurzfristiger Termin'));
  early=check(e,t.early+' '+t.early_ack);
  const whyEarly=details('Warum ist diese Bestätigung nötig?');whyEarly.append(node('p','Der Termin liegt innerhalb der möglichen Widerrufsfrist. Ohne ausdrücklichen Wunsch nach vorzeitigem Beginn vereinbaren Sie bitte einen späteren Termin.'));e.append(whyEarly);f.append(e);
 }
 const summary=node('div',null,'visit-summary');summary.append(node('h2','Termin & Kosten'),node('p',date(r),'visit-appointment-small'),node('p',t.service,'visit-small'),costs(r),node('p',t.credit,'visit-small'),node('p',t.payment,'visit-small'));f.append(summary);
 const submit=node('button',t.button,'primary wide');submit.type='submit';f.append(submit);
 const decline=button('Termin passt nicht',async()=>{if(!window.confirm('Diesen Terminvorschlag ohne Auftrag ablehnen?'))return;render(await(await api('visit-decline',{})).json());},'quiet wide');root.append(decline);
 // Collapsed legal documents remain accessible; both exact consent texts are
 // explicitly accepted, and the separate early-start checkbox is never preset.
 f.onsubmit=async e=>{e.preventDefault();submit.disabled=true;decline.disabled=true;msg.textContent='Bestätigung wird gespeichert …';try{render(await(await api('visit-confirm',{version:t.version,name:name.value,consent:consent.input.checked,withdrawal:r.customer_kind==='consumer'&&consent.input.checked,early:early?.input.checked===true,early_ack:early?.input.checked===true,delivery:select.value,copy_consent:select.value!=='paper'&&consent.input.checked,email:email.value.trim(),email_confirm:confirm.value.trim()})).json());window.scrollTo({top:0,behavior:'instant'});}catch(e){error(e);submit.disabled=false;decline.disabled=false;}};
}
try{if(!/^[0-9a-f]{64}$/.test(token))throw Error('Bitte öffnen Sie den persönlichen Terminlink von Sichtwerk.');const r=await(await api('visit-view')).json();csrf=r.csrf;render(r);}catch(e){error(e);}
