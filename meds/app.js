import { FIREBASE_CONFIG, FAMILY_CODE } from './config.js?v=10.0';
import { createLocalStore, createFirebaseStore } from './store.js?v=10.0';
import { initDocs, renderDocs, docsAction, connectDocsCloud } from './docs.js?v=10.0';
import { initDoctors, renderDoctors, doctorsAction, upcomingBanner, openDoctorCard, loadDoctors, connectDoctorsCloud, apptText, checkApptReminders } from './doctors.js?v=10.5';
import { initReport, openReport, setSends, shareWeeklyPdf, sharePdf } from './report.js?v=10.4';
import { initNotes, renderNotes, notesAction, connectNotesCloud, unreadCount } from './notes.js?v=10.3';
import { initVitals, renderVitals, vitalsAction, connectVitalsCloud, latestBp, allVitals, TYPES as VTYPES, valueText as vText } from './vitals.js?v=10.4';
import { initRx, renderRx, rxAction, connectRxCloud, rxDue, renderRxBar, checkRxAlerts, rxTried, rxCover } from './rx.js?v=10.0';
import { initStock, renderStock, stockAction, stockBanner, checkLowStock, lowMeds } from './stock.js?v=10.2';

// ---------- helpers ----------
const $ = (s) => document.querySelector(s);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const nowHM = () => { const n = new Date(); return `${pad(n.getHours())}:${pad(n.getMinutes())}`; };
const keyOf = (date, medId, time) => `${date}_${medId}_${time.replace(':', '')}`;
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const hmOf = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const num = (n) => String(Math.round(n * 10) / 10);

