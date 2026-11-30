// NPC の意思決定（仕様書 5-1～5-3, 5-5）
// 外部AIは使わず、評価関数とルールで決める。
//   1. 状況認識：本人が知っている人物・情報だけを使う（knows）
//   2. 目標確認：家の存続・勢力拡大・主君の擁護・復讐など（updateGoals）
//   3. 行動候補：面会・贈答・同盟・同盟破棄・縁談の持ちかけ・悪評・静観
//   4. 利益評価 / 5. 関係評価：目標・関係値・相手の重要度・危険
//   6. 行動選択：性格（野心・慎重さ・リスク許容度）による揺らぎを加えて最良のものを選ぶ
//   7. 結果記録：記憶・関係変化・NPC記録（義時が知り得るものだけ年表へ）
// 重要人物は毎月、それ以外は3か月ごとに簡略に処理する。

import { toIndex, formatDate } from './calendar.js';
import { nextRandom, randomInt } from './rng.js';
import { displayName, ageAt } from './persons.js';
import {
  addMemory,
  activeSpouses,
  bloodRelation,
  getRelation,
  isHostileStance,
  lordOf,
  lordsOf,
  memoriesAbout,
  modifyRelation,
  recentMemoryCount,
  relKey,
  stanceOf,
  willingness,
  vassalsOf,
} from './relations.js';
import {
  allianceBetween,
  alliancesOf,
  breakAlliance,
  campLeader,
  factionLedBy,
  factionsOf,
  formAlliance,
  isCampLeader,
} from './factions.js';
import { proposalBlocker } from './marriage.js';
import { influence, isRestrained, appointer, kamakuraDono } from './politics.js';
import { addInfo, informantReport, retainersWithRole } from './intel.js';

const NPC_LOG_MAX = 150;

// ---------- 1. 状況認識 ----------

/** NPC npcId が人物 otherId を知っているか（Phase 6 の情報システムまでの簡易版） */
export function knows(w, npcId, otherId) {
  if (npcId === otherId) return true;
  const a = w.persons[npcId];
  const b = w.persons[otherId];
  if (!a || !b || b.status === 'unborn') return false;
  if (a.houseId && a.houseId === b.houseId) return true;
  if (bloodRelation(w, npcId, otherId)) return true;
  if (activeSpouses(w, npcId).includes(otherId)) return true;
  const ra = w.regions?.[a.location];
  const rb = w.regions?.[b.location];
  if (ra && rb && ra.province === rb.province) return true;
  if (w.relationships?.[relKey(npcId, otherId)] || w.relationships?.[relKey(otherId, npcId)]) return true;
  if (memoriesAbout(w, npcId, otherId).length) return true;
  // 天下に名の知れた人物（大家の当主）
  const h = w.houses[b.houseId];
  if (h && h.headId === b.id && (h.prestige ?? 0) >= 80) return true;
  if (lordsOf(w, npcId).some((x) => lordOf(w, x) === otherId)) return true;
  // 同じ陣営（源氏方など）で、ともに坂東にいる者は互いを知る（鎌倉に参集した御家人同士）
  const sa = stanceOf(w, npcId);
  if (sa !== 'neutral' && sa === stanceOf(w, otherId) && ra && rb && BANDO.has(ra.province) && BANDO.has(rb.province)) return true;
  if (factionsOf(w, npcId).some((f) => f.leaderId === otherId || f.memberIds.includes(otherId))) return true;
  return false;
}

// ---------- 声望（Phase 4 の影響力段階までの暫定） ----------

/** 義時の影響力（Phase 4）。NPC が近づくか警戒するかの判断に使う */
export function playerStanding(w) {
  return Math.min(100, influence(w).score);
}

/** 人物の重要度（NPCが近づきたい相手かどうか） */
export function importance(w, id) {
  if (id === w.player.personId) return playerStanding(w);
  const p = w.persons[id];
  const h = w.houses[p?.houseId];
  let v = (h?.prestige ?? 20) * (h?.headId === id ? 1 : 0.4);
  const led = factionLedBy(w, id);
  if (led) v += 8 + led.memberIds.length * 3;
  return Math.round(Math.min(100, v));
}

// ---------- 2. 目標 ----------

