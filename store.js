// 資料層：有 Firebase 設定就用 Firestore 即時同步；沒有就用本機示範模式。
import { firebaseConfig } from './config.js';

export const isDemo = !firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId;

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export async function createStore(code) {
  return isDemo ? createLocalStore(code) : createFirebaseStore(code);
}

async function createFirebaseStore(code) {
  const V = '10.12.2';
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const fs = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
  const app = initializeApp(firebaseConfig);
  let db;
  try {
    db = fs.initializeFirestore(app, {
      localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() })
    });
  } catch (e) {
    db = fs.getFirestore(app);
  }
  const roomRef = fs.doc(db, 'rooms', code);
  const restCol = fs.collection(db, 'rooms', code, 'restaurants');
  const histCol = fs.collection(db, 'rooms', code, 'history');
  const list = q => q.docs.map(d => ({ id: d.id, ...d.data() }));

  return {
    async ensureRoom(defaults) {
      await fs.runTransaction(db, async t => {
        const s = await t.get(roomRef);
        if (!s.exists()) t.set(roomRef, defaults);
      });
    },
    onRoom(cb, err) { return fs.onSnapshot(roomRef, s => cb(s.data() || {}), err); },
    onRestaurants(cb, err) { return fs.onSnapshot(restCol, q => cb(list(q)), err); },
    onHistory(cb, err) {
      return fs.onSnapshot(fs.query(histCol, fs.orderBy('at', 'desc'), fs.limit(300)), q => cb(list(q)), err);
    },
    async updateRoom(patch) { await fs.updateDoc(roomRef, patch); },
    // fn 拿到最新的房間資料，回傳要更新的欄位（或 null 代表不更新）
    async transactRoom(fn) {
      return fs.runTransaction(db, async t => {
        const s = await t.get(roomRef);
        const patch = fn(structuredClone(s.data() || {}));
        if (patch) t.update(roomRef, patch);
        return patch;
      });
    },
    async addRestaurant(r) { await fs.addDoc(restCol, r); },
    async updateRestaurant(id, r) { await fs.updateDoc(fs.doc(restCol, id), r); },
    async deleteRestaurant(id) { await fs.deleteDoc(fs.doc(restCol, id)); },
    async addHistory(h) { await fs.addDoc(histCol, h); },
    async deleteHistory(id) { await fs.deleteDoc(fs.doc(histCol, id)); }
  };
}

// 示範模式：存在 localStorage，同一支手機開兩個分頁也會互相同步（方便測試）
function createLocalStore(code) {
  const KEY = 'eat.demo.' + code;
  const ch = 'BroadcastChannel' in self ? new BroadcastChannel(KEY) : null;
  const subs = { room: new Set(), rest: new Set(), hist: new Set() };
  const empty = () => ({ room: null, restaurants: {}, history: {} });
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || empty(); } catch { return empty(); } };
  const emit = () => {
    const d = load();
    subs.room.forEach(f => f(d.room || {}));
    subs.rest.forEach(f => f(Object.entries(d.restaurants).map(([id, v]) => ({ id, ...v }))));
    subs.hist.forEach(f => f(Object.entries(d.history).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.at - a.at)));
  };
  const save = d => { localStorage.setItem(KEY, JSON.stringify(d)); ch && ch.postMessage(1); setTimeout(emit, 0); };
  if (ch) ch.onmessage = emit;
  const sub = (set, f) => { set.add(f); setTimeout(emit, 0); return () => set.delete(f); };
  const applyPatch = (obj, patch) => {
    for (const [k, v] of Object.entries(patch)) {
      const parts = k.split('.');
      let o = obj;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
        o = o[parts[i]];
      }
      o[parts[parts.length - 1]] = v;
    }
  };
  return {
    async ensureRoom(def) { const d = load(); if (!d.room) { d.room = def; save(d); } },
    onRoom: f => sub(subs.room, f),
    onRestaurants: f => sub(subs.rest, f),
    onHistory: f => sub(subs.hist, f),
    async updateRoom(p) { const d = load(); applyPatch(d.room, p); save(d); },
    async transactRoom(fn) {
      const d = load();
      const p = fn(structuredClone(d.room || {}));
      if (p) { applyPatch(d.room, p); save(d); }
      return p;
    },
    async addRestaurant(r) { const d = load(); d.restaurants[uid()] = r; save(d); },
    async updateRestaurant(id, r) { const d = load(); d.restaurants[id] = { ...d.restaurants[id], ...r }; save(d); },
    async deleteRestaurant(id) { const d = load(); delete d.restaurants[id]; save(d); },
    async addHistory(h) { const d = load(); d.history[uid()] = h; save(d); },
    async deleteHistory(id) { const d = load(); delete d.history[id]; save(d); }
  };
}