const FORMS = {
  tablet: { one: 'טבליה', many: 'טבליות', icon: 'ti-pill' },
  capsule: { one: 'קפסולה', many: 'קפסולות', icon: 'ti-capsule' },
  drops: { one: 'טיפה', many: 'טיפות', icon: 'ti-droplet' },
  injection: { one: 'זריקה', many: 'זריקות', icon: 'ti-vaccine' },
  liquid: { one: 'מ"ל', many: 'מ"ל', icon: 'ti-bottle' },
  patch: { one: 'מדבקה', many: 'מדבקות', icon: 'ti-bandage' },
  oxygen: { one: 'ליטר לדקה', many: 'ליטר לדקה', icon: 'ti-lungs' },
};
const formOf = (m) => FORMS[m.form] || FORMS.tablet;
// Fentanyl-type patches: strength per patch in mcg/hour, as printed on the packet (12/25/50/75/100)
const patchText = (m) => (m.form === 'patch' && m.patches?.length
  ? `${m.patches.join(' + ')} מק"ג/שעה${m.patches.length > 1 ? ` (סה"כ ${m.patches.reduce((a, b) => a + b, 0)})` : ''}` : '');
const amount = (m, n) => `${num(n)} ${n === 1 ? formOf(m).one : formOf(m).many}${patchText(m) && n === (m.dose || 1) ? ` · ${patchText(m)}` : ''}`;
const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const LOW_STOCK = 5;
const SNOOZE_MIN = 10;
const APP_VERSION = '10.5'; // also update ?v= in index.html
$('#ver').textContent = `גרסה ${APP_VERSION}`;

// ---------- updates from inside the app ----------
let newVersion = null;
async function latestVersion() {
  try {
    const t = await fetch(`app.js?check=${Date.now()}`, { cache: 'no-store' }).then((r) => r.text());
    return t.match(/APP_VERSION = '([\d.]+)'/)?.[1] || null;
  } catch { return null; }
}
// Versions 45–47 were a short-lived running count; they equal 5.3–5.5.
const normVer = (v) => (/^\d+$/.test(v) && Number(v) >= 45 ? `5.${Number(v) - 42}` : v);
const newer = (a, b) => { a = normVer(a); b = normVer(b); const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function checkUpdate(showResult = false) {
  const v = await latestVersion();
  if (v && newer(v, APP_VERSION)) { newVersion = v; $('#ver').innerHTML = `גרסה ${APP_VERSION} · <b>יש עדכון</b>`; render(); }
  else if (showResult) toast(v ? 'יש לך את הגרסה האחרונה' : 'אין חיבור לאינטרנט');
  return newVersion;
}
// Clear the stored app files and load the newest version. Data (meds, marks, summaries) is not touched.
// Update meter: a small colourful bar at the top showing progress and time until the update finishes.
const meter = {
  el: null, t0: 0, timer: null,
  show(label) {
    if (!this.el) {
      this.el = document.createElement('div');
      this.el.className = 'upd-meter';
      this.el.innerHTML = '<div class="upd-row"><span class="upd-label"></span><span class="upd-pct"></span></div><div class="upd-track"><div class="upd-fill"></div></div><div class="upd-time"></div>';
      document.body.appendChild(this.el);
    }
    this.el.classList.remove('done', 'hide');
    this.t0 = performance.now();
    this.el.querySelector('.upd-label').textContent = label;
    this.set(0);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 100);
  },
  set(p) {
    this.p = p;
    this.el.querySelector('.upd-fill').style.width = `${Math.round(p)}%`;
    this.el.querySelector('.upd-pct').textContent = `${Math.round(p)}%`;
    this.tick();
  },
  tick() {
    if (this.pulling) { this.el.querySelector('.upd-time').textContent = 'שחרר כשהפס מלא'; return; }
    const sec = (performance.now() - this.t0) / 1000;
    const left = this.p > 5 && this.p < 100 ? Math.max(0, sec * (100 - this.p) / this.p) : null;
    this.el.querySelector('.upd-time').textContent = `${sec.toFixed(1)} שנ׳${left != null ? ` · עוד כ-${left.toFixed(1)} שנ׳` : ''}`;
  },
  done(label, sec, what = 'העדכון', hideAfter = 3500) {
    clearInterval(this.timer);
    this.el.classList.add('done');
    this.el.querySelector('.upd-label').textContent = label;
    this.el.querySelector('.upd-fill').style.width = '100%';
    this.el.querySelector('.upd-pct').textContent = '✓';
    this.el.querySelector('.upd-time').textContent = sec != null ? `${what} לקח ${sec.toFixed(1)} שנ׳` : '';
    setTimeout(() => this.el.classList.add('hide'), hideAfter);
  },
  hide() { clearInterval(this.timer); if (this.el) this.el.classList.add('hide'); },
};

// Download the new version's files with progress, clear the old stored app, reload. Data is not touched.
async function hardUpdate() {
  const target = newVersion || (await latestVersion()) || '';
  meter.show(`מעדכן לגרסה ${target}…`);
  const started = Date.now();
  const get = (u) => fetch(u, { cache: 'reload' }).then((r) => r.text()).catch(() => '');
  try {
    const html = await get(`index.html?u=${Date.now()}`);
    meter.set(10);
    const files = new Set([...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css|json|png)(?:\?[^"]*)?)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u)));
    const appSrc = [...files].find((f) => f.startsWith('app.js'));
    if (appSrc) {
      const app = await get(appSrc);
      for (const m of app.matchAll(/from '\.\/([^']+)'/g)) files.add(m[1]);
    }
    files.add('sw.js');
    const list = [...files];
    let n = 0;
    await Promise.all(list.map((f) => get(f).then(() => { n++; meter.set(10 + (n / list.length) * 75); })));
    for (const r of (await navigator.serviceWorker?.getRegistrations()) || []) await r.unregister();
    meter.set(92);
    for (const k of await caches.keys()) await caches.delete(k);
    meter.set(100);
  } catch { /* still reload */ }
  try { sessionStorage.setItem('updated', JSON.stringify({ from: APP_VERSION, started })); } catch { /* ignore */ }
  setTimeout(() => location.replace(`${location.pathname}?v=${Date.now()}`), 250);
}
// After the reload: finish the meter with the total time.
let refreshMeter = null; // set when the page was refreshed: finished once the data has arrived
try {
  const u = JSON.parse(sessionStorage.getItem('updated') || 'null');
  const pulled = Number(sessionStorage.getItem('refreshing') || 0);
  const nav = performance.getEntriesByType?.('navigation')?.[0];
  if (u) {
    sessionStorage.removeItem('updated');
    meter.show('');
    meter.done(`עודכן לגרסה ${APP_VERSION}`, (Date.now() - u.started) / 1000);
  } else if (pulled || nav?.type === 'reload') {
    sessionStorage.removeItem('refreshing');
    const t0 = pulled || (performance.timeOrigin || Date.now());
    meter.show('מרענן…');
    meter.t0 -= Date.now() - t0;
    meter.set(60);
    refreshMeter = () => { meter.set(100); meter.done('הדף רוענן', (Date.now() - t0) / 1000, 'הרענון', 900); refreshMeter = null; };
    setTimeout(() => refreshMeter?.(), 8000); // never leave it hanging
  }
} catch { /* ignore */ }

// Pull down from the top of the page to refresh, with the same meter.
(() => {
  let y0 = null, pct = 0;
  const blocked = () => document.body.classList.contains('locked') || document.querySelector('dialog[open]');
  document.addEventListener('touchstart', (e) => {
    // Never in the chat: pulling down there means reading older messages
    y0 = view !== 'notes' && window.scrollY <= 0 && !blocked() && e.touches.length === 1 ? e.touches[0].clientY : null;
    pct = 0;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const dy = e.touches[0].clientY - y0;
    if (dy < 15 || window.scrollY > 0) { if (pct) { meter.hide(); pct = 0; } return; }
    if (!pct) { meter.show('משוך לרענון'); meter.pulling = true; }
    pct = Math.min(100, (dy - 15) / 1.3);
    meter.set(pct);
    meter.el.querySelector('.upd-label').textContent = pct >= 100 ? 'שחרר לרענון ↻' : 'משוך לרענון';
  }, { passive: true });
  document.addEventListener('touchend', () => {
    if (y0 == null) return;
    y0 = null;
    meter.pulling = false;
    if (pct >= 100) {
      meter.el.querySelector('.upd-label').textContent = 'מרענן…';
      try { sessionStorage.setItem('refreshing', String(Date.now())); } catch { /* ignore */ }
      setTimeout(() => location.reload(), 150);
    } else if (pct) meter.hide();
    pct = 0;
  });
})();
const updateBanner = () => newVersion
  ? `<div class="sync update" data-act="doUpdate"><i class="ti ti-download"></i> גרסה ${newVersion} מוכנה · <b>לחץ לעדכון</b></div>` : '';
$('#ver').addEventListener('click', async () => { if (newVersion || await checkUpdate(true)) hardUpdate(); });

// ---------- state ----------
let S = { meds: {}, log: {} };
let view = 'home';
// Page history: every page remembers where you came from, back steps one page at a time until the home screen.
// Uses the browser history, so the phone's own back button/gesture works the same way.
const navDepth = () => history.state?.depth || 0;
function go(v) {
  if (!v || v === view) return;
  view = v; dayOffset = 0;
  history.pushState({ view: v, depth: navDepth() + 1 }, '');
  render(); window.scrollTo(0, 0);
}
function goBack() {
  if (navDepth() > 0) history.back();
  else if (view !== 'home') { view = 'home'; render(); window.scrollTo(0, 0); }
}
function goHome() {
  if (navDepth() > 0) history.go(-navDepth());
  else { view = 'home'; render(); window.scrollTo(0, 0); }
}
history.replaceState({ view: 'home', depth: 0 }, '');
// After a refresh or an update, come back to the page that was open instead of the home screen
try {
  const last = JSON.parse(sessionStorage.getItem('lastView') || 'null');
  sessionStorage.removeItem('lastView');
  if (last?.view && last.view !== 'home' && Date.now() - last.at < 60000) {
    view = last.view;
    history.pushState({ view, depth: 1 }, '');
  }
} catch { /* ignore */ }
window.addEventListener('pagehide', () => { try { sessionStorage.setItem('lastView', JSON.stringify({ view, at: Date.now() })); } catch { /* ignore */ } });
window.addEventListener('popstate', (e) => {
  const open = document.querySelector('dialog[open]');
  if (open) { // phone back with a window open: close the window, stay on the page
    open.close();
    history.pushState({ view, depth: navDepth() + 1 }, '');
    return;
  }
  view = e.state?.view || 'home'; dayOffset = 0;
  render(); window.scrollTo(0, 0);
});
let dayOffset = 0;
let sync = { mode: 'local', status: 'ok', msg: '' };
let store;
let editingId = null;

const deviceName = () => LS.get('deviceName', '');

// ---------- data access ----------
function activeMeds() {
  return Object.values(S.meds).filter((m) => m.active !== false)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'he'));
}
// Repeat: every day, or once a week / month / year counted from the start date.
const REPEATS = { daily: 'כל יום', weekly: 'פעם בשבוע', monthly: 'פעם בחודש', yearly: 'פעם בשנה' };
function dueOn(m, date, depth = 0) {
  if (m.start && date < m.start) return false;
  if (m.end && date > m.end) return false;
  // Only on the days another medication is taken (e.g. only during chemo)
  if (m.withMed && depth < 3) {
    const other = S.meds[m.withMed];
    if (!other || other.active === false || !dueOn(other, date, depth + 1)) return false;
  }
  const r = m.repeat || 'daily';
  if (r === 'daily' || !m.start) return true;
  const d = new Date(date + 'T12:00'), s = new Date(m.start + 'T12:00');
  if (r === 'd2' || r === 'd3') return Math.round((d - s) / 864e5) % Number(r[1]) === 0;
  if (r === 'weekly') return d.getDay() === s.getDay();
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const sameDay = d.getDate() === Math.min(s.getDate(), lastDay); // 31st → last day of shorter months
  if (r === 'monthly') return sameDay;
  if (r === 'yearly') return sameDay && d.getMonth() === s.getMonth();
  return true;
}
function repeatText(m) {
  const r = m.repeat || 'daily';
  if (r === 'daily' || !m.start) return '';
  const s = new Date(m.start + 'T12:00');
  if (r === 'd2') return 'כל יומיים';
  if (r === 'd3') return `כל 3 ימים (מ-${s.getDate()}.${s.getMonth() + 1})`;
  if (r === 'weekly') return `פעם בשבוע (יום ${DAYS[s.getDay()]})`;
  if (r === 'monthly') return `פעם בחודש (ב-${s.getDate()} לחודש)`;
  return `פעם בשנה (${s.getDate()}.${s.getMonth() + 1})`;
}
function slotsFor(date) {
  const out = [];
  for (const m of activeMeds()) {
    if (m.prn || !dueOn(m, date)) continue;
    for (const t of m.times || []) out.push({ time: t, med: m });
  }
  out.sort((a, b) => a.time.localeCompare(b.time) || a.med.name.localeCompare(b.med.name, 'he'));
  return out;
}
function isLate(date, time) {
  const today = ymd(new Date());
  return date < today || (date === today && time <= nowHM());
}

// ---------- patients (אבא, אמא…) ----------
// Each patient has everything separately (meds, log, vitals, stock, prescriptions, doctors, summaries);
// only the chat is shared. Switching patient reloads the app with that patient's data.
const PID = window.PATIENT || 'main';
const PCOLORS = ['#4E8B6E', '#7A5BB0', '#3A6A9E', '#C0553F', '#A8741F', '#B0406A'];
const DEFAULT_PATIENTS = [{ id: 'main', name: 'אבא', color: '#4E8B6E', order: 0 }, { id: 'ima', name: 'אמא', color: '#7A5BB0', order: 1 }];
let patients = LS.get('patientsCache', null) || DEFAULT_PATIENTS;
const curPatient = () => patients.find((p) => p.id === PID) || { id: PID, name: window.PNAME || '', color: PCOLORS[0] };
document.documentElement.style.setProperty('--pcolor', curPatient().color);
const shadow = {}; // other patients' meds + today's log, for their red badge and their reminders
function switchPatient(id) {
  if (id === PID) return;
  LS.set('patient', id);
  location.reload();
}
function pendingIn(data) {
  if (!data) return 0;
  const save = S; S = data;
  try { const today = ymd(new Date()); return slotsFor(today).filter((x) => isLate(today, x.time) && !S.log[keyOf(today, x.med.id, x.time)]).length; }
  finally { S = save; }
}
function patientSwitcher() {
  if (!patients.length) return '';
  const other = patients.find((p) => p.id !== PID);
  return `<div class="p-switch">${patients.map((p) => {
    const n = p.id === PID ? 0 : pendingIn(shadow[p.id]);
    return `<button class="p-pill${p.id === PID ? ' on' : ''}" style="--pc:${esc(p.color)}" data-act="patient" data-pid="${esc(p.id)}"${p === other ? ' data-new="patients-10.0"' : ''}>
      <span class="p-dot">${esc((p.name || '?')[0])}</span><span class="p-name">${esc(p.name)}</span>${n ? `<b class="p-badge">${n > 9 ? '9+' : n}</b>` : ''}</button>`;
  }).join('')}<button class="p-add" data-act="patientAdd" aria-label="מטופל חדש"><i class="ti ti-user-plus"></i></button></div>`;
}
function openPatientAdd() {
  let d = $('#patientDialog');
  if (!d) {
    d = document.createElement('dialog'); d.id = 'patientDialog';
    d.innerHTML = `<form method="dialog" class="doc-form"><h2><i class="ti ti-user-plus"></i> מטופל חדש</h2>
      <label>שם<input name="pname" maxlength="20" placeholder="למשל: סבתא" autocomplete="off"></label>
      <div class="field-label">צבע</div><div class="p-colors">${PCOLORS.map((c, i) => `<button type="button" data-c="${c}" style="background:${c}"${i === 2 ? ' class="on"' : ''}></button>`).join('')}</div>
      <p class="form-error" id="pErr"></p>
      <div class="dialog-actions"><button value="ok" class="primary">הוסף</button><button value="cancel" class="ghost" formnovalidate>ביטול</button></div></form>`;
    document.body.appendChild(d);
    d.querySelector('.p-colors').onclick = (e) => { const b = e.target.closest('[data-c]'); if (!b) return; d.querySelectorAll('.p-colors button').forEach((x) => x.classList.toggle('on', x === b)); };
    d.addEventListener('close', async () => {
      if (d.returnValue !== 'ok') return;
      const name = d.querySelector('[name=pname]').value.trim();
      if (!name) return;
      const color = d.querySelector('.p-colors .on')?.dataset.c || PCOLORS[2];
      const p = { id: 'p' + Date.now().toString(36), name, color, order: patients.length };
      patients = [...patients, p]; LS.set('patientsCache', patients);
      if (store?.root) { try { await store.F.setDoc(store.F.doc(store.F.collection(store.root, 'patients'), p.id), p); } catch (e) { console.error(e); } }
      toast(`${name} נוסף/ה. לחיצה על השם עוברת אליו/ה`);
      render();
    });
  }
  d.querySelector('[name=pname]').value = '';
  d.returnValue = '';
  d.showModal();
}
function connectPatients(store) {
  const { F } = store;
  const col = F.collection(store.root, 'patients');
  F.onSnapshot(col, (snap) => {
    if (snap.metadata.fromCache && !snap.size) return;
    if (!snap.size) { for (const p of DEFAULT_PATIENTS) F.setDoc(F.doc(col, p.id), p).catch(console.error); return; }
    patients = snap.docs.map((d) => ({ ...d.data(), id: d.id })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
    LS.set('patientsCache', patients);
    document.documentElement.style.setProperty('--pcolor', curPatient().color);
    watchOthers(store);
    render();
  }, console.error);
}
const watching = new Set();
function watchOthers(store) {
  const { F } = store;
  const today = ymd(new Date());
  for (const p of patients) {
    if (p.id === PID || watching.has(p.id)) continue;
    watching.add(p.id);
    const base = p.id === 'main' ? store.root : F.doc(F.collection(store.root, 'patients'), p.id);
    shadow[p.id] = { meds: {}, log: {} };
    F.onSnapshot(F.collection(base, 'meds'), (snap) => {
      const m = {}; snap.forEach((d) => { m[d.id] = d.data(); });
      shadow[p.id] = { ...shadow[p.id], meds: m };
      if (view === 'home') render();
    }, console.error);
    F.onSnapshot(F.query(F.collection(base, 'log'), F.where('date', '==', today)), (snap) => {
      const l = {}; snap.forEach((d) => { l[d.id] = d.data(); });
      shadow[p.id] = { ...shadow[p.id], log: l };
      if (view === 'home') render();
      checkReminders();
    }, console.error);
  }
}
// Reminders for the other patients too (named), while this phone shows one patient
function checkShadowReminders() {
  if (remindersOff() || !('Notification' in window) || Notification.permission !== 'granted') return;
  const now = new Date(), today = ymd(now), hm = nowHM();
  const sent = LS.get('shadowSent', {});
  for (const p of patients) {
    if (p.id === PID || !shadow[p.id]) continue;
    const save = S; S = shadow[p.id];
    try {
      const due = new Map();
      for (const { time, med } of slotsFor(today)) {
        if (time > hm) continue;
        const [h, m] = time.split(':').map(Number);
        const minsLate = (now - new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m)) / 60000;
        const k = `${p.id}|${keyOf(today, med.id, time)}`;
        if (S.log[keyOf(today, med.id, time)] || sent[k] || minsLate > 90) continue;
        sent[k] = Date.now();
        if (!due.has(time)) due.set(time, []);
        due.get(time).push(med);
      }
      for (const [time, meds] of due) notify(`${p.name} – הגיע הזמן לתרופות (${time})`, meds.map((m) => `${m.name} – ${amount(m, m.dose || 1)}`).join('\n'), `meds-${p.id}-${today}-${time}`, [], true);
    } finally { S = save; }
  }
  for (const k of Object.keys(sent)) if (sent[k] < Date.now() - 2 * 864e5) delete sent[k];
  LS.set('shadowSent', sent);
}

// ---------- home screen: app-style tiles ----------
// Each kind of alert has its own on/off switch, per phone
const ALERTS = [
  { key: 'remindersOff', label: 'שעת תרופה', icon: 'ti-pill', desc: 'תזכורת כשמגיע הזמן לתת' },
  { key: 'givenAlertsOff', label: 'מישהו נתן תרופה', icon: 'ti-circle-check', desc: 'כשמישהו אחר מסמן שנתן' },
  { key: 'apptAlertsOff', label: 'פגישות וליווי', icon: 'ti-stethoscope', desc: 'למלווה: ערב לפני ושעתיים לפני' },
  { key: 'stockAlertsOff', label: 'מלאי נגמר', icon: 'ti-package', desc: 'כשתרופה עומדת להיגמר' },
  { key: 'rxAlertsOff', label: 'מרשם נגמר', icon: 'ti-file-certificate', desc: 'לפני שמרשם מפסיק להיות בתוקף' },
];
async function toggleAlert(key) {
  const off = !LS.get(key, false);
  LS.set(key, off);
  if (off && key === 'remindersOff') {
    try { const reg = await navigator.serviceWorker?.getRegistration(); (await reg?.getNotifications() || []).forEach((n) => n.close()); } catch { /* ignore */ }
  }
  const a = ALERTS.find((x) => x.key === key);
  toast(`${a.label}: ${off ? 'ההתראות כבויות בטלפון הזה' : 'ההתראות פעילות'}`);
  if (!off && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  render();
}
function renderHome() {
  const today = ymd(new Date());
  const pending = slotsFor(today).filter((s) => isLate(today, s.time) && !S.log[keyOf(today, s.med.id, s.time)]).length;
  const low = lowMeds().length;
  const unread = unreadCount();
  const docsNext = loadDoctors().filter((d) => d.date && d.date >= today).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))[0];
  const now = new Date();
  const tiles = [
    { v: 'today', icon: 'ti-list-check', label: 'היום', c: 't-green', badge: pending, sub: pending ? `${pending} לא נלקחו` : 'הכל בסדר' },
    { v: 'notes', icon: 'ti-message-circle', label: 'הודעות', c: 't-teal', dot: unread > 0 },
    { v: 'vitals', isNew: 'vitals-8.8', icon: 'ti-heart-rate-monitor', label: 'מדדים', c: 't-coral', lead: 'vSum-10.4', sub: latestBp() },
    { v: 'meds', icon: 'ti-stethoscope', label: 'טיפול', c: 't-blue', lead: loadDoctors().length ? 'visit-10.4' : '', sub: docsNext ? `פגישה ${docsNext.date === today ? 'היום' : docsNext.date.split('-').reverse().slice(0, 2).join('.')}` : '' },
    { v: 'stock', icon: 'ti-package', label: 'מלאי', c: 't-amber', badge: low, sub: low ? `${low} חוסרים` : '' },
    { v: 'progress', icon: 'ti-chart-bar', label: 'התקדמות', c: 't-purple' },
    { v: 'docs', icon: 'ti-file-description', label: 'סיכומים', c: 't-gray' },
    { v: 'rx', icon: 'ti-file-certificate', label: 'מרשמים', c: 't-rose', badge: rxDue().length, sub: rxDue().length ? `${rxDue().length} לחידוש` : '', isNew: 'rx-8.5' },
    { v: 'settings', icon: 'ti-settings', label: 'הגדרות', c: 't-slate' },
  ];
  main.innerHTML = patientSwitcher() + `<div class="home-date">יום ${DAYS[now.getDay()]} · ${now.getDate()}.${now.getMonth() + 1}.${now.getFullYear()}${deviceName() ? ` · שלום ${esc(deviceName())}` : ''}</div>
    ${updateBanner()}${stockBanner()}
    <div class="home-grid">${tiles.map((t) => `<button class="home-tile" data-act="go" data-view="${t.v}"${t.isNew ? ` data-new="${t.isNew}"` : ''}${t.lead ? ` data-lead="${t.lead}"` : ''}>
      <span class="home-ic ${t.c}"><i class="ti ${t.icon}"></i>${t.badge ? `<b class="home-badge">${t.badge > 9 ? '9+' : t.badge}</b>` : t.dot ? '<b class="home-badge dot"></b>' : ''}</span>
      <span class="home-label">${t.label}</span>${t.sub ? `<span class="home-sub">${esc(t.sub)}</span>` : ''}</button>`).join('')}</div>
    <div class="alerts-title"><i class="ti ti-bell"></i> התראות בטלפון הזה</div>
    <div class="card alerts-list">${ALERTS.map((a) => { const on = !LS.get(a.key, false); return `<button class="alert-row" data-act="alertToggle" data-key="${a.key}" role="switch" aria-checked="${on}">
      <i class="ti ${a.icon} al-ic"></i><span class="al-text"><b>${a.label}</b><small>${a.desc}</small></span><span class="tgl ${on ? 'on' : ''}"><span></span></span></button>`; }).join('')}</div>`;
}

// ---------- rendering ----------
const main = $('#main');

// "Try me" bubbles: anything new carries data-new="<key>"; it gets a bright bubble on this phone
// until it is tapped once, then it is gone for good. New features get a key; inner buttons too.
const newSeen = () => new Set(LS.get('newSeen', []));
function markNew() {
  if (rxTried()) { const s0 = newSeen(); if (!s0.has('rx-8.5')) { s0.add('rx-8.5'); LS.set('newSeen', [...s0]); } }
  const seen = newSeen();
  // data-lead: a bubble on the way to something new; stays until the new thing itself is tapped
  document.querySelectorAll('[data-new], [data-lead]').forEach((el) => {
    const on = [el.dataset.new, el.dataset.lead].some((k) => k && !seen.has(k));
    el.classList.toggle('has-try', on);
    const b = el.querySelector(':scope > .try-me');
    if (on && !b) el.insertAdjacentHTML('afterbegin', `<span class="try-me${el.classList.contains('home-tile') ? '' : ' small'}">תנסה אותי! <i class="ti ti-hand-finger-down"></i></span>`);
    if (!on && b) b.remove();
  });
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-new]');
  if (!el) return;
  const s0 = newSeen(); s0.add(el.dataset.new); LS.set('newSeen', [...s0]);
  el.classList.remove('has-try'); el.querySelector(':scope > .try-me')?.remove();
}, true);
// ---------- "what's new" note: once per phone after each update ----------
// Add an entry here with every new version (newest first), in plain Hebrew.
const CHANGELOG = [
  { v: '10.5', items: ['הבועות הוורודות מופיעות כבר במסך הבית ומובילות עד לכפתור החדש'] },
  { v: '10.4', items: ['הבר התחתון קצר: הודעות, מדדים, טיפול ו"עוד". ב"עוד" נמצאים היום, מלאי, מרשמים, סיכומים והתקדמות', 'במדדים: סיכום לרופא, יומי, שבועי או חודשי, לשליחה בווטסאפ או כ-PDF', 'בכרטיס של כל רופא: "כתוב סיכום פגישה", וכל הסיכומים הקודמים נשמרים שם'] },
  { v: '10.3', items: ['בהודעות אפשר לגלול למעלה להודעות קודמות בלי שהאפליקציה תתרענן', 'אחרי רענון או עדכון חוזרים לאותו דף, ולא למסך הבית'] },
  { v: '10.2', items: ['במלאי: מתחת לכל תרופה רשום מתי עודכן לאחרונה, מי עדכן, ואם זו ספירה או קופסה שנוספה'] },
  { v: '10.1', items: ['בהודעות: כפתור קטן להעתקת הודעה (ליד הפח)'] },
  { v: '10.0', items: ['כמה מטופלים: למעלה במסך הבית בוחרים אבא או אמא, ולכל אחד יש הכל בנפרד – תרופות, מדדים, מלאי, מרשמים, טיפול וסיכומים', 'ההודעות משותפות לכולם', 'בועה אדומה על השם של המטופל השני = מנות שלא נלקחו אצלו', 'במדדים: שתייה ושתן במ״ל, עם סיכום יומי', 'כפתור + להוספת מטופל נוסף'] },
  { v: '9.4', items: ['הפתק "מה חדש" מראה רק את מה שעוד לא ראית מאז הפעם האחרונה'] },
  { v: '9.3', items: ['אחרי כל עדכון יופיע הפתק הזה ויספר מה חדש'] },
  { v: '9.2', items: ['"מרשמים" נוסף גם לבר התחתון'] },
  { v: '9.1', items: ['ברשימת המדדים, ליד כל אייקון כתוב בקטן מה הוא (סטורציה, דופק וכו׳)'] },
  { v: '9.0', items: ['במדדים, מתחת לכל ערך אחרון רשום מי מדד'] },
  { v: '8.9', items: ['כל דבר חדש מקבל בועה ורודה "תנסה אותי!" עד שלוחצים עליו'] },
  { v: '8.8', items: ['מסך המדדים חדש: הערך האחרון של כל מדד למעלה, ורשימה מסודרת לפי ימים', 'ערך חריג מופיע באדום'] },
  { v: '8.7', items: ['במלאי: עד מתי התרופה תספיק, והאם המרשם בתוקף עד אז'] },
  { v: '8.6', items: ['מחיקת מרשם בלחיצה כפולה על הפח'] },
  { v: '8.5', items: ['עמוד חדש: מרשמים – תאריך קבלה, תפוגה, והתראה לפני שנגמר', 'פס אדום קטן מתריע על מרשם שצריך לחדש (מחליקים אותו הצידה ל-24 שעות)'] },
];
const verNum = (v) => Number(v);
function showWhatsNew() {
  // Only what this phone hasn't seen since it was last opened. Phones from before this note existed:
  // guess the last version they ran from what it left behind; if unknown, only the latest update.
  let seen = LS.get('whatsNewSeen', null);
  if (seen === APP_VERSION) return;
  if (seen == null) seen = localStorage.getItem('newSeen') ? '8.9' : localStorage.getItem('rxLocal') ? '8.5' : null;
  const list = CHANGELOG.filter((c) => (seen == null ? c.v === APP_VERSION : verNum(c.v) > verNum(seen)));
  if (!list.length) { LS.set('whatsNewSeen', APP_VERSION); return; }
  let d = $('#whatsNew');
  if (!d) { d = document.createElement('dialog'); d.id = 'whatsNew'; document.body.appendChild(d); }
  d.innerHTML = `<div class="wn-note"><div class="wn-pin"></div>
    <h2><i class="ti ti-sparkles"></i> מה חדש</h2><div class="wn-ver">גרסה ${APP_VERSION}</div>
    ${list.map((c) => `<div class="wn-v">גרסה ${c.v}</div><ul>${c.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`).join('')}
    <button type="button" class="primary wn-ok">הבנתי</button></div>`;
  d.querySelector('.wn-ok').onclick = () => { LS.set('whatsNewSeen', APP_VERSION); d.close(); };
  d.addEventListener('cancel', (e) => e.preventDefault(), { once: true });
  d.showModal();
}
setTimeout(() => { if (document.querySelector('#lock:not([hidden])')) LS.set('whatsNewSeen', APP_VERSION); else showWhatsNew(); }, 900);

// The "more" sheet above the bottom bar
const MORE = [
  { v: 'today', icon: 'ti-list-check', label: 'היום', c: 't-green' },
  { v: 'stock', icon: 'ti-package', label: 'מלאי', c: 't-amber' },
  { v: 'rx', icon: 'ti-file-certificate', label: 'מרשמים', c: 't-rose' },
  { v: 'docs', icon: 'ti-file-description', label: 'סיכומים', c: 't-gray' },
  { v: 'progress', icon: 'ti-chart-bar', label: 'התקדמות', c: 't-purple' },
];
function openMore() {
  const due = rxDue().length;
  $('#moreGrid').innerHTML = MORE.map((m) => `<button type="button" class="more-tile${m.v === view ? ' on' : ''}" data-act="go" data-view="${m.v}">
    <span class="home-ic ${m.c}"><i class="ti ${m.icon}"></i>${m.v === 'rx' && due ? `<b class="home-badge">${due > 9 ? '9+' : due}</b>` : ''}</span><span class="home-label">${m.label}</span></button>`).join('');
  $('#moreSheet').showModal();
}
$('#moreSheet').addEventListener('click', (e) => { if (e.target === e.currentTarget || e.target.closest('[data-view]')) e.currentTarget.close(); });

function render() {
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.act === 'more' ? MORE.some((m) => m.v === view) : b.dataset.view === view));
  document.body.classList.toggle('home-view', view === 'home');
  renderRxBar(view);
  { const nb = document.querySelector('.rx-nb'); const n = rxDue().length; if (nb) { nb.hidden = !n; nb.textContent = n || ''; } }
  $('#fab').style.display = view === 'settings' || view === 'docs' || view === 'stock' || view === 'notes' || view === 'home' || view === 'vitals' || view === 'rx' ? 'none' : '';
  const titles = { rx: 'מרשמים', home: 'ניהול תרופות', vitals: 'מדדים', notes: 'הודעות', today: 'היום', progress: 'התקדמות', meds: 'טיפול', stock: 'מלאי', docs: 'סיכומי רופא', settings: 'הגדרות' };
  $('#title').innerHTML = esc(titles[view]) + (view !== 'home' && patients.length > 1 ? ` <span class="p-chip">${esc(curPatient().name)}</span>` : '');
  $('#topActions').innerHTML = (view === 'home' ? '' : `<button class="icon-btn back-btn" data-act="back" aria-label="חזרה לדף הקודם"><i class="ti ti-arrow-right"></i><span>חזרה</span></button><button class="icon-btn" data-act="home" aria-label="מסך הבית"><i class="ti ti-home"></i></button>`)
    + (view === 'settings' ? '' : `<button class="icon-btn" data-act="settings" aria-label="הגדרות"><i class="ti ti-settings"></i></button>`);
  queueMicrotask(markNew);
  ({ rx: () => renderRx(main), home: renderHome, vitals: () => renderVitals(main), notes: () => renderNotes(main), today: renderToday, progress: renderProgress, meds: renderMeds, stock: () => renderStock(main), docs: renderDocs, settings: renderSettings })[view]();
}

