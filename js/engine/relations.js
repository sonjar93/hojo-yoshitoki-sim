// 人間関係（仕様書 4章）
// - 血縁は人物の父母（・養親）から導出する
// - 関係値は「Aから見たB」の方向付きで、好意・信頼・忠誠・恐怖・警戒・恩義・怨恨を別々に0～100で持つ
// - 明示的に変化した関係だけを保存し、それ以外は血縁・家・陣営から導く「基準値」を使う
//   （1180年時点で将来の盟友関係などを先取りして固定しない：仕様書 6-1）
// - 人物の記憶（恩・屈辱・裏切り・婚姻・約束など）は関係値の変化とともに記録する

import { toIndex } from './calendar.js';

export const REL_KEYS = ['affection', 'trust', 'loyalty', 'fear', 'wariness', 'obligation', 'grudge'];
export const REL_LABELS = {
  affection: '好意',
  trust: '信頼',
  loyalty: '忠誠',
  fear: '恐怖',
  wariness: '警戒',
  obligation: '恩義',
  grudge: '怨恨',
};

export const MEMORY_LABELS = {
  met: '面会',
  gift: '贈答',
  favor: '恩',
  humiliation: '屈辱',
  betrayal: '裏切り',
  marriage: '婚姻',
  merit: '戦功',
  promise: '約束',
  promise_kept: '約束を守った',
  promise_broken: '約束を破った',
  secret: '秘密',
  refused: '拒絶',
  service: '奉公',
  unpaid: '扶持の未払い',
};

const MAX_MEMORY = 40;
const ROUTINE = new Set(['met', 'gift', 'service']); // 日常的な記憶は相手ごとに直近2件だけ残す

export const relKey = (from, to) => `${from}>${to}`;
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

// ---------- 血縁 ----------

export function parentIds(w, id) {
  const p = w.persons[id];
  if (!p) return [];
  return [p.fatherId, p.motherId, p.adoptiveFatherId, p.adoptiveMotherId].filter(Boolean);
}

/** 先祖 → 世代差 の対応表（実父母のみ。養親は depth 1 のみ） */
function ancestors(w, id, maxDepth = 3) {
  const out = new Map();
  let frontier = [id];
  for (let d = 1; d <= maxDepth; d++) {
    const next = [];
    for (const x of frontier) {
      const p = w.persons[x];
      if (!p) continue;
      const ps = d === 1 ? parentIds(w, x) : [p.fatherId, p.motherId].filter(Boolean);
      for (const a of ps) {
        if (!out.has(a)) {
          out.set(a, d);
          next.push(a);
        }
      }
    }
    frontier = next;
  }
  return out;
}

export function marriagesOf(w, id) {
  return (w.marriages ?? []).filter((m) => m.husbandId === id || m.wifeId === id);
}

export function activeMarriagesOf(w, id) {
  return marriagesOf(w, id).filter((m) => !m.end);
}

export function spouseIdOf(m, id) {
  return m.husbandId === id ? m.wifeId : m.husbandId;
}

export function activeSpouses(w, id) {
  return activeMarriagesOf(w, id).map((m) => spouseIdOf(m, id));
}

export function isMarriedPair(w, a, b, { activeOnly = true } = {}) {
  return (w.marriages ?? []).some(
    (m) => ((m.husbandId === a && m.wifeId === b) || (m.husbandId === b && m.wifeId === a)) && (!activeOnly || !m.end)
  );
}

/**
 * 血縁の種類（a から見た b）。
 * 戻り値: { kind, label, degree } または null
 *   kind: parent / child / grandparent / grandchild / sibling / uncle / nephew / cousin
 */
export function bloodRelation(w, a, b) {
  if (a === b) return null;
  const A = ancestors(w, a);
  const B = ancestors(w, b);
  const pb = w.persons[b];
  const male = pb?.sex !== 'female';
  if (A.has(b)) {
    const d = A.get(b);
    if (d === 1) return { kind: 'parent', label: male ? '父' : '母', degree: 1 };
    if (d === 2) return { kind: 'grandparent', label: male ? '祖父' : '祖母', degree: 2 };
    return { kind: 'ancestor', label: '先祖', degree: d };
  }
  if (B.has(a)) {
    const d = B.get(a);
    if (d === 1) return { kind: 'child', label: male ? '子（男）' : '子（女）', degree: 1 };
    if (d === 2) return { kind: 'grandchild', label: '孫', degree: 2 };
    return { kind: 'descendant', label: '子孫', degree: d };
  }
  let best = null;
  for (const [anc, da] of A) {
    if (!B.has(anc)) continue;
    const db = B.get(anc);
    if (!best || da + db < best.da + best.db) best = { da, db };
  }
  if (!best) return null;
  if (best.da === 1 && best.db === 1) {
    const pa = w.persons[a];
    const sameFather = pa.fatherId && pa.fatherId === pb.fatherId;
    const sameMother = pa.motherId && pa.motherId === pb.motherId;
    const half = !(sameFather && sameMother) && (pa.motherId || pb.motherId) && (pa.fatherId || pb.fatherId);
    const base = male ? '兄弟' : '姉妹';
    return { kind: 'sibling', label: half ? `異母${base}（または異父）` : base, degree: 2 };
  }
  if (best.da === 2 && best.db === 1) return { kind: 'uncle', label: male ? 'おじ' : 'おば', degree: 3 };
  if (best.da === 1 && best.db === 2) return { kind: 'nephew', label: male ? '甥' : '姪', degree: 3 };
  if (best.da === 2 && best.db === 2) return { kind: 'cousin', label: 'いとこ', degree: 4 };
  return { kind: 'kin', label: '遠縁', degree: best.da + best.db };
}

