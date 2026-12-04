import {enteredDate, enteredTime, montagePlanningIncluded} from './order-status.mjs?v=20261204-lieferuhrzeit';

const DAY = 86400000;
const compare = new Intl.Collator('de-DE', {numeric:true, sensitivity:'base'}).compare;
const formatDate = date => date.split('-').reverse().join('.');
const formatWeek = week => 'KW '+week.slice(6)+'/'+week.slice(0,4);

export function deliveryCalendarWeek(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return '';
  const thursday = new Date(date+'T00:00:00Z');
  if (!Number.isFinite(thursday.getTime()) || thursday.toISOString().slice(0,10) !== date) return '';
  thursday.setUTCDate(thursday.getUTCDate()+4-(thursday.getUTCDay() || 7));
  const year = thursday.getUTCFullYear();
  const yearStart = new Date(thursday);
  yearStart.setUTCMonth(0,1);
  const week = Math.ceil(((thursday-yearStart)/DAY+1)/7);
  return year+'-W'+String(week).padStart(2,'0');
}

export function selectMontageEntries(records, {query='',filter='all'}={}) {
  const search = query.trim().toLocaleLowerCase('de-DE');
  return records.filter(record => record.state === 'completed' && record.order_status_active && !record.archive_test && !record.order_status_closed)
    .map(record => {
      const schedule = record.order_schedule || {};
      const week = deliveryCalendarWeek(schedule.delivery_date) || schedule.delivery_week;
      return {record,schedule,week};
    }).filter(({record,schedule,week}) => {
      if (!/^[1-9]\d{3}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(week || '')) return false;
      const included=montagePlanningIncluded(schedule,record.order_planning_mode);
      if (filter==='excluded'?included:!included) return false;
      if (filter === 'open' && schedule.installation_date) return false;
      if (filter === 'planned' && !schedule.installation_date) return false;
      return !search || [record.customer_name,record.commission].join(' ').toLocaleLowerCase('de-DE').includes(search);
    }).sort((a,b) => compare(a.week,b.week) || compare(a.record.customer_name,b.record.customer_name) || compare(a.record.commission,b.record.commission));
}