function syncBanner() {
  if (sync.mode === 'local') {
    const link = view === 'settings' ? '' : ` · <button class="link-btn" data-act="settings">חיבור טלפון שני</button>`;
    return `<div class="sync off"><i class="ti ti-device-mobile"></i> שמור רק בטלפון הזה${link}</div>`;
  }
  if (sync.status === 'err') return `<div class="sync err"><i class="ti ti-alert-triangle"></i> ${esc(sync.msg || 'בעיה בסנכרון')}</div>`;
  if (sync.status === 'offline') return `<div class="sync off"><i class="ti ti-cloud-off"></i> אין חיבור לענן כרגע · השינויים יסונכרנו כשיחזור</div>`;
  if (sync.status === 'connecting') return `<div class="sync"><i class="ti ti-loader-2"></i> מתחבר…</div>`;
  if (!navigator.onLine) return `<div class="sync off"><i class="ti ti-wifi-off"></i> אין אינטרנט · הסימונים יסונכרנו כשיחזור</div>`;
  return `<div class="sync"><i class="ti ti-cloud-check"></i> מסונכרן עם כל המשפחה</div>`;
}

function emptyState() {
  return `<div class="empty"><div class="big"><i class="ti ti-pill"></i></div>
    <h2>הוסף את התרופה הראשונה</h2><div>לחץ על "הוסף" למטה, הכנס שם, שעות וכמות.</div></div>`;
}

