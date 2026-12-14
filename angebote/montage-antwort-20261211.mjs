const base = new URL('./',import.meta.url);
function node(parent,tag,text='',cls='') {
  const x=parent.ownerDocument.createElement(tag);x.textContent=text;if(cls)x.className=cls;parent.append(x);return x;
}
function button(parent,text,cls='secondary compact'){
  const b=node(parent,'button',text,cls);b.type='button';return b;
}
export function montageSlotText(s) {return s.date.split('-').reverse().join('.')+', '+s.start+'–'+s.end+' Uhr';}
async function request(action,token,body){
  const u=new URL('server/api.php',base);u.searchParams.set('action',action);
  const r=await fetch(u,{method:body?'POST':'GET',headers:{'X-Montage-Token':token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,credentials:'omit',cache:'no-store'});
  const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'Der Montagetermin kann gerade nicht geladen werden.');return data;
}
function renderCustomer(root,v,send,serverRead) {
  root.replaceChildren();
  if(v.state==='accepted') {node(root,'p','Montagetermin bestätigt: '+montageSlotText(v.selected),'payment-received');return;}
  if(v.state==='declined') {node(root,'p','Kein Termin angenommen. Bitte melde dich per WhatsApp bei Swen Neubauer, damit wir einen neuen Montagetermin vereinbaren.');return;}
  const choices=node(root,'div','','download-list');
  const buttons=[];
  const message=node(root,'p','','hint');message.setAttribute('role','status');
  let actionInFlight=false;
  async function submit(choice){
    if(actionInFlight)return;
    actionInFlight=true;for(const b of buttons)b.disabled=true;
    try{const update=await send({choice,key:v.key});renderCustomer(root,update,send,serverRead);}
    catch(e){
      try{const latest=await serverRead();if(latest.state!=='pending'||latest.key!==v.key){renderCustomer(root,latest,send,serverRead);return;}}
      catch{}
      message.textContent=e.message;for(const b of buttons)b.disabled=false;actionInFlight=false;
    }
  }
  const label=node(choices,'label','Montagetermin auswählen');
  const select=node(label,'select','','secondary');
  const placeholder=node(select,'option','Bitte Termin auswählen');placeholder.value='';
  for(const [key,name] of [['primary','Haupttermin'],['alternative','Alternativtermin']]){
    if(!v[key])continue;
    const opt=node(select,'option',name+': '+montageSlotText(v[key]));opt.value=key;
  }
  const confirmSelection=button(choices,'Montagetermin annehmen','primary compact');
  confirmSelection.disabled=true;buttons.push(confirmSelection);
  select.addEventListener('change',()=>{confirmSelection.disabled=!select.value||actionInFlight;});
  confirmSelection.onclick=()=>{if(select.value)submit(select.value);};
  const decline=button(root,'Keiner der Termine passt');buttons.push(decline);
  decline.onclick=()=>{
    decline.disabled=true;
    const confirm=node(root,'div','','notice');node(confirm,'p','Möchtest du alle Vorschläge ablehnen? Bitte vereinbare danach per WhatsApp mit Swen einen neuen Termin.');
    const yes=button(confirm,'Termin ablehnen');yes.onclick=()=>{yes.disabled=true;submit('decline');};
    const no=button(confirm,'Zurück');no.onclick=()=>{confirm.remove();decline.disabled=false;};
    buttons.push(yes,no);
  };
}
export function mountMontageFromCustomerStatus(container,v) {
  if(!v?.link)return;
  const u=new URL(v.link,base);
  if(u.origin!==base.origin||!/^#[a-f0-9]{32}$/.test(u.hash))return;
  const box=node(container,'section','','notice'); node(box,'h2','Montagetermin');
  const token=u.hash.slice(1);
  renderCustomer(box,v,body=>request('montage-answer',token,body),()=>request('montage-view',token));
}
export async function showShortMontagePage(root,token) {
  if(!/^[a-f0-9]{32}$/.test(token)){node(root,'p','Bitte öffne deinen persönlichen Montagetermin-Link.');return;}
  try{const data=await request('montage-view',token);renderCustomer(root,data,body=>request('montage-answer',token,body),()=>request('montage-view',token));}
  catch(e){node(root,'p',e.message,'notice');}
}
export function formatMontageMessage(v){
  return ['Hallo,','hier ist der Montagetermin für den Einbau: '+montageSlotText(v.primary)+'.',v.alternative?'Alternativ: '+montageSlotText(v.alternative)+'.':'','Bitte bestätige hier, welcher Termin passt: '+v.link,'Danke und viele Grüße\nSwen'].filter(Boolean).join('\n\n');
}
function labeled(parent,label,type,value,required){
  const wrap=node(parent,'label',label),f=node(wrap,'input');f.type=type;f.value=value??'';f.required=required;return f;
}
export function mountMontageOwner(row, actions, record, schedule, api, onChange, markOnly=false){
  const v=record.montage||{};
  if(v.state==='accepted'){
    const s=v.selected;
    const confirmed=node(actions,'strong','Montagetermin bestätigt: '+montageSlotText(s),'montage-planned');
    confirmed.setAttribute('data-montage-calendar-key',v.key);
    confirmed.setAttribute('data-montage-date',s.date);confirmed.setAttribute('data-montage-start',s.start);confirmed.setAttribute('data-montage-end',s.end);
    if(v.calendar_synced){node(actions,'span','Im Familienkalender','small muted');return;}
    node(actions,'span','Familienkalender ausstehend','small muted');
    if(v.mail_state && v.mail_state!=='submitted')node(actions,'span','Bestätigungs-E-Mail nicht als versendet bestätigt','small muted');
    const ack=button(actions,'Als im Familienkalender markieren');
    const f=node(actions,'span','','hint');f.setAttribute('role','status');
    ack.onclick=async()=>{ack.disabled=true;try{const data=await api('montage-calendar-mark',{method:'POST',body:{id:record.id,key:v.key}});onChange(data);}catch(e){f.textContent=e.message;ack.disabled=false;}};
    return;
  }
  if(markOnly)return;
  if(v.state==='declined')node(actions,'strong','Abgelehnt. Neuen Termin per WhatsApp suchen.','montage-open');
  else if(v.state==='pending'){
    node(actions,'strong','Bestätigung ausstehend','montage-open');
    node(actions,'span','Haupttermin: '+montageSlotText(v.primary),'small');
    if(v.alternative)node(actions,'span','Alternativ: '+montageSlotText(v.alternative),'small');
  }
  else if(schedule.installation_date){node(actions,'span','Bisher geplant: '+schedule.installation_date.split('-').reverse().join('.')+(schedule.installation_time?' · '+schedule.installation_time+' Uhr':''),'small muted');}
  else node(actions,'span','Montage: noch ungeplant','montage-open');
  const edit=button(actions,v.state==='pending'?'Vorschläge bearbeiten':'Montagetermin vorschlagen');
  const form=node(row,'form','','montage-form');form.hidden=true;
  const status=node(form,'p','','hint');status.setAttribute('role','status');
  const makeFields=(title,s,optional)=>{
    node(form,'strong',title);
    const wrap=node(form,'div','','order-status-grid');
    return [labeled(wrap,'Datum','date',s?.date,!optional),labeled(wrap,'Beginn','time',s?.start,!optional),labeled(wrap,'Ende','time',s?.end,!optional)];
  };
  const main=makeFields('Haupttermin',v.primary||{date:schedule.installation_date,start:schedule.installation_time},false);
  const alt=makeFields('Alternativtermin (optional)',v.alternative,true);
  node(form,'strong','Angaben für den Familienkalender');
  const contactGrid=node(form,'div','','order-status-grid');
  const address=labeled(contactGrid,'Montageadresse','text',v.contact?.address,true);
  const phone=labeled(contactGrid,'Handynummer','tel',v.contact?.phone,true);
  address.maxLength=180;phone.maxLength=36;
  const save=node(form,'button','Vorschläge speichern','primary compact');save.type='submit';
  const cancel=button(form,'Abbrechen');
  form.onsubmit=async e=>{
    e.preventDefault();save.disabled=true;
    const read=([date,start,end])=>({date:date.value,start:start.value,end:end.value});
    const alternative=alt.some(i=>i.value)?read(alt):null;
    try{const data=await api('montage-propose',{method:'POST',body:{id:record.id,revision:record.order_schedule_revision,primary:read(main),alternative,contact:{address:address.value,phone:phone.value}}});onChange(data);}
    catch(err){status.textContent=err.message;save.disabled=false;}
  };
  edit.onclick=()=>{form.hidden=!form.hidden;edit.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden)main[0].focus();};
  cancel.onclick=()=>{form.hidden=true;edit.setAttribute('aria-expanded','false');};
  if(v.state==='pending'){
    for(const [text,value] of [['Montagetermin-Link kopieren',v.link],['Kundentext mit Link kopieren',formatMontageMessage(v)]]){
      const b=button(actions,text);
      b.onclick=async()=>{try{await navigator.clipboard.writeText(value);b.textContent='Kopiert';}catch{const t=node(row,'textarea',value);t.readOnly=true;t.focus();t.select();}};
    }
  }
}
if(typeof document!=='undefined'){
  const root=document.getElementById('montage-response-root');
  if(root)showShortMontagePage(root,location.hash.slice(1));
}
