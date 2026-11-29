// 情報収集・諜報（仕様書 10章）
// プレイヤーが知ることのできる情報は、本人の経験・家臣の報告・密偵・噂・使者・商人・僧侶などを通じて得たものに限る。
// 情報レコード：内容・対象・取得日時・情報源・情報源の信頼度・正確性（実際の真偽とは別）・鮮度・裏付け・矛盾・虚偽の可能性。
// 「実際の真偽（isFalse / accuracy）」はプレイヤーには見せず、画面には「確度（高・中・低）」と「最終確認から○か月」を出す。
// 古い情報は削除せず、時間とともに判断材料としての価値を下げる。

import { toIndex, formatDate } from './calendar.js';
import { nextRandom, randomInt } from './rng.js';
import { displayName } from './persons.js';
import {
  REL_KEYS,
  addMemory,
  bloodRelation,
  getRelation,
  modifyRelation,
  stanceOf,
  vassalsOf,
  lordOf,
} from './relations.js';
import { activeAlliances, factionsOf, factionName } from './factions.js';
import { PERSONALITY_LABELS, ABILITY_LABELS } from './constants.js';

export const FIELD_LABELS = {
  disposition: '義時への感情',
  personality: '性格',
  stats: '能力',
  goals: '目標・思惑',
  factions: '派閥とのつながり',
  alliances: '同盟・密約',
  plot: '義時への害意',
  location: '所在',
};

export const SOURCE_LABELS = {
  self: '本人の見聞',
  family: '一族としての付き合い',
  retainer: '家臣の報告',
  spy: '密偵',
  rumor: '噂・風聞',
  merchant: '商人・僧侶・旅人',
  detect: '密談の探知',
  court: '朝廷情報網',
  informant: '人からの告げ口',
};

export const ROLE_LABELS = { report: '報告（周辺の動静）', spy: '密偵', envoy: '使者', guard: '護衛', steward: '家政' };

const MAX_PER_KEY = 3;

// ---------- 真の値と観測 ----------

function trueValue(w, subjectId, field) {
  const p = w.persons[subjectId];
  const pid = w.player.personId;
  switch (field) {
    case 'disposition': {
      const r = getRelation(w, subjectId, pid);
      return { affection: r.affection, trust: r.trust, wariness: r.wariness, grudge: r.grudge, loyalty: r.loyalty };
    }
    case 'personality':
      return { ...(p.personality ?? {}) };
    case 'stats':
      return { ...(p.stats ?? {}) };
    case 'goals':
      return (w.npcState?.[subjectId]?.goals ?? []).map((g) => g.label);
    case 'factions':
      return factionsOf(w, subjectId).map((f) => f.id);
    case 'alliances':
      return activeAlliances(w)
        .filter((a) => a.aId === subjectId || a.bId === subjectId)
        .map((a) => ({ with: a.aId === subjectId ? a.bId : a.aId, secret: !!a.secret }));
    case 'plot': {
      const pl = w.npcState?.[subjectId]?.plot;
      return !!(pl && pl.targetId === pid && pl.progress > 0);
    }
    case 'location':
      return p.location;
    default:
      return null;
  }
}

/** 正確性 accuracy（0～100）に応じてぶれた観測値をつくる */
function observe(w, subjectId, field, accuracy) {
  const v = trueValue(w, subjectId, field);
  const noise = Math.max(0, (100 - accuracy) / 3);
  const jitter = () => Math.round((nextRandom(w.random) * 2 - 1) * noise);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = Math.max(0, Math.min(100, x + jitter()));
    return out;
  }
  if (typeof v === 'boolean') return nextRandom(w.random) < (100 - accuracy) / 250 ? !v : v;
  if (Array.isArray(v)) {
    // 正確性が低いと、一部を取りこぼす
    return v.filter(() => nextRandom(w.random) > (100 - accuracy) / 200);
  }
  return v;
}

// ---------- 情報レコード ----------

