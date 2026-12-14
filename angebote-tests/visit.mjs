import assert from 'node:assert/strict';
import {metadataJSON,syntheticCheckout} from './checkout-fixture.mjs';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {fileURLToPath,pathToFileURL} from 'node:url';import {createHash,randomBytes} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url)),modules=process.env.PHP_WASM_MODULE_ROOT||path.join(root,'node_modules');
const {PHP,PHPRequestHandler}=await import(pathToFileURL(path.join(modules,'@php-wasm/universal/index.js'))),{loadNodeRuntime,useHostFilesystem}=await import(pathToFileURL(path.join(modules,'@php-wasm/node/index.js')));
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'sichtwerk-visit-test-')),publicDir=path.join(fixture,'public'),privateDir=path.join(fixture,'sichtwerk-signieren-private');fs.mkdirSync(privateDir);fs.cpSync(path.join(root,'angebote'),publicDir,{recursive:true});
const php=new PHP(await loadNodeRuntime('8.3',{emscriptenOptions:{processId:process.pid}}));useHostFilesystem(php);const password=randomBytes(24).toString('hex'),hash=(await php.run({code:`<?php echo password_hash('${password}',PASSWORD_DEFAULT);`})).text.trim();
fs.writeFileSync(path.join(privateDir,'config.php'),`<?php return ['origin'=>'https://sign.test','password_hash'=>'${hash}','data_dir'=>'${privateDir}/data','completion_notification'=>['transport'=>static function($m){file_put_contents('${privateDir}/mock-mail.jsonl',json_encode($m)."\n",FILE_APPEND);return true;}]];`);
const handler=new PHPRequestHandler({php,documentRoot:publicDir,absoluteUrl:'https://sign.test',cookieStore:false});
const client=()=>({cookie:'',csrf:''}),admin=client(),guest=client(),second=client();let count=0;
async function call(c,action,status,body,token,headers={}){
 const method=body===undefined?'GET':'POST',h={Cookie:c.cookie,Origin:'https://sign.test','X-CSRF-Token':c.csrf,'X-Offer-Token':token||'','Content-Type':'application/json',...headers};
 const multipart=body?.pdf instanceof File;if(multipart)delete h['Content-Type'];
 const r=await handler.request({url:'/server/api.php?action='+action,method,headers:h,body:body===undefined?undefined:multipart?body:new TextEncoder().encode(JSON.stringify(body))});
 for(const [k,v] of Object.entries(r.headers))if(k.toLowerCase()==='set-cookie')for(const val of v)c.cookie=val.split(';')[0];assert.equal(r.httpStatusCode,status,action+': '+r.text.slice(0,200)+' '+r.errors);count++;return r;
}
const json=r=>JSON.parse(r.text),sha=b=>createHash('sha256').update(b).digest('hex');
const d=new Date(Date.now()+86400000*3).toISOString().slice(0,10);
const input={customer_name:'MUSTER Kunde',customer_id:'MUSTER',commission:'TEST-1',address:'Musterobjekt 1',customer_kind:'consumer',date:d,time:'15:30',travel_cents:1500,request_id:randomBytes(16).toString('hex')};
const confirm={version:2,name:'MUSTER Kunde',consent:true,withdrawal:true,early:true,early_ack:true,delivery:'whatsapp',copy_consent:true};
try{
 const lint=await php.run({code:`<?php token_get_all(file_get_contents('${root}/angebote/server/visit.php'),TOKEN_PARSE);echo 'OK';`});assert.equal(lint.text,'OK',lint.errors);
 admin.csrf=json(await call(admin,'status',200)).csrf;guest.csrf=json(await call(guest,'status',200)).csrf;
 await call(guest,'visit-create',401,input);await call(guest,'visit-list',401);
 admin.csrf=json(await call(admin,'login',200,{password})).csrf;
 await call(admin,'visit-create',400,{...input,travel_cents:null});await call(admin,'visit-create',400,{...input,date:'2020-01-01'});
 const r=json(await call(admin,'visit-create',201,input));assert.equal(r.fee_cents,3000);assert.equal(r.total_cents,4500);assert.equal(r.token.length,64);assert.equal(r.duration_minutes,90);
 const cal=json(await call(admin,'visit-calendar-settings',200,{}));const key=new URL(cal.url).searchParams.get('key');assert.equal(key.length,64);await call(guest,'visit-calendar-settings',401,{});await call(guest,'visit-calendar-feed&key='+ 'f'.repeat(64),404);let feed=(await call(guest,'visit-calendar-feed&key='+key,200)).text;assert.ok(feed.includes('STATUS:TENTATIVE'));assert.ok(feed.includes('Vorbehalt: MUSTER Kunde'));assert.ok(!feed.includes('Musterobjekt 1'));assert.ok(!feed.includes(r.token));const uid=feed.match(/UID:([^\r\n]+)/)[1];const stampMillis=s=>Date.parse(s.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,'$1-$2-$3T$4:$5:$6Z'));assert.equal(stampMillis(feed.match(/DTEND:([^\r\n]+)/)[1])-stampMillis(feed.match(/DTSTART:([^\r\n]+)/)[1]),90*60*1000);
 const repeated=json(await call(admin,'visit-create',201,input));assert.equal(repeated.id,r.id);
 const v=json(await call(guest,'visit-view',200,undefined,r.token));guest.csrf=v.csrf;assert.equal(v.total_cents,4500);assert.equal(v.early_required,true);assert.ok(!('token' in v));assert.ok(!('commission' in v));assert.ok(!('customer_id' in v));assert.equal(v.customer_name,input.customer_name);
 await call(guest,'visit-view',404,undefined,'f'.repeat(64));await call(guest,'visit-owner-download&id='+r.id+'&role=agb',401);
 for(const [role,f] of Object.entries(v.files)){const downloaded=await call(guest,'visit-document&role='+role,200,undefined,r.token);assert.equal(sha(downloaded.bytes),f.sha256);}
 await call(guest,'visit-confirm',400,{...confirm,consent:false},r.token);await call(guest,'visit-confirm',400,{...confirm,early:false},r.token);await call(guest,'visit-confirm',400,{...confirm,copy_consent:false},r.token);await call(guest,'visit-confirm',403,confirm,r.token,{'X-CSRF-Token':'wrong'});
 const complete=json(await call(guest,'visit-confirm',200,confirm,r.token));assert.equal(complete.state,'confirmed');assert.equal(complete.copy_state,'manual_required');feed=(await call(guest,'visit-calendar-feed&key='+key,200)).text;assert.ok(feed.includes('STATUS:CONFIRMED'));assert.ok(feed.includes('SEQUENCE:1'));assert.ok(feed.includes('UID:'+uid));const ownerMail=fs.readFileSync(path.join(privateDir,'mock-mail.jsonl'),'utf8').trim().split('\n').map(JSON.parse).at(-1);assert.equal(ownerMail.to,'sichtwerk.neubauer@gmx.de');assert.equal(ownerMail.attachments.length,3);
 const receipt=await call(guest,'visit-document&role=receipt',200,undefined,r.token);assert.ok(receipt.text.includes('30,00 EUR'));assert.ok(receipt.text.includes('45,00 EUR'));assert.ok(!receipt.text.includes('TEST-1'));assert.equal(sha(receipt.bytes),complete.files.receipt.sha256);
 await call(guest,'visit-confirm',200,{...confirm,name:'MUSTER Versuch'},r.token);assert.equal(sha((await call(guest,'visit-document&role=receipt',200,undefined,r.token)).bytes),sha(receipt.bytes));
 // Link the immutable accepted receipt to a separately released offer, never to another customer.
 const pdf=fs.readFileSync(path.join(root,'angebote/musterangebot.pdf')),demo=JSON.parse(fs.readFileSync(path.join(root,'angebote/demo.json')));
 const offerMeta={title:'Synthetisches Angebot',customer_id:input.customer_id,customer_name:input.customer_name,commission:input.commission,layout:demo.layout,pageCount:4,checkout:syntheticCheckout};
 const form=m=>({pdf:new File([pdf],'muster.pdf',{type:'application/pdf'}),metadata:metadataJSON(m)});
 await call(admin,'create',409,form({...offerMeta,customer_id:'FOREIGN',visit_id:r.id}));
 const offer=json(await call(admin,'create',201,form(offerMeta)));
 const access=json(await call(second,'access',200,undefined,offer.token));second.csrf=access.csrf;
 const linked=json(await call(second,'offer',200,undefined,offer.token));assert.ok(linked.visit_confirmation);assert.ok(!linked.visit_confirmation.id);
 const linkedReceipt=await call(second,'visit-offer-receipt',200,undefined,offer.token);assert.equal(sha(linkedReceipt.bytes),linked.visit_confirmation.sha256);assert.ok(!linkedReceipt.text.includes('TEST-1'));
 const separate=json(await call(admin,'create',201,form({...offerMeta,commission:'UNRELATED'})));const unrelatedAccess=json(await call(second,'access',200,undefined,separate.token));second.csrf=unrelatedAccess.csrf;await call(second,'visit-offer-receipt',404,undefined,separate.token);
 const chosen=json(await call(admin,'create',201,form({...offerMeta,commission:'AG-NEW',visit_id:r.id})));const chosenAccess=json(await call(second,'access',200,undefined,chosen.token));second.csrf=chosenAccess.csrf;assert.ok(json(await call(second,'offer',200,undefined,chosen.token)).visit_confirmation);
 await call(admin,'visit-revoke',409,{id:r.id});await call(admin,'visit-copy-delivered',200,{id:r.id,delivered:true});await call(admin,'visit-create',409,{...input,request_id:randomBytes(16).toString('hex')});
 const newer=json(await call(admin,'visit-create',201,{...input,commission:'TEST-2',request_id:randomBytes(16).toString('hex')}));
 const superseding=json(await call(admin,'visit-create',201,{...input,commission:'TEST-2',time:'16:00',request_id:randomBytes(16).toString('hex')}));
 await call(guest,'visit-view',410,undefined,newer.token);await call(guest,'visit-document&role=agb',410,undefined,newer.token);await call(guest,'visit-confirm',410,confirm,newer.token);
 await call(guest,'visit-decline',200,{},superseding.token);await call(guest,'visit-confirm',409,confirm,superseding.token);
 const em=json(await call(admin,'visit-create',201,{...input,commission:'TEST-3',request_id:randomBytes(16).toString('hex'),travel_cents:0}));
 const emView=json(await call(second,'visit-view',200,undefined,em.token));second.csrf=emView.csrf;assert.equal(emView.total_cents,3000);
 await call(second,'visit-confirm',400,{...confirm,delivery:'email',email:'test@example.invalid',email_confirm:'wrong@example.invalid'},em.token);
 const sent=json(await call(second,'visit-confirm',200,{...confirm,delivery:'email',email:'test@example.invalid',email_confirm:'test@example.invalid'},em.token));assert.equal(sent.copy_state,'submitted');const mail=fs.readFileSync(path.join(privateDir,'mock-mail.jsonl'),'utf8').trim().split('\n').map(JSON.parse).find(m=>m.to==='test@example.invalid');assert.equal(mail.to,'test@example.invalid');assert.equal(mail.attachments.length,3);assert.ok(mail.attachments.some(f=>f.name==='Terminbestaetigung.txt'));assert.equal(mail.from,'info@sichtwerk-neubauer.de');
 assert.equal(json(await call(admin,'visit-list',200)).visits.length,4);const changed=json(await call(admin,'visit-calendar-settings',200,{rotate:true}));assert.notEqual(changed.url,cal.url);await call(guest,'visit-calendar-feed&key='+key,404);await call(guest,'visit-offer-receipt',404,undefined,'f'.repeat(64));
 console.log('Vor-Ort-Termine: '+count+' API checks passed; immutable agreements, 30 EUR gross, document hashes, separate customer access, consent, mock email and manual delivery.');
}finally{php.exit();fs.rmSync(fixture,{recursive:true,force:true});}