function append(parent, tag, text='', className='') {
  const element = parent.ownerDocument.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

export function mountMontagePlanning(root, api, loadRecords) {
  const $ = name => root.querySelector('[data-planning="'+name+'"]');
  const list = $('list'), feedback = $('feedback');
  let records = [], loadId = 0, saving = false, loading = false;

  function render() {
    if (loading) return;
    const entries = selectMontageEntries(records, {query:$('search').value, filter:$('filter').value});
    const all = selectMontageEntries(records);
    const excluded=selectMontageEntries(records,{filter:'excluded'});
    const open = all.filter(({schedule}) => !schedule.installation_date).length;
    const hidden=$('filter').value==='excluded';
    $('count').textContent = hidden?entries.length+' von '+excluded.length+' nicht übernommenen Aufträgen':entries.length+' von '+all.length+' Aufträgen · '+open+' noch ungeplant · '+excluded.length+' nicht übernommen';
    list.replaceChildren();
    if (!entries.length) {
      append(list, 'p', (hidden?excluded.length:all.length) ? 'Keine passenden Aufträge.' : hidden?'Keine weiteren Aufträge mit Liefertermin verfügbar.':excluded.length?'Keine Aufträge freigegeben. Unter „Nicht in Montageplanung“ können Aufträge manuell übernommen werden.':'Noch keine freigegebenen Aufträge mit Lieferwoche oder Liefertermin.', 'notice');
      return;
    }
    let group, previousWeek;
    for (const {record,schedule,week} of entries) {
      if (week !== previousWeek) {
        group = append(list,'section','','montage-week');
        append(group,'h2',formatWeek(week));
        previousWeek = week;
      }
      const row = append(group,'article','','montage-row');
      const identity = append(row,'div','','montage-identity');
      append(identity,'strong',record.customer_name);
      append(identity,'span',record.commission,'small muted');
      if (schedule.delivery_date) append(identity,'span','Liefertermin: '+formatDate(schedule.delivery_date)+(schedule.delivery_time?' · '+schedule.delivery_time+' Uhr':''),'small');
      if (schedule.delivery_week && schedule.delivery_week !== week) append(identity,'span','Voraussichtliche Lieferung: '+formatWeek(schedule.delivery_week),'small muted');
      if(record.order_planning_mode==='include')append(identity,'span','Manuell übernommen','small muted');
      if(hidden)append(identity,'span',record.order_planning_mode==='exclude'?'Manuell entfernt':'Vorauszahlung nicht eingegangen / ohne Vorkasse','small muted');
      const actions = append(row,'div','','montage-actions');
      const planned = Boolean(schedule.installation_date);
      const dateLabel = planned ? formatDate(schedule.installation_date)+(schedule.installation_time?' · '+schedule.installation_time+' Uhr':'') : 'Noch ungeplant';
      append(actions,'span',planned?'Montage: '+dateLabel:dateLabel,planned?'montage-planned':'montage-open');
      const membership=append(hidden?actions:identity,'button',hidden?'Manuell übernehmen':'Aus Planung entfernen',hidden?'secondary compact':'montage-membership');membership.type='button';
      membership.onclick=async()=>{
        if(saving||loading)return;
        saving=true;membership.disabled=true;$('reload').disabled=true;
        try{
          const result=await api('order-status-planning',{method:'POST',body:{id:record.id,revision:record.order_schedule_revision,mode:hidden?'include':'exclude'}});
          record.order_planning_mode=result.planning_mode;record.order_schedule=result.schedule;record.order_schedule_revision=result.revision;record.order_status_active=result.active;
          feedback.textContent=hidden?record.customer_name+' in die Montageplanung übernommen.':record.customer_name+' aus der Montageplanung entfernt. Ein gespeicherter Kundentermin bleibt unverändert.';
          render();
        }catch(error){feedback.textContent=error.message;}finally{saving=false;membership.disabled=false;$('reload').disabled=false;}
      };
      if(hidden)continue;
      const toggle = append(actions,'button',planned?'Termin bearbeiten':'Montage planen','secondary compact');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded','false');
      const form = append(row,'form','','montage-form');
      form.hidden = true;
      const fields = append(form,'div','','order-status-grid');
      const date = append(append(fields,'label','Montagedatum *'),'input');
      date.type = 'date';
      date.required = true;
      date.value = schedule.installation_date ? (date.type==='date'?schedule.installation_date:formatDate(schedule.installation_date)) : '';
      const time = append(append(fields,'label','Uhrzeit (optional)'),'input');
      time.type = 'time';
      time.value = schedule.installation_time || '';
      const controls = append(form,'div','','montage-form-actions');
      const save = append(controls,'button','Montagetermin speichern','primary compact');
      save.type = 'submit';
      const cancel = append(controls,'button','Abbrechen','secondary compact');
      cancel.type = 'button';
      toggle.onclick = () => {
        form.hidden = !form.hidden;
        toggle.setAttribute('aria-expanded',String(!form.hidden));
        if (!form.hidden) date.focus();
      };
      cancel.onclick = () => { form.hidden = true; toggle.setAttribute('aria-expanded','false'); };
      form.onsubmit = async event => {
        event.preventDefault();
        if (saving || loading) return;
        let installationDate, installationTime;
        try {
          installationDate = enteredDate(date.value,'Montagedatum');
          if (!installationDate) throw Error('Bitte ein Montagedatum eintragen.');
          installationTime = enteredTime(time.value,installationDate);
        } catch (error) {
          feedback.textContent = error.message;
          return;
        }
        saving = true;
        save.disabled = true;
        $('reload').disabled = true;
        feedback.textContent = 'Montagetermin wird gespeichert …';
        try {
          const result = await api('order-status-save',{method:'POST',body:{
            id:record.id, revision:record.order_schedule_revision,
            schedule:{...schedule,installation_date:installationDate,installation_time:installationTime},
          }});
          record.order_schedule = result.schedule;
          record.order_schedule_revision = result.revision;
          record.order_status_active = result.active;
          record.order_planning_mode = result.planning_mode;
          feedback.textContent = 'Montagetermin für '+record.customer_name+' gespeichert.';
          render();
        } catch (error) {
          feedback.textContent = error.message;
        } finally {
          saving = false;
          save.disabled = false;
          $('reload').disabled = false;
        }
      };
    }
  }

  async function load() {
    if (saving) return;
    const request = ++loadId;
    loading = true;
    records = [];
    list.replaceChildren();
    feedback.textContent = '';
    $('count').textContent = 'Aufträge werden geladen …';
    $('reload').disabled = true;
    try {
      const next = await loadRecords();
      if (request !== loadId) return;
      records = next || [];
      loading = false;
      render();
    } catch (error) {
      if (request === loadId) {
        feedback.textContent = error.message;
        $('count').textContent = '';
      }
    } finally {
      if (request === loadId) {
        loading = false;
        $('reload').disabled = false;
      }
    }
  }
  $('search').addEventListener('input',render);
  $('filter').addEventListener('change',render);
  $('reload').onclick = load;
  return load;
}
