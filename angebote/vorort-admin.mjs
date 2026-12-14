const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
const money=c=>new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(c/100);
const date=r=>r.date.split('-').reverse().join('.')+' · '+r.time+' Uhr';
const status=r=>r.state==='confirmed'?'Verbindlich bestätigt':r.state==='declined'?'Termin abgelehnt':r.state==='revoked'?'Link gesperrt':r.can_confirm?'Bestätigung ausstehend':'Terminvorschlag verstrichen';
const copyStatus={submitted:'Per E-Mail an den Versanddienst übergeben',manual_delivered:'Vollständige Vertragskopie übergeben',manual_required:'Vertragskopie manuell übergeben',pending:'E-Mail-Versand ausstehend',sending:'E-Mail-Versand unklar',uncertain:'E-Mail-Versand unklar'};
const link=r=>new URL('termin.html#termin='+r.token,location.href).href;
export function mountVisitAdmin(root,api){
 if(!root)return async()=>{};
 const form=root.querySelector('form'),feedback=root.querySelector('[data-visit="feedback"]'),list=root.querySelector('[data-visit="list"]'),search=root.querySelector('[data-visit="search"]');
 let records=[],attempt=null;
 const say=(text,error=false)=>{feedback.textContent=text;feedback.className=error?'visit-error':'hint';};
 const b=(text,fn,cls='secondary')=>{const button=el('button',text,cls);button.type='button';button.onclick=async()=>{button.disabled=true;try{await fn();}catch(e){say(e.message,true);}finally{button.disabled=false;}};return button;};
 async function saveFile(r,role,name){const data=await api('visit-owner-download&id='+encodeURIComponent(r.id)+'&role='+role,{binary:true}),a=el('a'),url=URL.createObjectURL(new Blob([data]));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
 function render(){
  const q=search.value.trim().toLocaleLowerCase('de-DE');list.replaceChildren();
  const rows=records.filter(r=>[r.customer_name,r.customer_id,r.commission,r.address].join(' ').toLocaleLowerCase('de-DE').includes(q));
  if(!rows.length){list.append(el('p','Keine passenden Vor-Ort-Termine.','hint'));return;}
  for(const r of rows){
   const card=el('details',null,'visit-record'),summary=el('summary',r.customer_name+' · '+r.commission);card.append(summary,el('p',date(r)),el('p',status(r),r.state==='confirmed'?'visit-status':'visit-status visit-warning'),el('p',r.address),el('p','Pauschale '+money(r.fee_cents)+' + Fahrt '+money(r.travel_cents)+' = '+money(r.total_cents)+' brutto'));
   if(r.state==='open'||r.state==='confirmed'){
    const input=el('input');input.readOnly=true;input.value=link(r);input.setAttribute('aria-label','Persönlicher Terminlink');card.append(input);
    const actions=el('div',null,'visit-actions');actions.append(b('Terminlink kopieren',async()=>{try{await navigator.clipboard.writeText(input.value);say('Terminlink kopiert.');}catch{input.focus();input.select();say('Link markiert – bitte kopieren.');}}),b('Nachricht mit Link kopieren',async()=>{const message='Guten Tag '+r.customer_name+',\n\nmein Terminvorschlag für Sie: '+date(r)+'. Bitte bestätigen Sie den Termin und die vereinbarten Kosten über Ihren persönlichen Link:\n'+link(r)+'\n\nViele Grüße\nSwen Neubauer';await navigator.clipboard.writeText(message);say('Nachricht kopiert.');}));card.append(actions);
   }
   if(r.state==='open')card.append(b('Terminlink sperren',async()=>{if(!window.confirm('Diesen noch nicht bestätigten Terminlink sperren?'))return;await api('visit-revoke',{method:'POST',body:{id:r.id}});await load();},'secondary danger'));
   if(r.state==='confirmed'){
    card.append(el('p','Bestätigt von: '+r.acceptance.name+' · '+new Date(r.accepted_at).toLocaleString('de-DE',{timeZone:'Europe/Berlin'})),el('p',r.acceptance.early?'Vorzeitiger Beginn ausdrücklich verlangt und Kenntnis bestätigt.':'Kein vorzeitiger Beginn ausdrücklich verlangt.','visit-small'),el('p',copyStatus[r.copy.state]||'Vertragskopie prüfen.','visit-status'));
    const actions=el('div',null,'visit-actions');actions.append(b('Vollständige Vertragskopie laden',()=>saveFile(r,'package','Vertragsbestaetigung_Vor-Ort-Termin.zip')),b('Terminbestätigung laden',()=>saveFile(r,'receipt','Terminbestaetigung.txt')));card.append(actions);
    if(!['submitted','manual_delivered'].includes(r.copy.state)){
     const ct=el('label',null,'check'),ck=el('input');ck.type='checkbox';ct.append(ck,el('span','Ich habe dem Kunden die vollständige Vertragskopie mit allen Unterlagen tatsächlich übermittelt.'));card.append(ct,b('Übergabe bestätigen',async()=>{if(!ck.checked)throw Error('Bitte erst nach der tatsächlichen vollständigen Übergabe bestätigen.');await api('visit-copy-delivered',{method:'POST',body:{id:r.id,delivered:true}});await load();}));
     if(r.acceptance.delivery==='email')card.append(b('E-Mail erneut versuchen',async()=>{const uncertain=['sending','uncertain'].includes(r.copy.state);if(uncertain&&!window.confirm('Postfach geprüft? Ein erneuter Versand kann eine doppelte E-Mail auslösen.'))return;await api('visit-copy-retry',{method:'POST',body:{id:r.id,acknowledge:uncertain}});await load();}));
    }
   }
   list.append(card);
  }
 }
 async function load(){try{records=(await api('visit-list')).visits;render();}catch(e){say(e.message,true);}}
 search.oninput=render;root.querySelector('[data-visit="reload"]').onclick=load;
 form.onsubmit=async e=>{
  e.preventDefault();const submit=form.querySelector('[type=submit]');submit.disabled=true;
  try{
   const f=Object.fromEntries(new FormData(form)),travel=f.travel.trim().replace(',','.');if(!/^\d+(?:\.\d{1,2})?$/.test(travel))throw Error('Bitte Fahrtkosten ausdrücklich als Bruttobetrag angeben (auch 0,00 € möglich).');
   const data={customer_name:f.customer_name.trim(),customer_id:f.customer_id.trim(),commission:f.commission.trim(),address:f.address.trim(),customer_kind:f.customer_kind,date:f.date,time:f.time,travel_cents:Math.round(Number(travel)*100)};
   const signature=JSON.stringify(data);if(!attempt||attempt.signature!==signature)attempt={signature,id:[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('')};
   const r=await api('visit-create',{method:'POST',body:{...data,request_id:attempt.id}});attempt=null;form.reset();await load();const card=[...list.children].find(c=>c.querySelector('input[readonly]')?.value===link(r));if(card){card.open=true;card.scrollIntoView({block:'nearest'});}say('Terminvorschlag erstellt. Den persönlichen Link kannst du jetzt kopieren und senden.');
  }catch(e){say(e.message,true);}finally{submit.disabled=false;}
 };
 return load;
}