export function addInfo(w, { subjectId, field, value, source, reliability, accuracy, isFalse = false }, date) {
  w.info ??= [];
  w.infoSeq = (w.infoSeq ?? 0) + 1;
  const rec = {
    id: `info_${w.infoSeq}`,
    subjectId,
    field,
    value,
    acquired: { year: date.year, month: date.month },
    source: { type: source.type, id: source.id ?? null },
    reliability: Math.round(reliability),
    accuracy: Math.round(accuracy), // プレイヤーには見せない
    isFalse, // プレイヤーには見せない
    corroborations: 0,
    contradictedBy: [],
    exposed: false,
  };
  // 裏付け・矛盾：同じ対象・項目の直近の記録と比べる
  for (const old of w.info.filter((x) => x.subjectId === subjectId && x.field === field && x.source.type !== source.type).slice(-2)) {
    if (agrees(old.value, value)) {
      old.corroborations += 1;
      rec.corroborations += 1;
    } else {
      old.contradictedBy.push(rec.id);
      rec.contradictedBy.push(old.id);
    }
  }
  w.info.push(rec);
  // 同じ対象・項目は直近の数件だけ残す
  const same = w.info.filter((x) => x.subjectId === subjectId && x.field === field);
  if (same.length > MAX_PER_KEY) w.info.splice(w.info.indexOf(same[0]), 1);
  return rec;
}

function agrees(a, b) {
  if (typeof a === 'boolean' || typeof a === 'string') return a === b;
  if (Array.isArray(a)) return JSON.stringify([...a].map(String).sort()) === JSON.stringify([...b].map(String).sort());
  if (a && typeof a === 'object') return Object.keys(a).every((k) => Math.abs((a[k] ?? 0) - (b?.[k] ?? 0)) <= 20);
  return true;
}

/** 観測して記録する（情報源の信頼度と正確性を指定） */
export function learn(w, subjectId, fields, source, reliability, accuracy, date, opts = {}) {
  const out = [];
  for (const field of fields) {
    if (!w.persons[subjectId]) continue;
    out.push(addInfo(w, { subjectId, field, value: observe(w, subjectId, field, accuracy), source, reliability, accuracy, isFalse: false, ...opts }, date));
  }
  return out;
}

export function freshnessMonths(rec, date) {
  return toIndex(date) - toIndex(rec.acquired);
}

/** 画面に出す確度（0～100）：情報源の信頼度 × 鮮度 × 裏付け ÷ 矛盾 */
export function confidence(rec, date) {
  const age = freshnessMonths(rec, date);
  const fresh = Math.max(0.2, 1 - age / 24);
  let c = rec.reliability * fresh * (1 + 0.12 * Math.min(3, rec.corroborations));
  if (rec.contradictedBy.length) c *= 0.6;
  if (rec.exposed) c = 0;
  return Math.max(0, Math.min(100, Math.round(c)));
}

export function confidenceLabel(c) {
  if (c >= 55) return '高';
  if (c >= 30) return '中';
  if (c > 0) return '低';
  return 'なし';
}

/** 義時が知っている、ある人物・項目の最新の記録（開発用表示が有効なら真の値） */
export function known(w, subjectId, field, date = w.calendar) {
  if (w.devReveal) {
    return { value: trueValue(w, subjectId, field), confidence: 100, label: '開発用', months: 0, rec: null };
  }
  const recs = (w.info ?? []).filter((x) => x.subjectId === subjectId && x.field === field && !x.exposed);
  if (!recs.length) return null;
  const best = recs.map((r) => ({ r, c: confidence(r, date) })).sort((a, b) => b.c - a.c || toIndex(b.r.acquired) - toIndex(a.r.acquired))[0];
  return { value: best.r.value, confidence: best.c, label: confidenceLabel(best.c), months: freshnessMonths(best.r, date), rec: best.r };
}

/** 人物についての情報の確度（実行判定の⑤で使う）。所在の新しさを重視 */
export function infoLevelAbout(w, subjectId, date = w.calendar) {
  if (w.devReveal) return { level: '高', score: 100 };
  const recs = (w.info ?? []).filter((x) => x.subjectId === subjectId && !x.exposed);
  if (!recs.length) return { level: 'なし', score: 0 };
  const best = Math.max(...recs.map((r) => confidence(r, date) * (r.field === 'location' || r.field === 'disposition' ? 1 : 0.8)));
  return { level: confidenceLabel(best), score: Math.round(best) };
}

