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
  H.push(`<div class="rp-head"><div><h2>סיכום טיפול – ${window.PNAME}</h2><div class="rp-range">${range} (${days} ימים)</div></div>
    <div class="rp-sign">${signature(sender)}<div class="rp-stamp"><div class="st-name">${esc(sender)}</div><div class="st-time" dir="ltr">${stampTime}</div></div></div></div>`);
  T.push(`*סיכום טיפול – ${window.PNAME}*`, `${range} (${days} ימים)`, `נשלח ע"י: ${sender} · ${stampTime}`, '');

  // 1. medication list, like the paper: one row per medication, a column for morning / noon / evening
  const fixed = meds.filter((m) => !m.prn).sort((a, b) => (a.times?.[0] || '').localeCompare(b.times?.[0] || '') || a.name.localeCompare(b.name, 'he'));
  const prn = meds.filter((m) => m.prn);
  const part = (t) => (t >= '05:00' && t < '12:00' ? 0 : t >= '12:00' && t < '17:00' ? 1 : 2);
  const PARTS = ['בוקר', 'צהריים', 'ערב'];
  H.push(`<h3>תרופות קבועות</h3><table class="rp"><tr><th>תרופה</th><th>מינון</th><th>בוקר</th><th>צהריים</th><th>ערב</th><th>למה</th><th>הערה</th></tr>`);
  T.push('*תרופות קבועות*');
  for (const m of fixed) {
    const cells = ['', '', ''];
    for (const t of m.times || []) cells[part(t)] = cells[part(t)] ? `${cells[part(t)]}, ${t}` : t;
    const extra = [repeatText(m), m.withMed && S.meds[m.withMed] ? `רק בימים של ${S.meds[m.withMed].name}` : '', m.note].filter(Boolean).join(' · ');
    H.push(`<tr><td><b>${esc(m.name)}</b></td><td>${esc(amount(m, m.dose || 1))}</td>${cells.map((c) => `<td class="c">${c ? `✓<div class="small">${c}</div>` : ''}</td>`).join('')}<td>${esc(m.purpose || '')}</td><td class="small">${esc(extra)}</td></tr>`);
    const when = cells.map((c, i) => (c ? PARTS[i] : '')).filter(Boolean).join(', ');
    T.push(`- ${m.name}: ${amount(m, m.dose || 1)} · ${when}${extra ? ` · ${extra}` : ''}${m.purpose ? ` · ${m.purpose}` : ''}`);
  }
  H.push('</table>');
  if (prn.length) {
    H.push(`<h3>תרופות לפי הצורך</h3><table class="rp"><tr><th>תרופה</th><th>כמות רגילה</th><th>למה</th><th>הערה</th></tr>`);
    T.push('', '*תרופות לפי הצורך*');
    for (const m of prn) {
      H.push(`<tr><td><b>${esc(m.name)}</b></td><td>${esc(amount(m, m.dose || 1))}</td><td>${esc(m.purpose || '')}</td><td class="small">${esc(m.note || '')}</td></tr>`);
      T.push(`- ${m.name}: ${amount(m, m.dose || 1)}${m.purpose ? ` · ${m.purpose}` : ''}${m.note ? ` · ${m.note}` : ''}`);
    }
    H.push('</table>');
  }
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

  // 3. "as needed" (e.g. oxygen): one row for every time it was given, then the total
  for (const m of prn) {
    const rows = Object.values(S.log).filter((e) => e.prn && e.medId === m.id && dates.includes(e.date))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    if (!rows.length) continue;
    const flow = m.form === 'oxygen'; // oxygen is a flow rate: show the average, not a sum
    H.push(`<h3>${esc(m.name)} – מתי ניתן</h3><table class="rp"><tr><th>יום</th><th>שעה</th><th>${flow ? 'זרימה' : 'כמות'}</th><th>מי נתן</th><th>הערה</th></tr>`);
    T.push(`*${m.name} – מתי ניתן*`);
    let grand = 0;
    const daysUsed = new Set();
    for (const e of rows) {
      const n = Number(e.amount) || 0;
      grand += n; daysUsed.add(e.date);
      const d = new Date(e.date + 'T12:00');
      H.push(`<tr><td>${DAYS[d.getDay()]} ${short(e.date)}</td><td>${e.time}</td><td>${esc(amount(m, n))}</td><td>${esc(e.by || '')}</td><td>${esc(e.note || '')}</td></tr>`);
      T.push(`- ${short(e.date)} ${e.time}: ${amount(m, n)}${e.note ? ` (${e.note})` : ''}`);
    }
    const sumTxt = flow
      ? `${rows.length} פעמים · זרימה ממוצעת ${amount(m, Math.round((grand / rows.length) * 10) / 10)}`
      : `${rows.length} פעמים · סה"כ ${amount(m, grand)}`;
    H.push(`<tr class="sum"><td colspan="5">סה"כ: ${esc(sumTxt)} · ב-${daysUsed.size} ${daysUsed.size === 1 ? 'יום' : 'ימים'}</td></tr></table>`);
    T.push(`סה"כ: ${sumTxt}`, '');
  }

  // 4. doctors and visits
  const docs = loadDoctors();
  if (docs.length) {
    H.push(`<h3>רופאים ופגישות</h3><table class="rp"><tr><th>רופא</th><th>פגישה הבאה</th><th>פתוח</th></tr>`);
    T.push('*רופאים ופגישות*');
    for (const d of docs) {
      const open = [...d.bring.filter((x) => !x.done).map((x) => `להביא: ${x.text}`), ...d.after.filter((x) => !x.done).map((x) => x.text)];
      const appt = apptText(d, false).replace(/<[^>]+>/g, '').replace('מלווה: אני', `מלווה: ${d.escort || ''}`);
      H.push(`<tr><td><b>${esc(d.name)}</b>${d.doctor ? `<br><span class="small">${esc(d.doctor)}</span>` : ''}</td><td>${esc(appt)}</td><td class="small">${open.length ? open.map(esc).join('<br>') : '—'}</td></tr>`);
      T.push(`- ${d.name}${d.doctor ? ` (${d.doctor})` : ''}: ${appt}${open.length ? ` · ${open.join(' · ')}` : ''}`);
    }
    H.push('</table>');
  }
  return { html: H.join(''), text: T.join('\n').trim() };
}

