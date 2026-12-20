// Stock: how much of each medication is at home. Goes down by itself with every "לקחתי" / "נתתי"
// (in the medication's own units), shared with the whole family, and warns before it runs out.

let ctx = null; // { rxCover, S, store, esc, amount, formOf, activeMeds, toast, notify, remindersOff, ymd, addDays, render }
let editing = null;
const $ = (s) => document.querySelector(s);
const DEFAULT_ALERT_QTY = 10; // warn when this many units (or fewer) are left
const REPEAT_FACTOR = { daily: 1, d2: 1 / 2, d3: 1 / 3, weekly: 1 / 7, monthly: 1 / 30, yearly: 1 / 365 };

// Average use per day, in the medication's units.
export function perDay(m) {
  if (m.prn) {
    // as needed: average of the last 14 days
    const since = ctx.ymd(ctx.addDays(new Date(), -13));
    const used = Object.values(ctx.S.log).filter((e) => e.prn && e.medId === m.id && e.date >= since)
      .reduce((n, e) => n + (Number(e.amount) || 0), 0);
    return used / 14;
  }
  return (m.dose || 1) * (m.times || []).length * (REPEAT_FACTOR[m.repeat || 'daily'] ?? 1);
}
export function daysLeft(m) {
  if (m.stock == null) return null;
  const d = perDay(m);
  return d > 0 ? Math.floor(m.stock / d) : null;
}
const tracked = (m) => m.form !== 'oxygen';
export function isLow(m) {
  if (m.stock == null || !tracked(m)) return false;
  return m.stock <= (m.alertQty ?? DEFAULT_ALERT_QTY);
}
export function lowMeds() { return ctx.activeMeds().filter(isLow); }

// The day the stock runs out (today + days left), and whether a prescription is valid after that day.
const dm = (d) => `${d.getDate()}.${d.getMonth() + 1}`;
function runOut(m) {
  const left = daysLeft(m);
  return left == null ? null : ctx.addDays(new Date(), Math.max(0, left));
}
function rxStatus(m) {
  const out = runOut(m) || new Date();
  const c = ctx.rxCover ? ctx.rxCover(m.name, ctx.ymd(out)) : { ok: false, until: null };
  return { ...c, out: dm(out) };
}
function rxText(m) {
  const r = rxStatus(m);
  if (r.ok) return `✅ יש מרשם בתוקף עד ${r.until}`;
  return r.until ? `❌ המרשם בתוקף רק עד ${r.until}, אין מרשם לאחרי ${r.out}` : `❌ אין מרשם בתוקף לאחרי ${r.out}`;
}

// Banner for the Today screen
export function stockBanner() {
  const low = lowMeds();
  if (!low.length) return '';
  const txt = low.map((m) => `${ctx.esc(m.name)} (${m.stock <= 0 ? 'נגמר' : `נשארו ${ctx.esc(ctx.amount(m, m.stock))}`}${rxStatus(m).ok ? '' : ', <b>אין מרשם</b>'})`).join(' · ');
  return `<div class="sync stock-alert" data-act="goStock"><i class="ti ti-package-off"></i> <span><b>מלאי נמוך:</b> ${txt}</span></div>`;
}

// Once a day per medication, a notification on phones that have reminders on.
export function checkLowStock() {
  if (ctx.remindersOff()) return;
  const today = ctx.ymd(new Date());
  let sent = {};
  try { sent = JSON.parse(localStorage.getItem('stockNotified') || '{}'); } catch { /* ignore */ }
  for (const m of lowMeds()) {
    if (sent[m.id] === today) continue;
    sent[m.id] = today;
    const out = runOut(m), r = rxStatus(m);
    const title = r.ok ? `מלאי נמוך: ${m.name}` : `⚠️ ${m.name}: אין מרשם בתוקף`;
    const head = m.stock <= 0 ? 'נגמר!' : `נשארו ${ctx.amount(m, m.stock)}${out ? `, מספיק עד ${dm(out)}` : ''}.`;
    const tail = r.ok ? `יש מרשם בתוקף עד ${r.until}, אפשר לקנות.`
      : `${r.until ? `המרשם בתוקף רק עד ${r.until}. ` : ''}אין מרשם בתוקף לאחרי ${r.out}. צריך לבקש מרשם חדש מהרופא.`;
    ctx.notify(title, `${head} ${tail}`, `stock-${m.id}`);
  }
  localStorage.setItem('stockNotified', JSON.stringify(sent));
}