// ---------- 初期の知識 ----------

/** 一族・同じ家の人々のことは、日頃の付き合いでよく知っている */
export function seedKnowledge(w, date) {
  const pid = w.player.personId;
  const me = w.persons[pid];
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || p.id === pid) continue;
    const close = p.houseId === me.houseId || bloodRelation(w, pid, p.id);
    if (close) learn(w, p.id, ['personality', 'stats', 'disposition', 'location'], { type: 'family' }, 70, 80, date);
    else if (p.location === me.location || w.regions?.[p.location]?.province === w.regions?.[me.location]?.province) {
      learn(w, p.id, ['location'], { type: 'self' }, 60, 90, date);
    }
  }
}

// ---------- 毎月の情報処理（月次処理の手順4） ----------

export function retainersWithRole(w, role) {
  const pid = w.player.personId;
  return vassalsOf(w, pid, 'personal')
    .map((a) => ({ a, v: w.persons[a.vassalId] }))
    .filter((x) => x.v?.status === 'alive' && (x.a.role ?? 'report') === role);
}

export function runInformation(w, date, notify) {
  const pid = w.player.personId;
  const me = w.persons[pid];
  if (!me || me.status !== 'alive') return;

  // 家臣の報告：周辺（同じ国）の人物の動静
  for (const { v, a } of retainersWithRole(w, 'report')) {
    const prov = w.regions?.[v.location]?.province;
    const near = Object.values(w.persons).filter(
      (p) => p.status === 'alive' && p.adult && p.id !== pid && !p.fictional && w.regions?.[p.location]?.province === prov
    );
    if (!near.length) continue;
    const t = near[randomInt(w.random, 0, near.length - 1)];
    const loy = getRelation(w, v.id, pid).loyalty;
    const acc = 35 + (v.stats.intelligence ?? 40) / 2;
    // 忠誠の低い家臣は、いい加減な（または偽りの）報告をする
    if (loy < 35 && nextRandom(w.random) < 0.4) {
      addInfo(w, { subjectId: t.id, field: 'disposition', value: { affection: randomInt(w.random, 0, 100), trust: randomInt(w.random, 0, 100), wariness: randomInt(w.random, 0, 100), grudge: randomInt(w.random, 0, 60), loyalty: 0 }, source: { type: 'retainer', id: v.id }, reliability: 45, accuracy: 0, isFalse: true }, date);
    } else {
      learn(w, t.id, ['disposition', 'location'], { type: 'retainer', id: v.id }, 45, acc, date);
    }
    void a;
  }

  // 朝廷情報網：京に親しい者がいれば、京の人々の動静が届く（本格的な朝廷は Phase 8）
  const contact = Object.values(w.persons).find(
    (p) => p.status === 'alive' && p.id !== pid && w.regions?.[p.location]?.province === '山城国' && getRelation(w, p.id, pid).trust >= 55
  );
  if (contact && toIndex(date) % 3 === 0) {
    const kyoto = Object.values(w.persons).filter((p) => p.status === 'alive' && p.adult && p.id !== contact.id && w.regions?.[p.location]?.province === '山城国');
    if (kyoto.length) {
      const t = kyoto[randomInt(w.random, 0, kyoto.length - 1)];
      learn(w, t.id, ['goals', 'location'], { type: 'court', id: contact.id }, 50, 55, date);
    }
  }

  // 偽りの情報が露見する（ほかの情報と矛盾したまま時がたつ）
  for (const rec of w.info ?? []) {
    if (!rec.isFalse || rec.exposed) continue;
    const age = freshnessMonths(rec, date);
    const chance = rec.contradictedBy.length ? 0.25 : age >= 6 ? 0.06 : 0;
    if (chance && nextRandom(w.random) < chance) {
      rec.exposed = true;
      const src = rec.source.id ? w.persons[rec.source.id] : null;
      const subj = w.persons[rec.subjectId];
      let text = `${subj ? displayName(subj) : ''}についての${FIELD_LABELS[rec.field]}の情報（${formatDate(rec.acquired)}、${SOURCE_LABELS[rec.source.type]}${src ? `：${displayName(src)}` : ''}）は偽りだったことがわかりました。`;
      if (src && src.status === 'alive') addMemory(w, pid, src.id, 'betrayal', `${displayName(src)}に偽りを吹き込まれた`, date, { trust: -20, grudge: 15 });
      // 偽りの情報にもとづいて処分していたら、その不当さが知れ渡る
      const wrongful = (w.purges ?? []).filter((x) => x.by === pid && x.targetId === rec.subjectId && toIndex(x.date) >= toIndex(rec.acquired));
      if (wrongful.length && rec.field === 'plot') {
        text += ' 偽りの嫌疑にもとづく処分だったと噂され、義時の評判が傷つきました。';
        for (const p of Object.values(w.persons)) {
          if (p.status === 'alive' && p.adult && p.id !== pid && !p.fictional) modifyRelation(w, p.id, pid, { trust: -4, wariness: 3 }, date);
        }
      }
      notify(text, [rec.subjectId, rec.source.id].filter(Boolean));
    }
  }
}