// Fold a time group on the Today screen; remembered on this phone until tapped again
const PARTS = [
  { key: 'morning', label: 'בוקר', icon: 'ti-sunrise', from: '05:00' },
  { key: 'noon', label: 'צהריים', icon: 'ti-sun', from: '12:00' },
  { key: 'afternoon', label: 'לקראת ערב', icon: 'ti-sun-low', from: '16:00' },
  { key: 'evening', label: 'ערב', icon: 'ti-sunset', from: '19:00' },
  { key: 'night', label: 'לילה', icon: 'ti-moon', from: '22:00' },
];
function partOf(t) {
  if (t < '05:00') return PARTS[4];
  return PARTS.slice().reverse().find((p) => t >= p.from);
}
const isFolded = (k) => (LS.get('folded', []) || []).includes(k);
function toggleFold(k) {
  const f = new Set(LS.get('folded', []) || []);
  f.has(k) ? f.delete(k) : f.add(k);
  LS.set('folded', [...f]);
  render();
}
// Patches that are not changed today still show, with the next change and a tap to edit
function patchUpcoming(date) {
  const list = activeMeds().filter((m) => m.form === 'patch' && !m.prn && !dueOn(m, date));
  if (!list.length) return '';
  return `<div class="part-head static"><i class="ti ti-bandage"></i><span>מדבקה</span><span class="part-times"></span></div><div class="card">` + list.map((m) => {
    const n = nextChange(m);
    return `<div class="dose"><div class="med-ic tap" data-act="edit" data-med="${esc(m.id)}"><i class="ti ti-bandage"></i></div>
      <div class="info"><div class="name tap" data-act="edit" data-med="${esc(m.id)}">${esc(m.name)} <i class="ti ti-pencil edit-hint"></i></div>
        <div class="sub">${esc(amount(m, m.dose || 1))}</div>
        <div class="next-change"><i class="ti ti-refresh"></i> לא מחליפים היום · החלפה הבאה ${nextText(n)}</div></div>
      <button class="check" data-act="edit" data-med="${esc(m.id)}"><i class="ti ti-pencil"></i> עדכון</button></div>`;
  }).join('') + `</div>`;
}
function renderToday() {
  const d = addDays(new Date(), dayOffset);
  const date = ymd(d);
  const label = dayOffset === 0 ? 'היום' : dayOffset === -1 ? 'אתמול' : dayOffset === 1 ? 'מחר'
    : d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' });
  let html = updateBanner() + (dayOffset === 0 ? stockBanner() : '') + (sync.mode === 'local' || (sync.status === 'ok' && navigator.onLine) ? '' : syncBanner());
  if (dayOffset === 0) { const appts = upcomingBanner(); if (appts) html += `<div class="sec-label"><i class="ti ti-stethoscope"></i> רופא</div>` + appts; }
  if (!remindersOff() && 'Notification' in window && Notification.permission !== 'granted') {
    html += Notification.permission === 'denied'
      ? `<div class="sync err"><i class="ti ti-bell-off"></i> התזכורות חסומות · <button class="link-btn" data-act="settings">איך מפעילים</button></div>`
      : `<div class="sync err"><i class="ti ti-bell-off"></i> התזכורות כבויות · <button class="link-btn" data-act="askNotif">הפעל תזכורות</button></div>`;
  }
  html += `<div class="sec-label"><i class="ti ti-pill"></i> תרופות</div><div class="day-nav">
    <button class="icon-btn" data-act="day" data-d="-1" aria-label="יום קודם"><i class="ti ti-chevron-right"></i></button>
    <span class="label">${esc(label)} · ${d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}</span>
    <button class="icon-btn" data-act="day" data-d="1" aria-label="יום הבא"><i class="ti ti-chevron-left"></i></button>
  </div>`;
  const slots = slotsFor(date);
  if (!activeMeds().length) { main.innerHTML = html + emptyState(); return; }
  if (!slots.length && !prnMeds(date).length) { main.innerHTML = html + `<div class="empty">אין תרופות ביום הזה</div>`; return; }

  const groups = new Map();
  for (const s of slots) { if (!groups.has(s.time)) groups.set(s.time, []); groups.get(s.time).push(s); }
  let curPart = null, partShut = false;
  for (const [time, items] of groups) {
    const part = partOf(time);
    if (part.key !== curPart) {
      curPart = part.key;
      partShut = isFolded(part.key);
      const pItems = slots.filter((x) => partOf(x.time).key === part.key);
      const pPending = pItems.filter((x) => !S.log[keyOf(date, x.med.id, x.time)]);
      const pLate = pPending.some((x) => isLate(date, x.time));
      const times = [...new Set(pItems.map((x) => x.time))];
      html += `<div class="part-head${partShut ? ' folded' : ''}${pLate ? ' late' : ''}" data-act="fold" data-key="${part.key}">
        <i class="ti ${part.icon}"></i><span>${part.label}</span><span class="part-times">${times.join(' · ')}</span><i class="ti ti-chevron-down fold-ic"></i></div>`;
      if (partShut) {
        const done = pItems.length - pPending.length;
        html += `<button class="fold-peek ${pLate ? 'late' : ''}" data-act="fold" data-key="${part.key}"><span>${pItems.length} מנות · ${done === pItems.length ? 'הכל נלקח ✓' : `${done} נלקחו, ${pPending.length} עוד לא`}</span><span class="fold-more">הצג <i class="ti ti-chevron-down"></i></span></button>`;
      }
    }
    if (partShut) continue;
    const pending = items.filter((s) => !S.log[keyOf(date, s.med.id, time)]);
    const late = pending.length > 0 && isLate(date, time);
    const snz = LS.get('snoozed', {});
    const until = Math.max(0, ...pending.map((s) => snz[keyOf(date, s.med.id, time)] || 0));
    const snoozedNow = until > Date.now();
    const canSnooze = late && date === ymd(new Date());
    html += `<div class="time-head ${late ? 'late' : ''}"><span>${time}${snoozedNow ? ` · נדחה עד ${hmOf(until)}` : late ? ' · עבר הזמן' : ''}</span>
      <span class="head-btns">${canSnooze ? (snoozedNow ? `<button class="unsnooze" data-act="unsnooze" data-time="${time}"><i class="ti ti-clock-x"></i> בטל דחייה</button>` : `<button data-act="snooze" data-time="${time}"><i class="ti ti-clock-pause"></i> דחה ${SNOOZE_MIN} דק׳</button>`) : ''}
      ${pending.length > 1 ? `<button data-act="all" data-time="${time}">אשר הכל</button>` : ''}</span></div>`;
    html += `<div class="card ${late ? 'late' : ''}">`;
    for (const { med } of items) {
      const k = keyOf(date, med.id, time);
      const e = S.log[k];
      const at = e?.at ? new Date(e.at) : null;
      const by = e ? `<div class="taken-by">נלקח${at ? ` ב-${pad(at.getHours())}:${pad(at.getMinutes())}` : ''}${e.by ? ` · סומן ב${esc(e.by)}` : ''}</div>` : '';
      html += `<div class="dose">
        <div class="med-ic tap" data-act="edit" data-med="${esc(med.id)}"><i class="ti ${formOf(med).icon}"></i></div>
        <div class="info"><div class="name tap" data-act="edit" data-med="${esc(med.id)}">${esc(med.name)} <i class="ti ti-pencil edit-hint"></i></div>
          <div class="sub">${esc(amount(med, med.dose || 1))}${med.note ? ` · ${esc(med.note)}` : ''}</div>${by}
          ${med.instr ? `<details class="instr"><summary><i class="ti ti-file-text"></i> הוראות</summary>
            <div class="instr-text">${esc(med.instr)}</div>${med.instrBy ? `<div class="instr-by">נכתב ע"י ${esc(med.instrBy)}</div>` : ''}</details>` : ''}</div>
        <button class="check ${e ? 'done' : 'not'}" data-act="toggle" data-med="${esc(med.id)}" data-time="${time}"
          aria-label="${e ? 'בטל סימון' : 'סמן שנלקח'}: ${esc(med.name)} ${time}"><i class="ti ti-${e ? 'check' : 'x'}"></i> ${med.form === 'patch' ? (e ? 'הוחלפה' : 'לא הוחלפה') : e ? 'נלקח' : 'לא נלקח'}</button>
      </div>`;
    }
    html += `</div>`;
  }
  main.innerHTML = html + patchUpcoming(date) + prnSection(date) + weeklySummary();
}

// ---------- "as needed" medications: no fixed times; each time one is given, record how much ----------
function prnMeds(date) {
  return activeMeds().filter((m) => m.prn && (!m.start || date >= m.start) && (!m.end || date <= m.end))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
}
function prnGiven(date, medId) {
  return Object.entries(S.log).filter(([, e]) => e.prn && e.date === date && e.medId === medId)
    .sort((a, b) => a[1].time.localeCompare(b[1].time));
}
function prnSection(date) {
  const meds = prnMeds(date);
  if (!meds.length) return '';
  const shut = isFolded('prn');
  let html = `<div class="part-head${shut ? ' folded' : ''}" data-act="fold" data-key="prn"><i class="ti ti-hand-finger"></i><span>לפי הצורך</span><span class="part-times"></span><i class="ti ti-chevron-down fold-ic"></i></div>`;
  if (shut) {
    const n = meds.reduce((c, m) => c + prnGiven(date, m.id).length, 0);
    return html + `<button class="fold-peek" data-act="fold" data-key="prn"><span>${meds.length} תרופות לפי הצורך · ${n ? `ניתן היום ${n} ${n === 1 ? 'פעם' : 'פעמים'}` : 'לא ניתן היום'}</span><span class="fold-more">הצג <i class="ti ti-chevron-down"></i></span></button>`;
  }
  html += `<div class="card">`;
  for (const med of meds) {
    const given = prnGiven(date, med.id);
    const total = given.reduce((n, [, e]) => n + (Number(e.amount) || 0), 0);
    html += `<div class="dose prn">
      <div class="med-ic tap" data-act="edit" data-med="${esc(med.id)}"><i class="ti ${formOf(med).icon}"></i></div>
      <div class="info"><div class="name tap" data-act="edit" data-med="${esc(med.id)}">${esc(med.name)} <i class="ti ti-pencil edit-hint"></i></div>
        <div class="sub">לפי הצורך${med.purpose ? ` · ${esc(med.purpose)}` : ''}${med.note ? ` · ${esc(med.note)}` : ''}</div>
        ${given.length ? `<div class="prn-total">ניתן היום: ${esc(amount(med, total))} (${given.length} ${given.length === 1 ? 'פעם' : 'פעמים'})</div>
          <ul class="prn-list">${given.map(([k, e]) => `<li><span>${e.time} · ${esc(amount(med, e.amount))}${e.by ? ` · ${esc(e.by)}` : ''}${e.note ? ` · ${esc(e.note)}` : ''}</span>
            <button class="icon-btn small" data-act="prnDel" data-key="${esc(k)}" aria-label="מחק רישום"><i class="ti ti-x"></i></button></li>`).join('')}</ul>` : ''}
        ${med.instr ? `<details class="instr"><summary><i class="ti ti-file-text"></i> הוראות</summary>
          <div class="instr-text">${esc(med.instr)}</div>${med.instrBy ? `<div class="instr-by">נכתב ע"י ${esc(med.instrBy)}</div>` : ''}</details>` : ''}</div>
      <button class="check" data-act="prnGive" data-med="${esc(med.id)}"><i class="ti ti-plus"></i> נתתי</button>
    </div>`;
  }
  return html + `</div>`;
}
let prnMedId = null;
const prnForm = document.querySelector('#prnForm');
function openPrn(medId) {
  const med = S.meds[medId];
  if (!med) return;
  prnMedId = medId;
  const now = new Date();
  $('#prnTitle').textContent = `כמה ${med.name} נתנו?`;
  prnForm.amount.value = med.dose || 1;
  prnForm.time.value = dayOffset === 0 ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : '';
  prnForm.date.value = ymd(addDays(now, dayOffset));
  prnForm.date.max = ymd(now);
  prnForm.note.value = '';
  $('#prnDialog').showModal();
  prnForm.amount.focus();
  prnForm.amount.select();
}
$('#prnCancel').onclick = () => $('#prnDialog').close();
prnForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const med = S.meds[prnMedId];
  const amountGiven = Number(prnForm.amount.value);
  if (!med || !(amountGiven > 0)) return;
  const date = prnForm.date.value || ymd(addDays(new Date(), dayOffset));
  const time = prnForm.time.value;
  const k = `${date}_${med.id}_prn_${Date.now().toString(36)}`;
  const entry = { date, medId: med.id, time, at: Date.now(), by: deviceName() || '', prn: true, amount: amountGiven, note: prnForm.note.value.trim() };
  try {
    await store.setTaken(k, entry, { ...med, dose: amountGiven });
    $('#prnDialog').close();
    toast(`נרשם: ${amount(med, amountGiven)}`);
  } catch (e) { console.error(e); toast('השמירה נכשלה, נסה שוב'); }
});
async function prnDelete(k) {
  const e = S.log[k];
  const med = e && S.meds[e.medId];
  if (!e || !med || !confirm('למחוק את הרישום הזה?')) return;
  try { await store.setTaken(k, null, { ...med, dose: Number(e.amount) || 0 }); toast('נמחק'); }
  catch (err) { console.error(err); toast('המחיקה נכשלה'); }
}