export function renderStock(main) {
  const { esc, amount, formOf } = ctx;
  const meds = ctx.activeMeds().filter(tracked).sort((a, b) => {
    const la = a.stock == null ? 1e9 : daysLeft(a) ?? 1e8, lb = b.stock == null ? 1e9 : daysLeft(b) ?? 1e8;
    return la - lb || a.name.localeCompare(b.name, 'he');
  });
  const counted = meds.filter((m) => m.stock != null);
  const notCounted = meds.filter((m) => m.stock == null);
  let html = `<div class="share-title">דוח מלאי עדכני</div><div class="share-row">
      <button class="share-wa" data-act="stockShare"><i class="ti ti-brand-whatsapp"></i> הודעה בווטסאפ</button>
      <button class="share-pdf" data-act="stockPdf"><i class="ti ti-file-type-pdf"></i> שליחת PDF</button></div>
    <button class="link-btn preview-link" data-act="stockPreview"><i class="ti ti-eye"></i> תצוגה מקדימה לפני שליחה</button><div class="stock-intro">המלאי יורד לבד בכל "לקחתי" ו"נתתי", ומתעדכן אצל כולם. כשמשהו עומד להיגמר, מופיעה התראה.</div>`;
  if (!meds.length) html += `<div class="empty">אין עדיין תרופות</div>`;
  for (const m of counted) {
    const left = daysLeft(m);
    const low = isLow(m);
    const full = Math.max(m.stockFull || 0, m.stock, m.boxSize || 0);
    const pct = full ? Math.max(0, Math.min(100, (m.stock / full) * 100)) : 0;
    const until = left != null ? ctx.addDays(new Date(), left) : null;
    html += `<div class="card stock-card ${m.stock <= 0 ? 'out' : low ? 'low' : ''}">
      <div class="stock-row">
        <div class="med-ic"><i class="ti ${formOf(m).icon}"></i></div>
        <div class="info"><div class="name">${esc(m.name)}</div>
          <div class="stock-left"><b>${m.stock <= 0 ? 'נגמר' : `נשארו ${esc(amount(m, m.stock))}`}</b>${left != null && m.stock > 0 ? ` · מספיק לעוד כ-${left} ימים (עד ${until.getDate()}.${until.getMonth() + 1})` : m.prn ? ' · לפי הצורך' : ''}</div>
          ${stampText(m)}
          ${low ? `<div class="stock-rx ${rxStatus(m).ok ? 'ok' : 'no'}">${esc(rxText(m))}</div>` : ''}
        </div>
        <button class="icon-btn" data-act="stockEdit" data-med="${esc(m.id)}" aria-label="עדכון מלאי"><i class="ti ti-pencil"></i></button>
      </div>
      <div class="stock-bar"><div style="width:${pct}%"></div></div>
      <div class="btn-row stock-btns">
        <button class="secondary" data-act="stockBox" data-med="${esc(m.id)}"><i class="ti ti-package-import"></i> הוסף קופסה${m.boxSize ? ` (${esc(amount(m, m.boxSize))})` : ''}</button>
      </div>
    </div>`;
  }
  if (notCounted.length) {
    html += `<div class="sec-label"><i class="ti ti-package"></i> עוד לא סופרים מלאי</div><div class="card">`;
    html += notCounted.map((m) => `<div class="stock-row none"><div class="info"><div class="name">${esc(m.name)}</div></div>
      <button class="secondary small-btn" data-act="stockEdit" data-med="${esc(m.id)}"><i class="ti ti-plus"></i> התחל לספור</button></div>`).join('');
    html += `</div>`;
  }
  main.innerHTML = html;
}

function openStock(id) {
  const m = ctx.S.meds[id];
  if (!m) return;
  editing = id;
  const f = $('#stockForm');
  $('#stockTitle').textContent = `מלאי: ${m.name}`;
  f.count.value = m.stock ?? '';
  f.box.value = m.boxSize ?? '';
  f.alertQty.value = m.alertQty ?? DEFAULT_ALERT_QTY;
  const unit = ctx.amount(m, 2).replace(/^2\s*/, '');
  $('#stockUnit').textContent = unit;
  $('#stockAlertUnit').textContent = unit;
  $('#stockDialog').showModal();
}