// ---------- 能動的な情報収集・情報操作（プレイヤーの行動） ----------

/** 面会で直接見聞きしたこと */
export function learnFromMeeting(w, targetId, date) {
  learn(w, targetId, ['disposition', 'location'], { type: 'self' }, 65, 75, date);
  learn(w, targetId, ['personality', 'goals'], { type: 'self' }, 50, 55, date);
}

export function pickRetainer(w, role) {
  const pid = w.player.personId;
  const list = vassalsOf(w, pid, 'personal')
    .map((a) => ({ a, v: w.persons[a.vassalId] }))
    .filter((x) => x.v?.status === 'alive');
  const withRole = list.filter((x) => (x.a.role ?? 'report') === role);
  const pool = withRole.length ? withRole : list;
  return pool.sort((a, b) => (b.v.stats.intelligence ?? 0) - (a.v.stats.intelligence ?? 0))[0] ?? null;
}

/** 密偵を放つ。成功すれば秘密の同盟・派閥・害意まで分かる。見つかれば相手の警戒を招く */
export function runSpyMission(w, targetId, date) {
  const pid = w.player.personId;
  const t = w.persons[targetId];
  const r = pickRetainer(w, 'spy');
  if (!r) return [{ text: '密偵を任せられる被官がいない。', ids: [] }];
  const v = r.v;
  const intel = v.stats.intelligence ?? 40;
  const susp = t.personality?.suspicion ?? 50;
  const loy = getRelation(w, v.id, pid).loyalty;
  const out = [];
  // 忠誠の低い密偵は寝返り、偽りを報告する
  if (loy < 35 && nextRandom(w.random) < 0.5) {
    addInfo(w, { subjectId: targetId, field: 'plot', value: false, source: { type: 'spy', id: v.id }, reliability: 70, accuracy: 0, isFalse: trueValue(w, targetId, 'plot') === true }, date);
    addInfo(w, { subjectId: targetId, field: 'disposition', value: { affection: 70, trust: 60, wariness: 10, grudge: 0, loyalty: 0 }, source: { type: 'spy', id: v.id }, reliability: 70, accuracy: 0, isFalse: true }, date);
    addMemory(w, targetId, pid, 'secret', `${displayName(w.persons[pid])}が密偵を放ってきた`, date, { wariness: 15 });
    return [{ text: `${displayName(v)}は${displayName(t)}の身辺を探り、「怪しいところはない」と報告した。`, ids: [targetId, v.id] }];
  }
  const success = nextRandom(w.random) < Math.max(0.2, Math.min(0.9, 0.55 + intel / 200 - susp / 300));
  const discovered = nextRandom(w.random) < Math.max(0.05, 0.3 - intel / 400 + susp / 400);
  if (success) {
    const acc = Math.min(95, 70 + intel / 4);
    learn(w, targetId, ['disposition', 'goals', 'factions', 'alliances', 'plot', 'location', 'personality'], { type: 'spy', id: v.id }, 75, acc, date);
    const plot = known(w, targetId, 'plot');
    out.push({ text: `${displayName(v)}は${displayName(t)}の身辺を探り、報告をもたらした${plot?.value ? '。義時への害意を示す動きがあるという' : ''}。「情報」で確かめられます。`, ids: [targetId, v.id] });
  } else {
    out.push({ text: `${displayName(v)}は${displayName(t)}の身辺を探ったが、確かなことはつかめなかった。`, ids: [targetId, v.id] });
  }
  if (discovered) {
    addMemory(w, targetId, pid, 'secret', `${displayName(w.persons[pid])}が密偵を放ってきた`, date, { wariness: 15, grudge: 5, trust: -5 });
    out.push({ text: `密偵の動きは${displayName(t)}に気づかれた。警戒されるだろう。`, ids: [targetId] });
  }
  return out;
}

