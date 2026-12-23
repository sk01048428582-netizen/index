// SIF 실시간 공유 모듈. 수정 후 `npm install && npm run build` 로 ../sif-cloud.js 를 다시 만드세요.
import { initializeApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, signOut
} from 'firebase/auth';
import {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, query, where, onSnapshot, writeBatch, deleteField, FieldPath, getDocFromServer, setDoc
} from 'firebase/firestore';
import { COLLECTIONS, flatten, unflatten, diffDocs } from './sif-state.js';

const EMAIL_DOMAIN = 'sif.local';
// Firebase는 6자 이상만 받으므로, 더 짧은 비밀번호는 정해진 글자를 붙여 사용한다.
// 콘솔이나 API로 계정을 다시 만들 때도 같은 규칙으로 비밀번호를 넣어야 한다.
const toAuthPassword = (pw) => (pw.length < 6 ? `${pw}-sif` : pw);
let auth, db, hooks, scope = null;
let unsubs = [];
let server = {};        // 컬렉션별 최신 문서
let baseline = {};      // 화면(appState)이 마지막으로 맞춰진 문서
let dirtyRemote = false;
let ready = false;
let pendingWrites = 0;
let lastError = '';
const fromCache = {};

const serverDocs = () => Object.assign({}, ...COLLECTIONS.map((c) => server[c] || {}));

function status() {
  if (lastError) return hooks.onStatus('error', lastError);
  const offline = !navigator.onLine || COLLECTIONS.some((c) => fromCache[c] !== false);
  if (offline) return hooks.onStatus('offline', '');
  return hooks.onStatus(pendingWrites > 0 ? 'saving' : 'live', '');
}

function applyRemote() {
  if (!ready || !dirtyRemote || !hooks.canApply()) return;
  dirtyRemote = false;
  const docs = serverDocs();
  if (!diffDocs(baseline, docs).length) return;
  baseline = docs;
  hooks.onState(unflatten(docs));
}

function stop() {
  unsubs.forEach((u) => u());
  unsubs = [];
  server = {};
  baseline = {};
  ready = false;
  dirtyRemote = false;
  lastError = '';
  COLLECTIONS.forEach((c) => { delete fromCache[c]; });
}

function start(org) {
  stop();
  scope = org;
  return new Promise((resolve, reject) => {
    const waiting = new Set(COLLECTIONS);
    const open = () => {
      if (ready) return;
      ready = true;
      dirtyRemote = false;
      baseline = serverDocs();
      resolve(unflatten(baseline));
    };
    // 서버가 응답하지 않으면 이 PC에 저장된 사본으로 열고, 사본도 없으면 오류를 알린다.
    const timer = setTimeout(() => {
      if (Object.keys(server.processes || {}).length) open();
      else reject(new Error('timeout'));
    }, 15000);
    unsubs.push(() => clearTimeout(timer));
    COLLECTIONS.forEach((c) => {
      const ref = collection(db, c);
      const q = org === 'hq' || c === 'plants' ? ref : query(ref, where('plantId', '==', org));
      unsubs.push(onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
        fromCache[c] = snap.metadata.fromCache;
        const next = {};
        snap.forEach((d) => { next[`${c}/${d.id}`] = d.data(); });
        // 다른 공장의 부서 목록은 읽기 전용이므로 비교 대상에서 제외
        if (c === 'plants' && org !== 'hq') Object.keys(next).forEach((k) => { if (k !== `plants/${org}`) delete next[k]; });
        server[c] = next;
        dirtyRemote = true;
        // 첫 화면은 서버에서 확인된 데이터로만 연다(오프라인이면 저장된 사본 사용).
        if (!snap.metadata.fromCache || !navigator.onLine) waiting.delete(c);
        if (!ready && !waiting.size) open();
        else applyRemote();
        status();
      }, (err) => {
        lastError = err.code || String(err);
        status();
        reject(err);
      }));
    });
  });
}