export function updateGoals(w, npcId) {
  const p = w.persons[npcId];
  const goals = [];
  const pers = p.personality ?? {};
  const isHead = w.houses[p.houseId]?.headId === npcId;
  if (isHead) goals.push({ type: 'house_survival', label: '家の存続' });
  if ((pers.ambition ?? 50) >= 65) goals.push({ type: 'expand_influence', label: '勢力の拡大' });
  const st = stanceOf(w, npcId);
  const lord = campLeader(w, st);
  if (lord && lord !== npcId && getRelation(w, npcId, lord).loyalty + (pers.loyalty ?? 50) * 0.5 >= 50) {
    goals.push({ type: 'protect_lord', targetId: lord, label: `${displayName(w.persons[lord])}の擁護` });
  }
  // 怨恨の強い相手への復讐
  let worst = null;
  for (const [key, r] of Object.entries(w.relationships ?? {})) {
    if (!key.startsWith(`${npcId}>`) || r.grudge < 50) continue;
    const t = key.split('>')[1];
    if (w.persons[t]?.status !== 'alive') continue;
    if (!worst || r.grudge > worst.g) worst = { t, g: r.grudge };
  }
  if (worst) goals.push({ type: 'revenge', targetId: worst.t, label: `${displayName(w.persons[worst.t])}への報復` });
  if (!goals.length) goals.push({ type: 'stability', label: '現状の維持' });
  w.npcState ??= {};
  w.npcState[npcId] = { ...(w.npcState[npcId] ?? {}), goals };
  return goals;
}

const hasGoal = (goals, type) => goals.some((g) => g.type === type);

// ---------- 3～6. 行動候補・評価・選択 ----------

function knownPeers(w, npcId) {
  return Object.values(w.persons).filter(
    (q) => q.status === 'alive' && q.adult && q.id !== npcId && !q.fictionalRetainer && knows(w, npcId, q.id)
  );
}

