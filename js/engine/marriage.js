// 婚姻制度（仕様書 4-2）
// 候補を調べ → 仲介者を通じて打診 → 贈答・条件交渉 → 承諾 で成立する。
// 判定には相手の意思・年齢・既婚状況・家格・家同士の関係・政治的利益・後見人（父または当主）の意向を使う。
// 婚姻は一族全員の忠誠を保証しない：関係が変わるのは本人・後見人と、両家の人々のわずかな好意だけ。

import { compareMonth, formatDate, toIndex } from './calendar.js';
import { nextRandom, randomInt } from './rng.js';
import { ageAt, displayName, fullDisplayName } from './persons.js';
import {
  activeMarriagesOf,
  addMemory,
  getRelation,
  isCloseKin,
  isHostileStance,
  stanceOf,
  willingness,
} from './relations.js';

export const MIN_MARRIAGE_AGE = 13; // 数え年

/** 女性の後見人：存命の父、いなければ家の当主 */
export function guardianOf(w, personId) {
  const p = w.persons[personId];
  if (!p) return null;
  const f = p.fatherId && w.persons[p.fatherId];
  if (f && f.status === 'alive') return f.id;
  const head = w.houses[p.houseId]?.headId;
  if (head && head !== personId && w.persons[head]?.status === 'alive') return head;
  return null;
}

/** 義時側の家長（義時が当主でなければ当主の同意が要る） */
export function familyHeadFor(w, personId) {
  const head = w.houses[w.persons[personId]?.houseId]?.headId;
  return head && head !== personId && w.persons[head]?.status === 'alive' ? head : null;
}

export function formMarriage(w, husbandId, wifeId, date, opts = {}) {
  w.marriageSeq = (w.marriageSeq ?? 0) + 1;
  const m = {
    id: `marriage_${w.marriageSeq}`,
    husbandId,
    wifeId,
    start: date ? { year: date.year, month: date.month } : null,
    end: null,
    certainty: opts.certainty ?? 'D',
    historical: !!opts.historical,
    inGame: !!opts.inGame,
    note: opts.note ?? '',
  };
  w.marriages ??= [];
  w.marriages.push(m);
  return m;
}

export function endMarriage(w, m, date, reason) {
  m.end = { year: date.year, month: date.month, reason };
}

/** 結婚相手として打診できるかの絶対条件。問題があれば理由文字列を返す */
export function proposalBlocker(w, suitorId, brideId, date) {
  const s = w.persons[suitorId];
  const b = w.persons[brideId];
  if (!b || b.status !== 'alive') return '相手は存命ではありません。';
  if (b.sex !== 'female') return '婚姻の相手として選べません。';
  if (activeMarriagesOf(w, suitorId).length) return '既に正室がいます（側室は今後の実装予定）。';
  if (activeMarriagesOf(w, brideId).length) return '相手は既に婚姻しています。';
  const age = ageAt(b, date);
  if (age && age.value < MIN_MARRIAGE_AGE) return '相手はまだ幼少です。';
  if (age && age.value > 45) return '年齢の釣り合いが取れません。';
  if (isCloseKin(w, suitorId, brideId)) return '近親のため婚姻できません。';
  if (isHostileStance(stanceOf(w, suitorId), stanceOf(w, brideId))) return '敵対する陣営の家とは縁談を進められません。';
  if (s.status !== 'alive' || !s.adult) return '本人が婚姻できる状態ではありません。';
  return null;
}

/**
 * 縁談の評価。戻り値 { result: 'accepted'|'conditional'|'rejected'|'vetoed', score, reasons, requiredGift }
 * 乱数は判定のぶれ（±5）にのみ使う。
 */
