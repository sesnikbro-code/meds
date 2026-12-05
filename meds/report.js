// Summary for the doctor: tables of medications, what was given (incl. "as needed" such as oxygen),
// missed doses and doctors/visits — shareable as WhatsApp text or as a PDF.

let ctx = null; // helpers and data from app.js, see initReport
let days = 7;
const $ = (s) => document.querySelector(s);

const dmy = (s) => (s ? s.split('-').reverse().join('.') : '');
const short = (s) => { const [, m, d] = s.split('-'); return `${Number(d)}.${Number(m)}`; };
// Consecutive days become a range: 29.11–2.12, 4.12
function dayRanges(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && (new Date(list[j + 1] + 'T12:00') - new Date(list[j] + 'T12:00')) === 864e5) j++;
    out.push(j > i + 1 ? `${short(list[i])} עד ${short(list[j])}` : j === i + 1 ? `${short(list[i])}, ${short(list[j])}` : short(list[i]));
    i = j;
  }
  return out.join(', ');
}

// An imaginary hand-written signature, always the same for the same name.
function signature(name) {
  let seed = 0;
  for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const W = 130, mid = 26;
  let x = 6, y = mid + (rnd() - 0.5) * 8;
  let d = `M${x.toFixed(1)} ${y.toFixed(1)}`;
  const loops = 4 + Math.floor(rnd() * 3);
  for (let i = 0; i < loops; i++) {
    const step = (W - 30) / loops;
    const up = 10 + rnd() * 14, down = 6 + rnd() * 10;
    const x1 = x + step * 0.3, x2 = x + step * (0.5 + rnd() * 0.3), nx = x + step;
    const ny = mid + (rnd() - 0.5) * 10;
    d += ` C${x1.toFixed(1)} ${(mid - up).toFixed(1)} ${(x2 - step * 0.6).toFixed(1)} ${(mid + down).toFixed(1)} ${x2.toFixed(1)} ${(mid - up * 0.4).toFixed(1)}`;
    d += ` S${(nx - step * 0.2).toFixed(1)} ${(ny + down * 0.6).toFixed(1)} ${nx.toFixed(1)} ${ny.toFixed(1)}`;
    x = nx; y = ny;
  }
  const tail = ` C${(x + 8).toFixed(1)} ${(y + 6).toFixed(1)} ${(x + 14).toFixed(1)} ${(y - 4).toFixed(1)} ${(W - 4).toFixed(1)} ${(mid - 8 - rnd() * 6).toFixed(1)}`;
  const flourish = `M${(10 + rnd() * 10).toFixed(1)} ${(mid + 12).toFixed(1)} Q${(W / 2).toFixed(1)} ${(mid + 20 + rnd() * 4).toFixed(1)} ${(W - 20 - rnd() * 10).toFixed(1)} ${(mid + 9).toFixed(1)}`;
  return `<svg class="sig" viewBox="0 0 ${W} 50" width="${W}" height="50" aria-label="חתימה"><path d="${d}${tail}" fill="none" stroke="#1a2f6b" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="${flourish}" fill="none" stroke="#1a2f6b" stroke-width="1.3" stroke-linecap="round"/></svg>`;
}