export function candidateActions(w, npcId, date) {
  const p = w.persons[npcId];
  const pers = p.personality ?? {};
  const goals = w.npcState?.[npcId]?.goals ?? updateGoals(w, npcId);
  const st = stanceOf(w, npcId);
  const pid = w.player.personId;
  const out = [{ type: 'wait', value: 12 + (pers.caution ?? 50) * 0.15, why: '静観' }];
  const peers = knownPeers(w, npcId);
  const lord = campLeader(w, st);

  const myImp = importance(w, npcId);
  const recentlyMet = (t) => recentMemoryCount(w, t, npcId, 'met', date, 4) + recentMemoryCount(w, t, npcId, 'gift', date, 6);

  for (const t of peers) {
    if (isHostileStance(st, stanceOf(w, t.id))) continue;
    const imp = importance(w, t.id);
    const r = getRelation(w, npcId, t.id);
    const rep = recentlyMet(t.id);
    let base = 0;
    let why = '';
    if (t.id === lord) {
      if (!hasGoal(goals, 'protect_lord')) continue;
      base = 14 + (pers.loyalty ?? 50) * 0.12;
      why = '主君への奉公';
    } else if (hasGoal(goals, 'expand_influence') && t.houseId !== p.houseId && imp <= myImp + 10) {
      // 同格以下の他家の者を味方に引き込む（派閥の芽）
      base = 10 + (pers.ambition ?? 50) * 0.15 + (r.affection - 40) * 0.1;
      why = isCampLeader(w, npcId) ? '御家人の慰撫' : '味方を増やす';
    } else if (hasGoal(goals, 'expand_influence') && imp > myImp + 10 && !isCampLeader(w, t.id)) {
      base = 6 + imp * 0.12;
      why = '有力者との縁づくり';
    } else {
      base = imp * 0.12 + (r.affection - 40) * 0.1;
      why = '付き合い';
    }
    if (t.id === pid) {
      // 義時の声望が高まるほど近づこうとするが、猜疑心が強い者は警戒する（仕様書 5-5）
      base += playerStanding(w) * 0.15 - r.wariness * 0.15;
      why = why === '付き合い' ? '義時への接近' : why;
    }
    if (r.grudge >= 40) continue;
    base -= rep * 15;
    if (base <= 0) continue;
    // 面会は同じ国か、ともに坂東にいる相手だけ（遠方へは使者を立てて贈答のみ）
    if (canMeet(w, npcId, t.id)) out.push({ type: 'visit', targetId: t.id, value: base, why });
    if ((w.houses[p.houseId]?.treasury ?? 0) >= 5) out.push({ type: 'gift', targetId: t.id, value: (base * 0.8 + (pers.ambition ?? 50) * 0.05 - 4) * (t.id === pid ? 0.6 : 1), why });

    // 同盟：互いに好意的で、同盟がまだない
    if (!allianceBetween(w, npcId, t.id) && t.id !== lord && !isCampLeader(w, t.id) && t.id !== pid) {
      const mutual = Math.min(willingness(w, npcId, t.id), willingness(w, t.id, npcId));
      if (mutual >= 52 && alliancesOf(w, npcId).length < 3) {
        out.push({ type: 'ally', targetId: t.id, value: 10 + (mutual - 52) * 0.8 + (hasGoal(goals, 'expand_influence') ? 8 : 0), why: '利害の一致' });
      }
    }
  }

  // 同盟の破棄：利害が離れた
  for (const al of alliancesOf(w, npcId)) {
    const other = al.aId === npcId ? al.bId : al.aId;
    if (w.persons[other]?.status !== 'alive') continue;
    const will = willingness(w, npcId, other);
    if (will < 30 || isHostileStance(st, stanceOf(w, other))) {
      out.push({ type: 'break', targetId: other, allianceId: al.id, value: 20 + (30 - will) * 0.8 - (pers.honor ?? 50) * 0.15, why: '利害の不一致' });
    }
  }

  // 復讐：悪評を流す（本格的な情報操作は Phase 6）
  for (const g of goals.filter((x) => x.type === 'revenge')) {
    const r = getRelation(w, npcId, g.targetId);
    const fear = getRelation(w, npcId, g.targetId).fear;
    out.push({ type: 'speak_ill', targetId: g.targetId, value: r.grudge * 0.4 - fear * 0.2 + (pers.temper ?? 50) * 0.1, why: '報復' });
  }

  // 義時の排除を企てる（影響力が高まった義時に強い恨みを持つ者。仕様書 1「権力を得るほど暗殺リスクも増す」）
  const rp = getRelation(w, npcId, pid);
  if (
    knows(w, npcId, pid) &&
    rp.grudge >= 60 &&
    influence(w).level >= 3 &&
    (pers.riskTolerance ?? 50) >= 45 &&
    npcId !== kamakuraDono(w) &&
    w.houses[w.persons[npcId]?.houseId]?.stance !== 'court' // 院・公卿の敵意は刺客ではなく朝廷の動き（院宣など）として現れる
  ) {
    out.push({ type: 'plot', targetId: pid, value: rp.grudge * 0.5 + ((pers.riskTolerance ?? 50) - 50) * 0.3 - rp.fear * 0.2, why: '義時の排除' });
  }

  // 義時への告げ口：義時に好意的で、ある人物を恨む者は「あの者に害意あり」と吹き込む（偽りのこともある）
  if (knows(w, npcId, pid) && willingness(w, npcId, pid) >= 50) {
    for (const [key, r] of Object.entries(w.relationships ?? {})) {
      if (!key.startsWith(`${npcId}>`) || r.grudge < 40) continue;
      const t = key.split('>')[1];
      if (t === pid || w.persons[t]?.status !== 'alive') continue;
      if ((w.npcState?.[npcId]?.whispered ?? {})[t]) continue;
      out.push({ type: 'whisper', targetId: t, value: r.grudge * 0.3 + (willingness(w, npcId, pid) - 50) * 0.2 - (pers.honor ?? 50) * 0.1, why: '告げ口' });
    }
  }

  // 義時への縁談の持ちかけ：当主で、義時が独身で、義時を知り、声望を評価している
  if (
    knows(w, npcId, pid) &&
    w.houses[p.houseId]?.headId === npcId &&
    !activeSpouses(w, pid).length &&
    !isHostileStance(st, stanceOf(w, pid)) &&
    !(w.player.offers ?? []).some((o) => o.fromId === npcId) &&
    (ageAt(p, date)?.value ?? 40) >= 32 &&
    p.houseId !== w.persons[pid].houseId
  ) {
    const will = willingness(w, npcId, pid);
    const v = (will - 45) * 0.8 + playerStanding(w) * 0.3 + (hasGoal(goals, 'expand_influence') ? 6 : 0);
    if (v > 0) out.push({ type: 'offer_marriage', targetId: pid, value: v, why: '北条との縁組' });
  }
  return out;
}