export function evaluateProposal(w, { suitorId, brideId, intermediaryId, gift = 0 }, date) {
  const reasons = [];
  const blocker = proposalBlocker(w, suitorId, brideId, date);
  if (blocker) return { result: 'rejected', score: 0, reasons: [blocker], requiredGift: 0 };

  const suitor = w.persons[suitorId];
  const bride = w.persons[brideId];
  const guardianId = guardianOf(w, brideId);
  const sHouse = w.houses[suitor.houseId];
  const bHouse = w.houses[bride.houseId];

  // 1) 義時側の家長の同意
  const ownHead = familyHeadFor(w, suitorId);
  if (ownHead) {
    const hr = getRelation(w, ownHead, guardianId ?? brideId);
    const benefit = (bHouse?.prestige ?? 30) - 25;
    const headScore = 55 + benefit * 0.4 + getRelation(w, ownHead, suitorId).trust * 0.2 - hr.grudge * 0.8 - hr.wariness * 0.2;
    if (headScore < 45) {
      return {
        result: 'vetoed',
        score: Math.round(headScore),
        reasons: [`${displayName(w.persons[ownHead])}（家長）がこの縁談に同意しませんでした。`],
        requiredGift: 0,
        guardianId,
      };
    }
    reasons.push(`家長${displayName(w.persons[ownHead])}は同意`);
  }

  // 2) 後見人の判断
  const judge = guardianId ?? brideId;
  let score = willingness(w, judge, suitorId) * 0.55;
  reasons.push(`後見人の義時への意向 ${willingness(w, judge, suitorId)}`);

  const pDiff = (sHouse?.prestige ?? 30) - (bHouse?.prestige ?? 30);
  score += Math.max(-25, Math.min(10, pDiff * 0.5));
  if (pDiff < -15) reasons.push('相手の家格が高い');

  const sSt = sHouse?.stance;
  const bSt = bHouse?.stance;
  if (sSt && sSt === bSt && sSt !== 'neutral') {
    score += 10;
    reasons.push('同じ陣営で政治的利益がある');
  }
  // 義時本人の評判・能力（ゲーム仮説）
  score += ((suitor.stats.politics ?? 40) + (suitor.stats.culture ?? 40) + (suitor.stats.military ?? 40)) / 30;

  if (intermediaryId && w.persons[intermediaryId]?.status === 'alive') {
    const inter = w.persons[intermediaryId];
    const interWill = willingness(w, intermediaryId, suitorId);
    const interTrust = getRelation(w, judge, intermediaryId).trust;
    const add = (inter.stats.negotiation ?? 40) * 0.12 + interTrust * 0.15;
    if (interWill < 35) {
      score -= 5;
      reasons.push(`仲介者${displayName(inter)}は乗り気でない`);
    } else {
      score += add;
      reasons.push(`仲介者${displayName(inter)}の口添え`);
    }
  }
  score += gift * 0.6;

  // 本人の意思（面識があれば好意を反映）
  const own = getRelation(w, brideId, suitorId);
  if (own.stored) score += (own.affection - 40) * 0.2;

  // 過去に断った回数が多いと嫌気が差す
  const refusals = (w.persons[judge]?.memory ?? []).filter((m) => m.aboutId === suitorId && m.kind === 'refused').length;
  score -= refusals * 6;

  score += (nextRandom(w.random) - 0.5) * 10;
  score = Math.round(score);

  if (score >= 60) return { result: 'accepted', score, reasons, requiredGift: 0, guardianId };
  if (score >= 45) {
    const requiredGift = Math.ceil(((60 - score) / 0.6) / 5) * 5;
    return { result: 'conditional', score, reasons, requiredGift, guardianId };
  }
  return { result: 'rejected', score, reasons, requiredGift: 0, guardianId };
}

/** 縁談成立時の関係変化（本人・後見人のみ大きく、両家の他の者は小さな好意のみ） */
export function applyMarriageEffects(w, husbandId, wifeId, guardianId, date) {
  const text = `${fullDisplayName(w.persons[wifeId])}と${fullDisplayName(w.persons[husbandId])}の婚姻`;
  addMemory(w, wifeId, husbandId, 'marriage', text, date, { affection: 15, trust: 10 });
  addMemory(w, husbandId, wifeId, 'marriage', text, date, { affection: 15, trust: 10 });
  if (guardianId) {
    addMemory(w, guardianId, husbandId, 'marriage', `${text}（後見人として承諾）`, date, { affection: 8, trust: 8 });
    addMemory(w, husbandId, guardianId, 'marriage', text, date, { affection: 5, trust: 5 });
  }
  const hW = w.persons[wifeId].houseId;
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || p.id === wifeId || p.id === guardianId || p.id === husbandId) continue;
    if (p.houseId === hW) {
      // 忠誠は変えない（受入テスト⑦）。好意がわずかに上がるだけ
      addMemory(w, p.id, husbandId, 'marriage', `${text}（一族の婚姻）`, date, { affection: 3 });
    }
  }
}

