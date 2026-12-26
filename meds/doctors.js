// Doctors and upcoming appointments: for each doctor a checklist of what to prepare / bring,
// and notes or tasks that came out of the meeting. Saved on this phone (localStorage).

const KEY = 'doctors';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const DEFAULT_BRING = ['התחייבות (טופס 17)', 'הפניה'];

// In-memory copy; mirrored to localStorage, and to the family's cloud when connected.
let cache = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } })();
let cloud = null; // { F, col }
export function loadDoctors() { return JSON.parse(JSON.stringify(cache)); }
function save(list) {
  const prev = new Map(cache.map((d) => [d.id, JSON.stringify(d)]));
  cache = list;
  localStorage.setItem(KEY, JSON.stringify(list));
  if (!cloud) return;
  const { F, col } = cloud;
  const ids = new Set(list.map((d) => d.id));
  for (const d of list) if (prev.get(d.id) !== JSON.stringify(d)) F.setDoc(F.doc(col, d.id), d).catch(console.error);
  for (const id of prev.keys()) if (!ids.has(id)) F.deleteDoc(F.doc(col, id)).catch(console.error);
}

// Share doctors with the whole family through the cloud.
export function connectDoctorsCloud(store) {
  const { F, family } = store;
  const col = F.collection(family, 'doctors');
  cloud = { F, col };
  const flag = 'doctors-migrated';
  let seen = false;
  F.onSnapshot(col, { includeMetadataChanges: true }, (snap) => {
    if (!localStorage.getItem(flag)) {
      if (snap.metadata.fromCache) return; // wait for the server before merging this phone's own doctors
      const remoteIds = new Set(snap.docs.map((d) => d.id));
      for (const d of cache) if (!remoteIds.has(d.id)) F.setDoc(F.doc(col, d.id), d).catch(console.error);
      localStorage.setItem(flag, '1');
      if (cache.some((d) => !remoteIds.has(d.id))) return; // the snapshot with them will follow
    }
    if (snap.docChanges().length === 0 && seen) return; // nothing new, only metadata
    seen = true;
    cache = snap.docs.map((d) => d.data());
    localStorage.setItem(KEY, JSON.stringify(cache));
    ctx?.rerender();
  }, console.error);
}

const open = new Set(); // cards kept open across re-renders
let ctx = null; // { toast, rerender }
let editingId = null;

function daysUntil(date) {
  const t = new Date(ymd(new Date()) + 'T12:00');
  return Math.round((new Date(date + 'T12:00') - t) / 864e5);
}
export function apptText(d, withCountdown = true) {
  if (!d.date) return 'אין פגישה קבועה';
  const dt = new Date(d.date + 'T12:00');
  const n = daysUntil(d.date);
  const when = n === 0 ? 'היום' : n === 1 ? 'מחר' : `יום ${DAYS[dt.getDay()]} ${dt.getDate()}.${dt.getMonth() + 1}`;
  const cd = !withCountdown ? '' : n < 0 ? ' · הפגישה עברה' : n > 1 ? ` · בעוד ${n} ימים` : '';
  return `${when}${d.time ? ` ב-${d.time}` : ''}${d.place ? ` · ${esc(d.place)}` : ''}${escortText(d)}${cd}`;
}
// Who takes him to the appointment
const isMe = (d) => !!d.escort && !!ctx?.deviceName() && d.escort === ctx.deviceName();
function escortText(d) {
  if (!d.escort) return '';
  return isMe(d) ? ' · <b class="escort-me">מלווה: אני</b>' : ` · <span class="escort">מלווה: ${esc(d.escort)}</span>`;
}
// Waze only from a full address: city + street + number (never from the free-text place)
const fullAddr = (d) => (d.city && d.street && d.num ? `${d.street} ${d.num}, ${d.city}` : '');
export const wazeUrl = (d) => { const q = fullAddr(d); return q ? `https://waze.com/ul?q=${encodeURIComponent(q)}&navigate=yes` : ''; };
const mapLink = (d) => wazeUrl(d) ? `<a class="map-link" href="${wazeUrl(d)}" target="_blank" rel="noopener" onclick="event.stopPropagation()"><i class="ti ti-navigation"></i> ניווט בוויז</a>` : '';

