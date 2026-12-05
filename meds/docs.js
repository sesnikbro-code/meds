// Doctor summaries: photos of discharge letters / doctor summaries, saved on this phone (IndexedDB),
// with text read from the photos (OCR, Hebrew + English) so they can be searched.

const DB_NAME = 'meds-docs';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dmy = (s) => (s ? s.split('-').reverse().join('.') : '');
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function openDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const t = db.transaction('docs', mode);
    const req = fn(t.objectStore('docs'));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
const allDocs = () => tx('readonly', (st) => st.getAll());
const putDoc = (d) => tx('readwrite', (st) => st.put(d));
const delDoc = (id) => tx('readwrite', (st) => st.delete(id));

// ---------- family cloud (Firestore): metadata in docs/{id}, each photo in docImages/{id}_{page} ----------
let cloud = null; // { F, docsCol, imgCol }
const blobToB64 = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(b); });
function b64ToBlob(b64) {
  const bin = atob(b64); const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type: 'image/jpeg' });
}
// A Firestore document holds up to 1MB, so shrink the photo until it fits.
async function cloudB64(blob) {
  let b64 = await blobToB64(blob);
  if (b64.length < 950000) return b64;
  const bmp = await createImageBitmap(blob);
  let k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), q = 0.75;
  for (let tries = 0; tries < 8; tries++) {
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
    b64 = await blobToB64(b);
    if (b64.length < 950000) return b64;
    k *= 0.85; q = Math.max(0.5, q - 0.05);
  }
  return b64;
}
const meta = (d) => ({ id: d.id, title: d.title || '', date: d.date || '', text: d.text || '', ocr: d.ocr || 'done',
  ocrVer: d.ocrVer || 1, created: d.created || Date.now(), updated: d.updated || Date.now(), pages: d.images.length });

async function pushDoc(doc) {
  if (!cloud) return;
  const { F, docsCol, imgCol } = cloud;
  if (!doc.cloud) {
    for (let i = 0; i < doc.images.length; i++) await F.setDoc(F.doc(imgCol, `${doc.id}_${i}`), { data: await cloudB64(doc.images[i]) });
    doc.cloud = true;
    await putDoc(doc);
  }
  await F.setDoc(F.doc(docsCol, doc.id), meta(doc));
}
// Save on this phone and share with the family.
async function saveDoc(doc) {
  doc.updated = Date.now();
  await putDoc(doc);
  pushDoc(doc).catch((e) => console.error('cloud', e));
}
async function removeDoc(doc) {
  await delDoc(doc.id);
  if (!cloud) return;
  const { F, docsCol, imgCol } = cloud;
  F.deleteDoc(F.doc(docsCol, doc.id)).catch(console.error);
  for (let i = 0; i < (doc.images?.length || 0); i++) F.deleteDoc(F.doc(imgCol, `${doc.id}_${i}`)).catch(console.error);
}

let queue = Promise.resolve();
export function connectDocsCloud(store) {
  const { F, family } = store;
  const docsCol = F.collection(family, 'docs');
  const imgCol = F.collection(family, 'docImages');
  cloud = { F, docsCol, imgCol };
  const flag = 'docs-migrated';
  F.onSnapshot(docsCol, { includeMetadataChanges: true }, (snap) => {
    const fromServer = !snap.metadata.fromCache;
    if (!fromServer && !localStorage.getItem(flag)) return;
    const remote = snap.docs.map((d) => d.data());
    queue = queue.then(async () => {
      const local = await allDocs();
      const lmap = new Map(local.map((d) => [d.id, d]));
      let changed = false;
      for (const m of remote) {
        const l = lmap.get(m.id);
        if (!l) {
          try {
            const images = [];
            for (let i = 0; i < m.pages; i++) {
              const s = await F.getDoc(F.doc(imgCol, `${m.id}_${i}`));
              if (!s.exists()) throw new Error('photo not uploaded yet');
              images.push(b64ToBlob(s.data().data));
            }
            await putDoc({ ...m, images, cloud: true });
            changed = true;
          } catch (e) { console.warn('docs: will retry', e); }
        } else if ((m.updated || 0) > (l.updated || 0)) {
          await putDoc({ ...l, ...m, images: l.images, cloud: true });
          changed = true;
        }
      }
      if (fromServer) {
        const ids = new Set(remote.map((m) => m.id));
        for (const l of local) {
          if (ids.has(l.id)) continue;
          if (l.cloud) { await delDoc(l.id); changed = true; } // deleted on another phone
          else pushDoc(l).catch(console.error); // saved only here so far: share it
        }
        localStorage.setItem(flag, '1');
      }
      if (changed && ctx?.isActive()) ctx.rerender();
    }).catch(console.error);
  }, console.error);
}

// Shrink a photo so many summaries fit on the phone.
async function compress(file) {
  const bmp = await createImageBitmap(file);
  const max = 1800;
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.82));
}

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}