// ---------- 子の出生 ----------

/** 条件付き出生（史実の子は、その婚姻が成立している場合にのみ生まれる） */
export function birthConditionMet(w, person) {
  const c = person.birthCondition;
  if (!c) return true;
  if (c.marriageOf) {
    const [a, b] = c.marriageOf;
    return (w.marriages ?? []).some(
      (m) => !m.end && ((m.husbandId === a && m.wifeId === b) || (m.husbandId === b && m.wifeId === a))
    );
  }
  return true;
}

const MALE_CHILD = ['太郎丸', '次郎丸', '三郎丸', '千寿丸', '松若丸', '亀若丸', '鶴丸', '虎王丸'];
const FEMALE_CHILD = ['姫', '若姫', '乙姫', '万寿姫', '松姫', '鶴姫'];
const ADULT_SECOND = ['員', '経', '親', '有', '忠', '行', '茂', '氏', '景', '光'];

/** ゲーム内で成立した婚姻から子が生まれる（架空人物として生成） */
export function processFertility(w, date, notify) {
  for (const m of w.marriages ?? []) {
    if (m.end || !m.inGame) continue;
    const h = w.persons[m.husbandId];
    const wf = w.persons[m.wifeId];
    if (h?.status !== 'alive' || wf?.status !== 'alive') continue;
    const age = ageAt(wf, date)?.value ?? 25;
    if (age < 15 || age > 40) continue;
    if (m.lastBirth && toIndex(date) - toIndex(m.lastBirth) < 12) continue;
    if (nextRandom(w.random) >= 0.025) continue;
    const child = createFictionalChild(w, h, wf, date);
    m.lastBirth = { year: date.year, month: date.month };
    notify(child, `${formatDate(date)}、${displayName(h)}と${displayName(wf)}の子・${child.childName}が誕生しました（架空人物）。`);
  }
}

export function createFictionalChild(w, father, mother, date) {
  w.fictionalSeq = (w.fictionalSeq ?? 0) + 1;
  const female = nextRandom(w.random) < 0.5;
  const list = female ? FEMALE_CHILD : MALE_CHILD;
  const childName = list[randomInt(w.random, 0, list.length - 1)];
  const id = `person_fic_child_${w.fictionalSeq}`;
  const house = w.houses[father.houseId];
  const p = {
    id,
    name: `${house?.surname ?? ''}${childName}`,
    childName,
    reading: '',
    commonName: '',
    aliases: [],
    sex: female ? 'female' : 'male',
    rank: father.rank,
    houseId: father.houseId,
    origin: '',
    residence: father.location,
    location: father.location,
    birth: { kind: 'fictional', year: date.year, month: date.month, certainty: 'D' },
    historicalDeath: null,
    fatherId: father.id,
    motherId: mother.id,
    fictional: true,
    pendingAdultName: female ? null : `${house?.surname ?? ''}${(father.name ?? '').slice(-1)}${ADULT_SECOND[randomInt(w.random, 0, ADULT_SECOND.length - 1)]}`,
    stats: { politics: 5, military: 5, administration: 5, negotiation: 5, intellect: 10, intelligence: 5, leadership: 5, culture: 5, health: 65 },
    statsSource: 'ゲーム仮説（架空人物）',
    personality: Object.fromEntries(
      ['ambition', 'loyalty', 'caution', 'suspicion', 'honor', 'cooperation', 'temper', 'mercy', 'riskTolerance'].map((k) => [k, randomInt(w.random, 25, 75)])
    ),
    goals: { long: [], short: [] },
    behaviorNote: '',
    sources: [],
    status: 'alive',
    death: null,
    adult: false,
    historyDiverged: false,
    exp: {},
    memory: [],
  };
  w.persons[id] = p;
  return p;
}