// Reminders only on the escort's phone: the evening before (20:00) and two hours before
export function checkApptReminders() {
  if (!ctx?.notify) return;
  const me = ctx.deviceName();
  if (!me) return;
  const sent = (() => { try { return JSON.parse(localStorage.getItem('apptNotified') || '{}'); } catch { return {}; } })();
  const now = new Date();
  for (const d of loadDoctors()) {
    if (!d.date || d.escort !== me) continue;
    const at = new Date(`${d.date}T${d.time || '08:00'}`);
    const eve = new Date(`${d.date}T20:00`); eve.setDate(eve.getDate() - 1);
    const before = new Date(at.getTime() - 2 * 3600e3);
    const bring = d.bring.filter((x) => !x.done).map((x) => x.text);
    const where = d.place || fullAddr(d) ? ` · ${d.place || ''}${fullAddr(d) ? ` (${fullAddr(d)})` : ''}` : '';
    const steps = [
      { k: 'eve', from: eve, title: `תזכורת ליווי – מחר ${d.name}`, body: `מחר${d.time ? ` ב-${d.time}` : ''}${where}${bring.length ? `\nלהביא: ${bring.join(', ')}` : ''}` },
      { k: 'soon', from: before, title: `בעוד שעתיים – ליווי ${window.PNAME} ל${d.name}`, body: `${d.time ? `ב-${d.time}` : ''}${where}${bring.length ? `\nלהביא: ${bring.join(', ')}` : ''}` },
    ];
    for (const st of steps) {
      const key = `${d.id}_${d.date}_${d.time}_${st.k}`;
      if (sent[key] || now < st.from || now > at) continue;
      sent[key] = Date.now();
      ctx.notify(st.title, st.body, `appt-${key}`);
    }
  }
  for (const k of Object.keys(sent)) if (sent[k] < Date.now() - 30 * 864e5) delete sent[k];
  localStorage.setItem('apptNotified', JSON.stringify(sent));
}

// Appointments today / tomorrow, for the Today screen.
export function upcomingBanner() {
  const soon = loadDoctors().filter((d) => d.date && daysUntil(d.date) >= 0 && daysUntil(d.date) <= 1)
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  return soon.map((d) => {
    const missing = d.bring.filter((x) => !x.done).length;
    return `<div class="sync appt-banner${isMe(d) ? ' mine' : ''}" data-act="drOpenView" data-dr="${esc(d.id)}"><i class="ti ti-calendar-event"></i>
      <span><b>${esc(d.name)}</b> ${apptText(d, false)}${missing ? ` · חסרים ${missing} דברים להכין` : ' · הכל מוכן'}${fullAddr(d) ? `<br><span class="addr">${esc(fullAddr(d))}</span>` : ''} ${mapLink(d)}</span></div>`;
  }).join('');
}

function listHtml(d, kind, title, placeholder) {
  const items = d[kind];
  return `<div class="dr-sec"><div class="dr-sec-title">${title}</div>
    ${items.map((x) => `<label class="chk ${x.done ? 'done' : ''}">
      <input type="checkbox" data-act="drToggle" data-dr="${esc(d.id)}" data-kind="${kind}" data-item="${esc(x.id)}" ${x.done ? 'checked' : ''}>
      <span>${esc(x.text)}</span>
      <button type="button" class="icon-btn small" data-act="drDelItem" data-dr="${esc(d.id)}" data-kind="${kind}" data-item="${esc(x.id)}" aria-label="הסר"><i class="ti ti-x"></i></button>
    </label>`).join('')}
    <form class="add-item" data-dr="${esc(d.id)}" data-kind="${kind}">
      <input maxlength="120" placeholder="${placeholder}"><button type="submit" class="primary small-btn save-btn"><i class="ti ti-device-floppy"></i> שמור</button>
    </form></div>`;
}