async function commit(ops) {
  // Firestore 요청 한도(10MB)를 넘지 않도록 나눠서 저장
  const groups = [];
  let cur = [], size = 0;
  ops.forEach((op) => {
    const s = JSON.stringify(op).length * 3;
    if (cur.length && (cur.length >= 400 || size + s > 8e6)) { groups.push(cur); cur = []; size = 0; }
    cur.push(op);
    size += s;
  });
  if (cur.length) groups.push(cur);
  pendingWrites++;
  status();
  try {
    await Promise.all(groups.map((g) => {
      const b = writeBatch(db);
      g.forEach((op) => {
        const ref = doc(db, op.doc);
        if (op.type === 'set') b.set(ref, op.data, { merge: true });
        else if (op.type === 'delete') b.delete(ref);
        else {
          const args = [];
          op.changes.forEach((c) => args.push(new FieldPath(...c.path), c.remove ? deleteField() : c.value));
          b.update(ref, ...args);
        }
      });
      return b.commit();
    }));
    lastError = '';
    return true;
  } catch (err) {
    // 거절된 변경은 화면에서도 되돌려 서버와 같은 상태로 맞춘다.
    hooks.onSaveError(err.code || String(err));
    dirtyRemote = true;
    applyRemote();
    return false;
  } finally {
    pendingWrites--;
    status();
  }
}

window.SifCloud = {
  enabled: !!(window.SIF_FIREBASE_CONFIG && window.SIF_FIREBASE_CONFIG.projectId),

  init(h) {
    hooks = h;
    const cfg = window.SIF_FIREBASE_CONFIG;
    const app = initializeApp(cfg);
    auth = getAuth(app);
    const network = { experimentalAutoDetectLongPolling: true };
    try {
      db = initializeFirestore(app, { ...network, localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
    } catch (e) {
      db = initializeFirestore(app, network);
    }
    if (cfg.emulator) {
      connectAuthEmulator(auth, `http://${cfg.emulator}:9099`, { disableWarnings: true });
      connectFirestoreEmulator(db, cfg.emulator, 8080);
    }
    window.addEventListener('online', () => scope && status());
    window.addEventListener('offline', () => scope && status());
    setInterval(applyRemote, 1000); // 입력 중이라 미뤄 둔 변경을 반영
  },

  // 이미 로그인된 소속(hq 또는 공장 id). 없으면 null
  currentOrg() {
    return new Promise((resolve) => {
      const off = onAuthStateChanged(auth, (u) => {
        off();
        resolve(u && u.email && u.email.endsWith(`@${EMAIL_DOMAIN}`) ? u.email.split('@')[0] : null);
      });
    });
  },

  async signIn(org, password) {
    await signInWithEmailAndPassword(auth, `${org}@${EMAIL_DOMAIN}`, toAuthPassword(password));
  },

  start,
  get scope() { return scope; },

  async logout() {
    stop();
    scope = null;
    await signOut(auth);
  },

  // 로그인 화면용 부서 목록
  watchDepartments(cb) {
    return onSnapshot(collection(db, 'plants'), (snap) => {
      const map = {};
      snap.forEach((d) => { map[d.id] = JSON.parse(d.data().f.departments); });
      cb(map);
    }, () => {});
  },

  save(state) {
    if (!ready) return;
    const next = flatten(state, scope);
    const ops = diffDocs(baseline, next);
    if (!ops.length) return;
    baseline = JSON.parse(JSON.stringify(next));
    commit(ops);
  },

  // 이 PC에만 있던 기존 데이터 중 서버에 없는 것만 올린다
  missingFrom(localState) {
    const local = flatten(localState, scope);
    const have = serverDocs();
    const ops = [];
    Object.keys(local).forEach((p) => {
      if (!have[p]) { ops.push({ type: 'set', doc: p, data: local[p] }); return; }
      if (!local[p].i) return;
      const changes = Object.keys(local[p].i).filter((k) => !((have[p].i || {})[k]))
        .map((k) => ({ path: ['i', k], value: local[p].i[k] }));
      if (changes.length) ops.push({ type: 'update', doc: p, changes });
    });
    return ops;
  },
  upload: commit,

  async isInitialized() {
    return (await getDocFromServer(doc(db, 'meta/app'))).exists();
  },
  markInitialized() {
    return setDoc(doc(db, 'meta/app'), { initialized: true });
  }
};