// Missed doses over the last 7 days (today included, only times that already passed).
// The current week: Sunday 00:00 to Saturday 23:59.
function weekBounds(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  return { start, end, pct: Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100)) };
}
// Keep the week meter moving without redrawing the page.
setInterval(() => {
  const el = document.querySelector('.week-fill');
  if (!el) return;
  const { pct } = weekBounds();
  el.style.width = `${pct}%`;
  const b = document.querySelector('.sum-pct');
  if (b) b.textContent = `${Math.floor(pct)}%`;
}, 20000);

function weeklySummary() {
  const today = new Date();
  const wk = weekBounds(today);
  let due = 0, taken = 0;
  const missed = [];
  for (let d = new Date(wk.start); ymd(d) <= ymd(today); d = addDays(d, 1)) {
    const date = ymd(d);
    for (const { time, med } of slotsFor(date)) {
      if (!isLate(date, time)) continue;
      due++;
      if (S.log[keyOf(date, med.id, time)]) taken++;
      else missed.push({ d: new Date(d), date, time, med });
    }
  }
  const dayName = (d) => ymd(d) === ymd(today) ? 'היום' : ymd(d) === ymd(addDays(today, -1)) ? 'אתמול'
    : `יום ${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`;
  const dd = (d) => `יום ${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`;
  const last = addDays(wk.start, 6);
  let html = `<h2 class="sum-title">סיכום שבועי</h2><div class="card summary">
    <div class="sum-range"><i class="ti ti-calendar"></i> מ${dd(wk.start)} עד ${dd(last)}
      <div class="week-meter" title="כמה מהשבוע עבר"><div class="week-fill" style="width:${wk.pct}%"></div></div>
      <span class="sum-pct">${Math.floor(wk.pct)}%</span></div>`;
  if (!due) return html + `<div class="sub">עוד אין מנות שהגיע זמנן השבוע</div></div>`;
  html += `<div class="sub">${taken} מתוך ${due} מנות שהגיע זמנן השבוע נלקחו</div>`;
  if (!missed.length) html += `<div class="sum-ok"><i class="ti ti-circle-check"></i> לא פוספס אף כדור</div>`;
  else {
    html += `<div class="sum-bad"><i class="ti ti-alert-circle"></i> לא נלקחו (${missed.length}):</div><ul class="missed">`;
    html += missed.reverse().map((x) => `<li><b>${esc(x.med.name)}</b> · ${esc(amount(x.med, x.med.dose || 1))} · ${dayName(x.d)} ב-${x.time}</li>`).join('');
    html += `</ul>`;
  }
  return html + `<div class="share-row"><button class="share-wa" data-act="weeklyWa"><i class="ti ti-brand-whatsapp"></i> הודעה בווטסאפ</button><button class="share-pdf" data-act="weeklyPdf"><i class="ti ti-file-type-pdf"></i> שליחת PDF</button></div></div>`;
}

function renderMeds() {
  const meds = activeMeds();
  const top = renderDoctors() + `<div class="sec-head"><h2>תרופות</h2></div>`;
  if (!meds.length) { main.innerHTML = top + emptyState(); return; }
  main.innerHTML = top + `<button class="primary full-list" data-act="report"><i class="ti ti-report-medical"></i> סיכום לרופא / שליחה בווטסאפ</button><div class="btn-row"><button class="secondary full-list" data-act="fullList"><i class="ti ti-list-details"></i> רשימת התרופות המלאה</button><button class="secondary full-list" data-act="weekDetail"><i class="ti ti-calendar-week"></i> פירוט 7 ימים</button></div>` + meds.map((m) => {
    const times = (m.times || []).slice().sort();
    const perDay = times.length === 1 ? 'פעם ביום' : times.length === 2 ? 'פעמיים ביום' : `${times.length} פעמים ביום`;
    const freq = (m.prn ? 'לפי הצורך' : repeatText(m) || perDay) + (m.withMed && S.meds[m.withMed] ? ` · רק בימים של ${S.meds[m.withMed].name}` : '');
    const dmy = (s) => s ? s.split('-').reverse().join('.') : '';
    const today = ymd(new Date());
    const dates = `מתאריך ${dmy(m.start)}${m.end ? ` עד ${dmy(m.end)}` : ' · ללא תאריך הפסקה'}${m.end && m.end < today ? ' · הסתיים' : ''}`;
    let pill = '';
    if (m.stock != null) {
      const daysLeft = times.length ? Math.floor(m.stock / ((m.dose || 1) * times.length)) : null;
      const cls = m.stock <= 0 ? 'out' : (daysLeft != null && daysLeft <= LOW_STOCK) ? 'warn' : '';
      const extra = m.stock <= 0 ? ' · נגמר!' : cls ? ` · מספיק ל-${daysLeft} ימים, הגיע הזמן לחדש` : '';
      pill = `<span class="pill ${cls}">נותרו ${esc(amount(m, Math.max(0, m.stock)))}${extra}</span>`;
    }
    return `<div class="card med-card" data-act="edit" data-med="${esc(m.id)}" role="button" tabindex="0">
      <div class="head"><div class="med-ic"><i class="ti ${formOf(m).icon}"></i></div>
        <div><div class="name">${esc(m.name)}</div>
        <div class="sub">${esc(amount(m, m.dose || 1))} ${m.prn ? 'בדרך כלל' : 'בכל פעם'} · ${freq}${times.length ? ` (${times.join(', ')})` : ''}${m.note ? ` · ${esc(m.note)}` : ''}</div>
        ${m.purpose ? `<div class="purpose">${esc(m.purpose)}</div>` : ''}
        ${m.form === 'patch' && !m.prn && nextChange(m) ? `<div class="next-change"><i class="ti ti-refresh"></i> החלפה הבאה: ${nextText(nextChange(m))}</div>` : ''}
        <div class="sub">${m.form === 'patch' && !m.prn ? `הוחלפה לאחרונה ${lastChange(m).split('-').reverse().slice(0, 2).join('.')}` : dates}</div></div></div>
      ${pill}</div>`;
  }).join('');
}

function renderProgress() {
  const meds = activeMeds();
  if (!meds.length) { main.innerHTML = emptyState(); return; }
  const today = new Date();
  const days = [...Array(7)].map((_, i) => addDays(today, i - 6));
  let due = 0, taken = 0;
  let html = `<button class="primary full-list" data-act="report"><i class="ti ti-report-medical"></i> סיכום לרופא / שליחה בווטסאפ</button><div class="legend"><span><i class="dot ok"></i>נלקח</span><span><i class="dot bad"></i>פוספס</span><span><i class="dot"></i>עוד לא הגיע</span></div>`;
  let cards = '';
  for (const m of meds) {
    const times = (m.times || []).slice().sort();
    let rows = `<span></span>` + days.map((d, i) => `<span class="${i === 6 ? 'today-col' : ''}">${DAYS[d.getDay()]}</span>`).join('');
    for (const t of times) {
      rows += `<span class="slot">${t}</span>`;
      for (const d of days) {
        const date = ymd(d);
        let cls = '';
        if (S.log[keyOf(date, m.id, t)]) { cls = 'ok'; taken++; due++; }
        else if (dueOn(m, date) && isLate(date, t)) { cls = 'bad'; due++; }
        else if (!dueOn(m, date)) cls = 'none';
        rows += `<span><i class="dot ${cls}" title="${date} ${t}"></i></span>`;
      }
    }
    cards += `<div class="card" style="padding:14px"><div class="head" style="display:flex;gap:10px;align-items:center">
      <div class="med-ic"><i class="ti ${formOf(m).icon}"></i></div><div><div class="name">${esc(m.name)}</div><div class="sub">7 הימים האחרונים</div></div></div>
      <div class="week">${rows}</div></div>`;
  }
  const pct = due ? Math.round((taken / due) * 100) : null;
  html += `<div class="card score" style="padding:14px"><div class="sub">התמדה ב-7 הימים האחרונים</div><b>${pct == null ? '—' : pct + '%'}</b>
    <div class="sub">${taken} מתוך ${due} מנות שהגיע זמנן</div></div>` + cards;
  main.innerHTML = html;
}

function renderSettings() {
  const code = LS.get('familyCode', '');
  const notif = !('Notification' in window) ? 'unsupported' : Notification.permission;
  main.innerHTML = `<div class="settings">
    <h2>שיתוף עם המשפחה</h2><div class="card">${syncBanner()}<p>${FIREBASE_CONFIG ? 'כל הטלפונים שנכנסו לאפליקציה רואים את אותם נתונים: תרופות, סימונים, רופאים וסיכומים.' : 'הנתונים נשמרים רק בטלפון הזה.'}</p></div>
    <h2>מחובר בשם</h2><div class="card">
      <p class="logged-as"><i class="ti ti-user"></i> <b>${esc(deviceName() || 'לא ידוע')}</b></p>
      <p class="muted">שם המשתמש מהכניסה לאפליקציה. הוא מופיע ליד כל סימון ובחותמת של כל סיכום שנשלח, ואי אפשר לשנות אותו.</p>
    </div>
    <h2>תזכורות</h2><div class="card">
      <label class="switch-row"><span><b>תזכורות בטלפון הזה</b><br><span class="muted">כיבוי משפיע רק על הטלפון הזה. אצל השאר הכול ממשיך לצלצל ולעבוד.</span></span>
        <input type="checkbox" class="switch" id="remToggle" ${remindersOff() ? '' : 'checked'}></label>
      <label class="switch-row"><span><b>התראה כשמישהו נותן תרופה</b><br><span class="muted">כשמישהו אחר מסמן "לקחתי" או "נתתי", קופצת התראה בטלפון הזה</span></span>
        <input type="checkbox" class="switch" id="givenToggle" ${givenAlertsOff() ? '' : 'checked'}></label>
      ${remindersOff() ? `<p class="muted">התזכורות כבויות בטלפון הזה. הוא לא יקפיץ התראות ולא יצלצל, אבל רואים בו את כל הסימונים של כולם.</p>` : notif === 'unsupported' ? `<p>הדפדפן הזה לא תומך בהתראות. פתח את האפליקציה בכרום.</p>`
      : notif === 'granted' ? `<p>ההתראות פעילות. תקבל התראה בשעת כל תרופה כשהאפליקציה פתוחה או ברקע.</p>
        <p>כדי שההתראות יגיעו גם כשהטלפון נעול, כדאי לבטל לאפליקציה את חיסכון הסוללה בהגדרות הטלפון.</p>
        <button class="secondary" data-act="testNotif"><i class="ti ti-bell"></i> שלח התראת בדיקה</button>`
      : notif === 'denied' ? `<p>ההתראות חסומות. אפשר להפעיל אותן בהגדרות האתר בכרום (לחיצה על המנעול ליד הכתובת).</p>`
      : `<p>אשר התראות כדי לקבל תזכורת בשעת כל תרופה.</p>
        <button class="primary" data-act="askNotif"><i class="ti ti-bell"></i> הפעל תזכורות</button>`}
    </div>
    <h2>עדכון גרסה</h2><div class="card">
      <p>הגרסה שלך: ${APP_VERSION}${newVersion ? ` · זמינה גרסה ${newVersion}` : ''}</p>
      <div class="btn-row"><button class="${newVersion ? 'primary' : 'secondary'}" data-act="${newVersion ? 'doUpdate' : 'checkUpdate'}"><i class="ti ti-refresh"></i> ${newVersion ? 'עדכן עכשיו' : 'בדוק אם יש עדכון'}</button></div>
    </div>
    <h2>גיבוי</h2><div class="card">
      <p>שמירת כל הנתונים לקובץ, למקרה הצורך.</p>
      <button class="secondary" data-act="export"><i class="ti ti-download"></i> הורד גיבוי</button>
    </div>
  </div>`;

}

