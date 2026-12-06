// Data store. Firebase Firestore in real use; a local demo store when no config is set.
// Layout: families/{key} (settings doc) with sub-collections ticks/ and entries/.
const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';

export async function createStore(cfg) {
  const demo = !cfg || !cfg.apiKey || cfg.apiKey.startsWith('PASTE') || new URLSearchParams(location.search).has('demo');
  const be = demo ? localBackend() : await firebaseBackend(cfg);
  return wrap(be, demo);
}

function wrap(be, demo) {
  const api = {
    demo,
    ready: be.ready,
    listen: be.listen,
    exists: async key => !!(await be.getFamily(key)),
    createFamily: (key, settings) => be.setFamily(key, settings, false),
    saveSettings: (key, patch) => be.setFamily(key, patch, true),
    setTick: (key, id, data) => be.setSub(key, 'ticks', id, data),
    delTick: (key, id) => be.delSub(key, 'ticks', id),
    addEntry: (key, data) => { const id = be.newId(); return be.setSub(key, 'entries', id, { ...data, id }); },
    delEntry: (key, id) => be.delSub(key, 'entries', id),
    async dump(key) {
      const settings = await be.getFamily(key);
      const ticks = await be.getSub(key, 'ticks');
      const entries = await be.getSub(key, 'entries');
      return { settings, ticks, entries };
    },
    async restore(key, data, replace = true) {
      if (replace) await api.wipeSubs(key);
      await be.setFamily(key, data.settings, false);
      await be.bulk(key, [
        ...data.ticks.map(t => ['ticks', t.id || `${t.d}_${t.c}_${t.k}`, t]),
        ...data.entries.map(e => ['entries', e.id || be.newId(), e]),
      ]);
    },
    async wipeSubs(key) {
      const t = await be.getSub(key, 'ticks'), e = await be.getSub(key, 'entries');
      await be.bulkDelete(key, [...t.map(x => ['ticks', x.id]), ...e.map(x => ['entries', x.id])]);
    },
    async deleteFamily(key) { await api.wipeSubs(key); await be.delFamily(key); },
    async migrate(oldKey, newKey) {
      const d = await api.dump(oldKey);
      await api.restore(newKey, d, false);
      await api.deleteFamily(oldKey);
    },
  };
  return api;
}

async function firebaseBackend(cfg) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  const db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  const ready = new Promise(res => {
    const un = A.onAuthStateChanged(auth, u => { if (u) { un(); res(u); } });
    A.signInAnonymously(auth).catch(e => console.warn('auth', e));
  });
  const fam = key => F.doc(db, 'families', key);
  const sub = (key, col) => F.collection(db, 'families', key, col);
  const rows = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
  async function chunked(ops, fn) {
    for (let i = 0; i < ops.length; i += 400) {
      const b = F.writeBatch(db);
      for (const op of ops.slice(i, i + 400)) fn(b, op);
      await b.commit();
    }
  }
  return {
    ready,
    newId: () => F.doc(F.collection(db, '_ids')).id,
    async getFamily(key) {
      await ready;
      let s;
      try { s = await F.getDocFromServer(fam(key)); } catch { s = await F.getDoc(fam(key)); }
      return s.exists() ? s.data() : null;
    },
    async setFamily(key, data, merge) { await ready; return F.setDoc(fam(key), data, { merge }); },
    async delFamily(key) { await ready; return F.deleteDoc(fam(key)); },
    async setSub(key, col, id, data) { await ready; return F.setDoc(F.doc(sub(key, col), id), data); },
    async delSub(key, col, id) { await ready; return F.deleteDoc(F.doc(sub(key, col), id)); },
    async getSub(key, col) { await ready; return rows(await F.getDocs(sub(key, col))); },
    async bulk(key, ops) { await ready; await chunked(ops, (b, [col, id, data]) => b.set(F.doc(sub(key, col), id), data)); },
    async bulkDelete(key, ops) { await ready; await chunked(ops, (b, [col, id]) => b.delete(F.doc(sub(key, col), id))); },
    listen(key, onState, onMissing, onError) {
      const st = { settings: null, ticks: new Map(), entries: [], got: 0 };
      const emit = () => { if (st.got >= 3 && st.settings) onState({ settings: st.settings, ticks: st.ticks, entries: st.entries }); };
      const unsubs = [];
      let flags = { f: 0, t: 0, e: 0 };
      const mark = k => { if (!flags[k]) { flags[k] = 1; st.got++; } };
      ready.then(() => {
        unsubs.push(F.onSnapshot(fam(key), { includeMetadataChanges: true }, s => {
          if (!s.exists()) { if (!s.metadata.fromCache) onMissing(); return; }
          st.settings = s.data(); mark('f'); emit();
        }, onError));
        unsubs.push(F.onSnapshot(sub(key, 'ticks'), s => {
          st.ticks = new Map(s.docs.map(d => [d.id, d.data()])); mark('t'); emit();
        }, onError));
        unsubs.push(F.onSnapshot(sub(key, 'entries'), s => {
          st.entries = rows(s); mark('e'); emit();
        }, onError));
      });
      return () => unsubs.forEach(u => u());
    },
  };
}

// Demo / offline-only backend using localStorage (used when no Firebase config).
function localBackend() {
  const K = key => `cc.demo.${key}`;
  const load = key => { try { return JSON.parse(localStorage.getItem(K(key))) || null; } catch { return null; } };
  const save = (key, v) => { localStorage.setItem(K(key), JSON.stringify(v)); listeners.get(key)?.forEach(f => f()); };
  const listeners = new Map();
  const blank = () => ({ settings: null, ticks: {}, entries: {} });
  const deepMerge = (a, b) => {
    const o = { ...a };
    for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === 'object' && !Array.isArray(v) && a?.[k] && typeof a[k] === 'object' ? deepMerge(a[k], v) : v;
    return o;
  };
  const mut = (key, fn) => { const d = load(key) || blank(); fn(d); save(key, d); };
  return {
    ready: Promise.resolve(),
    newId: () => Math.random().toString(36).slice(2) + Date.now().toString(36),
    async getFamily(key) { return load(key)?.settings || null; },
    async setFamily(key, data, merge) { mut(key, d => { d.settings = merge && d.settings ? deepMerge(d.settings, data) : data; }); },
    async delFamily(key) { localStorage.removeItem(K(key)); listeners.get(key)?.forEach(f => f()); },
    async setSub(key, col, id, data) { mut(key, d => { d[col][id] = data; }); },
    async delSub(key, col, id) { mut(key, d => { delete d[col][id]; }); },
    async getSub(key, col) { return Object.entries(load(key)?.[col] || {}).map(([id, v]) => ({ id, ...v })); },
    async bulk(key, ops) { mut(key, d => ops.forEach(([col, id, data]) => { d[col][id] = data; })); },
    async bulkDelete(key, ops) { mut(key, d => ops.forEach(([col, id]) => { delete d[col][id]; })); },
    listen(key, onState, onMissing) {
      const fire = () => {
        const d = load(key);
        if (!d || !d.settings) return onMissing();
        onState({ settings: d.settings, ticks: new Map(Object.entries(d.ticks)), entries: Object.entries(d.entries).map(([id, v]) => ({ id, ...v })) });
      };
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(fire);
      const onStorage = e => { if (e.key === K(key)) fire(); };
      addEventListener('storage', onStorage);
      setTimeout(fire, 0);
      return () => { listeners.get(key).delete(fire); removeEventListener('storage', onStorage); };
    },
  };
}
