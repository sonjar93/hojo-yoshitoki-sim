// 派閥・政治同盟（仕様書 5-4）
// 派閥は固定の陣営ではない。中心人物・構成員・共通利益・敵対派閥・結束度・秘密の合意を持ち、
// 複数派閥への関与（二重協力）・離脱・内部対立・分裂・吸収が起こり得る。
// 1180年開始時点では派閥を登録しない。人間関係の積み重ねから自然に生まれる。

import { toIndex } from './calendar.js';
import { displayName } from './persons.js';
import { addMemory, getRelation, isHostileStance, stanceOf, willingness } from './relations.js';

export const MAX_FACTIONS_PER_CAMP = 4;
export const JOIN_THRESHOLD = 52;
export const LEAVE_THRESHOLD = 35;
export const COMFORT_SIZE = 5; // これを超えると結束が緩む
export const PROUD_AMBITION = 70; // これ以上の野心家は、よほどでなければ他人の派閥に入らない

/** 陣営の主（源氏方なら頼朝流源氏の当主、平家方なら平家の当主） */
export function campLeader(w, stance) {
  const map = { genji: 'house_minamoto_kawachi', heike: 'house_taira_main', court: 'house_imperial' };
  const h = w.houses[map[stance]];
  const id = h?.headId;
  return id && w.persons[id]?.status === 'alive' ? id : null;
}

export function isCampLeader(w, personId) {
  return ['genji', 'heike', 'court'].some((s) => campLeader(w, s) === personId);
}

export function activeFactions(w) {
  return (w.factions ?? []).filter((f) => !f.dissolved);
}

export function factionsOf(w, personId) {
  return activeFactions(w).filter((f) => f.leaderId === personId || f.memberIds.includes(personId));
}

export function factionLedBy(w, personId) {
  return activeFactions(w).find((f) => f.leaderId === personId) ?? null;
}

export function factionName(w, f) {
  return f.name ?? `${displayName(w.persons[f.leaderId])}派`;
}

/** 人物 p が派閥の中心人物 leader に加わりたい度合い（0～100） */
export function joinScore(w, pId, leaderId) {
  const r = getRelation(w, pId, leaderId);
  const p = w.persons[pId];
  let v = r.affection * 0.5 + r.trust * 0.35 + r.obligation * 0.35 + r.loyalty * 0.2 - r.grudge * 0.8 - r.wariness * 0.15;
  v += ((p.personality?.ambition ?? 50) - 50) * 0.1; // 野心家は派閥に加わり利益を得ようとする
  return Math.max(0, Math.min(100, Math.round(v)));
}

function eligibleMember(w, p) {
  return p.status === 'alive' && p.adult && !p.fictionalRetainer && !p.exiled && !p.confined && !isCampLeader(w, p.id) && p.id !== w.player.personId;
}

function cohesionOf(w, f) {
  const members = f.memberIds.filter((id) => w.persons[id]?.status === 'alive');
  if (!members.length) return 0;
  let sum = 0;
  for (const m of members) sum += joinScore(w, m, f.leaderId);
  let internal = 0;
  for (const a of members) for (const b of members) if (a !== b) internal += getRelation(w, a, b).grudge;
  const pairs = members.length * (members.length - 1) || 1;
  const crowd = Math.max(0, members.length - COMFORT_SIZE) * 4;
  return Math.max(0, Math.min(100, Math.round(sum / members.length - (internal / pairs) * 0.5 - crowd)));
}

export function createFaction(w, leaderId, memberIds, date, notify, interest) {
  w.factionSeq = (w.factionSeq ?? 0) + 1;
  const f = {
    id: `faction_${w.factionSeq}`,
    name: null,
    leaderId,
    memberIds: [...memberIds],
    commonInterest: interest ?? interestOf(w, leaderId),
    rivalIds: [],
    cohesion: 50,
    secretAgreements: [],
    stance: stanceOf(w, leaderId),
    founded: { year: date.year, month: date.month },
    dissolved: null,
  };
  w.factions ??= [];
  w.factions.push(f);
  f.cohesion = cohesionOf(w, f);
  notify?.(f, `${displayName(w.persons[leaderId])}を中心に「${factionName(w, f)}」がまとまりつつあります（${memberIds.map((id) => displayName(w.persons[id])).join('・')}）。`);
  return f;
}