// Who last counted / added a box, and when (not changed by the automatic decrease when a dose is taken)
const stamp = (how) => ({ stockAt: Date.now(), stockBy: ctx.deviceName?.() || '', stockHow: how });
function stampText(m) {
  if (!m.stockAt) return '';
  const d = new Date(m.stockAt), p2 = (n) => String(n).padStart(2, '0');
  return `<div class="stock-upd"><i class="ti ti-clock-edit"></i> עודכן ${d.getDate()}.${d.getMonth() + 1} · ${p2(d.getHours())}:${p2(d.getMinutes())}${m.stockBy ? ` · ${ctx.esc(m.stockBy)}` : ''} · ${m.stockHow === 'box' ? '+ קופסה' : 'ספירה'}</div>`;
}
async function save(m, changes, msg) {
  try { await ctx.store.saveMed({ ...m, ...changes }); ctx.toast(msg); }
  catch (e) { console.error(e); ctx.toast('השמירה נכשלה, נסה שוב'); }
}

// Up-to-the-second stock report, as a WhatsApp message (for shopping / the pharmacy). Shortages first.
function stockText() {
  const { amount } = ctx;
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const meds = ctx.activeMeds().filter((m) => tracked(m) && m.stock != null);
  const low = meds.filter(isLow).sort((a, b) => (daysLeft(a) ?? 0) - (daysLeft(b) ?? 0));
  const ok = meds.filter((m) => !isLow(m)).sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const line = (m) => {
    const left = daysLeft(m);
    return `- ${m.name}: ${m.stock <= 0 ? 'נגמר' : `נשארו ${amount(m, m.stock)}`}${left != null && m.stock > 0 ? ` (לעוד כ-${left} ימים)` : ''}${m.boxSize ? ` · בקופסה ${amount(m, m.boxSize)}` : ''}`;
  };
  const T = [];
  if (low.length) T.push(`*⚠️ חוסרים – צריך לקנות (${low.length}):*`, ...low.map((m) => `${line(m)}\n  ${rxText(m)}`), '');
  else T.push('*✅ אין חוסרים*', '');
  T.push(`*מלאי תרופות – ${window.PNAME}*`, `נכון ל-${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()} ${p2(now.getHours())}:${p2(now.getMinutes())} · נשלח ע"י ${ctx.deviceName() || 'לא ידוע'}`, '');
  if (ok.length) T.push('*יש מספיק:*', ...ok.map(line), '');
  const none = ctx.activeMeds().filter((m) => tracked(m) && m.stock == null);
  if (none.length) T.push('*לא נספר:*', none.map((m) => m.name).join(', '));
  return T.join('\n').trim();
}
function shareStock(text = stockText()) {
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}
let previewRaw = '';
function previewStock() {
  previewRaw = stockText();
  // show it like WhatsApp does: *bold*
  $('#stockPreviewText').innerHTML = ctx.esc(previewRaw).replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  $('#stockPreviewDialog').showModal();
}

export function stockAction(act, el) {
  if (act === 'stockShare') { shareStock(); return true; }
  if (act === 'stockPdf') {
    const html = '<div class="wa-preview pdf-text">' + ctx.esc(stockText()).replace(/\*([^*\n]+)\*/g, '<b>$1</b>') + '</div>';
    ctx.sharePdf({ title: `מלאי תרופות – ${window.PNAME}`, html, file: `מלאי תרופות ${window.PNAME}` });
    return true;
  }
  if (act === 'stockPreview') { previewStock(); return true; }
  const m = ctx.S.meds[el.dataset.med];
  if (act === 'stockEdit') { openStock(el.dataset.med); return true; }
  if (act === 'stockBox') {
    if (!m) return true;
    if (!m.boxSize) { openStock(m.id); ctx.toast('כתוב כמה יש בקופסה'); return true; }
    const stock = Math.max(0, m.stock || 0) + m.boxSize;
    save(m, { stock, stockFull: stock, ...stamp('box') }, `נוספה קופסה: עכשיו ${ctx.amount(m, stock)}`);
    return true;
  }
  return false;
}

export function initStock(c) {
  ctx = c;
  $('#stockCancel').onclick = () => $('#stockDialog').close();
  $('#spClose').onclick = () => $('#stockPreviewDialog').close();
  $('#spSend').onclick = () => { shareStock(previewRaw); $('#stockPreviewDialog').close(); };
  $('#spCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(previewRaw); ctx.toast('הועתק'); } catch { ctx.toast('ההעתקה נכשלה'); }
  };
  $('#stockForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const m = ctx.S.meds[editing];
    if (!m) return;
    const f = ev.target;
    const count = f.count.value === '' ? null : Math.max(0, Number(f.count.value));
    const box = f.box.value === '' ? null : Math.max(0, Number(f.box.value)) || null;
    const alertQty = Math.max(0, Number(f.alertQty.value) || 0);
    $('#stockDialog').close();
    await save(m, { stock: count, stockFull: count, boxSize: box, alertQty, ...(count !== m.stock ? stamp('count') : {}) }, 'המלאי נשמר');
  });
}
