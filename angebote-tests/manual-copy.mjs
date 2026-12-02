import {checkoutFromForm,syncCopyDelivery} from '../angebote/checkout.mjs';
import {metadataJSON,syntheticCheckout,syntheticAuthority} from './checkout-fixture.mjs';
// Single-PDF retention tests: synthetic records and transports only; no real files or accounts.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomBytes,createHash} from 'node:crypto';import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),modules=process.env.PHP_WASM_MODULE_ROOT||path.join(root,'node_modules');
const {PHP,PHPRequestHandler}=await import(pathToFileURL(path.join(modules,'@php-wasm/universal/index.js'))),{loadNodeRuntime,useHostFilesystem}=await import(pathToFileURL(path.join(modules,'@php-wasm/node/index.js')));
const fixture=path.join(root,'angebote-tests/private-manual-copy-'+randomBytes(8).toString('hex')),web=path.join(fixture,'public'),privateDir=path.join(fixture,'sichtwerk-signieren-private'),configPath=path.join(privateDir,'config.php');fs.cpSync(path.join(root,'angebote'),web,{recursive:true});fs.mkdirSync(privateDir,{recursive:true});
const php=new PHP(await loadNodeRuntime('8.3',{emscriptenOptions:{processId:process.pid}}));useHostFilesystem(php);const password=randomBytes(24).toString('hex'),hashed=await php.run({code:`<?php echo password_hash('${password}',PASSWORD_DEFAULT);`});
const config=(verified=true,releases=false)=>`<?php require '${root}/angebote-tests/notification-mock.php';return ['completion_notification'=>['enabled'=>true,'to'=>'owner@example.test','from'=>'portal@example.test','transport'=>'syntheticNotification'],'customer_copy'=>['transport'=>'syntheticNotification'],'origin'=>'https://archive-test.test','password_hash'=>'${hashed.text.trim()}','data_dir'=>'${privateDir}/data','releases_enabled'=>${releases?'true':'false'}];`;
fs.writeFileSync(configPath,config());const handler=new PHPRequestHandler({php,documentRoot:web,absoluteUrl:'https://archive-test.test',cookieStore:false});
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;},sha=b=>createHash('sha256').update(b).digest('hex'),client=()=>({cookies:{},csrf:''}),owner=client(),guest=client(),customer=client(),other=client();
async function call(c,action,{method='GET',body,token,headers={}}={}){const h={...headers,Cookie:Object.entries(c.cookies).map(([k,v])=>k+'='+v).join('; ')};if(token)h['X-Offer-Token']=token;if(method==='POST'){h.Origin??='https://archive-test.test';h['X-CSRF-Token']??=c.csrf;if(typeof body==='string')h['Content-Type']='application/json';}const r=await handler.request({url:'/server/api.php?action='+action,method,headers:h,body:typeof body==='string'?new TextEncoder().encode(body):body});for(const [k,values] of Object.entries(r.headers))if(k.toLowerCase()==='set-cookie')for(const v of values){const first=v.split(';')[0],i=first.indexOf('=');c.cookies[first.slice(0,i)]=first.slice(i+1);}return r;}
async function expect(c,action,status,options){const r=await call(c,action,options);assert.equal(r.httpStatusCode,status,action+': '+r.text.slice(0,160));checks++;return r;}
const json=r=>JSON.parse(r.text),post=(body,token)=>({method:'POST',body:JSON.stringify(body),token}),pdf=(bytes,name='client-chosen.pdf')=>new File([bytes],name,{type:'application/pdf'}),source=fs.readFileSync(web+'/musterangebot.pdf'),extra=fs.readFileSync(web+'/datenschutz.pdf');
const form=(bytes=source,attachment=extra)=>({method:'POST',body:{pdf:pdf(bytes),'attachments[0]':pdf(attachment),metadata:metadataJSON({customer_id:'FOREIGN_CUSTOMER',customer_name:'Must never be copied',commission:'FOREIGN',archive_test:false})}});
async function unlock(c,release){const a=json(await expect(c,'access',200,{token:release.token}));c.csrf=a.csrf;if(release.code)await expect(c,'unlock',200,post({code:release.code},release.token));return json(await expect(c,'offer',200,{token:release.token}));}
const dir=id=>privateDir+'/data/records/'+id,record=id=>JSON.parse(fs.readFileSync(dir(id)+'/record.json')),saveRecord=r=>fs.writeFileSync(dir(r.id)+'/record.json',JSON.stringify(r));
const mockPath=privateDir+'/drive-mock.json',mock=()=>fs.existsSync(mockPath)?JSON.parse(fs.readFileSync(mockPath)):{},setMock=patch=>fs.writeFileSync(mockPath,JSON.stringify({...mock(),...patch}));
const mailPath=privateDir+'/mail-mock.json',mail=()=>fs.existsSync(mailPath)?JSON.parse(fs.readFileSync(mailPath)):{messages:[]};
const runWorker=()=>php.run({code:`<?php require '${web}/server/store.php';$config=require '${configPath}';$dataDir=$config['data_dir'];echo json_encode(runArchiveQueue());`});
async function prepare(){const release=json(await expect(owner,'archive-test',201,{...form(),body:{...form().body,checkout_test:'1'}})),offer=await unlock(customer,release),signed=Buffer.concat([source,Buffer.from('\n% SYNTHETIC SINGLE PDF\n')]),meta={order_consent:true,checkout_hash:offer.checkout_hash,name:'Testperson Sichtwerk',date:'2026-11-08',source_sha256:offer.sha256,proof:offer.proof,legal_consent:true,consent_version:1001,request_id:randomBytes(16).toString('hex'),documents:Object.fromEntries(offer.attachments.map(a=>[a.id,a.sha256])),archive_mode:'full_package'};return {release,offer,signed,complete:{method:'POST',token:release.token,body:{pdf:pdf(signed),metadata:metadataJSON(meta)}}};}
const createNormal=async(commission,checkout)=>json(await expect(owner,'create',201,{method:'POST',body:{pdf:pdf(source),metadata:metadataJSON({title:'Synthetic manual copy',customer_id:'COPY-TEST',customer_name:'Synthetic customer',commission,layout:JSON.parse(fs.readFileSync(web+'/demo.json')).layout,pageCount:4,checkout})}}));
const completeNormal=async(release,changes={})=>{const offer=await unlock(customer,release),signed=Buffer.concat([source,Buffer.from('\n% SYNTHETIC COPY\n')]);const meta={authority:syntheticAuthority(offer),name:'Testperson',date:'2026-11-09',source_sha256:offer.sha256,proof:offer.proof,legal_consent:true,consent_version:1,request_id:randomBytes(16).toString('hex'),documents:Object.fromEntries(offer.attachments.map(a=>[a.id,a.sha256])),order_consent:true,checkout_hash:offer.checkout_hash,...changes};return {offer,signed,meta,form:{method:'POST',token:release.token,body:{pdf:pdf(signed),metadata:metadataJSON(meta)}}};};
try{
 const inputs=Object.fromEntries(['checkout-copy-delivery','checkout-type','checkout-description','checkout-total','checkout-costs','checkout-payment','checkout-delivery','checkout-email','checkout-checked','checkout-email-area','checkout-copy-hint'].map(id=>[id,{value:'',checked:false,required:true,hidden:false,reportValidity(){return !this.required||this.value.trim()!==''||this.checked;}}]));const doc={getElementById:id=>inputs[id]};
 Object.assign(inputs['checkout-type'],{value:'work_consumer'});for(const id of ['checkout-description','checkout-costs','checkout-payment','checkout-delivery'])inputs[id].value='Synthetic condition';inputs['checkout-total'].value='1234,56';
 for(const method of ['whatsapp','paper']){inputs['checkout-copy-delivery'].value=method;inputs['checkout-checked'].checked=true;syncCopyDelivery(doc);eq(inputs['checkout-email'].required,false);eq(inputs['checkout-email-area'].hidden,true);eq(inputs['checkout-checked'].checked,false);inputs['checkout-checked'].checked=true;const c=checkoutFromForm(doc,JSON.parse(fs.readFileSync(web+'/montage-current.json')));eq(c.copy_delivery,method);eq(c.customer_email,'');}
 inputs['checkout-copy-delivery'].value='email';syncCopyDelivery(doc);eq(inputs['checkout-email'].required,true);eq(inputs['checkout-email-area'].hidden,false);inputs['checkout-checked'].checked=true;assert.throws(()=>checkoutFromForm(doc,JSON.parse(fs.readFileSync(web+'/montage-current.json'))));checks++;inputs['checkout-email'].value='recipient@example.test';eq(checkoutFromForm(doc,JSON.parse(fs.readFileSync(web+'/montage-current.json'))).customer_email,'recipient@example.test');
 owner.csrf=json(await expect(owner,'status',200)).csrf;owner.csrf=json(await expect(owner,'login',200,post({password}))).csrf;guest.csrf=json(await expect(guest,'status',200)).csrf;fs.writeFileSync(configPath,config(true,true));
 for(const method of ['unknown',null,1])await expect(owner,'create',400,{method:'POST',body:{pdf:pdf(source),metadata:metadataJSON({title:'Bad',customer_id:'BAD',customer_name:'Test',commission:'BAD',layout:JSON.parse(fs.readFileSync(web+'/demo.json')).layout,pageCount:4,checkout:{...syntheticCheckout,copy_delivery:method}})}});
 await expect(owner,'create',400,{method:'POST',body:{pdf:pdf(source),metadata:metadataJSON({title:'Bad email',customer_id:'BAD',customer_name:'Test',commission:'BAD',layout:JSON.parse(fs.readFileSync(web+'/demo.json')).layout,pageCount:4,checkout:{...syntheticCheckout,copy_delivery:'email',customer_email:''}})}});
 for(const method of ['whatsapp','paper']){
  const release=await createNormal(method,{...syntheticCheckout,copy_delivery:method,customer_email:'unwanted@example.test'}),ready=await completeNormal(release),m=ready.offer.copy_consent;
  eq(ready.offer.checkout.copy_delivery,method);eq(ready.offer.checkout.customer_email,'');
  if(method==='whatsapp'){
   eq(m.delivery,'whatsapp');eq(m.version,1);eq(m.text.includes('WhatsApp'),true);
   await expect(customer,'complete',400,ready.form);eq(record(release.id).state,'active');eq(fs.existsSync(dir(release.id)+'/signed.pdf'),false);
   for(const value of [false,'true',1])await expect(customer,'complete',400,{...ready.form,body:{...ready.form.body,metadata:metadataJSON({...ready.meta,copy_consent:value,copy_consent_version:1})}});
   ready.meta.copy_consent=true;ready.meta.copy_consent_version=1;ready.form.body.metadata=metadataJSON(ready.meta);
  }else eq(m,null);
  const mailBefore=mail().messages.length;await expect(customer,'complete',200,ready.form);let r=record(release.id);eq(r.state,'completed');eq(r.customer_copy.state,'manual_required');eq(r.customer_copy.attempts,0);eq(r.local_cleanup.state,'pending');eq(fs.existsSync(dir(release.id)+'/original.pdf'),true);eq(fs.readFileSync(dir(release.id)+'/archive/signed.pdf'),ready.signed);eq(mail().messages.length,mailBefore+1);eq(mail().messages.at(-1).to,'owner@example.test');eq(mail().messages.at(-1).body.includes('MANUELLE ÜBERGABE'),true);
  if(method==='whatsapp'){eq(r.completion.copy_consent.accepted,true);eq(r.completion.copy_consent.text,m.text);eq(r.completion.copy_consent.delivery,method);}
  await expect(customer,'access',410,{token:release.token});await expect(owner,'customer-copy-retry',409,post({id:release.id,to:'attacker@example.test'}));await expect(guest,'customer-copy-manual',401,post({id:release.id,delivered:true}));await expect(owner,'customer-copy-manual',403,{...post({id:release.id,delivered:true}),headers:{Origin:'https://foreign.test'}});await expect(owner,'customer-copy-manual',400,post({id:release.id,delivered:false}));
  const before=mail().messages.length;await runWorker();eq(mail().messages.length,before);eq(record(release.id).customer_copy.state,'manual_required');
  const listed=json(await expect(owner,'list',200)).records.find(x=>x.id===release.id);eq(listed.customer_copy.state,'manual_required');eq(listed.customer_copy.delivery,method);
  const packet=await expect(owner,'owner-file&id='+release.id+'&kind=customer-copy',200);eq(Buffer.from(packet.bytes).subarray(0,2).toString(),'PK');fs.writeFileSync(privateDir+'/packet-'+method+'.zip',packet.bytes);
  const zipped=await php.run({code:`<?php $z=new ZipArchive();$z->open('${privateDir}/packet-${method}.zip');$f=[];for($i=0;$i<$z->numFiles;$i++)$f[$z->getNameIndex($i)]=hash('sha256',$z->getFromIndex($i));echo json_encode(['files'=>$f,'summary'=>$z->getFromName('Vertragsbestaetigung.txt')]);`});const parsed=JSON.parse(zipped.text);eq(Object.keys(parsed.files).length,4);eq(Object.values(parsed.files).includes(sha(ready.signed)),true);eq(parsed.summary.includes(method==='paper'?'auf Papier':'WhatsApp'),true);eq(parsed.summary.includes('unwanted@example.test'),false);
  await expect(owner,'customer-copy-manual',200,post({id:release.id,delivered:true}));r=record(release.id);eq(r.customer_copy.state,'manual_delivered');eq(r.local_cleanup.state,'done');eq(fs.readdirSync(dir(release.id)).sort(),['archive','order-status','owner-links.json','record.json']);eq(fs.readdirSync(dir(release.id)+'/order-status'),['status.json']);eq(fs.readFileSync(dir(release.id)+'/archive/signed.pdf'),ready.signed);const delivered=r.customer_copy.manual_delivered_at;
  await expect(owner,'customer-copy-manual',200,post({id:release.id,delivered:true}));eq(record(release.id).customer_copy.manual_delivered_at,delivered);await expect(owner,'owner-file&id='+release.id+'&kind=customer-copy',409);await expect(customer,'complete',200,ready.form);eq(mail().messages.length,before);
 }
 const email=await createNormal('EMAIL',{...syntheticCheckout,copy_delivery:'email'}),ready=await completeNormal(email);eq(ready.offer.copy_consent.delivery,'email');await expect(customer,'complete',400,ready.form);ready.meta.copy_consent=true;ready.meta.copy_consent_version=ready.offer.copy_consent.version;ready.form.body.metadata=metadataJSON(ready.meta);await expect(customer,'complete',200,ready.form);eq(record(email.id).customer_copy.state,'submitted');eq(record(email.id).local_cleanup.state,'done');eq(mail().messages.filter(m=>m.to===syntheticCheckout.customer_email).length,1);

 const pdfCheckout={version:2,mode:'offer_pdf',contract_type:'work_consumer',source_sha256:sha(source),
  source_pages:Array.from({length:4},(_,i)=>({number:i+1,text:'Synthetic offer position '+(i+1)})),
  total_cents:syntheticCheckout.total_cents,delivery_terms:syntheticCheckout.delivery_terms,
  delivery_policy_version:syntheticCheckout.delivery_policy_version,copy_delivery:'whatsapp',customer_email:''};
 const selfRelease=await createNormal('Kundenkopie',pdfCheckout);
 const signed=await completeNormal(selfRelease,{copy_consent:true,copy_consent_version:1});
 const received=json(await expect(customer,'complete',200,signed.form));
 eq(received.offer_copy,'full');
 const statusHeaders={'X-Order-Status-Token':received.customer_status_token};
 const mailRequest={...post({email:'kunde@example.test',confirmation:'kunde@example.test',mode:'full'}),headers:statusHeaders};
 eq(sha((await expect(guest,'order-status-download&file=signed-offer',200,{headers:statusHeaders})).bytes),sha(signed.signed));
 await expect(guest,'order-status-email',400,{...mailRequest,body:JSON.stringify({email:'kunde@example.test',confirmation:'anders@example.test',mode:'full'})});
 eq(record(selfRelease.id).customer_copy.state,'manual_required');
 const sent=json(await expect(guest,'order-status-email',200,mailRequest));
 eq(sent.offer_copy,'signed');
 eq(mail().messages.at(-1).attachments.length,3);
 eq(mail().messages.at(-1).to,'kunde@example.test');
 eq(mail().messages.at(-1).body.includes('Synthetic offer position'),false);
 eq(mail().messages.at(-1).body.includes('Originalangebot - Seite'),false);
 eq(mail().messages.at(-1).body.includes('/angebote/widerruf.php'),true);
 eq(mail().messages.at(-1).attachments[0].sha256,sha(signed.signed));
 eq(record(selfRelease.id).customer_copy.state,'submitted');
 eq(record(selfRelease.id).local_cleanup.state,'done');
 eq(sha((await expect(guest,'order-status-download&file=signed-offer',200,{headers:statusHeaders})).bytes),sha(signed.signed));
 const signedMail={...mailRequest,body:JSON.stringify({email:'kunde@example.test',confirmation:'kunde@example.test',mode:'signed'})};
 await expect(guest,'order-status-email',429,signedMail);
 await expect(owner,'order-status-close',200,post({id:selfRelease.id,confirmed:true}));
 await expect(guest,'order-status-email',410,signedMail);
 await expect(guest,'order-status-download&file=signed-offer',410,{headers:statusHeaders});

 const overview=async id=>json(await expect(owner,'list',200)).records.find(r=>r.id===id);
 eq((await overview(selfRelease.id)).customer_mail_sent,true);
 const direct=await createNormal('Automail-volle-Kopie',pdfCheckout);
 const directAddress='direktkunde@example.test';
 const directReady=await completeNormal(direct,{copy_consent:true,copy_consent_version:1,offer_copy_email:directAddress,offer_copy_email_confirmation:directAddress});
 const directResult=json(await expect(customer,'complete',200,directReady.form));
 eq(directResult.signing_email_result,'submitted');
 const directMail=mail().messages.find(m=>m.to===directAddress);
 eq(directMail.body.includes('Synthetic offer position'),false);
 eq(directMail.attachments.length,3);
 eq(directMail.attachments[0].sha256,sha(directReady.signed));
 eq((await overview(direct.id)).customer_mail_sent,true);
 const presetAddress='vorgegeben@example.test';
 const preset=await createNormal('Automail-vorgegeben',{...pdfCheckout,copy_delivery:'email',customer_email:presetAddress});
 const presetReady=await completeNormal(preset,{copy_consent:true,copy_consent_version:1});
 await expect(customer,'complete',200,presetReady.form);
 const presetMail=mail().messages.find(m=>m.to===presetAddress);
 eq(presetMail.body,directMail.body);
 eq(presetMail.attachments.length,3);
 eq(presetMail.attachments[0].sha256,sha(presetReady.signed));
 const auto=await createNormal('Automail',{...syntheticCheckout,copy_delivery:'paper',customer_email:''});
 eq((await overview(auto.id)).customer_mail_sent,false);
 const address='papierkunde@example.test';
 const final=await completeNormal(auto,{offer_copy_email:address,offer_copy_email_confirmation:address});
 const autoResult=json(await expect(customer,'complete',200,final.form));
 eq(autoResult.signing_email_result,'submitted');
 eq((await overview(auto.id)).customer_mail_sent,true);
 eq(record(auto.id).customer_copy.state,'manual_required');
 const copies=()=>mail().messages.filter(m=>m.to===address);
 eq(copies().length,1);eq(copies()[0].from,'info@sichtwerk-neubauer.de');eq(copies()[0].attachments.length,1);
 await expect(customer,'complete',200,final.form);await runWorker();eq(copies().length,1);
 const autoHeaders={'X-Order-Status-Token':autoResult.customer_status_token};
 eq(sha((await expect(guest,'order-status-download&file=signed-offer',200,{headers:autoHeaders})).bytes),sha(final.signed));
 await expect(customer,'access',410,{token:auto.token});

 const rejected=await createNormal('KeineMailbestaetigung',{...syntheticCheckout,copy_delivery:'paper',customer_email:''});
 const request=await completeNormal(rejected,{offer_copy_email:address,offer_copy_email_confirmation:address});
 fs.writeFileSync(mailPath,JSON.stringify({...mail(),mode:'reject'}));
 const result=json(await expect(customer,'complete',200,request.form));
 eq(result.signing_email_result,'unconfirmed');eq((await overview(rejected.id)).customer_mail_sent,false);
 eq(sha((await expect(guest,'order-status-download&file=signed-offer',200,{headers:{'X-Order-Status-Token':result.customer_status_token}})).bytes),sha(request.signed));
 fs.writeFileSync(mailPath,JSON.stringify({...mail(),mode:'accept'}));
 // Historic email snapshots do not acquire a new consent requirement or changed content.
 const legacy=await createNormal('LEGACY',syntheticCheckout),l=await completeNormal(legacy);eq(l.offer.checkout,syntheticCheckout);eq(l.offer.copy_consent,null);await expect(customer,'complete',200,l.form);eq(record(legacy.id).completion.copy_consent,undefined);
 console.log(JSON.stringify({checks,result:'passed',coverage:['manual WhatsApp and paper without email','digital consent frozen per release and enforced server-side','paper requires no digital consent','manual handover never sends customer mail','verified archive closes customer link while sources remain for delivery','owner-only full packet export with unchanged PDF and legal documents','manual delivery requires explicit confirmation','source cleanup only after real handover confirmation','idempotent confirmations and retries','existing email releases unchanged']}));
}finally{await php.exit();fs.rmSync(fixture,{recursive:true,force:true});}