function interestOf(w, leaderId) {
  const g = w.npcState?.[leaderId]?.goals ?? [];
  if (g.some((x) => x.type === 'revenge')) return '敵対者の排除';
  if (g.some((x) => x.type === 'protect_lord')) return '主君の擁護';
  if (g.some((x) => x.type === 'expand_influence')) return '勢力の拡大';
  return '家の存続と地位の保全';
}

function dissolve(w, f, date, notify, why) {
  f.dissolved = { year: date.year, month: date.month, reason: why };
  notify?.(f, `「${factionName(w, f)}」は${why}。`);
}

/**
 * 派閥の更新（3か月ごと）。notify(faction, text) は通知用。
 */
export function updateFactions(w, date, notify) {
  if (toIndex(date) % 3 !== 0) return;
  w.factions ??= [];
  const pid = w.player.personId;

  // 1) 死亡・離脱・中心人物の交代
  for (const f of activeFactions(w)) {
    f.memberIds = f.memberIds.filter((id) => w.persons[id]?.status === 'alive');
    if (w.persons[f.leaderId]?.status !== 'alive') {
      const next = f.memberIds
        .filter((id) => id !== pid)
        .map((id) => ({ id, s: (w.persons[id].personality?.ambition ?? 50) + f.memberIds.reduce((s, o) => s + (o === id ? 0 : getRelation(w, o, id).affection), 0) / Math.max(1, f.memberIds.length - 1) }))
        .sort((a, b) => b.s - a.s)[0];
      if (!next) {
        dissolve(w, f, date, notify, '中心人物を失って解体しました');
        continue;
      }
      const oldName = factionName(w, f);
      f.leaderId = next.id;
      f.memberIds = f.memberIds.filter((id) => id !== next.id);
      notify?.(f, `「${oldName}」は${displayName(w.persons[next.id])}が率いることになりました。`);
    }
    // 陣営が変わった構成員は抜ける
    f.stance = stanceOf(w, f.leaderId);
  }

  // 2) 加入・離脱・乗り換え
  const people = Object.values(w.persons).filter((p) => eligibleMember(w, p));
  for (const p of people) {
    const mine = activeFactions(w).filter((f) => f.memberIds.includes(p.id));
    // 離脱
    for (const f of mine) {
      const s = joinScore(w, p.id, f.leaderId);
      if (s < LEAVE_THRESHOLD || isHostileStance(stanceOf(w, p.id), f.stance)) {
        f.memberIds = f.memberIds.filter((x) => x !== p.id);
        addMemory(w, f.leaderId, p.id, 'betrayal', `${displayName(p)}が派閥を離れた`, date, { trust: -6, affection: -4 });
        notify?.(f, `${displayName(p)}が「${factionName(w, f)}」から離れました。`, [p.id]);
      }
    }
    if (factionLedBy(w, p.id)) continue; // 自派の中心人物は他派に入らない
    const current = activeFactions(w).filter((f) => f.memberIds.includes(p.id));
    const options = activeFactions(w)
      .filter((f) => !f.memberIds.includes(p.id) && f.leaderId !== p.id && !isHostileStance(stanceOf(w, p.id), f.stance))
      .map((f) => ({ f, s: joinScore(w, p.id, f.leaderId) - Math.max(0, f.memberIds.length - COMFORT_SIZE) * 3 }))
      .filter((x) => x.s >= ((p.personality?.ambition ?? 50) >= PROUD_AMBITION ? 70 : JOIN_THRESHOLD))
      .sort((a, b) => b.s - a.s);
    const best = options[0];
    if (!best) continue;
    const risk = p.personality?.riskTolerance ?? 50;
    if (current.length === 0) {
      best.f.memberIds.push(p.id);
      notify?.(best.f, `${displayName(p)}が「${factionName(w, best.f)}」に加わりました。`, [p.id]);
    } else if (current.length === 1 && risk >= 60 && !current[0].rivalIds.includes(best.f.id)) {
      // 二重協力（敵対していない二派に同時に関与）
      best.f.memberIds.push(p.id);
      notify?.(best.f, `${displayName(p)}は「${factionName(w, current[0])}」に属したまま「${factionName(w, best.f)}」にも通じています。`, [p.id]);
    } else {
      const cur = current[0];
      if (best.s >= joinScore(w, p.id, cur.leaderId) + 15) {
        cur.memberIds = cur.memberIds.filter((x) => x !== p.id);
        best.f.memberIds.push(p.id);
        addMemory(w, cur.leaderId, p.id, 'betrayal', `${displayName(p)}が${factionName(w, best.f)}に鞍替えした`, date, { trust: -10, affection: -8, grudge: 8 });
        notify?.(best.f, `${displayName(p)}が「${factionName(w, cur)}」から「${factionName(w, best.f)}」へ鞍替えしました。`, [p.id]);
      }
    }
  }

  // 3) 結成：野心ある有力者のもとに、他家の者が2人以上集まる
  for (const leader of people) {
    if ((leader.personality?.ambition ?? 50) < 60) continue;
    if (factionLedBy(w, leader.id)) continue;
    if (factionsOf(w, leader.id).length) continue;
    const st = stanceOf(w, leader.id);
    if (!['genji', 'heike'].includes(st)) continue;
    if (activeFactions(w).filter((f) => f.stance === st).length >= MAX_FACTIONS_PER_CAMP) continue;
    const followers = people.filter(
      (p) =>
        p.id !== leader.id &&
        p.houseId !== leader.houseId &&
        !factionLedBy(w, p.id) &&
        !factionsOf(w, p.id).length &&
        stanceOf(w, p.id) === st &&
        joinScore(w, p.id, leader.id) >= JOIN_THRESHOLD
    );
    if (followers.length >= 2) createFaction(w, leader.id, followers.map((p) => p.id), date, notify);
  }

  // 4) 敵対関係・結束度・分裂・吸収
  const facs = activeFactions(w);
  for (const f of facs) {
    f.cohesion = cohesionOf(w, f);
    f.rivalIds = facs
      .filter((g) => g !== f && g.stance === f.stance)
      .filter((g) => {
        const a = getRelation(w, f.leaderId, g.leaderId);
        const b = getRelation(w, g.leaderId, f.leaderId);
        const bothAmbitious = (w.persons[f.leaderId].personality?.ambition ?? 0) >= 70 && (w.persons[g.leaderId].personality?.ambition ?? 0) >= 70;
        return a.grudge >= 30 || b.grudge >= 30 || a.wariness >= 50 || bothAmbitious;
      })
      .map((g) => g.id);
  }
  for (const f of activeFactions(w)) {
    if (f.memberIds.length === 0) {
      dissolve(w, f, date, notify, '支持者を失って自然消滅しました');
      continue;
    }
    // 分裂：結束が緩み、構成員の中に中心人物より慕われる野心家がいる（内部対立）
    {
      const rebel = f.memberIds
        .map((id) => w.persons[id])
        .filter((p) => p.id !== pid && (p.personality?.ambition ?? 0) >= 70 && joinScore(w, p.id, f.leaderId) < 50)
        .find((p) => f.memberIds.some((o) => o !== p.id && joinScore(w, o, p.id) >= joinScore(w, o, f.leaderId) + 15));
      if (rebel && (f.cohesion < 45 || f.memberIds.length > COMFORT_SIZE)) {
        const followers = f.memberIds.filter((o) => o !== rebel.id && o !== pid && joinScore(w, o, rebel.id) >= joinScore(w, o, f.leaderId) + 15);
        f.memberIds = f.memberIds.filter((o) => o !== rebel.id && !followers.includes(o));
        addMemory(w, f.leaderId, rebel.id, 'betrayal', `${displayName(rebel)}が派閥を割った`, date, { grudge: 20, trust: -15 });
        const nf = createFaction(w, rebel.id, followers, date, null, '主導権の奪取');
        nf.rivalIds = [f.id];
        f.rivalIds.push(nf.id);
        notify?.(nf, `「${factionName(w, f)}」が分裂し、${displayName(rebel)}が「${factionName(w, nf)}」を立てました。`, [rebel.id]);
        continue;
      }
    }
    // 吸収：構成員が1人以下で、中心人物が他派の中心人物に強く傾いている
    if (f.memberIds.length <= 1 && f.leaderId !== pid) {
      const target = activeFactions(w)
        .filter((g) => g !== f && g.stance === f.stance && !f.rivalIds.includes(g.id))
        .find((g) => joinScore(w, f.leaderId, g.leaderId) >= 65);
      if (target) {
        target.memberIds.push(f.leaderId, ...f.memberIds.filter((x) => !target.memberIds.includes(x)));
        dissolve(w, f, date, null, '吸収されました');
        notify?.(target, `「${factionName(w, f)}」は「${factionName(w, target)}」に吸収されました。`, [f.leaderId]);
      }
    }
  }
}

