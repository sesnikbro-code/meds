// Vitals: blood pressure, pulse, saturation, sugar, oxygen flow (and any other measure).
// Each reading gets the date, time and the name of who wrote it; shared with the family.

let ctx = null; // { esc, toast, deviceName, isActive, rerender }
let list = [];
let cloud = null; // { F, col }
const $ = (s) => document.querySelector(s);
const LS_KEY = 'vitalsLocal';
const p2 = (n) => String(n).padStart(2, '0');

export const TYPES = [
  { key: 'bp', label: 'לחץ דם', unit: '', icon: 'ti-heart-rate-monitor', fmt: (v) => `${v.sys}/${v.dia}` },
  { key: 'pulse', label: 'דופק', unit: 'פעימות', icon: 'ti-heartbeat' },
  { key: 'sat', label: 'סטורציה', unit: '%', icon: 'ti-lungs' },
  { key: 'sugar', label: 'סוכר', unit: 'מ"ג/ד"ל', icon: 'ti-droplet' },
  { key: 'o2', label: 'חמצן (זרימה)', unit: 'ליטר/דקה', icon: 'ti-wind' },
  { key: 'temp', label: 'חום', unit: '°', icon: 'ti-temperature' },
];
export function valueText(e, t) {
  const v = e[t.key];
  if (v == null || v === '') return '';
  return t.fmt ? t.fmt(v) : `${v}${t.unit === '%' || t.unit === '°' ? t.unit : ''}`;
}

function loadLocal() { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { return []; } }
export function allVitals() { return list.slice().sort((a, b) => b.at - a.at); }

export function initVitals(c) {
  ctx = c;
  list = loadLocal();
  $('#vCancel').onclick = () => $('#vitalsDialog').close();
  $('#vitalsForm').addEventListener('submit', save);
}
export function connectVitalsCloud(store) {
  const { F, family } = store;
  const col = F.collection(family, 'vitals');
  cloud = { F, col };
  F.onSnapshot(col, (snap) => {
    list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (ctx.isActive()) ctx.rerender();
  }, console.error);
}

function when(at) {
  const d = new Date(at), now = new Date();
  const t = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return `היום ${t}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `אתמול ${t}`;
  return `${d.getDate()}.${d.getMonth() + 1} ${t}`;
}

// The latest value of each measure, for the home tile
export function latestBp() {
  const e = allVitals().find((x) => x.bp);
  return e ? `לחץ דם ${e.bp.sys}/${e.bp.dia}` : '';
}

export function renderVitals(main) {
  const { esc } = ctx;
  const items = allVitals();
  let html = `<button class="primary full-list" data-act="vAdd"><i class="ti ti-plus"></i> רישום מדידה</button><div class="v-grid">`;
  for (const t of TYPES) {
    const e = items.find((x) => valueText(x, t));
    html += `<div class="v-card" data-act="vAdd" data-type="${t.key}"><div class="v-label"><i class="ti ${t.icon}"></i> ${t.label}</div>
      <div class="v-val">${e ? esc(valueText(e, t)) : '—'}${e && t.unit && t.unit !== '%' && t.unit !== '°' ? ` <small>${t.unit}</small>` : ''}</div>
      <div class="v-when">${e ? when(e.at) : 'עוד לא נמדד'}</div></div>`;
  }
  html += `</div><div class="sec-label"><i class="ti ti-history"></i> כל המדידות</div>`;
  if (!items.length) html += `<div class="card dr-empty">עוד אין מדידות. לוחצים "רישום מדידה", והתאריך והשעה נכנסים לבד.</div>`;
  else {
    html += `<div class="card v-list">` + items.slice(0, 200).map((e) => {
      const vals = TYPES.map((t) => (valueText(e, t) ? `<span><b>${t.label}</b> ${esc(valueText(e, t))}</span>` : '')).filter(Boolean).join(' · ');
      return `<div class="v-row"><div class="v-row-main">${vals}${e.note ? `<div class="sub">${esc(e.note)}</div>` : ''}</div>
        <div class="v-row-meta">${when(e.at)}<br>${esc(e.by || '')}</div>
        ${e.by === ctx.deviceName() ? `<button class="icon-btn small" data-act="vDel" data-id="${esc(e.id)}" aria-label="מחק"><i class="ti ti-x"></i></button>` : ''}</div>`;
    }).join('') + `</div>`;
  }
  main.innerHTML = html;
}

function openAdd(type) {
  const f = $('#vitalsForm');
  f.reset();
  const now = new Date();
  f.date.value = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
  f.time.value = `${p2(now.getHours())}:${p2(now.getMinutes())}`;
  $('#vError').textContent = '';
  $('#vitalsDialog').showModal();
  const first = type === 'bp' ? f.sys : f[type] || f.sys;
  setTimeout(() => first?.focus(), 50);
}

async function save(ev) {
  ev.preventDefault();
  const f = ev.target;
  const num = (x) => (x.value === '' ? null : Number(x.value));
  const e = { by: ctx.deviceName() || 'לא ידוע' };
  const sys = num(f.sys), dia = num(f.dia);
  if ((sys == null) !== (dia == null)) { $('#vError').textContent = 'בלחץ דם צריך את שני המספרים, למשל 130 ו-80'; return; }
  if (sys != null) e.bp = { sys, dia };
  for (const k of ['pulse', 'sat', 'sugar', 'o2', 'temp']) { const v = num(f[k]); if (v != null) e[k] = v; }
  if (f.note.value.trim()) e.note = f.note.value.trim();
  if (!TYPES.some((t) => valueText(e, t))) { $('#vError').textContent = 'מלא לפחות מדד אחד'; return; }
  e.at = new Date(`${f.date.value}T${f.time.value || '00:00'}`).getTime() || Date.now();
  $('#vitalsDialog').close();
  if (cloud) {
    try { await cloud.F.addDoc(cloud.col, e); ctx.toast('המדידה נשמרה'); } catch (err) { console.error(err); ctx.toast('השמירה נכשלה'); }
  } else {
    list.push({ id: Math.random().toString(36).slice(2), ...e });
    localStorage.setItem(LS_KEY, JSON.stringify(list));
    ctx.toast('המדידה נשמרה');
    ctx.rerender();
  }
}

export async function vitalsAction(act, el) {
  if (act === 'vAdd') { openAdd(el.dataset.type); return true; }
  if (act === 'vDel') {
    if (!confirm('למחוק את המדידה?')) return true;
    const id = el.dataset.id;
    if (cloud) { try { await cloud.F.deleteDoc(cloud.F.doc(cloud.col, id)); } catch (e) { console.error(e); } }
    else { list = list.filter((x) => x.id !== id); localStorage.setItem(LS_KEY, JSON.stringify(list)); ctx.rerender(); }
    return true;
  }
  return false;
}