export function chooseAction(w, npcId, date) {
  const p = w.persons[npcId];
  const cands = candidateActions(w, npcId, date);
  const spread = 4 + ((100 - (p.personality?.caution ?? 50)) / 100) * 10; // 慎重な人ほどぶれが小さい
  let best = null;
  for (const c of cands) {
    const v = c.value + (nextRandom(w.random) - 0.5) * spread;
    if (!best || v > best.v) best = { ...c, v };
  }
  return best;
}

// ---------- 7. 実行と記録 ----------

function npcLog(w, date, text, ids, visible, notify) {
  w.npcLog ??= [];
  w.npcLog.push({ date: { year: date.year, month: date.month }, text, ids });
  if (w.npcLog.length > NPC_LOG_MAX) w.npcLog.splice(0, w.npcLog.length - NPC_LOG_MAX);
  if (visible) notify(text, ids);
}

/** 義時が知り得る出来事か（当事者・一族・同じ派閥・同じ国の出来事） */
export function playerWouldKnow(w, ids) {
  const pid = w.player.personId;
  if (ids.includes(pid)) return true;
  return ids.some((id) => knows(w, pid, id) && (w.persons[id]?.houseId === w.persons[pid].houseId || bloodRelation(w, pid, id) || sameProvince(w, pid, id) || factionsOf(w, pid).some((f) => f.leaderId === id || f.memberIds.includes(id))));
}

const BANDO = new Set(['伊豆国', '相模国', '武蔵国', '下総国', '上総国', '安房国', '常陸国', '下野国', '上野国']);

export function canMeet(w, a, b) {
  const ra = w.regions?.[w.persons[a]?.location];
  const rb = w.regions?.[w.persons[b]?.location];
  if (!ra || !rb) return false;
  return ra.province === rb.province || (BANDO.has(ra.province) && BANDO.has(rb.province));
}

function sameProvince(w, a, b) {
  const ra = w.regions?.[w.persons[a]?.location];
  const rb = w.regions?.[w.persons[b]?.location];
  return !!ra && !!rb && ra.province === rb.province;
}