// ---------- 政治同盟 ----------

export function activeAlliances(w) {
  return (w.alliances ?? []).filter((a) => !a.end);
}

export function allianceBetween(w, a, b) {
  return activeAlliances(w).find((x) => (x.aId === a && x.bId === b) || (x.aId === b && x.bId === a)) ?? null;
}

export function alliancesOf(w, id) {
  return activeAlliances(w).filter((x) => x.aId === id || x.bId === id);
}

export function formAlliance(w, a, b, date, terms = '相互支援') {
  w.allianceSeq = (w.allianceSeq ?? 0) + 1;
  // 敵対派閥の者同士の同盟は「秘密の合意」として記録する
  const fa = factionsOf(w, a);
  const fb = factionsOf(w, b);
  const secret = fa.some((f) => fb.some((g) => f.rivalIds.includes(g.id)));
  const al = { id: `alliance_${w.allianceSeq}`, aId: a, bId: b, terms, secret, since: { year: date.year, month: date.month }, end: null };
  w.alliances ??= [];
  w.alliances.push(al);
  if (secret) for (const f of [...fa, ...fb]) f.secretAgreements.push(al.id);
  addMemory(w, a, b, 'promise', `${displayName(w.persons[b])}と同盟を結んだ`, date, { trust: 8, affection: 4 });
  addMemory(w, b, a, 'promise', `${displayName(w.persons[a])}と同盟を結んだ`, date, { trust: 8, affection: 4 });
  return al;
}