// What was said at each visit: free text, newest first, shared with the family
const dmy = (s) => (s || '').split('-').reverse().map(Number).join('.');
function visitsHtml(d) {
  const vs = (d.visits || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.at - a.at);
  return `<div class="dr-sec"><button type="button" class="primary visit-new" data-act="drVisit" data-dr="${esc(d.id)}" data-new="visit-10.4"><i class="ti ti-pencil"></i> כתוב סיכום פגישה</button>
    ${vs.length ? `<div class="dr-sec-title">סיכומים קודמים</div>` + vs.map((v) => `<details class="visit"><summary><span>${esc(dmy(v.date))}${v.by ? ` · ${esc(v.by)}` : ''}</span><i class="ti ti-chevron-down chev"></i></summary>
      <div class="visit-text">${esc(v.text)}</div><button type="button" class="link-btn" data-act="drVisit" data-dr="${esc(d.id)}" data-visit="${esc(v.id)}"><i class="ti ti-pencil"></i> עריכה</button></details>`).join('') : ''}</div>`;
}
let visitFor = null; // { dr, visit }
function openVisit(dr, visit) {
  const d = loadDoctors().find((x) => x.id === dr);
  if (!d) return;
  const v = (d.visits || []).find((x) => x.id === visit);
  visitFor = { dr, visit: v?.id || null };
  const f = document.querySelector('#visitForm'), today = ymd(new Date());
  document.querySelector('#visitTitle').textContent = `סיכום פגישה · ${d.name}`;
  document.querySelector('#visitError').textContent = '';
  document.querySelector('#visitDelete').hidden = !v;
  f.date.value = v?.date || (d.date && d.date <= today ? d.date : today);
  f.text.value = v?.text || '';
  document.querySelector('#visitDialog').showModal();
}

export function renderDoctors() {
  const list = loadDoctors().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  let html = `<div class="sec-head"><h2>רופאים ופגישות</h2>
    <button class="primary small-btn" data-act="drAdd"><i class="ti ti-plus"></i> רופא חדש</button></div>`;
  if (!list.length) html += `<div class="card dr-empty">עוד אין רופאים. לחץ על "רופא חדש" כדי להוסיף, למשל רופא כבד או אונקולוג.</div>`;
  for (const d of list) {
    const missing = d.bring.filter((x) => !x.done).length;
    const todo = d.after.filter((x) => !x.done).length;
    const n = d.date ? daysUntil(d.date) : null;
    html += `<details class="card dr-card ${n != null && n >= 0 && n <= 2 ? 'soon' : ''}" data-dr="${esc(d.id)}" ${open.has(d.id) ? 'open' : ''}>
      <summary${d === list[0] ? ' data-lead="visit-10.4"' : ''}><div class="med-ic"><i class="ti ti-stethoscope"></i></div>
        <div class="info"><div class="name">${esc(d.name)}${d.doctor ? ` · <span class="dr-name">${esc(d.doctor)}</span>` : ''}</div>
          <div class="sub">${apptText(d)}</div>
          ${fullAddr(d) ? `<div class="sub"><span class="addr">${esc(fullAddr(d))}</span> ${mapLink(d)}</div>` : ''}
          <div class="dr-badges">${missing ? `<span class="pill warn">להכין: ${missing}</span>` : d.bring.length ? `<span class="pill">הכל מוכן ✓</span>` : ''}
            ${todo ? `<span class="pill warn">משימות אחרי הפגישה: ${todo}</span>` : ''}</div></div>
        <button type="button" class="icon-btn dr-del" data-act="drDel" data-dr="${esc(d.id)}" aria-label="מחק את ${esc(d.name)}"><i class="ti ti-trash"></i></button>
        <i class="ti ti-chevron-down chev"></i></summary>
      ${listHtml(d, 'bring', 'להכין ולהביא לפגישה', 'עוד משהו להביא (בדיקות דם, צילום…)')}
      ${visitsHtml(d)}
      ${listHtml(d, 'after', 'הערות ומשימות אחרי הפגישה', 'מה צריך לעשות בעקבות הפגישה')}
      <div class="btn-row"><button class="secondary" data-act="drEdit" data-dr="${esc(d.id)}"><i class="ti ti-pencil"></i> פגישה הבאה / עריכה</button></div>
    </details>`;
  }
  return html;
}

