import {mountMontageFromCustomerStatus} from './montage-antwort-20261211.mjs';
const LINK_TOKEN = /^[a-f0-9]{64}\.[a-f0-9]{64}$/;
export const INVOICE_LABELS = {
  advance: 'Vorauszahlungsrechnung',
  interim: 'Zwischenrechnung',
  invoice: 'Rechnung',
  final: 'Schlussrechnung',
};
const DATE_FIELDS = {
  ordered_on: 'Bestelldatum',
  delivery_date: 'Liefertermin',
  installation_date: 'Montagetermin',
};

// The private planning choice never changes the customer's schedule or payment state.
export function montagePlanningIncluded(schedule, mode='auto') {
  return mode !== 'exclude' && (mode === 'include' || schedule?.advance_received === true);
}
const STATUS_REFRESH_INTERVAL = 15000;
const CALENDAR_DAY_MS = 24 * 60 * 60 * 1000;
const BERLIN_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
});
const INVOICE_MONTH = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'short' });

function formatDate(value) {
  return value.split('-').reverse().join('.');
}

export function berlinCalendarDate(now = new Date()) {
  const parts = Object.fromEntries(BERLIN_DATE.formatToParts(now).map(({type,value}) => [type,value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

export function invoiceDueText(dueDate, today = berlinCalendarDate()) {
  const days = (Date.parse(dueDate + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / CALENDAR_DAY_MS;
  if (days === 0) return 'Heute fällig';
  if (days === 1) return 'Fällig in 1 Tag';
  if (days > 1) return 'Fällig in ' + days + ' Tagen';
  if (days === -1) return 'Fälligkeitsdatum war vor 1 Tag';
  return 'Fälligkeitsdatum war vor ' + Math.abs(days) + ' Tagen';
}

export function invoicePaymentReceived(file, schedule) {
  return file.paid === true || (file.kind === 'advance' && schedule?.advance_received === true);
}

export function enteredDate(input, label) {
  const value = input.trim();
  if (!value) return '';
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value) || /^(\d{2})(\d{2})(\d{4})$/.exec(value);
  const iso = german ? german[3] + '-' + german[2].padStart(2, '0') + '-' + german[1].padStart(2, '0') : value;
  const date = new Date(iso + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith('0000-') || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) {
    throw Error('Bitte für „' + label + '“ ein gültiges Datum auswählen oder im Format TT.MM.JJJJ eingeben.');
  }
  return iso;
}

function enteredWeek(input) {
  const value = input.trim();
  if (!value) return '';
  const german = /^(?:KW\s*)?(\d{1,2})(?:\s*\/\s*)?([1-9]\d{3})$/i.exec(value);
  const iso = german ? german[2] + '-W' + german[1].padStart(2, '0') : value;
  if (!/^[1-9]\d{3}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(iso)) {
    throw Error('Bitte die Lieferwoche mit Jahr eingeben, zum Beispiel 50/2026 oder 502026.');
  }
  return iso;
}

export function enteredTime(input, date, timeLabel='Montageuhrzeit', dateLabel='Montagetermin') {
  const value = input.trim();
  if (!value) return '';
  const parts = /^(\d{1,2}):?(\d{2})$/.exec(value);
  const time = parts ? parts[1].padStart(2, '0') + ':' + parts[2] : '';
  if (!date) throw Error('Bitte zur '+timeLabel+' auch den '+dateLabel+' eintragen.');
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('Bitte die '+timeLabel+' im Format HH:MM eingeben.');
  return time;
}

function scheduleEntries(schedule) {
  const entries = [];
  if (schedule.ordered_on) entries.push(['Beim Hersteller bestellt am', formatDate(schedule.ordered_on)]);
  if (schedule.delivery_week) {
    const [year, week] = schedule.delivery_week.split('-W');
    entries.push(['Voraussichtliche Lieferwoche', 'KW ' + week + '/' + year]);
  }
  if (schedule.delivery_date) entries.push(['Liefertermin', formatDate(schedule.delivery_date)+(schedule.delivery_time?' um '+schedule.delivery_time+' Uhr':'')]);
  if (schedule.installation_date) {
    const time = schedule.installation_time ? ' um ' + schedule.installation_time + ' Uhr' : '';
    entries.push(['Montagetermin', formatDate(schedule.installation_date) + time]);
  }
  return entries;
}

export function orderStatusURL(token, href) {
  if (!LINK_TOKEN.test(token ?? '')) throw Error('Der persönliche Statuslink ist nicht verfügbar.');
  const url = new URL('status.html', href);
  url.hash = token;
  return url.href;
}

export function orderStatusMessage(status, audience, href) {
  const link = orderStatusURL(status.tokens[audience], href);
  if (audience === 'insurer') {
    const claim = status.claim_number ? ' zum Schadenfall ' + status.claim_number : ' zum vereinbarten Schadenfall';
    return [
      'Guten Tag,',
      'die Rechnung' + claim + ' steht zur vereinbarten Direktabrechnung bereit. Sie können sie hier herunterladen.',
      link,
      'Mit freundlichen Grüßen\nSwen Neubauer\nSichtwerk – Neubauer',
    ].join('\n\n');
  }

  const notice = status.insurance
    ? 'Über diesen persönlichen Link sehen Sie Ihr unterschriebenes Angebot und die Liefer- und Montagetermine, sobald diese feststehen.'
    : 'Über diesen persönlichen Link sehen Sie Ihre Termine und Rechnungen. Dort können Sie Ihr unterschriebenes Angebot herunterladen oder per E-Mail anfordern.';
  const ownInvoice = status.files.find(file => file.audience === 'customer');
  const details = scheduleEntries(status.schedule).map(([label, value]) => label + ' – ' + value);
  if (status.schedule.advance_received) details.unshift('Vorauszahlung eingegangen');
  if (ownInvoice) details.push('Ihre ' + INVOICE_LABELS[ownInvoice.kind] + ' steht zum Download bereit.');
  return [
    'Guten Tag ' + status.customer_name + ',',
    notice,
    link,
    ...(details.length ? [details.join('\n')] : []),
    'Bei Neuigkeiten melde ich mich per Nachricht.',
    'Viele Grüße\nSwen Neubauer',
  ].join('\n\n');
}

function appendText(parent, name, text, className = '') {
  const el = parent.ownerDocument.createElement(name);
  if (className) el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
}

export function mountOrderStatusEditor(card, record, api, onUpdate = () => {}) {
  const template = card.ownerDocument.getElementById('order-status-editor');
  if (!template || !record.order_status_available) return;
  const editor = template.content.firstElementChild.cloneNode(true);
  const $ = key => editor.querySelector('[data-order="' + key + '"]');
  const fields = $('schedule');
  const upload = $('upload');
  const internalPayment = $('internal-payment');
  const saveFeedback = $('save-feedback') || $('feedback');
  const invoiceFeedback = $('invoice-feedback') || $('feedback');
  const fileFeedback = $('file-feedback') || $('feedback');
  let view;
  let scheduleRevision;
  let scheduleEdited = false;
  let busy = false;

  function render(data, keepDraft) {
    const scheduleUnchanged = JSON.stringify(view?.schedule) === JSON.stringify(data.schedule);
    view = data;
    onUpdate(data);
    $('active').hidden = !view.active;
    $('closed').hidden = !view.closed;
    $('inactive').hidden = view.closed || view.active;
    $('insurance-actions').hidden = !view.tokens.insurer;
    $('audience').hidden = !view.insurance;
    $('advance').hidden = view.insurance;
    upload.elements.kind.querySelector('[value="advance"]').hidden = view.insurance;
    if (!view.insurance) upload.elements.audience.value = 'customer';
    $('internal-audience').hidden = !view.insurance;
    internalPayment.elements.kind.querySelector('[value="advance"]').hidden = view.insurance;
    if (!view.insurance) internalPayment.elements.audience.value = 'customer';

    if (!keepDraft) {
      for (const [key, value] of Object.entries(view.schedule)) {
        const field = fields.elements.namedItem(key);
        if(!field) continue;
        if (key === 'advance_received') field.checked = value;
        else if (value && key in DATE_FIELDS && field.type !== 'date') field.value = formatDate(value);
        else if (value && key === 'delivery_week' && field.type !== 'week') {
          const [year, week] = value.split('-W');
          field.value = week + '/' + year;
        } else field.value = value;
      }
      scheduleEdited = false;
    }
    if (!keepDraft || scheduleUnchanged) scheduleRevision = view.revision;
    const planningMode=view.planning_mode||'auto';
    const deliveryKnown=Boolean(view.schedule.delivery_week||view.schedule.delivery_date);
    const included=deliveryKnown&&montagePlanningIncluded(view.schedule,planningMode);
    $('planning-state').textContent=!deliveryKnown?'Noch keine Lieferwoche oder Liefertermin gespeichert.':included?planningMode==='include'?'Manuell in Montageplanung übernommen.':'Automatisch in Montageplanung übernommen.':planningMode==='exclude'?'Manuell aus der Montageplanung entfernt.':view.insurance?'Versicherungsfall · manuelle Übernahme möglich.':'Vorauszahlung nicht eingegangen · manuelle Übernahme möglich.';
    $('planning-toggle').textContent=included?'Aus Montageplanung entfernen':'Manuell in Montageplanung übernehmen';
    $('planning-toggle').disabled=!deliveryKnown;
    $('planning-auto').hidden=planningMode==='auto';
    $('files').replaceChildren();
    const deadlines = view.invoice_deadlines || view.files;
    for (const file of deadlines) {
      const audience = file.audience === 'insurer' ? 'Versicherung' : 'Kunde';
      const label = INVOICE_LABELS[file.kind] + ' · ' + file.name + ' · ' + audience + (file.internal_only ? ' · Nur intern' : '');
      const received = invoicePaymentReceived(file, view.schedule);
      const dueText = file.due_date ? ' · Fällig am ' + formatDate(file.due_date) : ' · Fälligkeit noch nicht erfasst';
      const reminderText = file.reminded_on && file.reminder_due_date ? ' · Gemahnt am ' + formatDate(file.reminded_on) + ' · Neue Frist bis ' + formatDate(file.reminder_due_date) : '';
      const item = appendText($('files'), 'li', label + (received ? ' · Zahlung eingegangen' : dueText + reminderText));
      if (!view.active) continue;
      const details = appendText(item, 'details', '', 'invoice-due-edit');
      appendText(details, 'summary', file.kind === 'advance' ? 'Fälligkeit und Mahnung bearbeiten' : 'Fälligkeit, Zahlung und Mahnung bearbeiten');
      const form = appendText(details, 'form', '');
      const dueLabel = appendText(form, 'label', 'Fällig am');
      const input = appendText(dueLabel, 'input', '');
      input.type = 'date';
      input.autocomplete = 'off';
      const savedDueDate = file.due_date || '';
      input.value = savedDueDate && input.type !== 'date' ? formatDate(savedDueDate) : savedDueDate;
      let paid;
      if (file.kind !== 'advance') {
        const label = appendText(form, 'label', '', 'check');
        paid = appendText(label, 'input', '');
        paid.type = 'checkbox';
        paid.checked = file.paid === true;
        appendText(label, 'span', 'Zahlung eingegangen');
      }
      const reminderLabel = appendText(form, 'label', '', 'check');
      const reminded = appendText(reminderLabel, 'input', '');
      reminded.type = 'checkbox';
      reminded.checked = Boolean(file.reminded_on && file.reminder_due_date);
      appendText(reminderLabel, 'span', 'Mahnung versendet');
      const reminderFields = appendText(form, 'div', '', 'order-status-grid');
      const remindedInput = appendText(appendText(reminderFields, 'label', 'Gemahnt am'), 'input', '');
      const extendedInput = appendText(appendText(reminderFields, 'label', 'Neue Zahlungsfrist bis'), 'input', '');
      for (const [field, value] of [[remindedInput,file.reminded_on],[extendedInput,file.reminder_due_date]]) {
        field.type = 'date';
        field.value = value ? (field.type === 'date' ? value : formatDate(value)) : '';
      }
      function syncReminder() {
        reminderFields.hidden = !reminded.checked;
        remindedInput.required = reminded.checked;
        extendedInput.required = reminded.checked;
      }
      reminded.onchange = () => {
        if (reminded.checked && !remindedInput.value) remindedInput.value = berlinCalendarDate();
        syncReminder();
      };
      syncReminder();
      const save = appendText(form, 'button', 'Speichern', 'secondary');
      save.type = 'submit';
      form.onsubmit = event => {
        event.preventDefault();
        let dueDate, remindedOn, extended;
        try {
          dueDate = enteredDate(input.value, 'Fällig am');
          remindedOn = reminded.checked ? enteredDate(remindedInput.value, 'Gemahnt am') : '';
          extended = reminded.checked ? enteredDate(extendedInput.value, 'Neue Zahlungsfrist bis') : '';
          if (reminded.checked && (!remindedOn || !extended || extended < remindedOn)) throw Error('Bitte Mahndatum und neue Zahlungsfrist prüfen.');
        } catch (error) {
          fileFeedback.textContent = error.message;
          return;
        }
        run('order-status-invoice-due', {
          id: record.id, file_id: file.id, due_date: dueDate, previous_due_date: savedDueDate,
          ...(paid ? {paid: paid.checked, previous_paid: file.paid === true} : {}),
          reminded_on: remindedOn, reminder_due_date: extended,
          previous_reminded_on: file.reminded_on || '', previous_reminder_due_date: file.reminder_due_date || '',
        }, 'Zahlungsstatus gespeichert.', fileFeedback);
      };
      if (file.internal_only) {
        const remove = appendText(details, 'button', 'Internen Eintrag entfernen', 'secondary');
        remove.type = 'button';
        remove.onclick = () => {
          if (busy || !globalThis.confirm('Diesen internen Rechnungseintrag entfernen?')) return;
          run('order-status-payment-remove', {id:record.id,file_id:file.id,confirmed:true}, 'Interner Eintrag entfernt.', fileFeedback);
        };
      }
    }
    $('invoice-heading').hidden = !deadlines.length;
    $('close').hidden = view.closed && !view.cleanup_pending;
    $('close').textContent = view.cleanup_pending ? 'Rechnungskopien erneut entfernen' : 'Auftrag abschließen';
    $('fallback').hidden = true;
  }

  async function run(action, body, message = '', feedback = $('feedback')) {
    if (busy) return;
    busy = true;
    feedback.textContent = 'Wird geladen …';
    const controls = editor.querySelectorAll('button[type="submit"], [data-order="close"], input, select');
    controls.forEach(control => { control.disabled = true; });
    try {
      const result = await api(action, { method: 'POST', body });
      const invoiceChanged = ['order-status-invoice','order-status-invoice-due','order-status-payment-add','order-status-payment-remove'].includes(action);
      render(result, invoiceChanged && scheduleEdited);
      $('panel').hidden = false;
      if (action === 'order-status-owner') saveFeedback.textContent = '';
      feedback.textContent = result.cleanup_pending
        ? 'Die Links sind gesperrt. Die Rechnungskopien konnten noch nicht vollständig entfernt werden.'
        : message;
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      controls.forEach(control => { control.disabled = false; });
      busy = false;
    }
  }

  async function copyText(audience, withMessage) {
    if (!view?.tokens[audience] || busy) return;
    if (audience === 'customer' && withMessage && scheduleEdited) {
      saveFeedback.textContent = 'Bitte zuerst die Terminänderungen speichern.';
      fields.querySelector('button[type="submit"]').focus();
      return;
    }
    const href = card.ownerDocument.location.href;
    const text = withMessage
      ? orderStatusMessage(view, audience, href)
      : orderStatusURL(view.tokens[audience], href);
    try {
      await navigator.clipboard.writeText(text);
      $('fallback').hidden = true;
      $('feedback').textContent = withMessage ? 'Nachricht mit Link kopiert.' : 'Link kopiert.';
    } catch {
      const fallback = $('fallback');
      fallback.value = text;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      $('feedback').textContent = 'Der Text ist markiert und kann kopiert werden.';
    }
  }

  editor.addEventListener('toggle', () => {
    if (editor.open) run('order-status-owner', { id: record.id });
  });
  editor.addEventListener('click', event => {
    const input = event.target;
    if (!input.matches('input[type="date"], input[type="time"]')) return;
    try {
      input.showPicker?.();
    } catch {
      // Let the browser open its picker normally when showPicker is unavailable.
    }
  });
  $('copy-message').onclick = () => copyText('customer', true);
  $('copy-link').onclick = () => copyText('customer', false);
  $('copy-insurer-message').onclick = () => copyText('insurer', true);
  $('copy-insurer-link').onclick = () => copyText('insurer', false);

  function changePlanning(mode) {
    if(busy||!view?.active)return;
    if(scheduleEdited){saveFeedback.textContent='Bitte zuerst die Änderungen im Auftragsstatus speichern.';fields.querySelector('button[type="submit"]').focus();return;}
    run('order-status-planning',{id:record.id,revision:view.revision,mode},mode==='exclude'?'Aus Montageplanung entfernt. Kundentermine bleiben unverändert.':mode==='include'?'In Montageplanung übernommen.':'Automatische Übernahme nach Vorauszahlung wieder aktiviert.',$('planning-feedback'));
  }
  $('planning-toggle').onclick=()=>changePlanning(montagePlanningIncluded(view?.schedule,view?.planning_mode)?'exclude':'include');
  $('planning-auto').onclick=()=>changePlanning('auto');

  fields.addEventListener('input', event => {
    if(event.target.name==='delivery_date'&&!event.target.value&&fields.elements.delivery_time)fields.elements.delivery_time.value='';
    scheduleEdited = true;
    saveFeedback.textContent = 'Änderungen noch nicht gespeichert.';
  });
  fields.onsubmit = event => {
    event.preventDefault();
    if (busy || !view) return;
    const data = Object.fromEntries(new FormData(fields));
    data.advance_received = fields.elements.advance_received.checked;
    try {
      for (const [key, label] of Object.entries(DATE_FIELDS)) data[key] = enteredDate(data[key], label);
      data.delivery_week = enteredWeek(data.delivery_week);
      if('delivery_time' in data)data.delivery_time = enteredTime(data.delivery_time, data.delivery_date,'Lieferuhrzeit','Liefertermin');
      data.installation_time = enteredTime(data.installation_time, data.installation_date);
    } catch (error) {
      saveFeedback.textContent = error.message;
      return;
    }
    run('order-status-save', { id: record.id, revision: scheduleRevision, schedule: data }, 'Auftragsstatus gespeichert. Die Änderungen sind über den Statuslink abrufbar.', saveFeedback);
  };
  upload.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(upload);
    try {
      data.set('due_date', enteredDate(String(data.get('due_date') || ''), 'Fällig am'));
    } catch (error) {
      invoiceFeedback.textContent = error.message;
      return;
    }
    data.set('id', record.id);
    const current = view.revision;
    await run('order-status-invoice', data, 'Rechnung bereitgestellt.', invoiceFeedback);
    if (view.revision !== current) {
      upload.elements.invoice.value = '';
      if (upload.elements.due_date) upload.elements.due_date.value = '';
    }
  };
  internalPayment.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(internalPayment));
    const feedback = $('internal-feedback');
    try {
      data.due_date = enteredDate(data.due_date, 'Fällig am');
      if (!data.due_date) throw Error('Bitte das Fälligkeitsdatum eintragen.');
    } catch (error) {
      feedback.textContent = error.message;
      return;
    }
    const current = view.revision;
    await run('order-status-payment-add', {...data,id:record.id}, 'Rechnung intern erfasst.', feedback);
    if (view.revision !== current) {
      internalPayment.elements.name.value = '';
      internalPayment.elements.due_date.value = '';
    }
  };
  $('close').onclick = () => {
    if (busy) return;
    if (view.cleanup_pending) {run('order-status-close',{id:record.id,confirmed:true},'Rechnungskopien entfernt.');return;}
    const dialog=appendText(card.ownerDocument.body,'dialog','','record-dialog');
    const form=appendText(dialog,'form','');form.method='dialog';
    appendText(form,'h2','Auftrag abschließen?');
    appendText(form,'p','Die Kunden- und Versicherungslinks werden gesperrt. Die bereitgestellten Rechnungskopien werden entfernt; das Vertragsarchiv bleibt bis zur freigegebenen Löschung erhalten.');
    const completeLabel=appendText(form,'label','','check'),complete=appendText(completeLabel,'input','');complete.type='checkbox';complete.required=true;
    appendText(completeLabel,'span','Das Projekt ist vollständig abgeschlossen und die Schlussrechnung vollständig bezahlt.');
    const autoLabel=appendText(form,'label','','check'),auto=appendText(autoLabel,'input','');auto.type='checkbox';
    appendText(autoLabel,'span','Automatische Löschung des gesamten Portalvorgangs nach 120 Tagen freigeben. Alle erforderlichen Unterlagen sind anderweitig gesichert; keine offene Klärung steht entgegen.');
    const warning=appendText(form,'p','','hint');warning.setAttribute('role','status');
    const cancel=appendText(form,'button','Abbrechen','secondary');cancel.type='button';cancel.onclick=()=>dialog.close();
    const submit=appendText(form,'button','Auftrag abschließen','primary danger');submit.type='submit';
    form.onsubmit=event=>{
      event.preventDefault();if(!form.reportValidity()||busy)return;
      if(auto.checked&&(view.invoice_deadlines||view.files||[]).some(file=>!invoicePaymentReceived(file,view.schedule))){warning.textContent='Bitte zuerst alle offenen Rechnungseinträge als bezahlt kennzeichnen.';return;}
      const scheduled=auto.checked;dialog.close();
      run('order-status-close',{id:record.id,confirmed:true,retention_checked:scheduled},scheduled?'Auftrag abgeschlossen. Automatische Löschung nach 120 Tagen vorgemerkt.':'Auftrag abgeschlossen. Links gesperrt und Rechnungskopien entfernt.');
    };
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
  };
  card.append(editor);
}

async function fetchOrderStatus(action, token, fileId, payload) {
  const url = new URL('server/api.php', location.href);
  url.searchParams.set('action', action);
  if (fileId) url.searchParams.set('file', fileId);
  const response = await fetch(url, {
    method: payload ? 'POST' : 'GET',
    headers: { 'X-Order-Status-Token': token, ...(payload ? {'Content-Type':'application/json'} : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
    cache: 'no-store',
    credentials: 'omit',
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = Error(data.error || 'Der Auftragsstatus ist momentan nicht verfügbar.');
    error.status = response.status;
    throw error;
  }
  return response;
}

async function downloadOrderFile(token, id, filename) {
  const response = await fetchOrderStatus('order-status-download', token, id);
  const href = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

export function mountCustomerOfferCopy(host, token, initialMode, afterFullCopy, attachments = []) {
  host.hidden = false;
  const section = appendText(host, 'section', '', 'contract-copy');
  appendText(section, 'h2', 'Ihr unterschriebenes Angebot');
  const buttons = appendText(section, 'div', '', 'contract-downloads');
  const feedback = appendText(section, 'p', '', 'hint copy-feedback');
  feedback.setAttribute('role', 'status');
  const files = [{id:'signed-offer', name:'Unterschriebenes_Angebot.pdf', label:'PDF herunterladen'},
    ...attachments.map(f => ({...f, label:f.role === 'abtretung' ? 'Abtretung herunterladen' : 'Versichererzusage herunterladen'}))];
  for (const file of files) {
    const button = appendText(buttons, 'button', file.label, 'secondary compact offer-download');
    button.type = 'button';
    button.onclick = async () => {
      button.disabled = true;
      try { await downloadOrderFile(token, file.id, file.name); }
      catch (error) { feedback.textContent = error.message; }
      finally { button.disabled = false; }
    };
  }
  if (initialMode === 'download') {
    appendText(section, 'p', 'Diese PDF ist für den E-Mail-Versand zu groß. Bitte nutzen Sie den Download.', 'hint');
    return;
  }
  const details = appendText(section, 'details', '', 'copy-email');
  appendText(details, 'summary', 'Kopie an meine E-Mail-Adresse senden');
  const form = appendText(details, 'form', '');
  const instruction = appendText(form, 'p', '', 'hint');
  const makeAddress = label => {
    const field = appendText(appendText(form, 'label', label), 'input', '');
    field.type = 'email';
    field.required = true;
    field.maxLength = 254;
    return field;
  };
  const address = makeAddress('Meine E-Mail-Adresse');
  address.autocomplete = 'email';
  const confirmation = makeAddress('E-Mail-Adresse bestätigen');
  confirmation.autocomplete = 'off';
  const send = appendText(form, 'button', '', 'primary compact');
  send.type = 'submit';
  let mode = initialMode;
  function showMode() {
    instruction.textContent = mode === 'full'
      ? 'Auf Ihren Wunsch senden wir die vollständige Vertragskopie mit Anlagen an Ihre Adresse. Damit wählen Sie E-Mail für die bisher vorgesehene WhatsApp-Übergabe.'
      : 'Sie erhalten die unterschriebene PDF als Anhang. Der vereinbarte Versand der vollständigen Vertragsunterlagen erfolgt gesondert.';
    send.textContent = mode === 'full' ? 'Vertragsunterlagen per E-Mail anfordern' : 'PDF an mich senden';
  }
  showMode();
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    if (address.value.trim() !== confirmation.value.trim()) {
      feedback.textContent = 'Bitte prüfen Sie die beiden E-Mail-Adressen. Sie müssen übereinstimmen.';
      confirmation.focus();
      return;
    }
    send.disabled = true;
    feedback.textContent = 'Versand wird angefragt …';
    try {
      const wasFull = mode === 'full';
      const response = await fetchOrderStatus('order-status-email', token, null, {
        email: address.value.trim(), confirmation: confirmation.value.trim(), mode,
      });
      const result = await response.json();
      feedback.textContent = 'An den Maildienst übergeben. Bitte prüfen Sie Ihr Postfach und den Spamordner.';
      form.reset();
      details.open = false;
      mode = result.offer_copy;
      showMode();
      if (wasFull) afterFullCopy?.();
    } catch (error) { feedback.textContent = error.message; }
    finally { send.disabled = false; }
  };
}

function showOrderStatusPage() {
  const heading = document.getElementById('order-status-title');
  const content = document.getElementById('order-status-content');
  const feedback = document.getElementById('order-status-feedback');
  const token = location.hash.slice(1);
  window.addEventListener('hashchange', () => location.reload());

  if (!LINK_TOKEN.test(token)) {
    feedback.textContent = 'Bitte öffnen Sie den persönlichen Link, den Sie von Sichtwerk erhalten haben.';
    return;
  }

  let lastView;
  let inFlight = false;
  let closed = false;
  let refreshTimer;

  let copyHost;
  function render(state, today) {
    content.replaceChildren();
    if (state.audience === 'insurer') {
      heading.textContent = 'Rechnung zur Direktabrechnung';
      if (state.claim_number) appendText(content, 'p', 'Schadennummer ' + state.claim_number);
    } else {
      heading.textContent = 'Auftragsstatus';
      const entries = scheduleEntries(state.montage?{...state.schedule,installation_date:'',installation_time:''}:state.schedule);
      if (state.schedule.advance_received) {
        appendText(content, 'p', 'Vorauszahlung eingegangen', 'payment-received');
      }
      if (!entries.length && !state.schedule.advance_received) {
        appendText(content, 'p', 'Ihr Auftrag ist angenommen. Wir informieren Sie, sobald es Neuigkeiten gibt.');
      } else if (entries.length) {
        const list = document.createElement('dl');
        list.className = 'status-milestones';
        for (const [label, value] of entries) {
          const milestone = appendText(list, 'div', '');
          appendText(milestone, 'dt', label);
          appendText(milestone, 'dd', value);
        }
        content.append(list);
      }
    }
    if (state.audience === 'customer' && state.montage) mountMontageFromCustomerStatus(content,state.montage);
    if (state.audience === 'customer' && state.offer_copy) {
      if (!copyHost) {
        copyHost = document.createElement('div');
        mountCustomerOfferCopy(copyHost, token, state.offer_copy, undefined, state.signed_attachments);
      }
      content.append(copyHost);
    }
    if(state.audience==='customer'&&state.visit_confirmation){
      const proof=appendText(content,'section','','contract-copy');
      appendText(proof,'h2','Vor-Ort-Termin bestätigt');
      const b=appendText(proof,'button','Aufmaß- & Technikvereinbarung laden','secondary compact');b.type='button';
      b.onclick=async()=>{b.disabled=true;try{await downloadOrderFile(token,'visit-confirmation',state.visit_confirmation.name);}catch(e){feedback.hidden=false;feedback.textContent=e.message;}finally{b.disabled=false;}};
    }
    if (state.files.length) {
      appendText(content, 'h2', 'Rechnungen');
      const files = document.createElement('div');
      files.className = 'download-list';
      content.append(files);
      const downloadFeedback = appendText(content, 'p', '', 'hint');
      downloadFeedback.setAttribute('role', 'status');
      downloadFeedback.hidden = true;
      for (const file of state.files) {
        const button = appendText(files, 'button', '', 'secondary status-invoice');
        const received = invoicePaymentReceived(file, state.schedule);
        if (file.due_date && !received) {
          const [year,,day] = file.due_date.split('-');
          const badge = appendText(button, 'time', '', 'invoice-due-date');
          badge.dateTime = file.due_date;
          badge.setAttribute('aria-label', 'Fälligkeitsdatum ' + formatDate(file.due_date));
          appendText(badge, 'span', 'Fällig am', 'calendar-caption');
          appendText(badge, 'span', INVOICE_MONTH.format(new Date(file.due_date + 'T00:00:00Z')));
          appendText(badge, 'strong', day);
          appendText(badge, 'span', year);
        }
        const body = appendText(button, 'span', INVOICE_LABELS[file.kind] + ' herunterladen', 'invoice-download-body');
        appendText(body, 'small', file.name);
        if (received) {
          appendText(body, 'strong', file.kind === 'advance' ? 'Vorauszahlung eingegangen' : 'Zahlung eingegangen', 'invoice-status received');
        } else if (file.due_date) {
          const dueClass = file.due_date <= today ? 'due-now' : 'upcoming';
          appendText(body, 'strong', invoiceDueText(file.due_date, today), 'invoice-status ' + dueClass);
        }
        const arrow = appendText(button, 'span', '↓', 'download-arrow');
        arrow.setAttribute('aria-hidden', 'true');
        button.type = 'button';
        button.onclick = async () => {
          button.disabled = true;
          downloadFeedback.hidden = true;
          try {
            await downloadOrderFile(token, file.id, file.name);
          } catch (error) {
            downloadFeedback.hidden = false;
            downloadFeedback.textContent = error.message;
            if (error.status === 410) refresh();
          } finally {
            button.disabled = false;
          }
        };
      }
      appendText(content, 'p', 'Bitte speichern Sie die Rechnungen für Ihre Unterlagen.', 'hint');
    }
    content.hidden = false;
  }

  async function refresh() {
    if (closed || inFlight || document.hidden) return;
    clearTimeout(refreshTimer);
    inFlight = true;
    try {
      const state = await (await fetchOrderStatus('order-status-view', token)).json();
      const today = berlinCalendarDate();
      const currentView = JSON.stringify(state) + today;
      if (currentView !== lastView) {
        render(state, today);
        lastView = currentView;
      }
      feedback.hidden = true;
    } catch (error) {
      if (error.status === 410) {
        closed = true;
        heading.textContent = 'Auftragsstatus';
        content.hidden = true;
        content.replaceChildren();
      }
      feedback.textContent = !closed && lastView
        ? 'Der Auftragsstatus konnte gerade nicht aktualisiert werden.'
        : error.message;
      feedback.hidden = false;
    } finally {
      inFlight = false;
      if (!closed && !document.hidden) refreshTimer = setTimeout(refresh, STATUS_REFRESH_INTERVAL);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(refreshTimer);
    else refresh();
  });
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', event => {
    if (event.persisted) refresh();
  });
  refresh();
}

if (typeof document !== 'undefined' && document.getElementById('order-status-page')) showOrderStatusPage();