/** 商人・僧侶・旅人から噂を集める：遠方のことも分かるが、誤りや偽りを含みやすい */
export function gatherRumors(w, date) {
  const pid = w.player.personId;
  const cands = Object.values(w.persons).filter((p) => p.status === 'alive' && p.adult && p.id !== pid && !p.fictional);
  const out = [];
  for (let i = 0; i < 3 && cands.length; i++) {
    const t = cands.splice(randomInt(w.random, 0, cands.length - 1), 1)[0];
    const field = ['goals', 'location', 'disposition'][randomInt(w.random, 0, 2)];
    if (nextRandom(w.random) < 0.25) {
      const fake = field === 'location' ? Object.keys(w.regions)[randomInt(w.random, 0, Object.keys(w.regions).length - 1)] : field === 'goals' ? ['勢力の拡大', '家の存続', '報復'].slice(0, randomInt(w.random, 1, 3)) : { affection: randomInt(w.random, 0, 100), trust: randomInt(w.random, 0, 100), wariness: randomInt(w.random, 0, 100), grudge: randomInt(w.random, 0, 70), loyalty: 0 };
      addInfo(w, { subjectId: t.id, field, value: fake, source: { type: 'merchant' }, reliability: 30, accuracy: 0, isFalse: true }, date);
    } else {
      learn(w, t.id, [field], { type: 'merchant' }, 30, 40, date);
    }
    out.push(t.id);
  }
  return [{ text: `商人や僧侶、旅人から噂を集めた（${out.map((id) => displayName(w.persons[id])).join('・')}について）。真偽の確かでないものも混じる。`, ids: out }];
}

/** 密談の探知：ひそかな同盟（密約）と、二つの派閥に通じる者を探る */
export function detectMeetings(w, date) {
  const pid = w.player.personId;
  const r = pickRetainer(w, 'spy') ?? pickRetainer(w, 'report');
  if (!r) return [{ text: '密談を探らせる被官がいない。', ids: [] }];
  const intel = r.v.stats.intelligence ?? 40;
  const found = [];
  for (const a of activeAlliances(w).filter((x) => x.secret)) {
    if (nextRandom(w.random) < 0.35 + intel / 200) {
      for (const id of [a.aId, a.bId]) learn(w, id, ['alliances'], { type: 'detect', id: r.v.id }, 60, 75, date);
      found.push(`${displayName(w.persons[a.aId])}と${displayName(w.persons[a.bId])}の密約`);
    }
  }
  const dual = Object.values(w.persons).filter((p) => p.status === 'alive' && factionsOf(w, p.id).filter((f) => f.leaderId !== p.id).length >= 2);
  for (const p of dual) {
    if (nextRandom(w.random) < 0.3 + intel / 200) {
      learn(w, p.id, ['factions'], { type: 'detect', id: r.v.id }, 60, 75, date);
      found.push(`${displayName(p)}の二股（${factionsOf(w, p.id).map((f) => factionName(w, f)).join('・')}）`);
    }
  }
  // 誤報（ありもしない密談）
  if (nextRandom(w.random) < 0.15) {
    const ps = Object.values(w.persons).filter((p) => p.status === 'alive' && p.adult && !p.fictional && p.id !== pid);
    const x = ps[randomInt(w.random, 0, ps.length - 1)];
    const y = ps[randomInt(w.random, 0, ps.length - 1)];
    if (x && y && x !== y) {
      addInfo(w, { subjectId: x.id, field: 'alliances', value: [{ with: y.id, secret: true }], source: { type: 'detect', id: r.v.id }, reliability: 60, accuracy: 0, isFalse: true }, date);
      found.push(`${displayName(x)}と${displayName(y)}の密談（？）`);
    }
  }
  return [{ text: found.length ? `${displayName(r.v)}が密談の気配をつかんだ：${found.join('、')}。` : `${displayName(r.v)}は密談の気配を探ったが、何も見つからなかった。`, ids: [r.v.id] }];
}