// ---------- actions ----------
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

function selectedDate() { return ymd(addDays(new Date(), dayOffset)); }

async function toggleDose(medId, time, forceOn = false) {
  const med = S.meds[medId];
  if (!med) return;
  const date = selectedDate();
  const k = keyOf(date, medId, time);
  const on = forceOn || !S.log[k];
  if (!on && !S.log[k]) return;
  if (on && S.log[k]) return;
  const entry = on ? { date, medId, time, at: Date.now(), by: deviceName() || '' } : null;
  try { await store.setTaken(k, entry, med); } catch (e) { console.error(e); toast('השמירה נכשלה, נסה שוב'); }
  if (on && med.stock != null && med.stock - (med.dose || 1) <= 0) toast(`${med.name}: נגמרו, צריך לחדש`);
}

document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act], .nav button');
  if (!el) return;
  if (el.dataset.act === 'more') { openMore(); return; }
  if (el.matches('.nav button')) { go(el.dataset.view); return; }
  const act = el.dataset.act;
  if (act?.startsWith('doc') && await docsAction(act, el)) return;
  if (act === 'drOpenView') { openDoctorCard(el.dataset.dr); go('meds'); return; }
  if (act?.startsWith('dr') && doctorsAction(act, el)) return;
  if (act?.startsWith('stock') && stockAction(act, el)) return;
  if (act === 'noteDel' || act === 'noteCopy') { await notesAction(act, el); return; }
  if (act === 'goStock') { go('stock'); return; }
  if (act?.startsWith('v') && await vitalsAction(act, el)) return;
  if (act?.startsWith('rx') && await rxAction(act, el)) return;
  if (act === 'patient') { switchPatient(el.dataset.pid); return; }
  if (act === 'patientAdd') { openPatientAdd(); return; }
  if (act === 'alertToggle') { await toggleAlert(el.dataset.key); return; }
  if (act === 'fold') { toggleFold(el.dataset.key); return; }
  if (act === 'go') { go(el.dataset.view); return; }
  if (act === 'home') { goHome(); return; }
  if (act === 'back') { goBack(); return; }
  if (act === 'settings') { go('settings'); }
  else if (act === 'day') { dayOffset += Number(el.dataset.d); render(); }
  else if (act === 'toggle') { toggleDose(el.dataset.med, el.dataset.time); }
  else if (act === 'all') {
    for (const s of slotsFor(selectedDate()).filter((s) => s.time === el.dataset.time)) await toggleDose(s.med.id, s.time, true);
  }
  else if (act === 'unsnooze') {
    const snz = LS.get('snoozed', {});
    const pre = `${ymd(new Date())}_`;
    for (const k of Object.keys(snz)) if (k.startsWith(pre) && k.endsWith(`_${el.dataset.time.replace(':', '')}`)) delete snz[k];
    LS.set('snoozed', snz);
    toast('הדחייה בוטלה');
    render();
  }
  else if (act === 'snooze') {
    const today = ymd(new Date());
    snooze(slotsFor(today).filter((s) => s.time === el.dataset.time && !S.log[keyOf(today, s.med.id, s.time)])
      .map((s) => keyOf(today, s.med.id, s.time)));
  }
  else if (act === 'edit') openMed(el.dataset.med);
  else if (act === 'fullList') openFullList();
  else if (act === 'weekDetail') openWeekDetail();
  else if (act === 'share') shareLink(el.dataset.link);
  else if (act === 'joinCode') {
    const c = prompt('הקלד את קוד המשפחה מהטלפון השני:');
    if (c && c.trim()) joinFamily(c.trim());
  }
  else if (act === 'askNotif') { await Notification.requestPermission(); render(); checkReminders(); }
  else if (act === 'testNotif') notify('בדיקה', 'כך תיראה התזכורת לתרופה', 'test');
  else if (act === 'export') exportData();
  else if (act === 'prnGive') openPrn(el.dataset.med);
  else if (act === 'report') openReport();
  else if (act === 'weeklyPdf') shareWeeklyPdf(el.closest('.summary').outerHTML);
  else if (act === 'weeklyWa') { window.open('https://wa.me/?text=' + encodeURIComponent(`*סיכום שבועי – ${window.PNAME}*\n` + (() => { const c = el.closest('.summary').cloneNode(true); c.querySelectorAll('.sum-pct, .share-row, .week-meter').forEach((x) => x.remove()); document.body.appendChild(c); const t = c.innerText; c.remove(); return t; })().replace(/\n{3,}/g, '\n\n').trim() + `\n\nנשלח ע"י ${deviceName() || 'לא ידוע'}`), '_blank'); }
  else if (act === 'prnDel') prnDelete(el.dataset.key);
  else if (act === 'doUpdate') hardUpdate();
  else if (act === 'checkUpdate') { if (await checkUpdate(true)) hardUpdate(); }
});

async function shareLink(link) {
  try {
    if (navigator.share) await navigator.share({ title: 'התרופות שלי', text: 'פתח את הקישור כדי לחבר את הטלפון:', url: link });
    else { await navigator.clipboard.writeText(link); toast('הקישור הועתק'); }
  } catch { /* user cancelled */ }
}

