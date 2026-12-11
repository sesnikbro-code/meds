// Prescriptions (מרשמים): name, date received, expiry, and how long before expiry to warn.
// Shared with the family. Warns with a thin floating bar (swipe it away for 24 hours) and a phone
// notification, again and again, until someone marks the prescription as renewed ("בוצע").

let ctx = null; // { esc, toast, deviceName, isActive, rerender, notify, alertsOff, go }
let list = [];
let cloud = null; // { F, col }
const $ = (s) => document.querySelector(s);
const LS_KEY = 'rxLocal';
const DAY = 864e5;
const LEADS = [{ d: 14, t: 'שבועיים' }, { d: 21, t: '3 שבועות' }, { d: 30, t: 'חודש' }];
const SPANS = [{ m: 1, t: 'חודש' }, { m: 2, t: 'חודשיים' }, { m: 3, t: '3 חודשים' }];

const p2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dmy = (s) => (s ? s.split('-').reverse().join('.') : '');
const ls = (k, def) => { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } };
const lsSet = (k, v) => localStorage.setItem(k, JSON.stringify(v));

function loadLocal() { return ls(LS_KEY, []); }
function saveLocal() { lsSet(LS_KEY, list); }

export function initRx(c) {
  ctx = c;
  list = loadLocal();
  const f = $('#rxForm');
  $('#rxCancel').onclick = () => $('#rxDialog').close();
  f.addEventListener('submit', save);
  $('#rxSpans').innerHTML = SPANS.map((s) => `<button type="button" class="chip" data-m="${s.m}">${s.t}</button>`).join('');
  $('#rxLeads').innerHTML = LEADS.map((l) => `<button type="button" class="chip" data-lead="${l.d}">${l.t}</button>`).join('');
  $('#rxSpans').onclick = (e) => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    const base = f.received.value ? new Date(`${f.received.value}T12:00`) : new Date();
    base.setMonth(base.getMonth() + Number(b.dataset.m));
    f.expiry.value = ymd(base);
    markChips();
  };
  $('#rxLeads').onclick = (e) => {
    const b = e.target.closest('[data-lead]'); if (!b) return;
    f.lead.value = b.dataset.lead; markChips();
  };
  f.received.addEventListener('input', markChips);
  f.expiry.addEventListener('input', markChips);
  initBar();
}

export function connectRxCloud(store) {
  const { F, family } = store;
  const col = F.collection(family, 'rx');
  cloud = { F, col };
  const flag = 'rx-migrated';
  F.onSnapshot(col, { includeMetadataChanges: true }, (snap) => {
    if (!localStorage.getItem(flag)) {
      if (snap.metadata.fromCache) return;
      const ids = new Set(snap.docs.map((d) => d.id));
      for (const r of list) if (!ids.has(r.id)) F.setDoc(F.doc(col, r.id), r).catch(console.error);
      localStorage.setItem(flag, '1');
    }
    list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    saveLocal();
    ctx.rerender();
  }, console.error);
}

async function put(r) {
  const i = list.findIndex((x) => x.id === r.id);
  if (i >= 0) list[i] = r; else list.push(r);
  saveLocal();
  if (cloud) { try { await cloud.F.setDoc(cloud.F.doc(cloud.col, r.id), r); } catch (e) { console.error(e); ctx.toast('השמירה בענן נכשלה'); } }
}
async function remove(id) {
  list = list.filter((x) => x.id !== id);
  saveLocal();
  if (cloud) { try { await cloud.F.deleteDoc(cloud.F.doc(cloud.col, id)); } catch (e) { console.error(e); } }
}

