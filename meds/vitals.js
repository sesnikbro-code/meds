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
  { key: 'drink', label: 'שתייה', unit: 'מ"ל', icon: 'ti-cup', sum: true },
  { key: 'urine', label: 'שתן', unit: 'מ"ל', icon: 'ti-droplet-half-2', sum: true },
];
const ML = (n) => `${Math.round(n).toLocaleString('he-IL')} מ"ל`;
export function valueText(e, t) {
  const v = e[t.key];
  if (v == null || v === '' || v === 0) return ''; // 0 = not measured
  if (t.key === 'bp' && (!v.sys || !v.dia)) return '';
  if (t.sum) return ML(v);
  return t.fmt ? t.fmt(v) : `${v}${t.unit === '%' || t.unit === '°' ? t.unit : ''}`;
}

function loadLocal() { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { return []; } }
export function allVitals() { return list.slice().sort((a, b) => b.at - a.at); }

export function initVitals(c) {
  ctx = c;
  list = loadLocal();
  $('#vCancel').onclick = () => $('#vitalsDialog').close();
  $('#vitalsForm').addEventListener('submit', save);
  $('#vSumClose').onclick = () => $('#vSumDialog').close();
  $('#vSumTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) { sumP = b.dataset.p; sumBack = 0; renderSum(); } });
  $('#vSumBody').addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (b) { sumBack = Math.max(0, sumBack + Number(b.dataset.step)); renderSum(); } });
  $('#vSumWa').onclick = () => {
    window.open('https://wa.me/?text=' + encodeURIComponent(sumText()), '_blank');
  };
  $('#vSumPdf').onclick = () => { const r = sumRange(); ctx.sharePdf({ title: `סיכום מדדים ${SUM_P[sumP].label} – ${window.PNAME}`, html: sumHtml(false), file: `מדדים ${window.PNAME} ${r.label.replace(/\./g, '-')}` }); };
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