export function breakAlliance(w, al, breakerId, date) {
  al.end = { year: date.year, month: date.month, by: breakerId };
  const other = al.aId === breakerId ? al.bId : al.aId;
  addMemory(w, other, breakerId, 'promise_broken', `${displayName(w.persons[breakerId])}が同盟を破棄した`, date, { trust: -20, affection: -10, grudge: 15 });
}

/** 派閥に加わろうとする（プレイヤー用）。中心人物が受け入れるか */
export function leaderAccepts(w, factionId, applicantId) {
  const f = activeFactions(w).find((x) => x.id === factionId);
  if (!f) return { ok: false, reason: '派閥がありません。' };
  const will = willingness(w, f.leaderId, applicantId);
  return will >= 50 ? { ok: true, will } : { ok: false, will, reason: `${displayName(w.persons[f.leaderId])}は受け入れに慎重です（意向 ${will}）。` };
}

/** プレイヤーが派閥を結成できるか：他家の2人以上が加わってよいと考えている */
export function potentialFollowers(w, leaderId) {
  const st = stanceOf(w, leaderId);
  return Object.values(w.persons)
    .filter((p) => eligibleMember(w, p) && p.houseId !== w.persons[leaderId].houseId && stanceOf(w, p.id) === st && !factionLedBy(w, p.id))
    .map((p) => ({ id: p.id, s: joinScore(w, p.id, leaderId) }))
    .filter((x) => x.s >= JOIN_THRESHOLD)
    .sort((a, b) => b.s - a.s);
}
