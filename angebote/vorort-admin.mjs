const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
const money=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(c/100);
const date=r=>r.date.split('-').reverse().join('.')+' · '+r.time+' Uhr';
const status=r=>r.state==='confirmed'?'Verbindlich bestätigt':r.state==='declined'?'Termin abgelehnt':r.state==='revoked'?'Link gesperrt':r.can_confirm?'Bestätigung ausstehend':'Terminvorschlag verstrichen';
const copyStatus={submitted:'Per E-Mail an den Versanddienst übergeben',manual_delivered:'Vollständige Vertragskopie übergeben',manual_required:'Vertragskopie manuell übergeben',pending:'E-Mail-Versand ausstehend',sending:'E-Mail-Versand unklar',uncertain:'E-Mail-Versand unklar'};
const link=r=>new URL('termin.html#termin='+r.token,location.href).href;
// Bruttobeträge der Lexware-Fahrtkostenpauschalen in Cent. Kein Vorauswählen.
const TRAVEL_CENTS=new Map([['bis15',1785],['16-30',3570],['31-50',5950],['51-80',8330]]);
export function visitTravelCents(selection,individual=''){
 if(TRAVEL_CENTS.has(selection))return TRAVEL_CENTS.get(selection);
 if(selection!=='individuell')throw Error('Bitte eine Fahrtkostenpauschale auswählen.');
 const text=String(individual).trim().replace(',','.');
 if(!/^\d+(?:\.\d{1,2})?$/.test(text))throw Error('Bitte individuell vereinbarte Fahrtkosten als Bruttobetrag angeben (auch 0,00 € möglich).');
 const [euros,fraction='']=text.split('.');
 const cents=Number(euros)*100+Number(fraction.padEnd(2,'0'));
 if(!Number.isSafeInteger(cents)||cents<0||cents>1000000)throw Error('Bitte einen gültigen Bruttobetrag bis 10.000,00 € angeben.');
 return cents;
}
export function mountVisitAdmin(root,api){
 if(!root)return async()=>{};
 const filter=root.querySelector('[data-visit="filter"]');
 const form=root.querySelector('form'),feedback=root.querySelector('[data-visit="feedback"]'),list=root.querySelector('[data-visit="list"]'),search=root.querySelector('[data-visit="search"]');
 const travelSelect=form.elements.namedItem('travel'),travelCustom=form.elements.namedItem('travel_custom'),travelCustomLabel=root.querySelector('[data-visit="travel-custom"]');
 const syncTravel=()=>{const individual=travelSelect.value==='individuell';travelCustomLabel.hidden=!individual;travelCustom.disabled=!individual;travelCustom.required=individual;if(!individual)travelCustom.value='';};
 travelSelect.addEventListener('change',syncTravel);syncTravel();
 let records=[],attempt=null;
 const say=(text,error=false)=>{feedback.textContent=text;feedback.className=error?'visit-error':'hint';};
 const b=(text,fn,cls='secondary')=>{const button=el('button',text,cls);button.type='button';button.onclick=async()=>{button.disabled=true;try{await fn();}catch(e){say(e.message,true);}finally{button.disabled=false;}};return button;};
 async function saveFile(r,role,name){const data=await api('visit-owner-download&id='+encodeURIComponent(r.id)+'&role='+role,{binary:true}),a=el('a'),url=URL.createObjectURL(new Blob([data]));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
 function render(){
  const q=search.value.trim().toLocaleLowerCase('de-DE');list.replaceChildren();
  const rows=records.filter(r=>(filter.value==='all'||(filter.value==='confirmed'?r.state==='confirmed':r.state==='open'&&r.can_confirm))&&[r.customer_name,r.customer_id,r.commission,r.address].join(' ').toLocaleLowerCase('de-DE').includes(q));
  if(!rows.length){list.append(el('p','Keine passenden Vor-Ort-Termine.','hint'));return;}
  for(const r of rows){
   const card=el('details',null,'visit-record'),summary=el('summary',r.customer_name+' · '+r.commission);card.append(summary,el('p',date(r)+' · '+(r.duration_minutes||60)+' Min.'),el('p',status(r),r.state==='confirmed'?'visit-status':'visit-status visit-warning'),el('p',r.address),el('p','Pauschale '+money(r.fee_cents)+' + Fahrt '+money(r.travel_cents)+' = '+money(r.total_cents)+' brutto'));
   if(r.state==='open'||r.state==='confirmed'){
    const input=el('input');input.readOnly=true;input.value=link(r);input.setAttribute('aria-label','Persönlicher Terminlink');card.append(input);
    const actions=el('div',null,'visit-actions');actions.append(b('Terminlink kopieren',async()=>{try{await navigator.clipboard.writeText(input.value);say('Terminlink kopiert.');}catch{input.focus();input.select();say('Link markiert – bitte kopieren.');}}),b('Nachricht mit Link kopieren',async()=>{const message='Guten Tag '+r.customer_name+',\n\nhier finden Sie Ihren persönlichen Terminvorschlag mit allen Informationen. Bitte öffnen Sie den Link und bestätigen Sie den Termin:\n'+link(r)+'\n\nViele Grüße\nSwen Neubauer';await navigator.clipboard.writeText(message);say('Nachricht kopiert.');}));card.append(actions);
   }
   if(r.state==='open')card.append(b('Terminlink sperren',async()=>{if(!window.confirm('Diesen noch nicht bestätigten Terminlink sperren?'))return;await api('visit-revoke',{method:'POST',body:{id:r.id}});await load();},'secondary danger'));
   if(r.state==='confirmed'){
    card.append(el('p','Bestätigt von: '+r.acceptance.name+' · '+new Date(r.accepted_at).toLocaleString('de-DE',{timeZone:'Europe/Berlin'})),el('p',r.acceptance.early?'Vorzeitiger Beginn ausdrücklich verlangt und Kenntnis bestätigt.':'Kein vorzeitiger Beginn ausdrücklich verlangt.','visit-small'),el('p',copyStatus[r.copy.state]||'Vertragskopie prüfen.','visit-status'));
    const actions=el('div',null,'visit-actions');actions.append(b('Vollständige Vertragskopie laden',()=>saveFile(r,'package','Vertragsbestaetigung_Vor-Ort-Termin.zip')),b('Terminbestätigung laden',()=>saveFile(r,'receipt','Terminbestaetigung.txt')));card.append(actions);
    const ns=r.notification?.state||'not_sent';card.append(el('p',ns==='submitted'?'✓ Bestätigungsnachweis per E-Mail an Sichtwerk übergeben':ns==='sending'||ns==='uncertain'?'Inhaber-Benachrichtigung unklar – Postfach prüfen':'Inhaber-Benachrichtigung ausstehend','visit-small'));
    if(ns!=='submitted')card.append(b('Bestätigung an mich senden',async()=>{const uncertain=['sending','uncertain'].includes(ns);if(uncertain&&!window.confirm('Postfach geprüft? Ein erneuter Versand kann eine doppelte E-Mail auslösen.'))return;await api('visit-notify-retry',{method:'POST',body:{id:r.id,acknowledge:uncertain}});await load();}));
    if(!['submitted','manual_delivered'].includes(r.copy.state)){
     const ct=el('label',null,'check'),ck=el('input');ck.type='checkbox';ct.append(ck,el('span','Ich habe dem Kunden die vollständige Vertragskopie mit allen Unterlagen tatsächlich übermittelt.'));card.append(ct,b('Übergabe bestätigen',async()=>{if(!ck.checked)throw Error('Bitte erst nach der tatsächlichen vollständigen Übergabe bestätigen.');await api('visit-copy-delivered',{method:'POST',body:{id:r.id,delivered:true}});await load();}));
     if(r.acceptance.delivery==='email')card.append(b('E-Mail erneut versuchen',async()=>{const uncertain=['sending','uncertain'].includes(r.copy.state);if(uncertain&&!window.confirm('Postfach geprüft? Ein erneuter Versand kann eine doppelte E-Mail auslösen.'))return;await api('visit-copy-retry',{method:'POST',body:{id:r.id,acknowledge:uncertain}});await load();}));
    }
   }
   list.append(card);
  }
 }
 async function load(){try{records=(await api('visit-list')).visits;render();}catch(e){say(e.message,true);}}
 search.oninput=render;filter.onchange=render;
 const calendar=root.querySelector('[data-visit="calendar-panel"]'),calendarURL=root.querySelector('[data-visit="calendar-url"]');
 const setupCalendar=async(rotate=false)=>{try{const r=await api('visit-calendar-settings',{method:'POST',body:{rotate}});calendarURL.value=r.url;calendar.hidden=false;}catch(e){say(e.message,true);}};
 root.querySelector('[data-visit="calendar"]').onclick=()=>setupCalendar();
 root.querySelector('[data-visit="calendar-copy"]').onclick=async()=>{try{await navigator.clipboard.writeText(calendarURL.value);say('Privater Kalenderlink kopiert.');}catch{calendarURL.focus();calendarURL.select();say('Kalenderlink markiert – bitte kopieren.');}};
 root.querySelector('[data-visit="calendar-rotate"]').onclick=()=>{if(window.confirm('Der bisher abonnierte Link wird ungültig. Neuen Link erzeugen?'))setupCalendar(true);};
root.querySelector('[data-visit="reload"]').onclick=load;
 form.onsubmit=async e=>{
  e.preventDefault();const submit=form.querySelector('[type=submit]');submit.disabled=true;
  try{
   const f=Object.fromEntries(new FormData(form)),travel=visitTravelCents(f.travel,f.travel_custom);
   const data={customer_name:f.customer_name.trim(),customer_id:f.customer_id.trim(),commission:f.commission.trim(),address:f.address.trim(),customer_kind:f.customer_kind,date:f.date,time:f.time,duration_minutes:Number(f.duration_minutes),travel_cents:travel};
   const signature=JSON.stringify(data);if(!attempt||attempt.signature!==signature)attempt={signature,id:[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('')};
   const r=await api('visit-create',{method:'POST',body:{...data,request_id:attempt.id}});attempt=null;form.reset();syncTravel();filter.value='open';await load();const card=[...list.children].find(c=>c.querySelector('input[readonly]')?.value===link(r));if(card){card.open=true;card.scrollIntoView({block:'nearest'});}say('Terminvorschlag erstellt. Den persönlichen Link kannst du jetzt kopieren und senden.');
  }catch(e){say(e.message,true);}finally{submit.disabled=false;}
 };
 return load;
}