// Out of range: shown in red
export function isWarn(t, e) {
  const v = e[t.key];
  if (!valueText(e, t)) return false;
  switch (t.key) {
    case 'bp': return v.sys >= 140 || v.dia >= 90 || v.sys < 90 || v.dia < 60;
    case 'pulse': return v > 100 || v < 50;
    case 'sat': return v < 90;
    case 'sugar': return v > 140 || v < 70;
    case 'temp': return v >= 37.8;
    default: return false;
  }
}
const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const dayKey = (at) => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const dayLabel = (at) => {
  const d = new Date(at), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  const dm = `${d.getDate()}.${d.getMonth() + 1}`;
  if (d.toDateString() === now.toDateString()) return `היום · ${dm}`;
  if (d.toDateString() === y.toDateString()) return `אתמול · ${dm}`;
  return `יום ${DAYS[d.getDay()]} ${dm}`;
};
const hm = (at) => { const d = new Date(at); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const dm = (at) => { const d = new Date(at); return `${d.getDate()}.${d.getMonth() + 1}`; };
const SHORT = { o2: 'חמצן ל׳/ד׳' };
const ROWLBL = { o2: 'חמצן' };

// ---------- summary for the doctor: day / week / month ----------
const SUM_P = { day: { days: 1, label: 'יומי' }, week: { days: 7, label: 'שבועי' }, month: { days: 30, label: 'חודשי' } };
let sumP = 'week', sumBack = 0; // sumBack: how many periods back
function sumRange() {
  const n = SUM_P[sumP].days, now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth(), now.getDate() - sumBack * n);
  const first = new Date(last.getFullYear(), last.getMonth(), last.getDate() - n + 1);
  const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
  return { from: +first, to: +end, label: n === 1 ? dm(+last) : `${dm(+first)} עד ${dm(+last)}` };
}
const sumItems = () => { const r = sumRange(); return allVitals().filter((e) => e.at >= r.from && e.at < r.to); };
const r1 = (n) => Math.round(n * 10) / 10;
function sumRows(items) {
  const rows = [];
  for (const t of TYPES) {
    if (t.sum) {
      const by = {};
      for (const e of items) if (Number(e[t.key])) by[dayKey(e.at)] = (by[dayKey(e.at)] || 0) + Number(e[t.key]);
      const v = Object.values(by);
      if (v.length) rows.push({ label: sumP === 'day' ? `${t.label} (סה"כ)` : `${t.label} ליום`, n: v.length === 1 ? "יום אחד" : `${v.length} ימים`, avg: ML(v.reduce((a, x) => a + x, 0) / v.length), lo: { text: ML(Math.min(...v)) }, hi: { text: ML(Math.max(...v)) } });
      continue;
    }
    const es = items.filter((e) => valueText(e, t));
    if (!es.length) continue;
    const num = (e) => (t.key === 'bp' ? Number(e.bp.sys) : Number(e[t.key]));
    const mean = (f) => es.reduce((a, e) => a + Number(f(e)), 0) / es.length;
    const sorted = es.slice().sort((a, b) => num(a) - num(b) || (t.key === 'bp' ? a.bp.dia - b.bp.dia : 0));
    const end = (e) => ({ text: valueText(e, t), warn: isWarn(t, e) });
    const dec = t.key === 'temp' || t.key === 'o2';
    const avg = t.key === 'bp' ? `${Math.round(mean((e) => e.bp.sys))}/${Math.round(mean((e) => e.bp.dia))}`
      : valueText({ [t.key]: dec ? r1(mean((e) => e[t.key])) : Math.round(mean((e) => e[t.key])) }, t);
    rows.push({ label: t.label, n: es.length, avg, lo: end(sorted[0]), hi: end(sorted[sorted.length - 1]) });
  }
  return rows;
}
function sumHtml(nav = true) {
  const { esc } = ctx;
  const items = sumItems(), rows = sumRows(items), r = sumRange();
  const v = (x) => `<bdi${x.warn ? ' class="vs-bad"' : ''}>${esc(x.text)}</bdi>`;
  let html = nav ? `<div class="vs-nav"><button type="button" class="icon-btn" data-step="1" aria-label="התקופה הקודמת"><i class="ti ti-chevron-right"></i></button><b>${r.label}</b>
    <button type="button" class="icon-btn" data-step="-1" aria-label="התקופה הבאה" ${sumBack ? '' : 'disabled'}><i class="ti ti-chevron-left"></i></button></div>` : `<div class="rp-range">${r.label}</div>`;
  if (!rows.length) return html + '<div class="dr-empty">אין מדידות בתקופה הזאת.</div>';
  html += `<table class="rp vs-table"><tr><th>מדד</th><th>ממוצע</th><th>נמוך – גבוה</th><th>מדידות</th></tr>`
    + rows.map((x) => `<tr><td>${esc(x.label)}</td><td><b><bdi>${esc(x.avg)}</bdi></b></td><td>${v(x.lo)} – ${v(x.hi)}</td><td>${x.n}</td></tr>`).join('') + `</table>
    <div class="rp-note">בשתייה ובשתן נספרים רק ימים שנרשמו. באדום: ערך חריג.</div><h3>כל המדידות</h3>`;
  let day = null;
  for (const e of items) {
    if (dayKey(e.at) !== day) { day = dayKey(e.at); html += `<div class="vs-day">יום ${DAYS[new Date(e.at).getDay()]} ${dm(e.at)}</div>`; }
    html += `<div class="vs-row"><b>${hm(e.at)}</b> ${TYPES.filter((t) => valueText(e, t)).map((t) => `${t.label} <bdi${isWarn(t, e) ? ' class="vs-bad"' : ''}>${esc(valueText(e, t))}</bdi>`).join(' · ')}${e.note ? ` · ${esc(e.note)}` : ''}${e.by ? ` <small>(${esc(e.by)})</small>` : ''}</div>`;
  }
  return html;
}
function sumText() {
  const items = sumItems(), r = sumRange();
  const head = [`*סיכום מדדים ${SUM_P[sumP].label} – ${window.PNAME}*`, r.label, ''];
  for (const x of sumRows(items)) head.push(`${x.label}: ממוצע ${x.avg}, נמוך ${x.lo.text}, גבוה ${x.hi.text}`);
  if (!items.length) head.push('אין מדידות בתקופה הזאת');
  const det = [];
  let day = null;
  for (const e of items) {
    if (dayKey(e.at) !== day) { day = dayKey(e.at); det.push('', `*יום ${DAYS[new Date(e.at).getDay()]} ${dm(e.at)}*`); }
    det.push(`${hm(e.at)} ${TYPES.filter((t) => valueText(e, t)).map((t) => `${t.label} ${valueText(e, t)}`).join(', ')}${e.note ? `, ${e.note}` : ''}`);
  }
  const sign = `\n\nנשלח ע"י ${ctx.deviceName() || 'לא ידוע'}`;
  const full = [...head, ...det].join('\n');
  // A very long message doesn't open in WhatsApp: then only the summary goes, and says so
  return (full.length <= 3000 ? full : head.join('\n') + '\n\nכל המדידות מופיעות ב-PDF') + sign;
}
function renderSum() {
  document.querySelectorAll('#vSumTabs [data-p]').forEach((b) => b.classList.toggle('on', b.dataset.p === sumP));
  $('#vSumBody').innerHTML = sumHtml();
}

