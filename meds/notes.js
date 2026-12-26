// Notes / messages: a shared chat for reminders between the family. Your bubbles on the right,
// everyone else's on the left with their name above. Synced through the family cloud.

let ctx = null; // { esc, toast, deviceName, isActive, rerender }
let notes = [];
let cloud = null; // { F, col }
const $ = (s) => document.querySelector(s);
const LS_KEY = 'notesLocal';
const SEEN_KEY = 'notesSeen';
const HIDE_KEY = 'notesHidden'; // deleted 'only for me' on this phone
const hidden = () => { try { return new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]')); } catch { return new Set(); } };
const p2 = (n) => String(n).padStart(2, '0');

function loadLocal() { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { return []; } }

export function initNotes(c) {
  ctx = c;
  notes = loadLocal();
  updateBadge();
}

export function connectNotesCloud(store) {
  const { F } = store;
  const col = F.collection(store.root || store.family, 'notes'); // one chat for the whole family, whichever patient is open
  cloud = { F, col };
  F.onSnapshot(col, (snap) => {
    notes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (ctx.isActive()) { renderList(); markSeen(); } else updateBadge();
  }, console.error);
}

function sorted() { const h = hidden(); return notes.filter((n) => !h.has(n.id)).sort((a, b) => a.at - b.at); }

export function unreadCount() { return ctx ? unread() : 0; }
function unread() {
  const seen = Number(localStorage.getItem(SEEN_KEY) || 0);
  const me = ctx.deviceName();
  const h = hidden();
  return notes.filter((n) => n.at > seen && n.by !== me && !h.has(n.id)).length;
}
function updateBadge() {
  const b = document.querySelector('.nav button[data-view="notes"] .nav-badge');
  if (!b) return;
  const n = unread();
  b.textContent = '';
  b.title = n ? `${n} הודעות חדשות` : '';
  b.hidden = !n; // red dot until this phone opens the messages
}
function markSeen() {
  const last = notes.reduce((m, n) => Math.max(m, n.at || 0), 0);
  localStorage.setItem(SEEN_KEY, String(Math.max(last, Date.now())));
  updateBadge();
}

function when(at) {
  const d = new Date(at), now = new Date();
  const t = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return t;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `אתמול ${t}`;
  return `${d.getDate()}.${d.getMonth() + 1} ${t}`;
}

function renderList(toEnd = false) {
  const box = $('#notesList');
  if (!box) return;
  // Reading older messages: keep the place when something new arrives. Otherwise stay at the newest.
  const reading = !toEnd && box.childElementCount > 0 && box.scrollHeight - box.scrollTop - box.clientHeight > 60;
  const keep = box.scrollTop;
  const { esc } = ctx;
  const me = ctx.deviceName();
  const list = sorted();
  if (!list.length) {
    box.innerHTML = `<div class="notes-empty"><i class="ti ti-message-circle"></i><div>עוד אין הודעות. כתבו כאן תזכורת או הערה, וכל המשפחה תראה.</div></div>`;
    return;
  }
  let lastDay = '';
  box.innerHTML = list.map((n) => {
    const mine = n.by === me;
    const d = new Date(n.at);
    const day = d.toDateString();
    const sep = day !== lastDay ? `<div class="notes-day">${day === new Date().toDateString() ? 'היום' : `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`}</div>` : '';
    lastDay = day;
    return `${sep}<div class="note ${mine ? 'mine' : 'theirs'}">
      ${mine ? '' : `<div class="note-name">${esc(n.by || 'לא ידוע')}</div>`}
      <div class="note-bubble">${esc(n.text)}<span class="note-time">${when(n.at)}</span><button class="note-copy" data-act="noteCopy" data-id="${esc(n.id)}" aria-label="העתק הודעה"><i class="ti ti-copy"></i></button><button class="note-del" data-act="noteDel" data-id="${esc(n.id)}" aria-label="מחק הודעה"><i class="ti ti-trash"></i></button></div>
    </div>`;
  }).join('');
  box.scrollTop = reading ? keep : box.scrollHeight;
}

export function renderNotes(main) {
  // Already open: refresh only the list, so the text being typed and the scroll position stay
  if (main.querySelector('#notesList')) { renderList(); markSeen(); return; }
  main.innerHTML = `<div class="notes-head"><i class="ti ti-notes"></i> הערות / הודעות לתזכורת</div>
    <div class="notes-list" id="notesList"></div>
    <form class="notes-send" id="notesForm" autocomplete="off">
      <textarea id="notesInput" rows="1" maxlength="1000" placeholder="כתוב הודעה או תזכורת…"></textarea>
      <button type="submit" class="primary" aria-label="שלח"><i class="ti ti-send"></i></button>
    </form>`;
  renderList();
  markSeen();
  const input = $('#notesInput');
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; });
  $('#notesForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const note = { text, by: ctx.deviceName() || 'לא ידוע', at: Date.now() };
    input.value = ''; input.style.height = 'auto';
    const end = $('#notesList'); if (end) end.scrollTop = end.scrollHeight;
    if (cloud) {
      try { await cloud.F.addDoc(cloud.col, note); } catch (e) { console.error(e); ctx.toast('השליחה נכשלה'); input.value = text; }
    } else {
      notes.push({ id: Math.random().toString(36).slice(2), ...note });
      localStorage.setItem(LS_KEY, JSON.stringify(notes));
      renderList(true);
    }
  });
}