function exportData() {
  const blob = new Blob([JSON.stringify({ ...S, doctors: loadDoctors() }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `meds-backup-${ymd(new Date())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- full medication list (like the paper list: morning / noon / evening) ----------
function openFullList() {
  const today = ymd(new Date());
  const meds = activeMeds().filter((m) => !m.end || m.end >= today);
  const parts = [['בוקר', (t) => t >= '05:00' && t < '12:00'], ['צהריים', (t) => t >= '12:00' && t < '17:00'], ['ערב ולילה', (t) => t >= '17:00' || t < '05:00']];
  let html = '';
  for (const [label, inPart] of parts) {
    const rows = [];
    for (const m of meds) for (const t of (m.times || []).slice().sort()) if (inPart(t)) rows.push({ m, t });
    if (!rows.length) continue;
    rows.sort((a, b) => a.t.localeCompare(b.t) || a.m.name.localeCompare(b.m.name, 'he'));
    html += `<h3>${label}</h3><ol class="plist">` + rows.map(({ m, t }) => `<li>
      <div class="pl-head"><b>${esc(m.name)}</b><span>${t}</span></div>
      <div class="pl-purpose">${m.purpose ? esc(m.purpose) : '<span class="muted">לא נרשם למה משמשת</span>'}</div>
      <div class="sub">${esc(amount(m, m.dose || 1))}${repeatText(m) ? ` · ${repeatText(m)}` : ''}${m.note ? ` · ${esc(m.note)}` : ''}${m.end ? ` · עד ${m.end.split('-').reverse().join('.')}` : ''}</div>
      ${m.instr ? `<div class="instr-text">${esc(m.instr)}${m.instrBy ? ` <span class="instr-by">(${esc(m.instrBy)})</span>` : ''}</div>` : ''}
    </li>`).join('') + `</ol>`;
  }
  const prn = meds.filter((m) => m.prn);
  if (prn.length) html += `<h3>לפי הצורך</h3><ol class="plist">` + prn.map((m) => `<li>
      <div class="pl-head"><b>${esc(m.name)}</b><span>לפי הצורך</span></div>
      <div class="pl-purpose">${m.purpose ? esc(m.purpose) : '<span class="muted">לא נרשם למה משמשת</span>'}</div>
      <div class="sub">${esc(amount(m, m.dose || 1))} בדרך כלל${m.note ? ` · ${esc(m.note)}` : ''}</div>
      ${m.instr ? `<div class="instr-text">${esc(m.instr)}${m.instrBy ? ` <span class="instr-by">(${esc(m.instrBy)})</span>` : ''}</div>` : ''}
    </li>`).join('') + `</ol>`;
  $('#listTitle').textContent = 'רשימת התרופות';
  $('#listShare').hidden = true;
  $('#listBody').innerHTML = html || '<p>אין תרופות פעילות</p>';
  $('#listDialog').showModal();
}
// ---------- last 7 days, day by day, with chemo days marked ----------
const CHEMO_RE = /כימו|קפסיטבין|קסלודה|capecitabin|xeloda/i;
function chemoMed() {
  return Object.values(S.meds).find((m) => !m.prn && CHEMO_RE.test(`${m.name} ${m.purpose || ''}`));
}
function chemoTag(cm, date) {
  if (!cm) return null;
  const on = dueOn(cm, date);
  const d0 = new Date(date + 'T12:00');
  let back = 0, fwd = 0;
  while (back < 60 && dueOn(cm, ymd(addDays(d0, -(back + 1)))) === on) back++;
  while (fwd < 60 && dueOn(cm, ymd(addDays(d0, fwd + 1))) === on) fwd++;
  const n = back + 1, total = back + fwd + 1;
  const of = fwd < 60 ? ` מתוך ${total}` : '';
  if (on) return { on, text: `יום כימו ${n}${of}` };
  if (back >= 60) return { on, text: 'לא יום כימו' };
  return { on, text: `הפסקה מכימו · יום ${n}${of}` };
}
function weekDetailData() {
  const today = new Date(), cm = chemoMed();
  const vit = allVitals();
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, -i), date = ymd(d);
    const doses = slotsFor(date).filter((x) => isLate(date, x.time)).map((x) => ({ ...x, e: S.log[keyOf(date, x.med.id, x.time)] }));
    const prn = Object.values(S.log).filter((e) => e.prn && e.date === date).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const vitals = vit.filter((v) => ymd(new Date(v.at)) === date).reverse();
    days.push({ d, date, chemo: chemoTag(cm, date), doses, prn, vitals });
  }
  return { days, cm };
}
const dayLabel = (d) => `יום ${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}${ymd(d) === ymd(new Date()) ? ' (היום)' : ''}`;
function openWeekDetail() {
  const { days, cm } = weekDetailData();
  let html = cm ? '' : '<p class="sub">לא מצאתי תרופת כימו ברשימה (קפסיטבין / קסלודה), אז הימים לא מסומנים.</p>';
  for (const x of days) {
    const missed = x.doses.filter((y) => !y.e).length;
    html += `<div class="wd-day${x.chemo?.on ? ' chemo' : ''}"><div class="wd-head"><b>${dayLabel(x.d)}</b>
      ${x.chemo ? `<span class="wd-tag${x.chemo.on ? ' on' : ''}">${x.chemo.text}</span>` : ''}</div>`;
    if (!x.doses.length && !x.prn.length && !x.vitals.length) html += '<div class="sub">אין רישומים</div>';
    else {
      html += `<div class="sub">${x.doses.length - missed} מתוך ${x.doses.length} נלקחו${missed ? ` · <span class="wd-miss">${missed} לא נלקחו</span>` : ''}</div><ul class="wd-list">`;
      html += x.doses.map((y) => `<li class="${y.e ? 'ok' : 'miss'}"><i class="ti ti-${y.e ? 'check' : 'x'}"></i> ${y.time} <b>${esc(y.med.name)}</b>${y.e ? ` · ${y.e.at ? hmOf(y.e.at) : ''}${y.e.by ? ` ${esc(y.e.by)}` : ''}` : ' · לא נלקח'}</li>`).join('');
      html += x.prn.map((e) => `<li class="prn"><i class="ti ti-plus"></i> ${esc(e.time || '')} <b>${esc(S.meds[e.medId]?.name || 'לפי הצורך')}</b> · ${esc(String(e.amount ?? ''))} לפי הצורך${e.by ? ` · ${esc(e.by)}` : ''}${e.note ? ` · ${esc(e.note)}` : ''}</li>`).join('');
      html += x.vitals.map((v) => `<li class="vit"><i class="ti ti-heart-rate-monitor"></i> ${hmOf(v.at)} ${VTYPES.map((t) => vText(v, t) ? `${t.label} ${esc(vText(v, t))}` : '').filter(Boolean).join(' · ')}${v.note ? ` · ${esc(v.note)}` : ''}</li>`).join('');
      html += '</ul>';
    }
    html += '</div>';
  }
  $('#listTitle').textContent = 'פירוט 7 ימים אחרונים';
  $('#listBody').innerHTML = html;
  $('#listShare').hidden = false;
  $('#listDialog').showModal();
}
function weekDetailText() {
  const { days } = weekDetailData();
  let t = 'פירוט 7 ימים אחרונים\n';
  for (const x of days) {
    t += `\n${dayLabel(x.d)}${x.chemo ? ` - ${x.chemo.text}` : ''}\n`;
    if (!x.doses.length && !x.prn.length && !x.vitals.length) { t += 'אין רישומים\n'; continue; }
    const missed = x.doses.filter((y) => !y.e);
    t += `נלקחו ${x.doses.length - missed.length} מתוך ${x.doses.length}\n`;
    for (const y of missed) t += `- לא נלקח: ${y.med.name} ${y.time}\n`;
    for (const e of x.prn) t += `- לפי הצורך: ${S.meds[e.medId]?.name || ''} ${e.amount ?? ''} ב-${e.time || ''}${e.note ? ` (${e.note})` : ''}\n`;
    for (const v of x.vitals) t += `- מדדים ${hmOf(v.at)}: ${VTYPES.map((ty) => vText(v, ty) ? `${ty.label} ${vText(v, ty)}` : '').filter(Boolean).join(', ')}\n`;
  }
  return t;
}
$('#shareListWa').onclick = () => window.open('https://wa.me/?text=' + encodeURIComponent(weekDetailText() + `\nנשלח ע"י ${deviceName() || 'לא ידוע'}`), '_blank');
$('#shareListPdf').onclick = () => sharePdf({ title: `פירוט 7 ימים אחרונים – ${window.PNAME}`, html: $('#listBody').innerHTML, file: `פירוט שבוע ${window.PNAME}`, kind: 'detail' });
$('#closeList').onclick = () => $('#listDialog').close();
$('#printList').onclick = () => window.print();

// ---------- medication form ----------
const dlg = $('#medDialog');
const form = $('#medForm');

function addTimeInput(value = '') {
  const wrap = document.createElement('div');
  wrap.className = 'time-item';
  wrap.innerHTML = `<input type="time" required value="${esc(value)}" aria-label="שעה"><button type="button" aria-label="הסר שעה"><i class="ti ti-x"></i></button>`;
  wrap.querySelector('button').onclick = () => { if ($('#timesList').children.length > 1) wrap.remove(); };
  $('#timesList').appendChild(wrap);
}

function openMed(id = null) {
  editingId = id;
  const m = id ? S.meds[id] : null;
  form.reset();
  $('#formError').textContent = '';
  $('#medDialogTitle').textContent = m ? 'עריכת תרופה' : 'תרופה חדשה';
  $('#deleteMed').style.display = m ? '' : 'none';
  form.name.value = m?.name || '';
  form.form.value = m?.form || 'tablet';
  form.dose.value = m?.dose ?? 1;
  form.stock.value = m?.stock ?? '';
  form.note.value = m?.note || '';
  form.purpose.value = m?.purpose || '';
  form.instr.value = m?.instr || '';
  form.instrBy.value = m?.instrBy || '';
  form.start.value = m?.start || ymd(new Date());
  form.end.value = m?.end || '';
  form.repeat.value = m?.repeat || 'daily';
  form.prn.checked = !!m?.prn;
  patchSel = (m?.form === 'patch' && m.patches?.length) ? m.patches.slice() : [];
  $('#pLastDate').value = m?.form === 'patch' ? lastChange(m) : ymd(new Date());
  $('#pLastTime').value = m?.times?.[0] || '22:00';
  $('#pEvery').value = m?.repeat === 'd2' ? 'd2' : 'd3';
  syncPatchForm();
  form.withMed.innerHTML = '<option value="">— לא קשור לתרופה אחרת —</option>' + activeMeds()
    .filter((x) => x.id !== m?.id && !x.prn).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  form.withMed.value = m?.withMed && S.meds[m.withMed] ? m.withMed : '';
  syncPrnForm();
  updateRepeatHint();
  $('#timesList').innerHTML = '';
  (m?.times?.length ? m.times.slice().sort() : ['08:00']).forEach(addTimeInput);
  dlg.showModal();
}

$('#addTime').onclick = () => addTimeInput('');
function syncPrnForm() {
  document.querySelector('.sched-fields').style.display = form.prn.checked ? 'none' : '';
  if (typeof syncPatchSched === 'function' && $('#patchSched')) setTimeout(syncPatchSched);
  form.dose.closest('label').firstChild.textContent = form.prn.checked ? 'כמות רגילה ' : 'כמה בכל פעם ';
}
form.prn.addEventListener('change', syncPrnForm);
// Patch strengths: tap 100, 50… to build what he gets (e.g. 100 + 50); the count becomes the dose
let patchSel = [];
// A patch is changed every 2–3 days from the last change: the last change date/time drives the schedule
function syncPatchSched() {
  const on = form.form.value === 'patch' && !form.prn.checked;
  $('#patchSched').hidden = !on;
  document.querySelector('.sched-fields').style.display = on || form.prn.checked ? 'none' : '';
  if (!on) return;
  const d = $('#pLastDate').value, t = $('#pLastTime').value || '22:00', every = Number($('#pEvery').value[1]);
  if (!d) { $('#patchNext').textContent = 'בחר מתי הוחלפה לאחרונה'; return; }
  const base = new Date(`${d}T12:00`);
  const next = [1, 2, 3, 4].map((k) => addDays(base, k * every)).filter((x) => ymd(x) >= ymd(new Date())).slice(0, 3);
  $('#patchNext').innerHTML = `<i class="ti ti-calendar-event"></i> ההחלפות הבאות: ${next.map((x) => `<b>יום ${DAYS[x.getDay()]} ${x.getDate()}.${x.getMonth() + 1}</b> ב-${t}`).join(' · ')}`;
}
['#pLastDate', '#pLastTime', '#pEvery'].forEach((q) => $(q).addEventListener('input', syncPatchSched));
form.prn.addEventListener('change', syncPatchSched);
function lastChange(m) { // most recent change day up to today, by the schedule
  for (let i = 0; i < 10; i++) { const d = ymd(addDays(new Date(), -i)); if (dueOn(m, d)) return d; }
  return m.start || ymd(new Date());
}
function nextChange(m) {
  const today = ymd(new Date());
  for (let i = 0; i < 40; i++) {
    const date = ymd(addDays(new Date(), i));
    if (!dueOn(m, date)) continue;
    for (const t of (m.times || []).slice().sort()) if (i > 0 || !S.log[keyOf(today, m.id, t)]) return { date, time: t };
  }
  return null;
}
const nextText = (n) => { if (!n) return ''; const d = new Date(`${n.date}T12:00`); const today = ymd(new Date()); const tm = ymd(addDays(new Date(), 1));
  return `${n.date === today ? 'היום' : n.date === tm ? 'מחר' : `יום ${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`} ב-${n.time}`; };
function syncPatchForm() {
  const isPatch = form.form.value === 'patch';
  $('#patchBox').hidden = !isPatch;
  syncPatchSched();
  const list = isPatch ? patchSel : [];
  $('#patchTags').innerHTML = list.length
    ? list.map((v, i) => `<button type="button" class="patch-tag" data-i="${i}">${v} <i class="ti ti-x"></i></button>`).join('') + `<span class="patch-sum">${list.length > 1 ? `סה"כ ${list.reduce((a, b) => a + b, 0)} מק"ג/שעה` : 'מק"ג/שעה'}</span>`
    : '<span class="muted">לחץ על החוזק של כל מדבקה שמדביקים</span>';
  if (list.length) form.dose.value = list.length;
  form.dose.readOnly = list.length > 0;
}
form.form.addEventListener('change', syncPatchForm);
$('#patchBox').addEventListener('click', (e) => {
  const add = e.target.closest('[data-mcg]'), del = e.target.closest('.patch-tag');
  if (add) patchSel.push(Number(add.dataset.mcg));
  else if (del) patchSel.splice(Number(del.dataset.i), 1);
  else return;
  syncPatchForm();
});
function updateRepeatHint() {
  const r = form.repeat.value;
  $('#repeatHint').textContent = r === 'daily' ? '' : repeatText({ repeat: r, start: form.start.value || ymd(new Date()) }) + ' · נספר מתאריך ההתחלה';
}
form.repeat.addEventListener('change', updateRepeatHint);
form.start.addEventListener('change', updateRepeatHint);
$('#durRow').onclick = (e) => {
  const b = e.target.closest('button[data-days]');
  if (!b) return;
  const days = Number(b.dataset.days);
  if (!form.start.value) form.start.value = ymd(new Date());
  form.end.value = days ? ymd(addDays(new Date(form.start.value + 'T12:00'), days - 1)) : '';
};
$('#cancelMed').onclick = () => dlg.close();
$('#fab').onclick = () => openMed();
form.addEventListener('input', () => { $('#formError').textContent = ''; });

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = form.name.value.trim();
  const patchSched = form.form.value === 'patch' && !form.prn.checked;
  if (patchSched) {
    if (!$('#pLastDate').value) return ($('#formError').textContent = 'בחר מתי הוחלפה המדבקה לאחרונה');
    $('#timesList').innerHTML = ''; addTimeInput($('#pLastTime').value || '22:00');
    form.repeat.value = $('#pEvery').value;
    form.start.value = $('#pLastDate').value;
  }
  const times = [...$('#timesList').querySelectorAll('input')].map((i) => i.value).filter(Boolean);
  const dose = Number(form.dose.value);
  const stockRaw = form.stock.value.trim();
  if (!name) return ($('#formError').textContent = 'הכנס שם תרופה');
  const prn = form.prn.checked;
  if (!prn && !times.length) return ($('#formError').textContent = 'הוסף לפחות שעה אחת');
  if (new Set(times).size !== times.length) return ($('#formError').textContent = 'יש שעה שמופיעה פעמיים');
  if (!(dose > 0)) return ($('#formError').textContent = 'הכמות בכל פעם צריכה להיות גדולה מאפס');
  const start = form.start.value || ymd(new Date());
  const end = form.end.value || null;
  if (end && end < start) return ($('#formError').textContent = 'תאריך ההפסקה לפני תאריך ההתחלה');
  const old = editingId ? S.meds[editingId] : null;
  const med = {
    id: editingId || uid(),
    name, form: form.form.value, dose,
    times: prn ? [] : times.sort(),
    prn,
    stock: stockRaw === '' ? null : Math.max(0, Number(stockRaw)),
    note: form.note.value.trim(),
    purpose: form.purpose.value.trim(),
    instr: form.instr.value.trim(),
    instrBy: form.instrBy.value.trim(),
    start, end,
    repeat: form.repeat.value || 'daily',
    withMed: form.withMed.value || null,
    patches: form.form.value === 'patch' && patchSel.length ? patchSel.slice() : null,
    active: true,
  };
  try { await store.saveMed(med); dlg.close(); toast(old ? 'התרופה עודכנה' : 'התרופה נוספה'); }
  catch (e) { console.error(e); $('#formError').textContent = 'השמירה נכשלה. בדוק חיבור לאינטרנט ונסה שוב.'; }
});

$('#deleteMed').onclick = async () => {
  const m = S.meds[editingId];
  if (!m || !confirm(`למחוק את ${m.name}? ההיסטוריה שלה תימחק מהתצוגה.`)) return;
  try { await store.deleteMed(m.id); dlg.close(); toast('התרופה נמחקה'); }
  catch (e) { console.error(e); toast('המחיקה נכשלה'); }
};

// ---------- reminders ----------
async function notify(title, body, tag, keys = [], raw = false) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (!raw && patients.length > 1 && curPatient().name) title = `${curPatient().name} – ${title}`;
  const opts = { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', vibrate: [200, 100, 200], requireInteraction: true, renotify: true, lang: 'he', dir: 'rtl', data: { keys } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      if (keys.length) opts.actions = [{ action: 'take', title: 'לקחתי ✓' }, { action: 'snooze', title: `דחה ${SNOOZE_MIN} דקות` }];
      return reg.showNotification(title, opts);
    }
  } catch { /* fall through */ }
  new Notification(title, opts);
}

// Mark doses as taken straight from the notification. Key format: YYYY-MM-DD_medId_HHMM
async function takeKeys(keys) {
  let n = 0;
  for (const k of keys || []) {
    if (S.log[k]) continue;
    const m = k.match(/^(\d{4}-\d{2}-\d{2})_(.+)_(\d{2})(\d{2})$/);
    const med = m && S.meds[m[2]];
    if (!med) continue;
    const entry = { date: m[1], medId: med.id, time: `${m[3]}:${m[4]}`, at: Date.now(), by: deviceName() || '' };
    try { await store.setTaken(k, entry, med); n++; } catch (e) { console.error(e); }
  }
  if (n) toast('סומן שנלקח ✓');
}

// Push the reminder for these doses SNOOZE_MIN minutes later.
function snooze(keys) {
  if (!keys?.length) return;
  const snz = LS.get('snoozed', {});
  const sent = LS.get('notified', {});
  const until = Date.now() + SNOOZE_MIN * 60000;
  for (const k of keys) { snz[k] = until; sent[k] = sent[k] || Date.now(); }
  LS.set('snoozed', snz);
  LS.set('notified', sent);
  navigator.serviceWorker?.getRegistration().then((reg) => reg?.getNotifications().then((list) => {
    for (const n of list) if ((n.data?.keys || []).some((k) => keys.includes(k))) n.close();
  })).catch(() => {});
  toast(`התזכורת נדחתה ל-${hmOf(until)}`);
  render();
  setTimeout(checkReminders, SNOOZE_MIN * 60000 + 1000);
}

document.addEventListener('change', (e) => {
  if (e.target.id !== 'givenToggle') return;
  LS.set('givenAlertsOff', !e.target.checked);
  toast(e.target.checked ? 'יופיעו התראות כשמישהו נותן תרופה' : 'לא יופיעו התראות כשמישהו נותן תרופה');
});
document.addEventListener('change', async (e) => {
  if (e.target.id !== 'remToggle') return;
  LS.set('remindersOff', !e.target.checked);
  if (!e.target.checked) {
    try { const reg = await navigator.serviceWorker?.getRegistration(); (await reg?.getNotifications() || []).forEach((n) => n.close()); } catch { /* ignore */ }
    toast('התזכורות כובו בטלפון הזה');
  } else toast('התזכורות הופעלו בטלפון הזה');
  render();
});
// Renaming a family member: fixes every record they signed, and the name on their own phone.
// Runs once per phone per rename; repeating it is harmless.
const RENAMES = [{ from: 'איציק', to: 'אנה' }];
async function applyRenames(store) {
  for (const { from, to } of RENAMES) {
    if (deviceName() === from) { LS.set('deviceName', to); render(); toast(`השם שלך עודכן ל${to}`); }
    const flag = `renamed_${from}_${to}`;
    if (LS.get(flag, false)) continue;
    try {
      const { F, db, family } = store;
      const jobs = [['log', 'by'], ['notes', 'by'], ['vitals', 'by'], ['sends', 'by'], ['doctors', 'escort']];
      for (const [col, field] of jobs) {
        const snap = await F.getDocs(F.query(F.collection(family, col), F.where(field, '==', from)));
        let batch = F.writeBatch(db), n = 0;
        for (const d of snap.docs) {
          batch.update(d.ref, { [field]: to });
          if (++n % 400 === 0) { await batch.commit(); batch = F.writeBatch(db); }
        }
        if (n % 400) await batch.commit();
      }
      LS.set(flag, true);
    } catch (e) { console.error('rename failed', e); }
  }
}
// When someone else marks a dose as given, every other phone gets a heads-up
let knownLog = null;
const givenAlertsOff = () => LS.get('givenAlertsOff', false);
function announceGiven() {
  const keys = Object.keys(S.log);
  if (!knownLog || !store) { knownLog = new Set(keys); return; } // first load: nothing to announce
  const me = deviceName();
  const fresh = keys.filter((k) => !knownLog.has(k)).map((k) => S.log[k])
    .filter((e) => e && e.by && e.by !== me && (!e.at || Date.now() - e.at < 15 * 60000));
  keys.forEach((k) => knownLog.add(k));
  if (!fresh.length || givenAlertsOff()) return;
  const byWho = new Map();
  for (const e of fresh) { if (!byWho.has(e.by)) byWho.set(e.by, []); byWho.get(e.by).push(e); }
  for (const [who, list] of byWho) {
    const lines = list.map((e) => {
      const m = S.meds[e.medId];
      if (!m) return '';
      return e.prn ? `${m.name} – ${amount(m, Number(e.amount) || 0)} (לפי הצורך, ${e.time})` : `${m.name} – ${amount(m, m.dose || 1)} (של ${e.time})`;
    }).filter(Boolean);
    if (!lines.length) continue;
    const title = `✓ ${window.PNAME} קיבל/ה ${lines.length > 1 ? `${lines.length} תרופות` : 'תרופה'} · סומן ע"י ${who}`;
    if (document.hidden) notify(title, lines.join('\n'), `given-${who}-${Date.now()}`);
    else toast(`✓ ${who}: ${lines.length === 1 ? lines[0] : `${window.PNAME} קיבל/ה ${lines.length} תרופות`}`);
  }
}
// Per phone: reminders can be switched off here only; the other phones keep theirs.
const remindersOff = () => LS.get('remindersOff', false);
function checkReminders() {
  checkShadowReminders();
  checkApptReminders();
  checkRxAlerts();
  if (remindersOff() || !('Notification' in window) || Notification.permission !== 'granted') return;
  const now = new Date();
  const today = ymd(now);
  const hm = nowHM();
  const sent = LS.get('notified', {});
  const snz = LS.get('snoozed', {});
  const due = new Map();
  for (const { time, med } of slotsFor(today)) {
    if (time > hm) continue;
    const [h, m] = time.split(':').map(Number);
    const minsLate = (now - new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m)) / 60000;
    const k = keyOf(today, med.id, time);
    if (S.log[k]) { delete snz[k]; continue; }
    if (snz[k]) {
      if (snz[k] > Date.now()) continue;
      delete snz[k]; // snooze is over: remind again
    } else {
      if (minsLate > 90 || sent[k]) continue;
    }
    sent[k] = Date.now();
    if (!due.has(time)) due.set(time, []);
    due.get(time).push(med);
  }
  for (const [time, meds] of due) {
    notify(`הגיע הזמן לתרופות (${time})`, meds.map((m) => `${m.name} – ${amount(m, m.dose || 1)}`).join('\n'), `meds-${today}-${time}`,
      meds.map((m) => keyOf(today, m.id, time)));
  }
  for (const k of Object.keys(snz)) if (!k.startsWith(today)) delete snz[k];
  LS.set('snoozed', snz);
  const cutoff = Date.now() - 3 * 864e5;
  for (const k of Object.keys(sent)) if (sent[k] < cutoff) delete sent[k];
  LS.set('notified', sent);
}