// Who sent a summary and when (shared with the family through the cloud).
let sends = [];
export function setSends(list) { sends = list; if ($('#reportDialog')?.open) renderHistory(); }
const KIND = { wa: 'ווטסאפ', pdf: 'PDF', copy: 'העתקה', weekly: 'PDF סיכום שבועי', weeklyWa: 'ווטסאפ סיכום שבועי', detail: 'PDF פירוט 7 ימים', detailWa: 'ווטסאפ פירוט 7 ימים' };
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

async function makePdf(el = $('#reportBody')) {
  if (!window.html2canvas) await loadScript('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js');
  if (!window.jspdf) await loadScript('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js');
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

// The weekly summary card from the Today screen, as a ready PDF with the sender's stamp — then share it.
export function shareWeeklyPdf(cardHtml) {
  return sharePdf({ title: `סיכום שבועי – ${window.PNAME}`, html: cardHtml, file: `סיכום שבועי ${window.PNAME}`, kind: 'weekly' });
}
// Any piece of the app as a PDF with the sender's stamp, then the phone's share sheet (WhatsApp etc.)
export async function sharePdf({ title, html, file, kind }) {
  const sender = ctx.deviceName() || 'לא ידוע';
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stampTime = `${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()} ${p2(now.getHours())}:${p2(now.getMinutes())}`;
  const box = document.createElement('div');
  box.className = 'rp-body weekly-pdf';
  box.style.cssText = 'position:absolute;left:-10000px;top:0;width:720px;';
  box.innerHTML = `<div class="rp-head"><div><h2>סיכום שבועי – ${window.PNAME}</h2></div>
    <div class="rp-sign">${signature(sender)}<div class="rp-stamp"><div class="st-name">${ctx.esc(sender)}</div><div class="st-time" dir="ltr">${stampTime}</div></div></div></div>${html}`;
  box.querySelector('h2').textContent = title;
  box.querySelectorAll('.share-row, .sum-actions, [data-act="vDel"]').forEach((b) => b.remove());
  document.body.appendChild(box);
  ctx.toast('מכין PDF…');
  try {
    const blob = await makePdf(box);
    const name = `${file} ${now.toLocaleDateString('he-IL').replace(/\./g, '-')}.pdf`;
    const f = new File([blob], name, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }
    if (kind) ctx.logSend({ at: Date.now(), by: sender, kind, days: 7 });
  } catch (e) {
    if (e?.name !== 'AbortError') { console.error(e); ctx.toast('לא הצלחתי להכין PDF (צריך אינטרנט)'); }
  } finally { box.remove(); }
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
      const name = `סיכום טיפול ${window.PNAME} ${new Date().toLocaleDateString('he-IL').replace(/\./g, '-')}.pdf`;
      const file = new File([blob], name, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `סיכום טיפול – ${window.PNAME}` });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }
      logSend('pdf');
    } catch (e) {
      if (e?.name !== 'AbortError') { console.error(e); ctx.toast('לא הצלחתי להכין PDF (צריך אינטרנט)'); }
    }
    btn.disabled = false; btn.innerHTML = '<i class="ti ti-file-type-pdf"></i> שליחת PDF';
  };
}

export function openReport() {
  render();
  $('#reportDialog').showModal();
}