export function renderVitals(main) {
  const { esc } = ctx;
  const items = allVitals();
  // Latest value of each measure, big, on top
  const todayKey = dayKey(Date.now());
  const dayTotal = (key, dk) => items.filter((x) => dayKey(x.at) === dk && x[key]).reduce((a, x) => a + Number(x[key] || 0), 0);
  let html = `<div class="vt-grid">` + TYPES.map((t) => {
    if (t.sum) {
      const tot = dayTotal(t.key, todayKey);
      return `<button class="vt-tile vt-sum" data-act="vAdd" data-type="${t.key}"${t.key === 'drink' ? ' data-new="drink-10.0"' : ''}><i class="ti ${t.icon}"></i><div class="vt-val">${tot ? Math.round(tot).toLocaleString('he-IL') : '0'}</div>
        <small>${t.label} היום · מ"ל</small></button>`;
    }
    const e = items.find((x) => valueText(x, t));
    return `<button class="vt-tile${e && isWarn(t, e) ? ' warn' : ''}" data-act="vAdd" data-type="${t.key}">
      <i class="ti ${t.icon}"></i><div class="vt-val">${e ? esc(valueText(e, t)) : '–'}</div>
      <small>${SHORT[t.key] || t.label}${e ? ` · ${dm(e.at)}` : ''}</small>${e?.by ? `<small class="vt-by">${esc(e.by)}</small>` : ''}</button>`;
  }).join('') + `</div>
    <button class="primary full-list" data-act="vAdd" data-new="vAdd-8.8"><i class="ti ti-plus"></i> רישום מדידה</button>
    <button class="secondary full-list vs-open" data-act="vSum" data-new="vSum-10.4"><i class="ti ti-report-medical"></i> סיכום מדדים לרופא</button>`;
  if (!items.length) html += `<div class="card dr-empty">עוד אין מדידות. לוחצים "רישום מדידה", והתאריך והשעה נכנסים לבד.</div>`;
  let day = null;
  for (const e of items.slice(0, 200)) {
    if (dayKey(e.at) !== day) {
      day = dayKey(e.at);
      const dr = dayTotal('drink', day), ur = dayTotal('urine', day);
      html += `<div class="vt-day">${dayLabel(e.at)}${dr || ur ? `<span class="vt-daysum">${dr ? `<i class="ti ti-cup"></i> שתה ${ML(dr)}` : ''}${dr && ur ? ' · ' : ''}${ur ? `<i class="ti ti-droplet-half-2"></i> שתן ${ML(ur)}` : ''}</span>` : ''}</div>`;
    }
    const vals = TYPES.filter((t) => valueText(e, t)).map((t) =>
      `<span class="vt-item${isWarn(t, e) ? ' warn' : ''}"><i class="ti ${t.icon}"></i><small>${ROWLBL[t.key] || t.label}</small> ${esc(valueText(e, t))}</span>`).join('');
    html += `<div class="vt-row"><div class="vt-when"><b>${hm(e.at)}</b>${esc(e.by || '')}</div>
      <div class="vt-vals">${vals}${e.note ? `<span class="vt-note">· ${esc(e.note)}</span>` : ''}</div>
      ${e.by === ctx.deviceName() ? `<button class="vt-del" data-act="vDel" data-id="${esc(e.id)}" aria-label="מחק"><i class="ti ti-x"></i></button>` : ''}</div>`;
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
  const num = (x) => (x.value === '' || Number(x.value) === 0 ? null : Number(x.value));
  const e = { by: ctx.deviceName() || 'לא ידוע' };
  const sys = num(f.sys), dia = num(f.dia);
  if ((sys == null) !== (dia == null)) { $('#vError').textContent = 'בלחץ דם צריך את שני המספרים, למשל 130 ו-80'; return; }
  if (sys != null) e.bp = { sys, dia };
  for (const k of ['pulse', 'sat', 'sugar', 'o2', 'temp', 'drink', 'urine']) { const v = num(f[k]); if (v != null) e[k] = v; }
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
  if (act === 'vSum') { sumBack = 0; renderSum(); $('#vSumDialog').showModal(); return true; }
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