// ---------- status ----------
function daysLeft(r) {
  const today = new Date(`${ymd(new Date())}T12:00`);
  return Math.round((new Date(`${r.expiry}T12:00`) - today) / DAY);
}
const inWindow = (r) => !r.done && r.expiry && daysLeft(r) <= (r.lead || 14);
export function rxDue() { return list.filter(inWindow).sort((a, b) => a.expiry.localeCompare(b.expiry)); }
function leftText(r) {
  const n = daysLeft(r);
  if (n < 0) return `פג לפני ${-n === 1 ? 'יום' : `${-n} ימים`}`;
  if (n === 0) return 'פג היום';
  if (n === 1) return 'נגמר מחר';
  return `נגמר בעוד ${n} ימים`;
}

// ---------- page ----------
export function renderRx(main) {
  const { esc } = ctx;
  lsSet('rxTried', true); // the "try me" bubble is gone for good on this phone
  const items = list.slice().sort((a, b) => (a.done - b.done) || (a.expiry || '').localeCompare(b.expiry || ''));
  let html = `<button class="primary full-list" data-act="rxAdd" data-new="rxAdd-8.5"><i class="ti ti-plus"></i> מרשם חדש</button>`;
  if (!items.length) html += `<div class="card dr-empty">עוד אין מרשמים. לוחצים "מרשם חדש", רושמים את שם התרופה, מתי התקבל ועד מתי הוא בתוקף.</div>`;
  const active = items.filter((r) => !r.done), done = items.filter((r) => r.done);
  if (active.length) html += `<div class="sec-label"><i class="ti ti-file-certificate"></i> בתוקף</div><div class="card rx-list">` + active.map(card).join('') + `</div>`;
  if (done.length) html += `<div class="sec-label"><i class="ti ti-history"></i> חודשו</div><div class="card rx-list">` + done.slice(0, 50).map(card).join('') + `</div>`;
  main.innerHTML = html;

  function card(r) {
    const due = inWindow(r), n = daysLeft(r);
    const lead = LEADS.find((l) => l.d === (r.lead || 14))?.t || `${r.lead} ימים`;
    return `<div class="rx-row ${due ? 'due' : ''} ${r.done ? 'done' : ''}">
      <div class="rx-main" data-act="rxEdit" data-id="${esc(r.id)}">
        <div class="rx-name">${esc(r.name)} <i class="ti ti-pencil edit-hint"></i></div>
        <div class="sub">התקבל ${dmy(r.received)} · בתוקף עד <b>${dmy(r.expiry)}</b></div>
        ${r.done ? `<div class="rx-ok"><i class="ti ti-check"></i> חודש${r.doneBy ? ` ע"י ${esc(r.doneBy)}` : ''}${r.doneAt ? ` ב-${new Date(r.doneAt).getDate()}.${new Date(r.doneAt).getMonth() + 1}` : ''}</div>`
          : `<div class="${due ? 'rx-warn' : 'rx-left'}">${due ? '<i class="ti ti-alert-triangle"></i> ' : ''}${leftText(r)}${!due && n > 0 ? ` · התראה ${lead} לפני` : ''}</div>`}
        ${r.note ? `<div class="sub">${esc(r.note)}</div>` : ''}
      </div>
      ${r.done ? `<button class="check" data-act="rxRenew" data-id="${esc(r.id)}"><i class="ti ti-plus"></i> מרשם חדש</button>`
        : `<button class="check ${due ? 'not' : 'todo'}" data-act="rxDone" data-id="${esc(r.id)}"><i class="ti ti-check"></i> בוצע</button>`}
      <button class="rx-del" data-act="rxDelRow" data-id="${esc(r.id)}" aria-label="מחק מרשם"><i class="ti ti-trash"></i></button>
    </div>`;
  }
}

