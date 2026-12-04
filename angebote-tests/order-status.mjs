import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { berlinCalendarDate, invoiceDueText, invoicePaymentReceived, orderStatusMessage, orderStatusURL } from '../angebote/order-status.mjs';
import { deliveryCalendarWeek, selectMontageEntries } from '../angebote/montage-planning.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const modules = process.env.PHP_WASM_MODULE_ROOT || path.join(root, 'node_modules');
const { PHP, PHPRequestHandler } = await import(pathToFileURL(path.join(modules, '@php-wasm/universal/index.js')));
const { loadNodeRuntime, useHostFilesystem } = await import(pathToFileURL(path.join(modules, '@php-wasm/node/index.js')));
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'sichtwerk-order-status-'));
const web = path.join(fixture, 'public');
const privateDir = path.join(fixture, 'sichtwerk-signieren-private');
const data = path.join(privateDir, 'data');
const origin = 'https://status.test';
const password = randomBytes(24).toString('hex');
const pdf = fs.readFileSync(path.join(root, 'angebote/musterangebot.pdf'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const recordPath = id => path.join(data, 'records', id);
let checks = 0;

function sampleRecord(label, { insurance = false, test = false, state = 'completed', provider = 'strato' } = {}) {
  const id = sha(label);
  const scope = sha('scope' + label);
  const record = {
    id, scope, state, created: 1, revision: 1, expires: null, archive_provider: provider, archive_mode: 'signed_pdf_only',
    title: 'Musterangebot ' + label, customer_id: label, customer_name: 'Muster ' + label,
    commission: label, filename: 'angebot.pdf', sha256: sha(pdf), attachments: [],
    completion: { sha256: sha(pdf) },
    archive: { state: state === 'completed' ? 'verified' : 'pending' },
    archive_test: test,
  };
  if (insurance) {
    record.insurance = { state: 'accepted', definition: { version: 1 }, receipt: { claim_number: 'MUSTER-SCHADEN-17' } };
  }
  fs.mkdirSync(recordPath(id), { recursive: true });
  fs.writeFileSync(path.join(recordPath(id), 'record.json'), JSON.stringify(record));
  fs.writeFileSync(path.join(recordPath(id), 'signed.pdf'), pdf);
  fs.mkdirSync(path.join(data, 'scopes'), { recursive: true });
  fs.writeFileSync(path.join(data, 'scopes', scope + '.json'), JSON.stringify({ active_id: id }));
  return record;
}

fs.cpSync(path.join(root, 'angebote'), web, { recursive: true });
fs.mkdirSync(privateDir, { recursive: true });
const php = new PHP(await loadNodeRuntime('8.3', { emscriptenOptions: { processId: process.pid } }));
useHostFilesystem(php);
const hash = await php.run({ code: '<?php echo password_hash(' + JSON.stringify(password) + ', PASSWORD_DEFAULT);' });
const config = path.join(privateDir, 'config.php');
fs.writeFileSync(config, `<?php return [
    'origin'=>'${origin}', 'password_hash'=>'${hash.text.trim()}', 'data_dir'=>'${data}',
    'completion_notification'=>['enabled'=>false],
];`);
const handler = new PHPRequestHandler({ php, documentRoot: web, absoluteUrl: origin, cookieStore: false });
const owner = { cookies: {}, csrf: '' };
const guest = { cookies: {}, csrf: '' };

async function expect(client, action, status, { body, method = body === undefined ? 'GET' : 'POST', token, csrf, legacySchedule = false } = {}) {
  const headers = {};
  if(!legacySchedule)headers['X-Order-Schedule-Version']='2';
  if (method === 'POST') {
    headers.Origin = origin;
    headers['X-CSRF-Token'] = csrf ?? client.csrf;
  }
  if (token) headers['X-Order-Status-Token'] = token;
  if (Object.keys(client.cookies).length) {
    headers.Cookie = Object.entries(client.cookies).map(([key, value]) => key + '=' + value).join('; ');
  }
  if (body && !(body.invoice instanceof File)) {
    headers['Content-Type'] = 'application/json';
    body = new TextEncoder().encode(JSON.stringify(body));
  }
  const response = await handler.request({ url: '/server/api.php?action=' + action, method, headers, body });
  for (const [name, values] of Object.entries(response.headers)) {
    if (name.toLowerCase() !== 'set-cookie') continue;
    for (const value of values) {
      const cookie = value.split(';')[0];
      const at = cookie.indexOf('=');
      client.cookies[cookie.slice(0, at)] = cookie.slice(at + 1);
    }
  }
  assert.equal(response.httpStatusCode, status, action + ': ' + response.text.slice(0, 280) + ' ' + response.errors);
  checks++;
  return response;
}

const json = response => JSON.parse(response.text);
const read = (id, code = 200) => expect(owner, 'order-status-owner', code, { body: { id } }).then(json);
const statusView = (token, code = 200) => expect(guest, 'order-status-view', code, { token }).then(json);
const download = (token, file, code = 200) => expect(guest, 'order-status-download&file=' + file, code, { token });
const pdfUpload = (id, audience, kind, bytes = pdf, filename = 'musterrechnung.pdf', dueDate = '') =>
  ({ body: { id, kind, audience, invoice: new File([bytes], filename, { type: 'application/pdf' }), ...(dueDate ? { due_date: dueDate } : {}) } });
const due = (id, file, date, previous) => ({ id, file_id: file, due_date: date, previous_due_date: previous });

try {
  assert.equal(berlinCalendarDate(new Date('2026-11-15T23:30:00Z')), '2026-11-16');
  assert.equal(invoiceDueText('2026-11-29', '2026-11-15'), 'Fällig in 14 Tagen');
  assert.equal(invoiceDueText('2026-11-29', '2026-11-28'), 'Fällig in 1 Tag');
  assert.equal(invoiceDueText('2026-11-29', '2026-11-29'), 'Heute fällig');
  assert.equal(invoiceDueText('2026-11-29', '2026-11-30'), 'Fälligkeitsdatum war vor 1 Tag');
  assert.equal(invoicePaymentReceived({kind:'advance'}, {advance_received:true}), true);
  assert.equal(invoicePaymentReceived({kind:'final'}, {advance_received:true}), false);
  assert.equal(invoicePaymentReceived({kind:'final',paid:true}), true);
  assert.equal(invoicePaymentReceived({kind:'final',paid:false}), false);
  assert.equal(deliveryCalendarWeek('2026-12-07'),'2026-W50');
  assert.equal(deliveryCalendarWeek('2027-01-01'),'2026-W53');
  assert.equal(deliveryCalendarWeek('2027-01-04'),'2027-W01');
  assert.equal(deliveryCalendarWeek('2026-02-30'),'');
  const planningRecord=(id,name,order_schedule,fields={})=>({id,customer_name:name,commission:'AG-'+id,state:'completed',order_status_active:true,order_schedule:{advance_received:true,...order_schedule},...fields});
  const planning=[
    planningRecord('1','Zeller',{delivery_week:'2026-W50'}),
    planningRecord('2','Baier',{delivery_week:'2026-W50',installation_date:'2026-12-15'}),
    planningRecord('3','Atim',{delivery_date:'2026-12-02'}),
    planningRecord('4','Klug',{delivery_week:'2026-W49',delivery_date:'2026-12-10'}),
    planningRecord('5','Geschlossen',{delivery_week:'2026-W49'},{order_status_closed:true}),
    planningRecord('6','Ohne Termin',{}),
    planningRecord('7','Test',{delivery_week:'2026-W49'},{archive_test:true}),
    planningRecord('8','Alt',{delivery_week:'2026-W49'},{order_status_active:false}),
    planningRecord('9','Offen',{delivery_week:'2026-W49'},{state:'active'}),
    planningRecord('10','Ohne Vorkasse',{delivery_week:'2026-W50',advance_received:false}),
    planningRecord('11','Entfernt',{delivery_week:'2026-W50'},{order_planning_mode:'exclude'})
  ];
  assert.deepEqual(selectMontageEntries(planning).map(e=>[e.record.id,e.week]),[['3','2026-W49'],['2','2026-W50'],['4','2026-W50'],['1','2026-W50']]);
  assert.deepEqual(selectMontageEntries(planning,{filter:'open'}).map(e=>e.record.id),['3','4','1']);
  assert.deepEqual(selectMontageEntries(planning,{filter:'planned'}).map(e=>e.record.id),['2']);
  assert.deepEqual(selectMontageEntries(planning,{query:'ag-4'}).map(e=>e.record.id),['4']);
  assert.deepEqual(selectMontageEntries(planning,{filter:'excluded'}).map(e=>e.record.id),['11','10']);
  assert.equal(selectMontageEntries([planningRecord('12','Versicherung',{delivery_week:'2026-W50',advance_received:false},{order_planning_mode:'include'})]).length,1);
  assert.equal(invoiceDueText('2026-03-30', berlinCalendarDate(new Date('2026-03-28T23:30:00Z'))), 'Fällig in 1 Tag');
  const lint = await php.run({ code: "<?php token_get_all(file_get_contents('" + web + "/server/order-status.php'), TOKEN_PARSE); echo 'OK';" });
  assert.equal(lint.text, 'OK', lint.errors);
  owner.csrf = json(await expect(owner, 'status', 200)).csrf;
  owner.csrf = json(await expect(owner, 'login', 200, { body: { password } })).csrf;
  guest.csrf = json(await expect(guest, 'status', 200)).csrf;
  const normal = sampleRecord('Normal', { state: 'archive_pending' });
  const insurance = sampleRecord('Versicherung', { insurance: true });
  const drive = sampleRecord('Alt', { provider: 'drive' });
  const internal = sampleRecord('Archivtest', { test: true });

  await expect(guest, 'order-status-owner', 401, { body: { id: normal.id } });
  await expect(owner, 'order-status-owner', 403, { body: { id: normal.id }, csrf: 'invalid' });
  await read(normal.id, 409);
  await read(drive.id, 409);
  await read(internal.id, 409);
  await statusView(normal.id + '.' + '1'.repeat(64), 410);

  const archive = await php.run({ code: `<?php
    require '${web}/server/store.php';
    $config = require '${config}'; $dataDir = '${data}';
    $r = recordById('${normal.id}');
    lockPortal('scope:'.$r['scope']); lockPortal('record:'.$r['id']);
    $r = runStratoArchive($r); echo $r['state'];
  ` });
  assert.equal(archive.text, 'completed', archive.errors);
  const autoPath = path.join(recordPath(normal.id), 'order-status/status.json');
  assert.ok(fs.existsSync(autoPath), 'Created automatically at confirmed archive');
  const archivePDF = path.join(recordPath(normal.id), 'archive/signed.pdf');
  assert.equal(sha(fs.readFileSync(archivePDF)), sha(pdf));

  let first = await read(normal.id);
  let second = await read(insurance.id);
  assert.ok(first.active);
  assert.ok(second.active);
  assert.ok(!second.tokens.insurer);
  const customer = first.tokens.customer;
  const insuranceCustomer = second.tokens.customer;
  assert.notEqual(customer, insuranceCustomer);
  assert.deepEqual((await statusView(customer)).files, []);
  assert.equal((await statusView(customer)).schedule.delivery_week, '');
  assert.equal((await read(normal.id)).tokens.customer, customer);
  assert.ok(orderStatusURL(customer, origin + '/angebote/?vorbereiten=1').includes('/angebote/status.html#'));

  const schedule = {
    advance_received: true, ordered_on: '2026-11-23', delivery_week: '2026-W49',
    delivery_date: '2026-12-01', delivery_time: '10:15', installation_date: '2026-12-14', installation_time: '08:30',
  };
  await expect(owner, 'order-status-save', 400, { body: { id: normal.id, revision: first.revision, schedule: { delivery_week: '2026-W00' } } });
  await expect(owner,'order-status-save',400,{body:{id:normal.id,revision:first.revision,schedule:{...schedule,delivery_time:'24:00'}}});
  await expect(owner,'order-status-save',400,{body:{id:normal.id,revision:first.revision,schedule:{...schedule,delivery_date:''}}});
  first = json(await expect(owner, 'order-status-save', 200, { body: { id: normal.id, revision: first.revision, schedule } }));
  assert.deepEqual((await statusView(customer)).schedule, schedule);
  assert.match(orderStatusMessage(first,'customer',origin+'/angebote/'),/Liefertermin – 01\.12\.2026 um 10:15 Uhr/);
  const legacyView=json(await expect(owner,'order-status-owner',200,{body:{id:normal.id},legacySchedule:true}));
  assert.equal(legacyView.schedule.delivery_time,undefined);
  const legacySchedule={...legacyView.schedule,installation_time:'09:00'};
  await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:legacyView.revision,schedule:legacySchedule},legacySchedule:true});
  assert.equal((await statusView(customer)).schedule.delivery_time,'10:15');
  first=await read(normal.id);
  await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:first.revision,schedule:{...legacySchedule,delivery_date:'2026-12-02'}},legacySchedule:true});
  assert.equal((await statusView(customer)).schedule.delivery_time,'');
  first=await read(normal.id);
  first=json(await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:first.revision,schedule}}));
  first=json(await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:first.revision,schedule:{...schedule,delivery_time:''}}}));
  assert.equal((await statusView(customer)).schedule.delivery_time,'');
  first=json(await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:first.revision,schedule}}));
  const planList=json(await expect(owner,'list',200)).records;
  const planningEntry=selectMontageEntries(planList).find(e=>e.record.id===normal.id);
  assert.equal(planningEntry.week,'2026-W49');
  assert.deepEqual(planningEntry.schedule,schedule);
  assert.equal(planningEntry.record.order_schedule_revision,first.revision);
  const rescheduled={...planningEntry.schedule,installation_date:'2026-12-15',installation_time:'09:45'};
  await expect(guest,'order-status-save',401,{body:{id:normal.id,revision:planningEntry.record.order_schedule_revision,schedule:rescheduled}});
  first=json(await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:planningEntry.record.order_schedule_revision,schedule:rescheduled}}));
  assert.deepEqual((await statusView(customer)).schedule,rescheduled);
  await expect(owner,'order-status-save',409,{body:{id:normal.id,revision:planningEntry.record.order_schedule_revision,schedule}});
  first=json(await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:first.revision,schedule}}));
  const noAdvance={...schedule,advance_received:false};
  const mode=(mode,revision=first.revision)=>({id:normal.id,revision,mode});
  const listed=async filter=>selectMontageEntries(json(await expect(owner,'list',200)).records,{filter}).some(e=>e.record.id===normal.id);
  first=json(await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:first.revision,schedule:noAdvance}}));
  assert.equal(await listed('all'),false);assert.equal(await listed('excluded'),true);
  await expect(guest,'order-status-planning',401,{body:mode('include')});
  await expect(owner,'order-status-planning',400,{body:mode('unknown')});
  await expect(owner,'order-status-planning',409,{body:mode('include',first.revision-1)});
  first=json(await expect(owner,'order-status-planning',200,{body:mode('include')}));
  assert.equal(first.planning_mode,'include');assert.equal(await listed('all'),true);
  assert.deepEqual((await statusView(customer)).schedule,noAdvance);
  assert.equal((await statusView(customer)).planning_mode,undefined);
  first=json(await expect(owner,'order-status-planning',200,{body:mode('exclude')}));
  assert.equal(await listed('all'),false);assert.equal(await listed('excluded'),true);
  first=json(await expect(owner,'order-status-save',200,{body:{id:normal.id,revision:first.revision,schedule}}));
  assert.equal(first.planning_mode,'exclude');assert.equal(await listed('all'),false);
  assert.deepEqual((await statusView(customer)).schedule,schedule);
  first=json(await expect(owner,'order-status-planning',200,{body:mode('auto')}));
  assert.equal(await listed('all'),true);
  await expect(owner, 'order-status-save', 409, { body: { id: normal.id, revision: first.revision - 1, schedule: {} } });
  await expect(owner, 'order-status-invoice', 400, pdfUpload(normal.id, 'insurer', 'final'));
  await expect(owner, 'order-status-invoice', 400, pdfUpload(normal.id, 'customer', 'final', Buffer.from('<html/>'), 'keine-rechnung.pdf'));

  await expect(owner, 'order-status-invoice', 400, pdfUpload(normal.id, 'customer', 'advance', pdf, 'musterrechnung.pdf', '2026-11-31'));
  first = json(await expect(owner, 'order-status-invoice', 201, pdfUpload(normal.id, 'customer', 'advance', pdf, 'musterrechnung.pdf', '2026-11-29')));
  const advance = first.files[0].id;
  assert.equal(first.tokens.customer, customer);
  assert.match(orderStatusMessage(first, 'customer', origin + '/angebote/'), /Vorauszahlungsrechnung.*Download/);
  assert.match(orderStatusMessage(first, 'customer', origin + '/angebote/'), /14\.12\.2026 um 08:30 Uhr/);
  assert.equal((await statusView(customer)).files[0].kind, 'advance');
  assert.equal((await statusView(customer)).files[0].due_date, '2026-11-29');
  assert.equal((await statusView(customer)).files[0].paid, true);
  assert.equal(sha((await download(customer, advance)).bytes), sha(pdf));
  await download(insuranceCustomer, advance, 404);
  const duplicate = json(await expect(owner, 'order-status-invoice', 201, pdfUpload(normal.id, 'customer', 'advance')));
  assert.equal(duplicate.files.length, 1);
  assert.equal(duplicate.files[0].due_date, '2026-11-29');

  const xml = '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>TEST-1</ID></Invoice>';
  const xmlResponse = json(await expect(owner, 'order-status-invoice', 201, {
    body: { id: normal.id, audience: 'customer', kind: 'final', invoice: new File([xml], 'muster.xml', { type: 'application/xml' }) },
  }));
  const xmlFile = xmlResponse.files.find(file => file.name === 'muster.xml');
  assert.equal(xmlFile.due_date, '');
  await expect(guest, 'order-status-invoice-due', 401, { body: due(normal.id, xmlFile.id, '2026-12-15', '') });
  await expect(owner, 'order-status-invoice-due', 404, { body: due(insurance.id, xmlFile.id, '2026-12-15', '') });
  await expect(owner, 'order-status-invoice-due', 200, { body: due(normal.id, xmlFile.id, '2026-12-15', '') });
  await expect(owner, 'order-status-invoice-due', 409, { body: due(normal.id, xmlFile.id, '2026-12-16', '') });
  assert.equal((await statusView(customer)).files.find(file => file.id === xmlFile.id).due_date, '2026-12-15');
  const payment = {...due(normal.id, xmlFile.id, '2026-12-15', '2026-12-15'), paid:true, previous_paid:false};
  await expect(guest, 'order-status-invoice-due', 401, { body: payment });
  await expect(owner, 'order-status-invoice-due', 400, { body:{...payment,paid:'true'} });
  await expect(owner, 'order-status-invoice-due', 200, { body: payment });
  assert.equal((await statusView(customer)).files.find(file => file.id === xmlFile.id).paid,true);
  const overviewResult=await expect(owner,'list',200);
  assert.ok(overviewResult.text.startsWith('{'),overviewResult.text.slice(0,1000));
  const overview=json(overviewResult).records.find(record=>record.id===normal.id);
  assert.equal(overview.ordered_on,'2026-11-23');
  assert.equal(overview.invoice_deadlines.find(file=>file.id===xmlFile.id).paid,true);
  assert.equal(overview.invoice_deadlines.find(file=>file.id===advance).paid,true);
  await expect(owner, 'order-status-invoice-due', 409, { body:{...payment,paid:false} });
  await expect(owner, 'order-status-invoice-due', 200, { body:{...payment,paid:false,previous_paid:true} });
  await expect(owner, 'order-status-invoice-due', 200, { body: due(normal.id, xmlFile.id, '', '2026-12-15') });
  assert.equal((await statusView(customer)).files.find(file => file.id === xmlFile.id).due_date, '');
  assert.equal((await download(customer, xmlFile.id)).text, xml);
  const internalPayment={id:normal.id,kind:'invoice',audience:'customer',name:'RE-MUSTER-17',due_date:'2026-11-25'};
  await expect(guest,'order-status-payment-add',401,{body:internalPayment});
  await expect(owner,'order-status-payment-add',400,{body:{...internalPayment,due_date:''}});
  const manuallyAdded=json(await expect(owner,'order-status-payment-add',200,{body:internalPayment}));
  const manualInvoice=manuallyAdded.invoice_deadlines.find(file=>file.internal_only);
  assert.equal(manualInvoice.due_date,'2026-11-25');
  assert.equal(manualInvoice.reminded_on,'');
  assert.equal(manuallyAdded.files.length,2);
  assert.equal((await statusView(customer)).files.length,2);
  const duplicateManual=json(await expect(owner,'order-status-payment-add',200,{body:internalPayment}));
  assert.equal(duplicateManual.invoice_deadlines.length,3);
  const reminder={...due(normal.id,manualInvoice.id,'2026-11-25','2026-11-25'),reminded_on:'2026-12-03',reminder_due_date:'2026-12-10',previous_reminded_on:'',previous_reminder_due_date:''};
  await expect(guest,'order-status-invoice-due',401,{body:reminder});
  await expect(owner,'order-status-invoice-due',400,{body:{...reminder,reminder_due_date:''}});
  await expect(owner,'order-status-invoice-due',400,{body:{...reminder,reminder_due_date:'2026-12-02'}});
  const updated=json(await expect(owner,'order-status-invoice-due',200,{body:reminder}));
  assert.equal(updated.invoice_deadlines.find(file=>file.id===manualInvoice.id).reminder_due_date,'2026-12-10');
  const currentOverview=json(await expect(owner,'list',200)).records.find(record=>record.id===normal.id);
  assert.equal(currentOverview.invoice_deadlines.find(file=>file.id===manualInvoice.id).reminded_on,'2026-12-03');
  assert.equal(currentOverview.invoice_deadlines.find(file=>file.id===manualInvoice.id).due_date,'2026-11-25');
  await expect(owner,'order-status-invoice-due',409,{body:{...reminder,reminder_due_date:'2026-12-11'}});
  const realReminder={...due(normal.id,xmlFile.id,'',''),reminded_on:'2026-12-03',reminder_due_date:'2026-12-10',previous_reminded_on:'',previous_reminder_due_date:''};
  const realUpdated=json(await expect(owner,'order-status-invoice-due',200,{body:realReminder}));
  assert.equal(realUpdated.invoice_deadlines.find(file=>file.id===xmlFile.id).reminded_on,'2026-12-03');
  assert.equal((await statusView(customer)).files.find(file=>file.id===xmlFile.id).reminded_on,undefined);
  const paidManual=json(await expect(owner,'order-status-invoice-due',200,{body:{...due(normal.id,manualInvoice.id,'2026-11-25','2026-11-25'),paid:true,previous_paid:false}}));
  assert.equal(paidManual.invoice_deadlines.find(file=>file.id===manualInvoice.id).paid,true);
  await expect(owner,'order-status-payment-remove',400,{body:{id:normal.id,file_id:manualInvoice.id}});
  await expect(owner,'order-status-payment-remove',404,{body:{id:normal.id,file_id:xmlFile.id,confirmed:true}});
  await expect(owner,'order-status-payment-remove',200,{body:{id:normal.id,file_id:manualInvoice.id,confirmed:true}});
  assert.equal((await read(normal.id)).invoice_deadlines.some(file=>file.internal_only),false);
  await expect(owner, 'order-status-invoice', 400, {
    body: { id: normal.id, audience: 'customer', kind: 'final', invoice: new File(['<!DOCTYPE Invoice><Invoice/>'], 'falsch.xml') },
  });

  await expect(owner, 'order-status-invoice', 400, pdfUpload(insurance.id, 'insurer', 'advance'));
  second = json(await expect(owner, 'order-status-save', 200, { body: { id: insurance.id, revision: second.revision, schedule } }));
  assert.equal((await statusView(insuranceCustomer)).schedule.advance_received, false);
  assert.equal(selectMontageEntries(json(await expect(owner,'list',200)).records).some(e=>e.record.id===insurance.id),false);
  second=json(await expect(owner,'order-status-planning',200,{body:{id:insurance.id,revision:second.revision,mode:'include'}}));
  assert.equal(selectMontageEntries(json(await expect(owner,'list',200)).records).some(e=>e.record.id===insurance.id),true);
  assert.equal((await statusView(insuranceCustomer)).schedule.advance_received,false);
  assert.equal((await statusView(insuranceCustomer)).planning_mode,undefined);
  second = json(await expect(owner, 'order-status-invoice', 201, pdfUpload(insurance.id, 'insurer', 'final', pdf, 'musterrechnung.pdf', '2026-12-20')));
  const insurer = second.tokens.insurer;
  const insuranceFile = second.files.find(file => file.audience === 'insurer').id;
  assert.notEqual(insurer, insuranceCustomer);
  second = json(await expect(owner, 'order-status-invoice', 201, pdfUpload(insurance.id, 'customer', 'invoice')));
  const customerFile = second.files.find(file => file.audience === 'customer').id;
  assert.match(orderStatusMessage(second, 'insurer', origin + '/angebote/'), /MUSTER-SCHADEN-17/);
  assert.ok(!orderStatusMessage(second, 'insurer', origin + '/angebote/').includes(insuranceCustomer));
  assert.deepEqual(Object.keys(await statusView(insurer)).sort(), ['audience','claim_number','files']);
  assert.equal((await statusView(insurer)).files[0].id, insuranceFile);
  assert.equal((await statusView(insurer)).files[0].due_date, '2026-12-20');
  assert.equal((await statusView(insuranceCustomer)).files.some(file => file.due_date === '2026-12-20'), false);
  assert.equal((await statusView(insuranceCustomer)).files[0].id, customerFile);
  await download(insurer, 'signed-offer', 404);
  await expect(guest, 'order-status-email', 410, {token:insurer, body:{}});
  await download(insurer, customerFile, 404);
  await download(insuranceCustomer, insuranceFile, 404);

  await expect(owner, 'order-status-close', 400, { body: { id: normal.id } });
  const closed = json(await expect(owner, 'order-status-close', 200, { body: { id: normal.id, confirmed: true } }));
  assert.ok(closed.closed && !closed.cleanup_pending);
  assert.deepEqual(closed.tokens, []);
  assert.ok(!fs.existsSync(path.join(recordPath(normal.id), 'order-status/files')));
  assert.equal(sha(fs.readFileSync(archivePDF)), sha(pdf));
  await statusView(customer, 410);
  await download(customer, advance, 410);
  await expect(owner, 'order-status-close', 200, { body: { id: normal.id, confirmed: true } });
  await expect(owner, 'order-status-invoice', 410, pdfUpload(normal.id, 'customer', 'final'));

  await expect(owner, 'record-trash', 200, { body: { id: insurance.id, confirmed: true } });
  await statusView(insuranceCustomer, 410);
  await statusView(insurer, 410);
  await expect(owner, 'record-restore', 200, { body: { id: insurance.id, confirmed: true } });
  await statusView(insurer, 410);
  assert.equal((await read(insurance.id)).active, false);
  await expect(owner, 'order-status-close', 200, { body: { id: insurance.id, confirmed: true } });
  assert.ok(!fs.existsSync(path.join(recordPath(insurance.id), 'order-status/files')));

  // Retention is an explicit per-record approval, not a blanket delete of old records.
  const cleanup = () => expect(owner,'record-cleanup',200,{body:{}}).then(json);
  const plan = (r,enabled=true) => expect(owner,'record-retention',200,{body:{id:r.id,confirmed:true,enabled,retention_checked:enabled}}).then(json);
  const diskRecord = r => JSON.parse(fs.readFileSync(path.join(recordPath(r.id),'record.json')));
  const writeRecord = (r,value) => fs.writeFileSync(path.join(recordPath(r.id),'record.json'),JSON.stringify(value));
  const makeDue = (r,days) => {const value=diskRecord(r);value.deletion.approved_at=Math.floor(Date.now()/1000)-days*86400-60;value.deletion.due_at=value.deletion.approved_at+days*86400;writeRecord(r,value);};
  const waitingTrash=sampleRecord('Papierkorb ohne Freigabe',{state:'active'});
  const scheduledTrash=sampleRecord('Papierkorb freigegeben',{state:'active'});
  const restoredTrash=sampleRecord('Wiederhergestellt',{state:'active'});
  const futureTrash=sampleRecord('Papierkorb noch nicht faellig',{state:'active'});
  const closedLater=sampleRecord('Geschlossen vollstaendig bezahlt');
  const unpaid=sampleRecord('Nicht bezahlt');
  await expect(guest,'record-cleanup',401,{body:{}});
  await expect(owner,'record-cleanup',403,{body:{},csrf:'invalid'});
  await expect(owner,'record-retention',409,{body:{id:waitingTrash.id,confirmed:true,enabled:true,retention_checked:true}});
  await expect(owner,'record-trash',200,{body:{id:waitingTrash.id,confirmed:true}});
  let old=diskRecord(waitingTrash);old.trash.at='2025-01-01T00:00:00Z';writeRecord(waitingTrash,old);
  await expect(owner,'record-retention',400,{body:{id:waitingTrash.id,confirmed:true,enabled:true}});
  const firstPlan=json(await expect(owner,'record-trash',200,{body:{id:scheduledTrash.id,confirmed:true,retention_checked:true}})).deletion;
  assert.equal(firstPlan.due_at-firstPlan.approved_at,30*86400);
  await expect(owner,'record-trash',200,{body:{id:restoredTrash.id,confirmed:true,retention_checked:true}});
  makeDue(restoredTrash,30);await expect(owner,'record-restore',200,{body:{id:restoredTrash.id,confirmed:true}});
  assert.equal(diskRecord(restoredTrash).deletion,undefined);
  await expect(owner,'record-trash',200,{body:{id:futureTrash.id,confirmed:true,retention_checked:true}});
  assert.equal((await plan(futureTrash,false)).deletion,null);
  assert.equal((await plan(futureTrash)).deletion.kind,'trash');
  const unpaidFile=json(await expect(owner,'order-status-invoice',201,pdfUpload(unpaid.id,'customer','final'))).files[0];
  await expect(owner,'order-status-close',409,{body:{id:unpaid.id,confirmed:true,retention_checked:true}});
  assert.equal((await read(unpaid.id)).closed,false);
  await expect(owner,'order-status-invoice-due',200,{body:{id:unpaid.id,file_id:unpaidFile.id,due_date:'',previous_due_date:'',paid:true,previous_paid:false}});
  const paidClose=json(await expect(owner,'order-status-close',200,{body:{id:unpaid.id,confirmed:true,retention_checked:true}}));
  assert.equal(paidClose.deletion.due_at-paidClose.deletion.approved_at,120*86400);
  const legacyClose=json(await expect(owner,'order-status-close',200,{body:{id:closedLater.id,confirmed:true}}));
  assert.equal(legacyClose.deletion,null);
  const latePlan=(await plan(closedLater)).deletion;assert.equal(latePlan.due_at-latePlan.approved_at,120*86400);
  makeDue(scheduledTrash,30);makeDue(closedLater,120);
  const trashSummary=json(await expect(owner,'list&trash=1',200)).records.find(r=>r.id===scheduledTrash.id);assert.equal(trashSummary.deletion.kind,'trash');
  const result=await cleanup();assert.deepEqual(result,{deleted:2,failed:0});
  for(const r of [scheduledTrash,closedLater])assert.equal(fs.existsSync(recordPath(r.id)),false);
  for(const r of [waitingTrash,restoredTrash,futureTrash,unpaid])assert.equal(fs.existsSync(recordPath(r.id)),true);
  assert.deepEqual(await cleanup(),{deleted:0,failed:0});
  await expect(owner,'record-purge',200,{body:{id:unpaid.id,confirmed:true,retention_checked:true}});
  assert.equal(fs.existsSync(recordPath(unpaid.id)),false);

  const replaced = sampleRecord('Ersetzt');
  const replacedToken = (await read(replaced.id)).tokens.customer;
  fs.writeFileSync(path.join(data, 'scopes', replaced.scope + '.json'), JSON.stringify({ active_id: normal.id }));
  await statusView(replacedToken, 410);
  assert.equal((await read(replaced.id)).active, false);

  console.log(JSON.stringify({ checks, result: 'passed', coverage: 'automatic links, stable updates, role-specific invoices, PDF/XML, due dates and calendar countdown, closure, archive preservation' }));
} finally {
  await php.exit();
  fs.rmSync(fixture, { recursive: true, force: true });
}