let ctx = null; // { main, toast, isActive, rerender }
let urls = [];
let query = '';
const running = new Set();

const OCR_VER = 2;

// Prepare a photo for reading: grey, stronger contrast, enlarged if small; dark screens are inverted.
async function prepForOcr(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.max(1, Math.min(2.5, 2400 / Math.max(bmp.width, bmp.height)));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  const p = img.data;
  let sum = 0;
  for (let i = 0; i < p.length; i += 4) { const v = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = v; sum += v; }
  const invert = sum / (p.length / 4) < 110;
  for (let i = 0; i < p.length; i += 4) {
    let v = p[i];
    if (invert) v = 255 - v;
    v = Math.max(0, Math.min(255, (v - 128) * 1.5 + 140));
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// Clean one line of OCR output: drop stray symbols and noise.
function cleanLine(t) {
  t = t.replace(/[|\\_=~`^<>{}\[\]©®¢€§¦«»“”„‘’'"₪?!]+/g, ' ')
    .replace(/[—–]+/g, '-')
    .replace(/\s+/g, ' ')
    .split(' ').filter((w) => !/^[^\d]$/.test(w)).join(' ') // lone single letters are noise
    .replace(/^[\s.,;:\-/()+*]+/, '')
    .replace(/[\s,;\-/(+*]+$/, '')
    .trim();
  return t;
}
function usefulLine(t) {
  const heb = (t.match(/[א-ת]/g) || []).length;
  const eng = (t.match(/[A-Za-z]/g) || []).length;
  const dig = (t.match(/\d/g) || []).length;
  const chars = t.replace(/\s/g, '').length;
  if (!chars || (heb + eng + dig) / chars < 0.6) return false;
  if (heb >= 3 || /^[\u05D0-\u05EA]{2,}$/.test(t)) return true;
  if (/\d{4,}|\d+[-:./]\d+/.test(t)) return true;
  return /[A-Za-z]{3,}/.test(t) && eng >= 4;
}

// Turn Tesseract blocks into clean, readable lines (low-confidence words and noise lines are dropped).
function readableText(data) {
  const lines = [];
  for (const b of data.blocks || []) for (const par of b.paragraphs || []) for (const ln of par.lines || []) {
    if (ln.confidence < 50) continue;
    const words = (ln.words || []).filter((w) => w.confidence >= 45).map((w) => w.text);
    const t = cleanLine(words.length ? words.join(' ') : ln.text);
    if (usefulLine(t)) lines.push(t);
  }
  // A label ending with ':' and its value on the next line go together.
  const out = [];
  for (const t of lines) {
    const prev = out[out.length - 1];
    if (prev && prev.endsWith(':') && !t.includes(':') && t.length < 40) out[out.length - 1] = `${prev} ${t}`;
    else out.push(t);
  }
  return out.join('\n');
}

async function runOcr(doc) {
  if (running.has(doc.id)) return;
  running.add(doc.id);
  try {
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    const worker = await window.Tesseract.createWorker('heb+eng');
    await worker.setParameters({ preserve_interword_spaces: '1' });
    const parts = [];
    for (const img of doc.images) {
      const { data } = await worker.recognize(await prepForOcr(img), {}, { text: true, blocks: true });
      parts.push(readableText(data) || data.text.trim());
    }
    await worker.terminate();
    doc.text = parts.filter(Boolean).join('\n\n— עמוד הבא —\n\n');
    doc.ocr = 'done';
    doc.ocrVer = OCR_VER;
  } catch (e) {
    console.error('OCR', e);
    doc.ocr = 'failed';
  }
  running.delete(doc.id);
  await saveDoc(doc);
  if (ctx?.isActive()) ctx.rerender();
}

export function initDocs(c) {
  ctx = c;
  const dlg = document.querySelector('#docDialog');
  const input = document.querySelector('#docFiles');
  let files = [];

  input.addEventListener('change', () => {
    files = [...input.files];
    input.value = '';
    if (!files.length) return;
    dlg.querySelector('[name=docTitle]').value = '';
    dlg.querySelector('[name=docDate]').value = ymd(new Date());
    dlg.querySelector('#docCount').textContent = `${files.length} ${files.length === 1 ? 'תמונה' : 'תמונות'}`;
    dlg.showModal();
  });
  document.querySelector('#docCancel').onclick = () => dlg.close();
  document.querySelector('#docForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.querySelector('#docSave');
    btn.disabled = true; btn.textContent = 'שומר…';
    try {
      const images = [];
      for (const f of files) images.push(await compress(f));
      const doc = {
        id: uid(), images, text: '', ocr: 'pending', created: Date.now(),
        title: dlg.querySelector('[name=docTitle]').value.trim(),
        date: dlg.querySelector('[name=docDate]').value || ymd(new Date()),
      };
      await saveDoc(doc);
      dlg.close();
      ctx.toast('הסיכום נשמר. סורק את הטקסט…');
      ctx.rerender();
      runOcr(doc);
    } catch (e) {
      console.error(e);
      ctx.toast('השמירה נכשלה');
    }
    btn.disabled = false; btn.textContent = 'שמור';
  });

  document.querySelector('#imgClose').onclick = () => document.querySelector('#imgView').close();

  // Finish scans that were interrupted (app closed in the middle).
  allDocs().then((list) => list.filter((d) => d.ocr === 'pending' || (d.ocr === 'done' && (d.ocrVer || 1) < OCR_VER)).forEach(runOcr)).catch(() => {});
}

export async function docsAction(act, el) {
  if (act === 'docAdd') { document.querySelector('#docFiles').click(); return true; }
  if (act === 'docView') {
    const list = await allDocs();
    const d = list.find((x) => x.id === el.dataset.doc);
    const img = d?.images[Number(el.dataset.i)];
    if (!img) return true;
    const u = URL.createObjectURL(img);
    urls.push(u);
    document.querySelector('#imgFull').src = u;
    document.querySelector('#imgView').showModal();
    return true;
  }
  if (act === 'docDel') {
    if (!confirm('למחוק את הסיכום הזה?')) return true;
    const d = (await allDocs()).find((x) => x.id === el.dataset.doc);
    if (d) await removeDoc(d);
    ctx.toast('נמחק');
    ctx.rerender();
    return true;
  }
  if (act === 'docRescan') {
    const d = (await allDocs()).find((x) => x.id === el.dataset.doc);
    if (d) { d.ocr = 'pending'; await saveDoc(d); ctx.rerender(); runOcr(d); }
    return true;
  }
  return false;
}

export async function renderDocs() {
  const { main } = ctx;
  let list = [];
  try { list = await allDocs(); } catch (e) { console.error(e); }
  if (!ctx.isActive()) return;
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created);
  const q = query.trim().toLowerCase();
  const shown = q ? list.filter((d) => (d.title + ' ' + d.text).toLowerCase().includes(q)) : list;

  let html = `<button class="primary full-list" data-act="docAdd"><i class="ti ti-camera-plus"></i> הוסף סיכום רופא</button>`;
  if (list.length) html += `<input id="docSearch" class="doc-search" type="search" placeholder="חיפוש בסיכומים (למשל שם תרופה)" value="${esc(query)}">`;
  if (!list.length) html += `<div class="empty"><div class="big"><i class="ti ti-file-description"></i></div>
    <h2>אין עדיין סיכומי רופא</h2><div>צלם או בחר תמונות של הסיכום. המערכת תשמור אותן ותסרוק את הטקסט.</div></div>`;
  else if (!shown.length) html += `<div class="empty">לא נמצא סיכום עם "${esc(query)}"</div>`;

  for (const d of shown) {
    const thumbs = d.images.map((img, i) => {
      const u = URL.createObjectURL(img); urls.push(u);
      return `<img src="${u}" alt="עמוד ${i + 1}" data-act="docView" data-doc="${esc(d.id)}" data-i="${i}">`;
    }).join('');
    const status = d.ocr === 'pending' ? `<div class="sub"><i class="ti ti-loader-2"></i> סורק את הטקסט…</div>`
      : d.ocr === 'failed' ? `<div class="sub">הסריקה נכשלה (צריך אינטרנט) · <button class="link-btn" data-act="docRescan" data-doc="${esc(d.id)}">סרוק שוב</button></div>`
      : d.text ? `<details class="instr"><summary><i class="ti ti-file-text"></i> הטקסט מהסריקה</summary><div class="ocr-text" dir="rtl">${esc(d.text)}</div>
          <div class="sub">הסריקה אוטומטית ועלולה לטעות. בכל ספק, בדוק בתמונה. · <button class="link-btn" data-act="docRescan" data-doc="${esc(d.id)}">סרוק שוב</button></div></details>`
      : `<div class="sub">לא זוהה טקסט</div>`;
    html += `<div class="card doc-card">
      <div class="doc-head"><div><div class="name">${esc(d.title || 'סיכום רופא')}</div><div class="sub">${dmy(d.date)} · ${d.images.length} ${d.images.length === 1 ? 'תמונה' : 'תמונות'}</div></div>
        <button class="icon-btn" data-act="docDel" data-doc="${esc(d.id)}" aria-label="מחק"><i class="ti ti-trash"></i></button></div>
      <div class="thumbs">${thumbs}</div>${status}</div>`;
  }
  main.innerHTML = html;
  const s = document.querySelector('#docSearch');
  if (s) s.addEventListener('input', (e) => {
    query = e.target.value;
    const pos = e.target.selectionStart;
    renderDocs().then(() => { const n = document.querySelector('#docSearch'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
  });
}