function openDialog(r, renewOf) {
  const f = $('#rxForm');
  f.reset();
  f.dataset.id = r?.id || '';
  $('#rxTitle').textContent = r ? 'עריכת מרשם' : 'מרשם חדש';
  $('#rxError').textContent = '';
  f.rxName.value = r?.name || renewOf?.name || '';
  f.received.value = r?.received || ymd(new Date());
  f.expiry.value = r?.expiry || '';
  f.lead.value = String(r?.lead || renewOf?.lead || 14);
  f.note.value = r?.note || '';
  $('#rxDelete').hidden = !r;
  const names = new Set([...(ctx.medNames?.() || []), ...list.map((x) => x.name)]);
  $('#rxNames').innerHTML = [...names].map((n) => `<option value="${ctx.esc(n)}">`).join('');
  markChips();
  $('#rxDialog').showModal();
}
function markChips() {
  const f = $('#rxForm');
  document.querySelectorAll('#rxLeads [data-lead]').forEach((b) => b.classList.toggle('on', b.dataset.lead === f.lead.value));
  const base = f.received.value ? new Date(`${f.received.value}T12:00`) : new Date();
  document.querySelectorAll('#rxSpans [data-m]').forEach((b) => {
    const d = new Date(base); d.setMonth(d.getMonth() + Number(b.dataset.m));
    b.classList.toggle('on', f.expiry.value === ymd(d));
  });
}
async function save(e) {
  e.preventDefault();
  const f = $('#rxForm');
  const err = (t) => { $('#rxError').textContent = t; };
  const name = f.rxName.value.trim();
  if (!name) return err('כתוב את שם התרופה');
  if (!f.received.value) return err('בחר מתי התקבל המרשם');
  if (!f.expiry.value) return err('בחר עד מתי המרשם בתוקף, או לחץ חודש / חודשיים / 3 חודשים');
  if (f.expiry.value < f.received.value) return err('תאריך התפוגה לפני תאריך הקבלה');
  const old = list.find((x) => x.id === f.dataset.id);
  const r = {
    ...(old || {}),
    id: old?.id || `rx${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name, received: f.received.value, expiry: f.expiry.value,
    lead: Number(f.lead.value) || 14, note: f.note.value.trim(),
    by: old?.by || ctx.deviceName() || '', at: old?.at || Date.now(),
  };
  if (old && old.expiry !== r.expiry) { r.done = false; r.doneAt = null; r.doneBy = null; }
  if (!old) r.done = false;
  await put(r);
  $('#rxDialog').close();
  ctx.toast('המרשם נשמר');
  ctx.rerender();
}

export async function rxAction(act, el) {
  const id = el?.dataset?.id;
  const r = list.find((x) => x.id === id);
  if (act === 'rxAdd') { openDialog(null); return true; }
  if (act === 'rxEdit') { if (r) openDialog(r); return true; }
  if (act === 'rxRenew') { openDialog(null, r); return true; }
  if (act === 'rxDone') {
    if (!r) return true;
    await put({ ...r, done: true, doneAt: Date.now(), doneBy: ctx.deviceName() || '' });
    ctx.toast('סומן שהמרשם חודש. אפשר לרשום את המרשם החדש');
    ctx.rerender();
    return true;
  }
  // Delete from the list: first tap arms the button, a second tap within 3 seconds deletes
  if (act === 'rxDelRow') {
    if (!el.classList.contains('armed')) {
      document.querySelectorAll('.rx-del.armed').forEach((b) => { b.classList.remove('armed'); b.innerHTML = '<i class="ti ti-trash"></i>'; });
      el.classList.add('armed'); el.innerHTML = '<i class="ti ti-trash"></i> לחץ שוב למחיקה';
      clearTimeout(el._t);
      el._t = setTimeout(() => { el.classList.remove('armed'); el.innerHTML = '<i class="ti ti-trash"></i>'; }, 3000);
      return true;
    }
    clearTimeout(el._t);
    await remove(id);
    ctx.toast('המרשם נמחק');
    ctx.rerender();
    return true;
  }
  if (act === 'rxDel') {
    const fid = $('#rxForm').dataset.id;
    if (fid && confirm('למחוק את המרשם?')) { await remove(fid); $('#rxDialog').close(); ctx.rerender(); }
    return true;
  }
  return false;
}

// ---------- floating bar ----------
// Thin bar above the bottom bar. Swipe it right (or left) to hide it for 24 hours on this phone;
// it comes back until someone presses "בוצע" on that prescription.
function snoozed() { return ls('rxSnooze', {}); }
function visibleDue() {
  const s = snoozed(), now = Date.now();
  return rxDue().filter((r) => !(s[r.id] > now));
}
export function renderRxBar(view) {
  const bar = $('#rxBar');
  if (!bar || !ctx) return;
  const due = ctx.alertsOff() || view === 'rx' ? [] : visibleDue();
  document.body.classList.toggle('rxbar-on', due.length > 0);
  if (!due.length) { bar.hidden = true; return; }
  const r = due[0];
  bar.hidden = false;
  bar.style.transform = ''; bar.style.opacity = '';
  bar.innerHTML = `<i class="ti ti-file-alert"></i><span class="rxb-text"><b>מרשם:</b> ${ctx.esc(r.name)} · ${leftText(r)}${due.length > 1 ? ` <span class="rxb-more">+${due.length - 1}</span>` : ''}</span><i class="ti ti-chevrons-right rxb-hint"></i>`;
}
function initBar() {
  const bar = $('#rxBar');
  let x0 = null, dx = 0, moved = false;
  bar.addEventListener('pointerdown', (e) => { x0 = e.clientX; dx = 0; moved = false; bar.setPointerCapture(e.pointerId); bar.style.transition = 'none'; });
  bar.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    dx = e.clientX - x0;
    if (Math.abs(dx) > 6) moved = true;
    bar.style.transform = `translateX(${dx}px)`;
    bar.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 260));
  });
  const end = () => {
    if (x0 == null) return;
    x0 = null;
    bar.style.transition = 'transform .2s, opacity .2s';
    if (Math.abs(dx) > 90) {
      bar.style.transform = `translateX(${dx > 0 ? 120 : -120}%)`; bar.style.opacity = '0';
      const s = snoozed(), until = Date.now() + DAY;
      for (const r of visibleDue()) s[r.id] = until;
      lsSet('rxSnooze', s);
      setTimeout(() => { bar.hidden = true; document.body.classList.remove('rxbar-on'); }, 200);
      ctx.toast('ההתראה תחזור בעוד 24 שעות');
    } else {
      bar.style.transform = ''; bar.style.opacity = '';
      if (!moved) ctx.go('rx');
    }
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}

// ---------- phone notification (once per 24h per prescription, unless swiped away) ----------
export function checkRxAlerts() {
  if (!ctx || ctx.alertsOff()) return;
  const sent = ls('rxNotified', {}), now = Date.now();
  for (const r of visibleDue()) {
    if (sent[r.id] && now - sent[r.id] < DAY) continue;
    sent[r.id] = now;
    ctx.notify(`מרשם צריך חידוש: ${r.name}`, `${leftText(r)} (בתוקף עד ${dmy(r.expiry)}). כשמחדשים, לוחצים "בוצע" בעמוד המרשמים.`, `rx-${r.id}`);
  }
  lsSet('rxNotified', sent);
}
// Is there a prescription for this medication that is still valid after `afterYmd` (the day the stock runs out)?
// Returns { ok, until } — until = the latest expiry found for this medication (or null if none was ever written).
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const firstWord = (s) => norm(s).split(' ')[0];
function sameMed(a, b) {
  const x = norm(a), y = norm(b);
  return !!x && !!y && (x === y || x.startsWith(y) || y.startsWith(x) || firstWord(x) === firstWord(y));
}
export function rxCover(medName, afterYmd) {
  const mine = list.filter((r) => r.expiry && sameMed(r.name, medName));
  if (!mine.length) return { ok: false, until: null };
  const until = mine.map((r) => r.expiry).sort().pop();
  return { ok: until > afterYmd, until: dmy(until) };
}
export const rxTried = () => ls('rxTried', false);