export function executeNpcAction(w, npcId, act, date, notify) {
  const p = w.persons[npcId];
  const name = displayName(p);
  const t = act.targetId ? w.persons[act.targetId] : null;
  const tn = t ? displayName(t) : '';
  const pid = w.player.personId;
  const ids = [npcId, act.targetId].filter(Boolean);
  const vis = playerWouldKnow(w, ids);
  w.npcState[npcId].last = { type: act.type, targetId: act.targetId ?? null, date: { year: date.year, month: date.month }, why: act.why };

  switch (act.type) {
    case 'visit': {
      const coop = (t.personality?.cooperation ?? 50) / 50;
      const aff = Math.max(1, Math.round((2 + (p.stats.negotiation ?? 40) / 30 + nextRandom(w.random) * 2) * coop));
      addMemory(w, t.id, npcId, 'met', `${name}が訪ねてきた`, date, { affection: aff, trust: 2 });
      addMemory(w, npcId, t.id, 'met', `${tn}を訪ねた`, date, { affection: 1 });
      if (t.id === pid) notify(`${name}が${tn}を訪ねてきました（${act.why}）。`, ids);
      else npcLog(w, date, `${name}が${tn}を訪ねた。`, ids, false, notify);
      return;
    }
    case 'gift': {
      const obl = 4 + Math.round(nextRandom(w.random) * 3);
      if (w.houses[p.houseId]) w.houses[p.houseId].treasury -= 3; // 贈り物は家の蔵から
      addMemory(w, t.id, npcId, 'gift', `${name}から贈り物を受けた`, date, { obligation: obl, affection: 2 });
      if (t.id === pid) {
        w.player.wealth = (w.player.wealth ?? 0) + 3;
        notify(`${name}から${tn}に贈り物が届きました（3貫相当・${act.why}）。`, ids);
      } else npcLog(w, date, `${name}が${tn}に贈り物をした。`, ids, false, notify);
      return;
    }
    case 'ally': {
      // 相手の同意（相手側から見た評価）
      if (willingness(w, t.id, npcId) < 55) {
        addMemory(w, npcId, t.id, 'refused', `${tn}に同盟を断られた`, date, { affection: -3 });
        npcLog(w, date, `${name}は${tn}に同盟を持ちかけたが、断られた。`, ids, ids.includes(pid), notify);
        return;
      }
      const al = formAlliance(w, npcId, t.id, date);
      npcLog(w, date, `${name}と${tn}が${al.secret ? 'ひそかに' : ''}手を結んだ。`, ids, vis && !al.secret, notify);
      return;
    }
    case 'break': {
      const al = (w.alliances ?? []).find((x) => x.id === act.allianceId);
      if (!al || al.end) return;
      breakAlliance(w, al, npcId, date);
      npcLog(w, date, `${name}が${tn}との同盟を破棄した。`, ids, vis, notify);
      return;
    }
    case 'speak_ill': {
      const listeners = knownPeers(w, npcId).filter((q) => q.id !== t.id && !isHostileStance(stanceOf(w, npcId), stanceOf(w, q.id)));
      const n = Math.min(2, listeners.length);
      const heard = [];
      for (let i = 0; i < n; i++) {
        const q = listeners.splice(randomInt(w.random, 0, listeners.length - 1), 1)[0];
        const trust = getRelation(w, q.id, npcId).trust;
        if (trust >= 35) {
          modifyRelation(w, q.id, t.id, { affection: -3, wariness: 3 }, date);
          heard.push(q.id);
        }
      }
      const text = t.id === pid ? `${name}が${tn}の悪評を広めているという噂があります。` : `${name}が${tn}を悪く言っているという噂がある。`;
      if (t.id === pid) {
        notify(text, [npcId, ...heard]);
        const r0 = getRelation(w, npcId, pid);
        addInfo(w, { subjectId: npcId, field: 'disposition', value: { affection: r0.affection, trust: r0.trust, wariness: r0.wariness, grudge: r0.grudge, loyalty: r0.loyalty }, source: { type: 'rumor' }, reliability: 35, accuracy: 70 }, date);
      }
      else npcLog(w, date, text, ids, vis, notify);
      return;
    }
    case 'whisper': {
      const st = w.npcState[npcId];
      st.whispered = { ...(st.whispered ?? {}), [act.targetId]: true };
      informantReport(w, npcId, act.targetId, date);
      notify(`${name}がひそかに「${tn}には${displayName(w.persons[pid])}への害意がある」と告げてきました。真偽は分かりません。`, [npcId, act.targetId], 'npc');
      return;
    }
    case 'plot': {
      const st = w.npcState[npcId];
      st.plot = { targetId: pid, progress: (st.plot?.progress ?? 0) + 1, discovered: false };
      const retainers = vassalsOf(w, pid, 'personal').length;
      const hearChance = 0.2 + retainers * 0.08 + alliancesOf(w, pid).length * 0.05;
      if (nextRandom(w.random) < hearChance) {
        notify(`噂：${name}が${displayName(w.persons[pid])}に害意を抱き、ひそかに人を集めているといいます。`, [npcId], 'npc');
        st.plot.rumored = true;
        addInfo(w, { subjectId: npcId, field: 'plot', value: true, source: { type: 'rumor' }, reliability: 40, accuracy: 70 }, date);
      }
      if (st.plot.progress >= 3) {
        const guarded = (w.player.guardUntil ?? -1) > toIndex(date);
        const pSuccess = Math.max(0.03, 0.25 - (guarded ? 0.15 : 0) - retainers * 0.03 - (w.player.residence ? 0.05 : 0) - retainersWithRole(w, 'guard').length * 0.05);
        if (nextRandom(w.random) < pSuccess) {
          w.pendingKills ??= [];
          w.pendingKills.push({ personId: pid, death: { kind: 'assassination', cause: `${name}の手の者に襲われる`, historical: false } });
        } else {
          st.plot.discovered = true;
          st.plot.progress = 0;
          addMemory(w, pid, npcId, 'betrayal', `${name}に命を狙われた`, date, { grudge: 40, trust: -40, wariness: 50 });
          const ap = appointer(w);
          if (ap && ap !== npcId && ap !== pid) addMemory(w, ap, npcId, 'betrayal', `${name}が${displayName(w.persons[pid])}の暗殺を企てた`, date, { trust: -25, wariness: 25 });
          notify(`${name}の差し向けた刺客が${displayName(w.persons[pid])}を襲いましたが、討ち損じました。企ては露見しました。`, [npcId], 'npc');
        }
      }
      return;
    }
    case 'offer_marriage': {
      const bride = ensureDaughter(w, p, date);
      if (!bride || proposalBlocker(w, pid, bride.id, date)) return;
      w.player.offerSeq = (w.player.offerSeq ?? 0) + 1;
      w.player.offers ??= [];
      w.player.offers.push({
        id: `offer_${w.player.offerSeq}`,
        kind: 'marriage',
        fromId: npcId,
        brideId: bride.id,
        date: { year: date.year, month: date.month },
        expires: toIndex(date) + 2,
        choice: null,
        status: 'pending',
      });
      notify(`${name}から、娘（${displayName(bride)}）を${displayName(w.persons[pid])}に嫁がせたいとの申し入れがありました。「家・婚姻」で返答できます。`, [npcId, bride.id], 'marriage');
      return;
    }
    default:
  }
}