// ---------- entry lock ----------
// First open on a phone asks for a username (anything) and the shared password.
// After a correct entry the phone is remembered and never asks again.
const ACCESS_HASH = 'bf657761ebf31b41a4a15b921b0663c9af516132d84f63ddf2c2d30a09e4ed81';
async function hashPass(p) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('meds-access:' + p.trim().toLowerCase()));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
for (const k of ['lockHash', 'lockHasUser']) localStorage.removeItem(k); // from version 1.3
if (!LS.get('accessOk', false)) {
  $('#lock').hidden = false;
  setTimeout(() => $('#lockUser').focus(), 50);
} else document.body.classList.remove('locked');
$('#lockForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const user = $('#lockUser').value.trim();
  if (!user) return ($('#lockError').textContent = 'בחר שם משתמש');
  if (await hashPass($('#lockPass').value) !== ACCESS_HASH) {
    $('#lockError').textContent = 'סיסמה שגויה';
    $('#lockPass').value = '';
    return;
  }
  LS.set('accessOk', true);
  LS.set('deviceName', user.slice(0, 20));
  $('#lock').hidden = true;
  document.body.classList.remove('locked');
  toast(`ברוך הבא, ${user}`);
  render();
});

let sendsCol = null;
initRx({ esc, toast: (m) => toast(m), deviceName: () => deviceName(), rerender: () => render(), go: (v) => go(v),
  notify: (t, b, tag) => notify(t, b, tag), alertsOff: () => LS.get('rxAlertsOff', false),
  medNames: () => Object.values(S.meds).map((m) => m.name) });
initVitals({ sharePdf, esc, toast: (m) => toast(m), deviceName: () => deviceName(), isActive: () => view === 'vitals' || view === 'home', rerender: () => render() });
initNotes({ esc, toast: (m) => toast(m), deviceName: () => deviceName(), isActive: () => view === 'notes', rerender: () => render() });
initStock({ rxCover: (n, d) => rxCover(n, d), sharePdf, deviceName: () => deviceName(), get S() { return S; }, get store() { return store; }, esc, amount, formOf, activeMeds, toast: (m) => toast(m), notify, remindersOff: () => LS.get('stockAlertsOff', false), ymd, addDays });
initReport({ vitals: () => allVitals(), VTYPES, vText, deviceName: () => deviceName(),
  logSend(entry) {
    if (sendsCol) store.F.addDoc(sendsCol, entry).catch(console.error);
    else { const l = LS.get('sends', []); l.push(entry); LS.set('sends', l.slice(-50)); setSends(l); }
  },
  get S() { return S; }, esc, amount, ymd, addDays, slotsFor, keyOf, isLate, repeatText, activeMeds, loadDoctors, DAYS, apptText, toast: (m) => toast(m) });
initDoctors({ toast: (m) => toast(m), rerender: () => render(), deviceName: () => deviceName(), notify: (t, b, tag) => { if (!LS.get('apptAlertsOff', false)) notify(t, b, tag); },
  familyNames: () => [...new Set([...Object.values(S.log).map((e) => e.by), ...allVitals().map((v) => v.by)].filter(Boolean))] });
initDocs({ main, toast: (m) => toast(m), isActive: () => view === 'docs', rerender: () => { if (view === 'docs') render(); } });

// ---------- startup ----------
function newFamilyCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = crypto.getRandomValues(new Uint8Array(12));
  const s = [...a].map((b) => chars[b % chars.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

function joinFamily(code) {
  code = code.toUpperCase().replace(/\s/g, '');
  if (!/^[A-Z0-9-]{8,40}$/.test(code)) { toast('הקוד לא תקין'); return; }
  if (code === LS.get('familyCode', '')) { toast('הטלפון כבר מחובר לקוד הזה'); return; }
  LS.set('familyCode', code);
  LS.set('migrated', true); // joining an existing family: don't push this phone's local data
  location.hash = '';
  location.reload();
}

async function start() {
  const sm = location.hash.match(/snooze=([^&]+)/);
  if (sm) { history.replaceState(null, '', location.pathname); setTimeout(() => snooze(decodeURIComponent(sm[1]).split(',')), 500); }
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'snooze') snooze(e.data.keys);
    else if (e.data?.type === 'take') takeKeys(e.data.keys);
  });
  const tm = location.hash.match(/take=([^&]+)/);
  const pendingTake = tm ? decodeURIComponent(tm[1]).split(',') : null;
  if (tm) history.replaceState(null, '', location.pathname);

  let tookPending = false;
  const onData = (data) => {
    S = data; announceGiven(); render();
    refreshMeter?.();
    if (pendingTake && !tookPending && store) { tookPending = true; takeKeys(pendingTake); }
    checkReminders();
  };
  const onSync = (s) => { sync = { ...sync, ...s }; render(); };

  const local = createLocalStore(onData);
  if (FIREBASE_CONFIG) {
    LS.set('familyCode', FAMILY_CODE);
    sync = { mode: 'cloud', status: 'connecting', msg: '' };
    render();
    try {
      store = await createFirebaseStore(FIREBASE_CONFIG, FAMILY_CODE, onData, onSync, local, PID);
      connectDoctorsCloud(store);
      connectDocsCloud(store);
      connectNotesCloud(store);
      connectVitalsCloud(store);
      connectRxCloud(store);
      connectPatients(store);
      if (PID === 'main') applyRenames(store);
      sendsCol = store.F.collection(store.family, 'sends');
      store.F.onSnapshot(sendsCol, (snap) => setSends(snap.docs.map((d) => d.data())), console.error);
    } catch (e) {
      console.error(e);
      sync = { mode: 'cloud', status: 'err', msg: 'לא הצלחתי להתחבר לסנכרון. הנתונים נשמרים בטלפון בינתיים.' };
      store = local;
      local.emit();
    }
  } else {
    store = local;
    local.emit();
  }

  setInterval(() => { checkReminders(); if (view === 'today') render(); }, 30000);
  checkUpdate();
  setTimeout(checkLowStock, 5000);
  setInterval(checkLowStock, 60 * 60000);
  setInterval(checkUpdate, 30 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); checkReminders(); } });
  window.addEventListener('online', render);
  window.addEventListener('offline', render);
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => { reg.update(); document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update(); }); })
    .catch((e) => console.warn('SW', e));
  // When a new version takes over, reload once so it shows immediately.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
}
start();