/** 血縁・婚姻・姻族を含む続柄（a から見た b）の表示文字列 */
export function kinshipLabel(w, a, b) {
  const blood = bloodRelation(w, a, b);
  if (blood) return blood.label;
  const ms = (w.marriages ?? []).filter(
    (m) => (m.husbandId === a && m.wifeId === b) || (m.husbandId === b && m.wifeId === a)
  );
  if (ms.length) return ms.some((m) => !m.end) ? '配偶者' : '元配偶者';
  const female = w.persons[b]?.sex === 'female';
  for (const s of activeSpouses(w, a)) {
    const r = bloodRelation(w, s, b);
    if (r?.kind === 'parent') return female ? '義母' : '義父';
    if (r?.kind === 'sibling') return female ? '義理の姉妹' : '義理の兄弟';
  }
  for (const s of activeSpouses(w, b)) {
    const r = bloodRelation(w, a, s);
    if (r?.kind === 'child') return female ? '嫁' : '婿';
    if (r?.kind === 'sibling') return female ? '義理の姉妹' : '義理の兄弟';
  }
  return null;
}

/** 婚姻を禁じる近親（おじ・おば・甥・姪まで。いとこ婚は当時一般的なので許可） */
export function isCloseKin(w, a, b) {
  const r = bloodRelation(w, a, b);
  return !!r && r.degree <= 3;
}

// ---------- 陣営 ----------

export function stanceOf(w, personId) {
  const p = w.persons[personId];
  return w.houses[p?.houseId]?.stance ?? 'neutral';
}

export function isHostileStance(s1, s2) {
  return (s1 === 'genji' && s2 === 'heike') || (s1 === 'heike' && s2 === 'genji');
}

// ---------- 関係値 ----------

/** 保存されていない関係に使う基準値 */
export function baselineRelation(w, from, to) {
  const r = { affection: 40, trust: 30, loyalty: 0, fear: 10, wariness: 20, obligation: 0, grudge: 0 };
  const pf = w.persons[from];
  const pt = w.persons[to];
  if (!pf || !pt) return r;

  if (pf.houseId && pf.houseId === pt.houseId) {
    r.affection = 50;
    r.trust = 40;
  }
  const blood = bloodRelation(w, from, to);
  if (blood) {
    if (blood.kind === 'parent' || blood.kind === 'child') {
      r.affection = 65;
      r.trust = 55;
    } else if (blood.kind === 'sibling') {
      r.affection = 55;
      r.trust = 45;
    } else if (blood.degree <= 3) {
      r.affection = Math.max(r.affection, 50);
      r.trust = Math.max(r.trust, 40);
    }
    if (blood.kind === 'parent' || blood.kind === 'grandparent') r.loyalty = 50; // 親・祖父母への孝
  }
  if (isMarriedPair(w, from, to)) {
    r.affection = 65;
    r.trust = 55;
  }
  // 主従
  for (const a of w.allegiances ?? []) {
    if (a.vassalId === from && lordOf(w, a) === to) r.loyalty = Math.max(r.loyalty, 50);
  }
  if (isHostileStance(stanceOf(w, from), stanceOf(w, to))) {
    r.affection = Math.min(r.affection, 20);
    r.trust = Math.min(r.trust, 10);
    r.wariness = 55;
  }
  // 相手の武威に応じた恐れ（ゲーム仮説）
  r.fear = clamp(10 + Math.max(0, (pt.stats?.leadership ?? 40) - 50) / 2);
  return r;
}

export function getRelation(w, from, to) {
  const stored = w.relationships?.[relKey(from, to)];
  if (stored) return { ...stored, stored: true };
  return { ...baselineRelation(w, from, to), stored: false };
}

export function modifyRelation(w, from, to, deltas, date) {
  w.relationships ??= {};
  const key = relKey(from, to);
  const cur = w.relationships[key] ?? baselineRelation(w, from, to);
  const next = {};
  for (const k of REL_KEYS) next[k] = clamp((cur[k] ?? 0) + (deltas[k] ?? 0));
  if (date) next.updated = { year: date.year, month: date.month };
  w.relationships[key] = next;
  return next;
}