/** 縁談の申し入れ用に、当主の未婚の娘を用意する（登録済みがいなければ架空人物を生成） */
function ensureDaughter(w, head, date) {
  const pid = w.player.personId;
  const existing = Object.values(w.persons).find(
    (d) => d.fatherId === head.id && d.sex === 'female' && d.status === 'alive' && d.adult && !proposalBlocker(w, pid, d.id, date)
  );
  if (existing) return existing;
  if ((w.generatedDaughterHouses ?? []).includes(head.houseId)) return null;
  w.fictionalSeq = (w.fictionalSeq ?? 0) + 1;
  const id = `person_fic_daughter_${w.fictionalSeq}`;
  const age = randomInt(w.random, 14, 19);
  w.persons[id] = {
    id, name: `${displayName(head)}の娘`, reading: '', commonName: '', aliases: [], sex: 'female', rank: '武家女性',
    houseId: head.houseId, origin: '', residence: head.location, location: head.location,
    birth: { kind: 'fictional', year: date.year - age + 1, month: randomInt(w.random, 1, 12), certainty: 'D' },
    historicalDeath: null, fatherId: head.id, motherId: null, fictional: true,
    familyNote: '縁談の申し入れとともに登場した架空人物。',
    stats: { politics: 40, military: 10, administration: 40, negotiation: 45, intellect: 45, intelligence: 20, leadership: 15, culture: 50, health: 70 },
    statsSource: 'ゲーム仮説（架空人物）',
    personality: { ambition: 45, loyalty: 55, caution: 50, suspicion: 40, honor: 55, cooperation: 55, temper: 40, mercy: 50, riskTolerance: 40 },
    goals: { long: [], short: [] }, behaviorNote: '', sources: [],
    status: 'alive', death: null, adult: true, historyDiverged: false, exp: {}, memory: [],
  };
  w.generatedDaughterHouses = [...(w.generatedDaughterHouses ?? []), head.houseId];
  return w.persons[id];
}

// ---------- 処理の頻度 ----------

export function isImportant(w, id) {
  const p = w.persons[id];
  const pid = w.player.personId;
  if (w.houses[p.houseId]?.headId === id) return true;
  if (factionLedBy(w, id)) return true;
  if (bloodRelation(w, pid, id)) return true;
  if (w.relationships?.[relKey(id, pid)]) return true;
  return false;
}

/** 月次処理の手順5 */
export function runNpcs(w, date, notify) {
  w.npcState ??= {};
  const pid = w.player.personId;
  const i = toIndex(date);
  const list = Object.values(w.persons).filter(
    (p) => p.status === 'alive' && p.adult && p.id !== pid && !p.fictional && !isRestrained(p)
  );
  for (const p of list) {
    const important = isImportant(w, p.id);
    // 重要でない人物は3か月に一度（人物ごとに処理月をずらす）
    if (!important && (i + hashOffset(p.id)) % 3 !== 0) continue;
    updateGoals(w, p.id);
    const act = chooseAction(w, p.id, date);
    if (act && act.type !== 'wait') executeNpcAction(w, p.id, act, date, notify);
    else w.npcState[p.id].last = { type: 'wait', date: { year: date.year, month: date.month }, why: '静観' };
  }
  updateWariness(w, date);
}