// ---------- 縁談候補 ----------

/** 縁談候補の調査：既存の女性人物に加え、坂東の家の娘（架空）を数人見つける */
export function findCandidates(w, suitorId, date) {
  const found = [];
  const known = new Set((w.player.marriageCandidates ?? []).map((c) => c.personId));
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || p.sex !== 'female' || known.has(p.id)) continue;
    if (proposalBlocker(w, suitorId, p.id, date)) continue;
    found.push(p.id);
  }
  const BANDO = new Set(['伊豆国', '相模国', '武蔵国', '下総国', '上総国', '安房国']);
  const houses = Object.values(w.houses).filter((h) => {
    const head = w.persons[h.headId];
    const region = w.regions[h.baseRegionId];
    return (
      head?.status === 'alive' &&
      region &&
      BANDO.has(region.province) &&
      h.id !== w.persons[suitorId].houseId &&
      !isHostileStance(h.stance, stanceOf(w, suitorId)) &&
      !(w.generatedDaughterHouses ?? []).includes(h.id)
    );
  });
  // 乱数で並べ替えて最大2家
  for (let i = houses.length - 1; i > 0; i--) {
    const j = randomInt(w.random, 0, i);
    [houses[i], houses[j]] = [houses[j], houses[i]];
  }
  for (const h of houses.slice(0, 2)) {
    const head = w.persons[h.headId];
    const headAge = ageAt(head, date)?.value ?? 40;
    if (headAge < 32) continue;
    const age = randomInt(w.random, 14, 19);
    w.fictionalSeq = (w.fictionalSeq ?? 0) + 1;
    const id = `person_fic_daughter_${w.fictionalSeq}`;
    w.persons[id] = {
      id,
      name: `${displayName(head)}の娘`,
      reading: '',
      commonName: '',
      aliases: [],
      sex: 'female',
      rank: '武家女性',
      houseId: h.id,
      origin: '',
      residence: h.baseRegionId,
      location: h.baseRegionId,
      birth: { kind: 'fictional', year: date.year - age + 1, month: randomInt(w.random, 1, 12), certainty: 'D' },
      historicalDeath: null,
      fatherId: head.id,
      motherId: null,
      fictional: true,
      familyNote: '縁談候補として生成された架空人物。',
      stats: { politics: randomInt(w.random, 25, 55), military: 10, administration: randomInt(w.random, 25, 55), negotiation: randomInt(w.random, 30, 60), intellect: randomInt(w.random, 30, 60), intelligence: 20, leadership: 15, culture: randomInt(w.random, 30, 65), health: randomInt(w.random, 55, 85) },
      statsSource: 'ゲーム仮説（架空人物）',
      personality: Object.fromEntries(
        ['ambition', 'loyalty', 'caution', 'suspicion', 'honor', 'cooperation', 'temper', 'mercy', 'riskTolerance'].map((k) => [k, randomInt(w.random, 25, 75)])
      ),
      goals: { long: [], short: [] },
      behaviorNote: '',
      sources: [],
      status: 'alive',
      death: null,
      adult: true,
      historyDiverged: false,
      exp: {},
      memory: [],
    };
    w.generatedDaughterHouses = [...(w.generatedDaughterHouses ?? []), h.id];
    found.push(id);
  }
  w.player.marriageCandidates ??= [];
  for (const id of found) w.player.marriageCandidates.push({ personId: id, foundAt: { year: date.year, month: date.month } });
  return found;
}

/** 現在も打診可能な候補 */
export function currentCandidates(w, date) {
  return (w.player.marriageCandidates ?? []).filter((c) => !proposalBlocker(w, w.player.personId, c.personId, date));
}

export function isBeforeOrSame(a, b) {
  return compareMonth(a, b) <= 0;
}
