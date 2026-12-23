// 앱 상태(appState) <-> Firestore 문서 변환과 차이 계산.
// 값은 필드별 JSON 문자열로 저장해, 서로 다른 항목을 동시에 고쳐도 덮어쓰지 않게 한다.
export const COLLECTIONS = ['plants', 'processes', 'logs', 'tbm'];
const LOG_KINDS = ['bestStops', 'coachingLogs', 'stopLogs'];

const enc = (v) => JSON.stringify(v === undefined ? null : v);
const dec = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
const safeId = (s) => encodeURIComponent(String(s)).replace(/\./g, '%2E');
const monthOf = (item) => {
  const m = String(item.month || item.date || '').slice(0, 7);
  return /^\d{4}-\d{2}$/.test(m) ? m : 'none';
};
function weekOf(date) {
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(t) ? 'none' : `w${Math.floor(t / 604800000)}`;
}

// 목록 순서(최신이 위)를 여러 PC에서 똑같이 유지하기 위한 등록 시각.
function stampList(list, now) {
  let last = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const it = list[i];
    if (!it._ts) it._ts = Math.max(now - i, last + 1);
    last = it._ts;
  }
}
const randomId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function uniqueKey(map, id) {
  let key = String(id || 'item');
  for (let n = 2; key in map; n++) key = `${id}~${n}`;
  return key;
}

// scope: 'hq' 이면 전체, 아니면 해당 공장 데이터만 포함
export function flatten(state, scope, now = Date.now()) {
  const docs = {};
  const inScope = (pid) => scope === 'hq' || pid === scope;

  Object.entries(state.plantDepartments || {}).forEach(([pid, depts]) => {
    if (inScope(pid)) docs[`plants/${pid}`] = { plantId: pid, f: { departments: enc(depts) } };
  });

  (state.processes || []).forEach((proc, idx) => {
    const pid = proc.plantId || 'sunchang';
    if (!inScope(pid)) return;
    if (!proc._ts) proc._ts = now + idx;
    const d = { plantId: pid, f: {}, s: {} };
    Object.entries(proc).forEach(([k, v]) => {
      if (k !== 'sifList' && k !== 'tbmHistory' && k !== 'plantId' && v !== undefined) d.f[k] = enc(v);
    });
    const order = [];
    (proc.sifList || []).forEach((sif) => {
      const key = uniqueKey(d.s, sif.sifId);
      order.push(key);
      d.s[key] = {};
      Object.entries(sif).forEach(([k, v]) => { if (v !== undefined) d.s[key][k] = enc(v); });
    });
    d.f._sifOrder = enc(order);
    docs[`processes/${safeId(proc.id)}`] = d;

    const hist = proc.tbmHistory || [];
    stampList(hist, now);
    hist.forEach((rec) => {
      if (!rec._id) rec._id = randomId();
      const path = `tbm/${safeId(proc.id)}_${weekOf(rec.date)}`;
      docs[path] = docs[path] || { plantId: pid, procId: proc.id, i: {} };
      docs[path].i[rec._id] = enc(rec);
    });
  });

  LOG_KINDS.forEach((kind) => {
    const list = state[kind] || [];
    stampList(list, now);
    list.forEach((it) => {
      const pid = it.plantId || 'sunchang';
      if (!inScope(pid)) return;
      if (!it.id) it.id = randomId();
      const path = `logs/${kind}_${pid}_${monthOf(it)}`;
      docs[path] = docs[path] || { plantId: pid, kind, i: {} };
      docs[path].i[it.id] = enc(it);
    });
  });
  return docs;
}

export function unflatten(docs) {
  const state = { plantDepartments: {}, processes: [], bestStops: [], coachingLogs: [], stopLogs: [] };
  const tbm = {};
  Object.entries(docs).forEach(([path, d]) => {
    const col = path.split('/')[0];
    if (col === 'plants') {
      state.plantDepartments[d.plantId] = dec((d.f || {}).departments) || [];
    } else if (col === 'processes') {
      const proc = { plantId: d.plantId };
      Object.entries(d.f || {}).forEach(([k, v]) => { if (k !== '_sifOrder') proc[k] = dec(v); });
      const order = dec((d.f || {})._sifOrder) || [];
      const sifs = d.s || {};
      const keys = order.filter((k) => k in sifs);
      const seen = new Set(keys);
      Object.keys(sifs).sort().forEach((k) => { if (!seen.has(k)) keys.push(k); });
      proc.sifList = keys.map((k) => {
        const sif = {};
        Object.entries(sifs[k]).forEach(([f, v]) => { sif[f] = dec(v); });
        return sif;
      }).filter((sif) => sif.sifId); // 다른 PC에서 삭제된 뒤 남은 조각은 무시
      proc.tbmHistory = [];
      state.processes.push(proc);
    } else if (col === 'tbm') {
      (tbm[d.procId] = tbm[d.procId] || []).push(...Object.values(d.i || {}).map(dec).filter(Boolean));
    } else if (col === 'logs' && LOG_KINDS.includes(d.kind)) {
      state[d.kind].push(...Object.values(d.i || {}).map(dec).filter(Boolean));
    }
  });
  const newest = (a, b) => (b._ts || 0) - (a._ts || 0) || String(a.id || a._id).localeCompare(String(b.id || b._id));
  LOG_KINDS.forEach((k) => state[k].sort(newest));
  state.processes.sort((a, b) => (a._ts || 0) - (b._ts || 0) || String(a.id).localeCompare(String(b.id)));
  state.processes.forEach((p) => { p.tbmHistory = (tbm[p.id] || []).sort(newest); });
  return state;
}

const isObj = (v) => v !== null && typeof v === 'object';

function diffFields(a, b, path, out) {
  Object.keys(b).forEach((k) => {
    if (isObj(b[k]) && isObj(a[k])) diffFields(a[k], b[k], [...path, k], out);
    else if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push({ path: [...path, k], value: b[k] });
  });
  Object.keys(a).forEach((k) => { if (!(k in b)) out.push({ path: [...path, k], remove: true }); });
  return out;
}

// before -> after 로 가는 최소 변경 목록
export function diffDocs(before, after) {
  const ops = [];
  Object.keys(after).forEach((p) => {
    if (!before[p]) { ops.push({ type: 'set', doc: p, data: after[p] }); return; }
    const changes = diffFields(before[p], after[p], [], []);
    if (changes.length) ops.push({ type: 'update', doc: p, changes });
  });
  Object.keys(before).forEach((p) => { if (!after[p]) ops.push({ type: 'delete', doc: p }); });
  return ops;
}