function build() {
  const { S, esc, amount, ymd, addDays, slotsFor, keyOf, isLate, repeatText, activeMeds, loadDoctors, DAYS, apptText } = ctx;
  const today = new Date();
  const from = addDays(today, -(days - 1));
  const dates = [...Array(days)].map((_, i) => ymd(addDays(from, i)));
  const meds = activeMeds();
  const range = `${dmy(dates[0])} – ${dmy(dates[dates.length - 1])}`;
  const H = []; // html
  const T = []; // plain text for WhatsApp

  const sender = ctx.deviceName() || 'לא ידוע';
  const now = new Date();
  const stampTime = `${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  H.push(`<div class="rp-head"><div><h2>סיכום טיפול – אבא</h2><div class="rp-range">${range} (${days} ימים)</div></div>
    <div class="rp-sign">${signature(sender)}<div class="rp-stamp"><div class="st-name">${esc(sender)}</div><div class="st-time" dir="ltr">${stampTime}</div></div></div></div>`);
  T.push(`*סיכום טיפול – אבא*`, `${range} (${days} ימים)`, `נשלח ע"י: ${sender} · ${stampTime}`, '');

  // 1. medication list
  const fixed = meds.filter((m) => !m.prn);
  const prn = meds.filter((m) => m.prn);
  H.push(`<h3>תרופות קבועות</h3><table class="rp"><tr><th>תרופה</th><th>מינון</th><th>מתי</th><th>למה</th></tr>`);
  T.push('*תרופות קבועות*');
  for (const m of fixed) {
    const when = `${repeatText(m) || 'כל יום'} ${(m.times || []).join(', ')}`;
    H.push(`<tr><td><b>${esc(m.name)}</b></td><td>${esc(amount(m, m.dose || 1))}</td><td>${esc(when)}</td><td>${esc(m.purpose || '')}</td></tr>`);
    T.push(`- ${m.name}: ${amount(m, m.dose || 1)} · ${when}${m.purpose ? ` · ${m.purpose}` : ''}`);
  }
  H.push('</table>');
  T.push('');

  // 2. fixed doses: per medication, how many taken / missed and on which days (no hours)
  H.push(`<h3>מה נלקח ומה התפספס</h3><table class="rp"><tr><th>תרופה</th><th>נלקח</th><th>התפספס</th><th>ימים שהתפספס</th></tr>`);
  T.push('*מה נלקח ומה התפספס*');
  let allDue = 0, allTaken = 0;
  for (const m of fixed) {
    let due = 0, taken = 0;
    const missDays = [];
    for (const date of dates) for (const s of slotsFor(date)) {
      if (s.med.id !== m.id || !isLate(date, s.time)) continue;
      due++;
      if (S.log[keyOf(date, m.id, s.time)]) taken++; else if (!missDays.includes(date)) missDays.push(date);
    }
    if (!due) continue;
    allDue += due; allTaken += taken;
    const daysTxt = dayRanges(missDays);
    H.push(`<tr><td>${esc(m.name)}</td><td>${taken} מתוך ${due}</td><td>${due - taken || '—'}</td><td>${daysTxt || '—'}</td></tr>`);
    T.push(`- ${m.name}: נלקח ${taken} מתוך ${due}${due - taken ? ` · התפספס ${due - taken} (${daysTxt})` : ''}`);
  }
  H.push(`<tr class="sum"><td>סה"כ</td><td>${allTaken} מתוך ${allDue}</td><td>${allDue - allTaken || '—'}</td><td></td></tr></table>`);
  T.push('');

  // 3. "as needed" (e.g. oxygen): every time it was given + total per day
  for (const m of prn) {
    const rows = Object.values(S.log).filter((e) => e.prn && e.medId === m.id && dates.includes(e.date))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    H.push(`<h3>${esc(m.name)} – לפי הצורך</h3>`);
    T.push(`*${m.name} – לפי הצורך*`);
    if (!rows.length) { H.push('<div class="rp-note">לא ניתן בתקופה הזו</div>'); T.push('לא ניתן בתקופה הזו', ''); continue; }
    const byDay = new Map();
    for (const e of rows) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
    const flow = m.form === 'oxygen'; // oxygen is a flow rate: show the average, not a sum
    H.push(`<table class="rp"><tr><th>תאריך</th><th>פעמים</th><th>${flow ? 'זרימה ממוצעת' : 'סה"כ'}</th><th>פירוט</th></tr>`);
    let grand = 0;
    for (const [date, list] of byDay) {
      const total = list.reduce((n, e) => n + (Number(e.amount) || 0), 0);
      grand += total;
      const detail = list.map((e) => `${e.time} ${amount(m, Number(e.amount) || 0)}${e.note ? ` (${e.note})` : ''}`).join(', ');
      const d = new Date(date + 'T12:00');
      const shown = flow ? Math.round((total / list.length) * 10) / 10 : total;
      H.push(`<tr><td>${DAYS[d.getDay()]} ${short(date)}</td><td>${list.length}</td><td><b>${esc(amount(m, shown))}</b></td><td class="small">${esc(detail)}</td></tr>`);
      T.push(`- ${short(date)}: ${list.length} פעמים, ${flow ? 'ממוצע' : 'סה"כ'} ${amount(m, shown)} (${detail})`);
    }
    if (flow) {
      const avg = Math.round((grand / rows.length) * 10) / 10;
      H.push(`<tr class="sum"><td>סה"כ</td><td>${rows.length}</td><td>${esc(amount(m, avg))}</td><td>${Math.round((rows.length / byDay.size) * 10) / 10} פעמים ביום בממוצע</td></tr></table>`);
      T.push(`סה"כ: ${rows.length} פעמים, זרימה ממוצעת ${amount(m, avg)}`, '');
    } else {
      H.push(`<tr class="sum"><td>סה"כ</td><td>${rows.length}</td><td>${esc(amount(m, grand))}</td><td>ממוצע ליום: ${esc(amount(m, Math.round((grand / byDay.size) * 10) / 10))}</td></tr></table>`);
      T.push(`סה"כ: ${rows.length} פעמים, ${amount(m, grand)}`, '');
    }
  }

  // 4. doctors and visits
  const docs = loadDoctors();
  if (docs.length) {
    H.push(`<h3>רופאים ופגישות</h3><table class="rp"><tr><th>רופא</th><th>פגישה הבאה</th><th>פתוח</th></tr>`);
    T.push('*רופאים ופגישות*');
    for (const d of docs) {
      const open = [...d.bring.filter((x) => !x.done).map((x) => `להביא: ${x.text}`), ...d.after.filter((x) => !x.done).map((x) => x.text)];
      const appt = apptText(d, false).replace(/<[^>]+>/g, '');
      H.push(`<tr><td><b>${esc(d.name)}</b>${d.doctor ? `<br><span class="small">${esc(d.doctor)}</span>` : ''}</td><td>${esc(appt)}</td><td class="small">${esc(open.join(' · ')) || '—'}</td></tr>`);
      T.push(`- ${d.name}${d.doctor ? ` (${d.doctor})` : ''}: ${appt}${open.length ? ` · ${open.join(' · ')}` : ''}`);
    }
    H.push('</table>');
  }
  return { html: H.join(''), text: T.join('\n').trim() };
}