/**
 * 偽情報を流す：相手について不穏な噂を広める。聞いた者の警戒が強まり、裁可者の心証にも残る。
 * 発覚すれば、義時の信用が傷つく。
 */
export function spreadFalseRumor(w, targetId, date, appointerId) {
  const pid = w.player.personId;
  const t = w.persons[targetId];
  const r = pickRetainer(w, 'spy') ?? pickRetainer(w, 'report');
  const intel = r?.v.stats.intelligence ?? 30;
  const listeners = Object.values(w.persons).filter(
    (p) => p.status === 'alive' && p.adult && !p.fictional && p.id !== pid && p.id !== targetId && stanceOf(w, p.id) === stanceOf(w, targetId)
  );
  let n = 0;
  for (const p of listeners) {
    if (nextRandom(w.random) < 0.5) {
      modifyRelation(w, p.id, targetId, { wariness: 4, affection: -3 }, date);
      n++;
    }
  }
  if (appointerId && appointerId !== targetId) addMemory(w, appointerId, targetId, 'secret', `${displayName(t)}に不穏な噂がある`, date, { wariness: 4 });
  const discovered = nextRandom(w.random) < Math.max(0.08, 0.3 - intel / 300);
  const out = [{ text: `${displayName(t)}について不穏な噂を流した（${n}人の耳に入った）。`, ids: [targetId] }];
  if (discovered) {
    addMemory(w, targetId, pid, 'humiliation', `${displayName(w.persons[pid])}が自分の悪い噂を流した`, date, { grudge: 25, affection: -15 });
    if (appointerId && appointerId !== pid) addMemory(w, appointerId, pid, 'betrayal', `${displayName(w.persons[pid])}が偽りの噂を流した`, date, { trust: -10 });
    for (const p of listeners) if (nextRandom(w.random) < 0.4) modifyRelation(w, p.id, pid, { trust: -3, wariness: 3 }, date);
    out.push({ text: '噂の出どころが義時であることが露見した。', ids: [targetId] });
  }
  return out;
}

/** NPC が義時に告げ口をする（真実のことも、偽りのこともある） */
export function informantReport(w, informantId, subjectId, date) {
  const truth = trueValue(w, subjectId, 'plot');
  const r = getRelation(w, informantId, subjectId);
  const lie = !truth && r.grudge >= 40;
  addInfo(w, {
    subjectId,
    field: 'plot',
    value: lie ? true : truth,
    source: { type: 'informant', id: informantId },
    reliability: Math.min(80, getRelation(w, w.player.personId, informantId).trust + 10),
    accuracy: lie ? 0 : 80,
    isFalse: lie,
  }, date);
  return lie || truth;
}

export function describeValue(w, field, value) {
  if (value == null) return '—';
  switch (field) {
    case 'disposition':
      return `好意${value.affection}・信頼${value.trust}・警戒${value.wariness}・怨恨${value.grudge}`;
    case 'personality':
      return Object.entries(value).map(([k, v]) => `${PERSONALITY_LABELS[k] ?? k}${v}`).join('・');
    case 'stats':
      return Object.entries(value).map(([k, v]) => `${ABILITY_LABELS[k] ?? k}${v}`).join('・');
    case 'goals':
      return value.join('・') || '—';
    case 'factions':
      return value.map((id) => {
        const f = (w.factions ?? []).find((x) => x.id === id);
        return f ? factionName(w, f) : id;
      }).join('・') || 'なし';
    case 'alliances':
      return value.map((a) => `${displayName(w.persons[a.with])}${a.secret ? '（密約）' : ''}`).join('・') || 'なし';
    case 'plot':
      return value ? 'あり' : '見当たらない';
    case 'location': {
      const r = w.regions?.[value];
      return r ? `${r.province} ${r.name}` : '—';
    }
    default:
      return String(value);
  }
}

export { REL_KEYS, lordOf };