function update(id, fn) {
  const list = loadDoctors();
  const d = list.find((x) => x.id === id);
  if (!d) return;
  fn(d, list);
  save(list);
  ctx.rerender();
}

export function doctorsAction(act, el) {
  const id = el.dataset.dr;
  if (act === 'drVisit') { openVisit(id, el.dataset.visit); return true; }
  if (act === 'drAdd') { openDialog(null); return true; }
  if (act === 'drEdit') { openDialog(id); return true; }
  if (act === 'drDel') {
    const d = loadDoctors().find((x) => x.id === id);
    if (d && confirm(`למחוק את "${d.name}" וכל הרשימות שלו?`)) {
      open.delete(id);
      save(loadDoctors().filter((x) => x.id !== id));
      ctx.toast('נמחק');
      ctx.rerender();
    }
    return true;
  }
  if (act === 'drToggle') {
    update(id, (d) => { const x = d[el.dataset.kind].find((i) => i.id === el.dataset.item); if (x) x.done = el.checked; });
    return true;
  }
  if (act === 'drDelItem') {
    update(id, (d) => { d[el.dataset.kind] = d[el.dataset.kind].filter((i) => i.id !== el.dataset.item); });
    return true;
  }
  return false;
}

function openDialog(id) {
  editingId = id;
  const d = id ? loadDoctors().find((x) => x.id === id) : null;
  const f = document.querySelector('#drForm');
  f.reset();
  document.querySelector('#drTitle').textContent = d ? 'עריכת רופא ופגישה' : 'רופא חדש';
  document.querySelector('#drDelete').style.display = d ? '' : 'none';
  document.querySelector('#drError').textContent = '';
  f.drName.value = d?.name || '';
  f.drDoctor.value = d?.doctor || '';
  f.drDate.value = d?.date || '';
  f.drTime.value = d?.time || '';
  f.drPlace.value = d?.place || '';
  f.drEscort.value = d?.escort || '';
  f.drCity.value = d?.city || ''; f.drStreet.value = d?.street || ''; f.drNum.value = d?.num || '';
  ctx.wz?.();
  const names = new Set([...(ctx.familyNames?.() || []), ctx.deviceName()].filter(Boolean));
  document.querySelector('#escortNames').innerHTML = [...names].map((n) => `<option value="${esc(n)}">`).join('');
  document.querySelector('#drNewMeeting').style.display = d && d.date ? '' : 'none';
  document.querySelector('#drDialog').showModal();
}