// Who sent a summary and when (shared with the family through the cloud).
let sends = [];
export function setSends(list) { sends = list; if ($('#reportDialog')?.open) renderHistory(); }
const KIND = { wa: 'ווטסאפ', pdf: 'PDF', copy: 'העתקה' };
const PERIOD = { 7: 'שבוע', 14: 'שבועיים', 30: 'חודש' };
function renderHistory() {
  const { esc } = ctx;
  const list = sends.slice().sort((a, b) => b.at - a.at).slice(0, 20);
  $('#reportHistory').innerHTML = `<details class="rp-hist"><summary><i class="ti ti-history"></i> מי שלח ומתי (${sends.length})</summary>
    ${list.length ? `<ul>${list.map((x) => {
      const d = new Date(x.at);
      return `<li><b>${esc(x.by || 'לא ידוע')}</b> · ${d.getDate()}.${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} · ${KIND[x.kind] || x.kind} · ${PERIOD[x.days] || `${x.days} ימים`}</li>`;
    }).join('')}</ul>` : '<div class="rp-note">עוד לא נשלח סיכום</div>'}</details>`;
}
function logSend(kind) { ctx.logSend({ at: Date.now(), by: ctx.deviceName() || '', kind, days }); }

function render() {
  const { html } = build();
  $('#reportBody').innerHTML = html;
  renderHistory();
  document.querySelectorAll('#reportDays button').forEach((b) => b.classList.toggle('on', Number(b.dataset.days) === days));
}

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}

async function makePdf() {
  if (!window.html2canvas) await loadScript('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js');
  if (!window.jspdf) await loadScript('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js');
  const el = $('#reportBody');
  el.classList.add('rp-print');
  const canvas = await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff' });
  el.classList.remove('rp-print');
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = 190, pageH = 277, margin = 10;
  const pxPerMm = canvas.width / pageW;
  const sliceH = Math.floor(pageH * pxPerMm);
  for (let y = 0, page = 0; y < canvas.height; y += sliceH, page++) {
    const part = document.createElement('canvas');
    part.width = canvas.width; part.height = Math.min(sliceH, canvas.height - y);
    part.getContext('2d').drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height);
    if (page) pdf.addPage();
    pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', margin, margin, pageW, part.height / pxPerMm);
  }
  return pdf.output('blob');
}

export function initReport(c) {
  ctx = c;
  $('#reportClose').onclick = () => $('#reportDialog').close();
  $('#reportDays').onclick = (e) => { const b = e.target.closest('button[data-days]'); if (b) { days = Number(b.dataset.days); render(); } };
  $('#reportWa').onclick = () => {
    const { text } = build();
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
    logSend('wa');
  };
  $('#reportCopy').onclick = async () => {
    const { text } = build();
    try { await navigator.clipboard.writeText(text); ctx.toast('הטקסט הועתק'); logSend('copy'); } catch { ctx.toast('ההעתקה נכשלה'); }
  };
  $('#reportPdf').onclick = async () => {
    const btn = $('#reportPdf');
    btn.disabled = true; btn.textContent = 'מכין PDF…';
    try {
      const blob = await makePdf();
      const name = `סיכום טיפול אבא ${new Date().toLocaleDateString('he-IL').replace(/\./g, '-')}.pdf`;
      const file = new File([blob], name, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'סיכום טיפול – אבא' });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }
      logSend('pdf');
    } catch (e) {
      if (e?.name !== 'AbortError') { console.error(e); ctx.toast('לא הצלחתי להכין PDF (צריך אינטרנט)'); }
    }
    btn.disabled = false; btn.innerHTML = '<i class="ti ti-file-type-pdf"></i> PDF';
  };
}

export function openReport() {
  render();
  $('#reportDialog').showModal();
}