function hashOffset(id) {
  let h = 0;
  for (let k = 0; k < id.length; k++) h = (h * 31 + id.charCodeAt(k)) % 997;
  return h;
}

/** 義時の声望が上がるほど、野心・猜疑心の強い者は警戒を強める（仕様書 1・5-5） */
function updateWariness(w, date) {
  if (toIndex(date) % 3 !== 0) return;
  const pid = w.player.personId;
  const standing = playerStanding(w);
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || !p.adult || p.id === pid || p.fictional) continue;
    const pers = p.personality ?? {};
    if ((pers.ambition ?? 50) < 60 && (pers.suspicion ?? 50) < 60) continue;
    if (!knows(w, p.id, pid)) continue;
    const target = Math.round(standing * 0.8);
    const cur = getRelation(w, p.id, pid).wariness;
    if (target > cur + 2) modifyRelation(w, p.id, pid, { wariness: 2 }, date);
  }
}

// ---------- 離反（仕様書 5-4, 11-4 の基礎） ----------

/**
 * 主従・陣営からの離反を判定する（3か月ごと）。
 * - 主君への忠誠が尽きた家臣は去る。他の主君への忠誠が高ければ寝返る
 * - 陣営の主への意向が極端に悪く、危険を恐れない当主は、陣営を離れる
 */
export function checkDefections(w, date, notify) {
  if (toIndex(date) % 3 !== 0) return;
  for (const a of w.allegiances ?? []) {
    if (a.end) continue;
    const v = w.persons[a.vassalId];
    const lord = lordOf(w, a);
    if (!v || v.status !== 'alive' || !lord) continue;
    const loy = getRelation(w, v.id, lord).loyalty;
    if (loy >= 20) continue;
    a.end = { year: date.year, month: date.month, reason: 'defected' };
    addMemory(w, lord, v.id, 'betrayal', `${displayName(v)}が離反した`, date, { grudge: 15, trust: -20 });
    // 寝返り先：忠誠が最も高い他の有力者
    let alt = null;
    for (const [key, r] of Object.entries(w.relationships ?? {})) {
      if (!key.startsWith(`${v.id}>`)) continue;
      const t = key.split('>')[1];
      if (t === lord || w.persons[t]?.status !== 'alive') continue;
      if (r.loyalty >= 55 && (!alt || r.loyalty > alt.l)) alt = { t, l: r.loyalty };
    }
    if (alt) {
      w.allegianceSeq = (w.allegianceSeq ?? 0) + 1;
      w.allegiances.push({ id: `alleg_${w.allegianceSeq}`, vassalId: v.id, lordId: alt.t, kind: 'personal', since: { year: date.year, month: date.month }, role: null, end: null });
      notify(`${displayName(v)}が${displayName(w.persons[lord])}のもとを離れ、${displayName(w.persons[alt.t])}に仕えました（寝返り）。`, [v.id, lord, alt.t]);
    } else {
      notify(`${displayName(v)}が${displayName(w.persons[lord])}のもとを去りました。`, [v.id, lord]);
    }
  }

  for (const h of Object.values(w.houses)) {
    const head = w.persons[h.headId];
    if (!head || head.status !== 'alive' || head.id === w.player.personId) continue;
    if (!['genji', 'heike'].includes(h.stance)) continue;
    const leader = campLeader(w, h.stance);
    if (!leader || leader === head.id) continue;
    const r = getRelation(w, head.id, leader);
    if (willingness(w, head.id, leader) < 20 && r.grudge >= 40 && (head.personality?.riskTolerance ?? 50) >= 55) {
      const old = h.stance;
      h.stance = 'neutral';
      h.stanceHistory = [...(h.stanceHistory ?? []), { year: date.year, month: date.month, from: old, to: 'neutral', reason: 'defection' }];
      addMemory(w, leader, head.id, 'betrayal', `${h.name}が離反した`, date, { grudge: 20, trust: -25 });
      notify(`${formatDate(date)}、${displayName(head)}が${displayName(w.persons[leader])}に背き、${h.name}は${old === 'genji' ? '源氏方' : '平家方'}を離れました。`, [head.id, leader]);
    }
  }
}