// Ask: delete for everyone (default) or only on this phone
function askDelete() {
  return new Promise((resolve) => {
    let d = $('#noteDelDialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'noteDelDialog';
      d.innerHTML = `<form method="dialog" class="doc-form note-del-form"><h2>מחיקת הודעה</h2>
        <label class="nd-opt"><input type="radio" name="who" value="all" checked> <span><b>מחק אצל כולם</b><small>ההודעה תיעלם מכל הטלפונים</small></span></label>
        <label class="nd-opt"><input type="radio" name="who" value="me"> <span><b>מחק רק אצלי</b><small>אצל השאר היא תישאר</small></span></label>
        <div class="dialog-actions"><button value="ok" class="primary nd-del"><i class="ti ti-trash"></i> מחק</button><button value="cancel" class="ghost">ביטול</button></div></form>`;
      document.body.appendChild(d);
    }
    d.querySelector('input[value=all]').checked = true;
    d.onclose = () => resolve(d.returnValue === 'ok' ? d.querySelector('input[name=who]:checked').value : null);
    d.returnValue = '';
    d.showModal();
  });
}

export async function notesAction(act, el) {
  if (act === 'noteCopy') {
    const n = notes.find((x) => x.id === el.dataset.id);
    if (!n) return true;
    try { await navigator.clipboard.writeText(n.text); }
    catch { const t = document.createElement('textarea'); t.value = n.text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
    el.innerHTML = '<i class="ti ti-check"></i>'; el.classList.add('done');
    setTimeout(() => { el.innerHTML = '<i class="ti ti-copy"></i>'; el.classList.remove('done'); }, 1500);
    ctx.toast('ההודעה הועתקה');
    return true;
  }
  if (act !== 'noteDel') return false;
  const id = el.dataset.id;
  const who = await askDelete();
  if (!who) return true;
  if (who === 'me') {
    const h = hidden(); h.add(id); localStorage.setItem(HIDE_KEY, JSON.stringify([...h]));
    renderList(); updateBadge(); ctx.toast('נמחקה אצלך');
    return true;
  }
  if (cloud) { try { await cloud.F.deleteDoc(cloud.F.doc(cloud.col, id)); ctx.toast('נמחקה אצל כולם'); } catch (e) { console.error(e); ctx.toast('המחיקה נכשלה'); } }
  else { notes = notes.filter((n) => n.id !== id); localStorage.setItem(LS_KEY, JSON.stringify(notes)); renderList(); }
  return true;
}
