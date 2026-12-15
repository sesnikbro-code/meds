// Data storage: local (this phone only) or Firebase (synced between phones).
// Both expose: saveMed(med), deleteMed(id), setTaken(key, entry|null, med)

const KEY = 'meds-data';
const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';

function readLocal() {
  try { return JSON.parse(localStorage.getItem(KEY)) || { meds: {}, log: {} }; }
  catch { return { meds: {}, log: {} }; }
}

export function createLocalStore(onData) {
  let S = readLocal();
  const emit = () => onData({ meds: { ...S.meds }, log: { ...S.log } });
  const save = () => { localStorage.setItem(KEY, JSON.stringify(S)); emit(); };
  return {
    emit,
    snapshot: () => readLocal(),
    async saveMed(m) { S.meds[m.id] = m; save(); },
    async deleteMed(id) {
      delete S.meds[id];
      for (const k of Object.keys(S.log)) if (S.log[k].medId === id) delete S.log[k];
      save();
    },
    async setTaken(k, entry, med) {
      const m = S.meds[med.id];
      if (entry) {
        S.log[k] = entry;
        if (m && m.stock != null) m.stock = Math.max(0, m.stock - (med.dose || m.dose || 1));
      } else {
        delete S.log[k];
        if (m && m.stock != null) m.stock = m.stock + (med.dose || m.dose || 1);
      }
      save();
    },
  };
}

export async function createFirebaseStore(config, code, onData, onSync, local, pid = 'main') {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(FB + 'firebase-app.js'),
    import(FB + 'firebase-auth.js'),
    import(FB + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(config);
  await A.signInAnonymously(A.getAuth(app));
  let db;
  try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache() }); }
  catch { db = F.getFirestore(app); }

  // The first patient (אבא) lives at the family root as before; every other patient under families/{code}/patients/{id}
  const base = pid === 'main' ? ['families', code] : ['families', code, 'patients', pid];
  const medsCol = F.collection(db, ...base, 'meds');
  const logCol = F.collection(db, ...base, 'log');
  const deletedCol = F.collection(db, ...base, 'deleted'); // ids of deleted medications, so old phones don't bring them back
  const since = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);

  const S = { meds: {}, log: {} };
  let gotMeds = false, gotLog = false;
  const emit = () => { if (gotMeds && gotLog) onData({ meds: { ...S.meds }, log: { ...S.log } }); };
  const onErr = (e) => {
    console.error(e);
    onSync({ status: 'err', msg: e.code === 'permission-denied' ? 'אין הרשאה לסנכרון. בדוק את כללי Firestore לפי ה-README.' : 'בעיה בסנכרון. מנסה שוב…' });
  };

  // First time on this phone with the cloud: add what was saved only on this phone (nothing is overwritten).
  async function migrate() {
    const flag = 'migrated-' + code; // per patient on this phone (storage is kept apart per patient)
    if (localStorage.getItem(flag)) return;
    const old = local.snapshot();
    const gone = new Set((await F.getDocs(deletedCol)).docs.map((d) => d.id));
    const b = F.writeBatch(db);
    let n = 0;
    for (const m of Object.values(old.meds)) if (!S.meds[m.id] && !gone.has(m.id)) { b.set(F.doc(medsCol, m.id), m); n++; }
    for (const [k, e] of Object.entries(old.log)) if (e.date >= since && !S.log[k]) { b.set(F.doc(logCol, k), e); n++; }
    if (n) await b.commit();
    localStorage.setItem(flag, 'true');
  }

  // includeMetadataChanges: also tells us when data that first came from the phone's cache is confirmed by the server.
  let online = false, migrating = false;
  F.onSnapshot(medsCol, { includeMetadataChanges: true }, (snap) => {
    const fromServer = !snap.metadata.fromCache;
    if (fromServer && !online) {
      online = true;
      onSync({ status: 'ok', msg: '' });
      if (!migrating) { migrating = true; setTimeout(() => migrate().catch(console.error), 1500); }
    } else if (!fromServer && online) {
      online = false;
      onSync({ status: 'offline', msg: '' });
    }
    if (snap.docChanges().length === 0 && gotMeds) return; // metadata only
    S.meds = {};
    snap.forEach((d) => { S.meds[d.id] = d.data(); });
    gotMeds = true;
    emit();
  }, onErr);

  F.onSnapshot(F.query(logCol, F.where('date', '>=', since)), (snap) => {
    S.log = {};
    snap.forEach((d) => { S.log[d.id] = d.data(); });
    gotLog = true;
    emit();
  }, onErr);

  return {
    F, db, family: F.doc(db, ...base), root: F.doc(db, 'families', code), pid,
    async saveMed(m) { await F.setDoc(F.doc(medsCol, m.id), m); },
    async deleteMed(id) {
      const b = F.writeBatch(db);
      b.delete(F.doc(medsCol, id));
      b.set(F.doc(deletedCol, id), { at: Date.now() });
      for (const [k, e] of Object.entries(S.log)) if (e.medId === id) b.delete(F.doc(logCol, k));
      await b.commit();
    },
    async setTaken(k, entry, med) {
      const b = F.writeBatch(db);
      if (entry) b.set(F.doc(logCol, k), entry); else b.delete(F.doc(logCol, k));
      if (med.stock != null) b.update(F.doc(medsCol, med.id), { stock: F.increment(entry ? -(med.dose || 1) : (med.dose || 1)) });
      // Don't wait for the server: with offline cache the write is applied locally at once and synced later.
      b.commit().catch((e) => onErr(e));
    },
  };
}