export function setRelation(w, from, to, values, date) {
  w.relationships ??= {};
  const base = w.relationships[relKey(from, to)] ?? baselineRelation(w, from, to);
  const next = {};
  for (const k of REL_KEYS) next[k] = clamp(values[k] ?? base[k] ?? 0);
  if (date) next.updated = { year: date.year, month: date.month };
  w.relationships[relKey(from, to)] = next;
  return next;
}

/**
 * 記憶を記録し、記憶を持つ人物（holder）から相手（about）への関係値を変える。
 * deltas は関係値の変化量。
 */
export function addMemory(w, holderId, aboutId, kind, text, date, deltas = {}) {
  const holder = w.persons[holderId];
  if (!holder) return null;
  w.memorySeq = (w.memorySeq ?? 0) + 1;
  const m = {
    id: `mem_${w.memorySeq}`,
    date: { year: date.year, month: date.month },
    aboutId,
    kind,
    text,
    deltas,
  };
  holder.memory ??= [];
  if (ROUTINE.has(kind)) {
    const same = holder.memory.filter((x) => x.kind === kind && x.aboutId === aboutId);
    if (same.length >= 2) holder.memory.splice(holder.memory.indexOf(same[0]), 1);
  }
  holder.memory.push(m);
  if (holder.memory.length > MAX_MEMORY) {
    // 重い記憶（裏切り・屈辱・婚姻・恩）を優先して残す
    const keep = new Set(['betrayal', 'humiliation', 'marriage', 'favor', 'promise_broken']);
    const idx = holder.memory.findIndex((x) => !keep.has(x.kind));
    holder.memory.splice(idx >= 0 ? idx : 0, 1);
  }
  if (aboutId && Object.keys(deltas).length) modifyRelation(w, holderId, aboutId, deltas, date);
  return m;
}

export function memoriesAbout(w, holderId, aboutId) {
  return (w.persons[holderId]?.memory ?? []).filter((m) => m.aboutId === aboutId);
}

/** 直近 n か月以内に同種の記憶があるか（贈答・面会の効果逓減用） */
export function recentMemoryCount(w, holderId, aboutId, kind, date, months) {
  const now = toIndex(date);
  return memoriesAbout(w, holderId, aboutId).filter((m) => m.kind === kind && now - toIndex(m.date) < months).length;
}

/** 保存済みの関係値を基準値へゆっくり戻す（毎月呼ぶ。実際の変化は数か月ごと） */
export function driftRelationships(w, date) {
  const i = toIndex(date);
  const half = i % 6 === 0;
  const yearly = i % 12 === 0;
  if (!half) return;
  for (const [key, r] of Object.entries(w.relationships ?? {})) {
    const [from, to] = key.split('>');
    if (w.persons[from]?.status !== 'alive' || w.persons[to]?.status !== 'alive') continue;
    const base = baselineRelation(w, from, to);
    for (const k of ['affection', 'trust', 'wariness', 'fear']) {
      if (r[k] > base[k]) r[k] -= 1;
      else if (r[k] < base[k]) r[k] += 1;
    }
    if (r.obligation > 0) r.obligation -= 1;
    if (yearly && r.grudge > 0) r.grudge -= 1;
  }
}

/**
 * NPC が義時（など）の申し出にどれだけ前向きか（0～100）。
 * 関係値・性格・記憶をまとめた評価。婚姻・面会の判定で使う。
 */
export function willingness(w, npcId, otherId) {
  const r = getRelation(w, npcId, otherId);
  const p = w.persons[npcId];
  const coop = p?.personality?.cooperation ?? 50;
  const susp = p?.personality?.suspicion ?? 50;
  let v =
    r.affection * 0.45 +
    r.trust * 0.3 +
    r.obligation * 0.35 -
    r.wariness * 0.25 -
    r.grudge * 0.6 +
    (coop - 50) * 0.2 -
    (susp - 50) * 0.1 +
    10;
  for (const m of memoriesAbout(w, npcId, otherId)) {
    if (m.kind === 'betrayal' || m.kind === 'promise_broken') v -= 10;
  }
  return clamp(v);
}

// ---------- 主従 ----------

/** 主従関係の現在の主君（家臣団の場合は家の当主） */
export function lordOf(w, allegiance) {
  if (allegiance.kind === 'house') return w.houses[allegiance.houseId]?.headId ?? null;
  return allegiance.lordId;
}

export function vassalsOf(w, lordId, kind) {
  return (w.allegiances ?? []).filter((a) => (!kind || a.kind === kind) && lordOf(w, a) === lordId && !a.end);
}

export function lordsOf(w, vassalId) {
  return (w.allegiances ?? []).filter((a) => a.vassalId === vassalId && !a.end);
}