export function initDoctors(c) {
  ctx = c;
  const dlg = document.querySelector('#drDialog');
  const f = document.querySelector('#drForm');
  const vd = document.querySelector('#visitDialog'), vf = document.querySelector('#visitForm');
  document.querySelector('#visitCancel').onclick = () => vd.close();
  vf.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = vf.text.value.trim();
    if (!text) { document.querySelector('#visitError').textContent = 'כתוב מה נאמר בפגישה'; return; }
    if (!loadDoctors().some((x) => x.id === visitFor.dr)) { document.querySelector('#visitError').textContent = 'הרופא נמחק בטלפון אחר, אי אפשר לשמור'; return; }
    open.add(visitFor.dr);
    update(visitFor.dr, (d) => {
      d.visits = d.visits || [];
      const v = d.visits.find((x) => x.id === visitFor.visit);
      if (v) Object.assign(v, { text, date: vf.date.value });
      else d.visits.push({ id: uid(), text, date: vf.date.value, by: ctx.deviceName() || '', at: Date.now() });
    });
    vd.close();
    ctx.toast('הסיכום נשמר');
  });
  document.querySelector('#visitDelete').onclick = () => {
    if (!confirm('למחוק את הסיכום הזה אצל כולם?')) return;
    update(visitFor.dr, (d) => { d.visits = (d.visits || []).filter((x) => x.id !== visitFor.visit); });
    vd.close();
    ctx.toast('נמחק');
  };
  document.querySelector('#drCancel').onclick = () => dlg.close();
  const wz = () => { const u = wazeUrl({ city: f.drCity.value.trim(), street: f.drStreet.value.trim(), num: f.drNum.value.trim() }); document.querySelector('#drWazeHint').innerHTML = u ? `נוצר קישור: <a class="map-link" href="${u}" target="_blank" rel="noopener"><i class="ti ti-navigation"></i> ניווט בוויז</a>` : 'כשממלאים עיר, רחוב ומספר נוצר קישור לוויז'; };
  [f.drCity, f.drStreet, f.drNum].forEach((x) => x.addEventListener('input', wz));
  ctx.wz = wz;
  document.querySelector('#escortMe').onclick = () => { f.drEscort.value = ctx.deviceName() || ''; };
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = f.drName.value.trim();
    if (!name) { document.querySelector('#drError').textContent = 'כתוב איזה רופא (למשל רופא כבד)'; return; }
    const list = loadDoctors();
    let d = list.find((x) => x.id === editingId);
    if (!d) {
      d = { id: uid(), bring: DEFAULT_BRING.map((text) => ({ id: uid(), text, done: false })), after: [] };
      list.push(d);
      open.add(d.id);
    }
    Object.assign(d, { name, doctor: f.drDoctor.value.trim(), date: f.drDate.value, time: f.drTime.value, place: f.drPlace.value.trim(), escort: f.drEscort.value.trim(), city: f.drCity.value.trim(), street: f.drStreet.value.trim(), num: f.drNum.value.trim(), address: null });
    save(list);
    dlg.close();
    ctx.toast(editingId ? 'נשמר' : 'הרופא נוסף');
    ctx.rerender();
  });
  // New meeting: keep the doctor, clear the date and reset the "to bring" checklist for the next visit.
  document.querySelector('#drNewMeeting').onclick = () => {
    if (!confirm('לקבוע פגישה חדשה? רשימת "להכין" תתאפס (הסימונים יורדו). המשימות מהפגישה הקודמת נשארות.')) return;
    update(editingId, (d) => { d.bring.forEach((x) => { x.done = false; }); d.date = ''; d.time = ''; });
    openDialog(editingId);
  };
  document.querySelector('#drDelete').onclick = () => {
    const d = loadDoctors().find((x) => x.id === editingId);
    if (!d || !confirm(`למחוק את ${d.name} וכל הרשימות שלו?`)) return;
    save(loadDoctors().filter((x) => x.id !== editingId));
    dlg.close();
    ctx.toast('נמחק');
    ctx.rerender();
  };
  // Add an item to a list
  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest('.add-item');
    if (!form) return;
    ev.preventDefault();
    const text = form.querySelector('input').value.trim();
    if (!text) return;
    update(form.dataset.dr, (d) => { d[form.dataset.kind].push({ id: uid(), text, done: false }); });
  });
  // Buttons inside a card's header shouldn't open/close the card
  document.addEventListener('click', (ev) => { if (ev.target.closest('.dr-card summary [data-act]')) ev.preventDefault(); }, true);
  // Remember which cards are open
  document.addEventListener('toggle', (ev) => {
    const el = ev.target;
    if (!el.matches?.('.dr-card')) return;
    if (el.open) open.add(el.dataset.dr); else open.delete(el.dataset.dr);
  }, true);
}

export function openDoctorCard(id) { open.add(id); }
