// 軍事・地図・戦闘（仕様書 11章）
// - 誰の兵を誰が指揮できるかを厳密に分ける：義時直属（personal）・北条家（house）・協力御家人（ally）・幕府軍（bakufu）・各家の軍勢（npc）
// - 地図上の目的地を選ぶと、地域・拠点（regionId）に変換し、経路探索で移動経路と日数・危険を示す
// - 山地（峠）・河川・海路・街道・季節（冬の峠・雪国）・雨・敵地で移動日数と危険が変わる
// - 戦闘は自動計算。事前に方針（攻勢・防御・包囲・退却・夜襲・持久・交渉）を選ぶ
// - 兵数は根拠のない実数にせず、抽象的な「兵力」で表す
// - 御家人の兵は所有者の同意・忠誠がなければ動かない。命令拒否・遅参・離反・寝返り・独自停戦が起こる

import { formatDate, toIndex } from './calendar.js';
import { nextRandom, randomInt } from './rng.js';
import { displayName } from './persons.js';
import { addMemory, getRelation, isHostileStance, stanceOf, vassalsOf, willingness } from './relations.js';
import { annualIncomeOf, holdingsOf, rightsOf, addRight } from './economy.js';
import { infoLevelAbout } from './intel.js';
import { confinePerson } from './politics.js';

export const POLICY_LABELS = {
  attack: '攻勢',
  defend: '防御',
  siege: '包囲',
  retreat: '退却',
  night: '夜襲',
  endure: '持久',
  negotiate: '交渉',
};
export const OWNER_LABELS = { personal: '義時直属', house: '北条家の兵', ally: '協力御家人', bakufu: '幕府軍', npc: '' };
export const EDGE_LABELS = { road: '街道', pass: '峠道', river: '渡河', sea: '海路' };
const DAYS_PER_MONTH = 30;

// ---------- 地図 ----------

let graphCache = { key: null, adj: null };

export function graph(w) {
  const key = w.mapEdges;
  if (graphCache.key === key) return graphCache.adj;
  const adj = {};
  for (const e of w.mapEdges ?? []) {
    (adj[e.a] ??= []).push({ to: e.b, e });
    (adj[e.b] ??= []).push({ to: e.a, e });
  }
  graphCache = { key, adj };
  return adj;
}

export function node(w, id) {
  return w.regions?.[id];
}

/** 冬（11～2月） */
export function isWinter(date) {
  return [11, 12, 1, 2].includes(date.month);
}

/** ある道を通る日数（季節・天候・地形） */
export function edgeDays(w, e, date) {
  let d = e.days;
  const winter = isWinter(date);
  if (winter && e.kind === 'pass') d *= 1.8;
  if (winter && (node(w, e.a)?.snowy || node(w, e.b)?.snowy)) d *= 1.4;
  if (w.weather?.rain && e.kind === 'river') d += 2;
  if (winter && e.kind === 'sea') d *= 1.5;
  return Math.max(1, Math.round(d));
}

/** 地域・拠点を押さえている勢力（軍勢がいれば軍勢、いなければ館の主、国なら時代ごとの勢力） */
export function nodeStance(w, id, date = w.calendar) {
  const units = unitsAt(w, id);
  if (units.length) {
    const top = units.sort((a, b) => b.troops - a.troops)[0];
    return unitStance(w, top);
  }
  const n = node(w, id);
  if (!n) return 'neutral';
  // 国そのもの（旧国）の色は国の勢力の推移で決め、国を本拠とする一つの家には左右させない
  const h = n.level === 'province' ? null : Object.values(w.houses).find((x) => x.baseRegionId === id && !x.fallen && x.headId && w.persons[x.headId]?.status === 'alive');
  if (h) return h.stance;
  if (n.stanceTimeline) {
    let s = 'neutral';
    const flags = w.eventState?.flags ?? {};
    for (const t of n.stanceTimeline) {
      if (toIndex(t.from) > toIndex(date)) continue;
      if (t.flag && !flags[t.flag]) continue; // 史実の展開がこの歴史で起きた場合のみ
      if (t.notFlag && flags[t.notFlag]) continue;
      s = t.stance;
    }
    return s;
  }
  return n.parent ? nodeStance(w, n.parent, date) : 'neutral';
}

export function playerStance(w) {
  return stanceOf(w, w.player.personId);
}

/** 経路探索（ダイクストラ）。敵地は時間がかかり危険とみなす */
export function findPath(w, from, to, opts = {}) {
  const date = opts.date ?? w.calendar;
  const myStance = opts.stance ?? playerStance(w);
  const adj = graph(w);
  const dist = { [from]: 0 };
  const prev = {};
  const visited = new Set();
  const queue = [from];
  while (queue.length) {
    queue.sort((a, b) => dist[a] - dist[b]);
    const cur = queue.shift();
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (cur === to) break;
    for (const { to: nx, e } of adj[cur] ?? []) {
      let c = edgeDays(w, e, date);
      if (isHostileStance(myStance, nodeStance(w, nx, date))) c *= 1.3;
      const nd = dist[cur] + c;
      if (dist[nx] == null || nd < dist[nx]) {
        dist[nx] = nd;
        prev[nx] = { from: cur, e };
        queue.push(nx);
      }
    }
  }
  if (dist[to] == null) return null;
  const path = [];
  const edges = [];
  let c = to;
  while (c !== from) {
    path.unshift(c);
    edges.unshift(prev[c].e);
    c = prev[c].from;
  }
  const hostile = path.filter((p) => isHostileStance(myStance, nodeStance(w, p, date)));
  const danger = hostile.length ? (hostile.length >= 2 ? '高' : '中') : edges.some((e) => e.kind === 'sea' && isWinter(date)) ? '中' : '低';
  return { path, edges, days: Math.round(dist[to]), danger, hostile };
}

// ---------- 部隊 ----------

export function activeUnits(w) {
  return (w.units ?? []).filter((u) => u.status === 'active' || u.status === 'pending');
}

export function unitsAt(w, nodeId) {
  return (w.units ?? []).filter((u) => u.status === 'active' && u.location === nodeId);
}

export function unitStance(w, u) {
  if (u.side === 'player') return playerStance(w);
  if (u.side === 'bakufu') return 'genji';
  return w.houses[u.houseId]?.stance ?? 'neutral';
}

/** 二つの部隊が敵対しているか（陣営の敵対、または追討の対象） */
export function hostileUnits(w, a, b) {
  if (a.side === b.side && a.side !== 'npc') return false;
  if (a.campaignTarget && (b.commanderId === a.campaignTarget || b.defends === a.campaignTarget)) return true;
  if (b.campaignTarget && (a.commanderId === b.campaignTarget || a.defends === b.campaignTarget)) return true;
  if (a.side === 'npc' && b.side === 'npc' && a.houseId === b.houseId) return false;
  return isHostileStance(unitStance(w, a), unitStance(w, b));
}

export function playerControls(u) {
  return u.side === 'player';
}

/** 家の動員できる兵力（抽象値。所領・家格・成人男子から。D） */
export function houseTroops(w, houseId) {
  const h = w.houses[houseId];
  if (!h) return 0;
  const yields = holdingsOf(w, 'house', houseId).reduce((s, r) => s + (r.kind === 'honjo' ? 0 : (w.estates[r.estateId]?.annualYield ?? 0)), 0);
  const men = Object.values(w.persons).filter((p) => p.houseId === houseId && p.status === 'alive' && p.adult && p.sex !== 'female' && !p.fictionalRetainer && !p.exiled && !p.confined).length;
  const committed = activeUnits(w).filter((u) => u.houseId === houseId && u.ownerType !== 'personal').reduce((s, u) => s + u.troops, 0);
  return Math.max(0, Math.round(yields / 4 + (h.prestige ?? 30) * 0.6 + men * 8 - committed));
}

/** 義時直属の兵力：被官と個人の所領から */
export function personalTroops(w) {
  const pid = w.player.personId;
  const v = vassalsOf(w, pid, 'personal').filter((a) => w.persons[a.vassalId]?.status === 'alive').length;
  const committed = activeUnits(w).filter((u) => u.ownerType === 'personal').reduce((s, u) => s + u.troops, 0);
  return Math.max(0, Math.round(v * 8 + annualIncomeOf(w, 'person', pid) / 4 + 6 - committed));
}

export function createUnit(w, u, date) {
  w.unitSeq = (w.unitSeq ?? 0) + 1;
  const unit = {
    id: `unit_${w.unitSeq}`,
    name: u.name,
    side: u.side,
    ownerType: u.ownerType,
    ownerId: u.ownerId ?? null,
    houseId: u.houseId ?? null,
    commanderId: u.commanderId ?? null,
    troops: Math.max(1, Math.round(u.troops)),
    initialTroops: Math.max(1, Math.round(u.troops)),
    morale: u.morale ?? 70,
    training: u.training ?? 50,
    equipment: u.equipment ?? 50,
    supplies: u.supplies ?? 2,
    location: u.location,
    prevLocation: u.location,
    destination: null,
    path: [],
    progress: 0,
    order: u.order ?? 'hold',
    policy: u.policy ?? 'defend',
    fatigue: 0,
    readyAt: u.readyAt ?? null,
    status: u.readyAt != null && u.readyAt > toIndex(date) ? 'pending' : 'active',
    campaignTarget: u.campaignTarget ?? null,
    campaignUntil: u.campaignUntil ?? null,
    defends: u.defends ?? null,
    garrison: !!u.garrison,
    createdAt: { year: date.year, month: date.month },
    movedThisMonth: false,
  };
  w.units ??= [];
  w.units.push(unit);
  return unit;
}

export function disbandUnit(w, unitId) {
  const u = (w.units ?? []).find((x) => x.id === unitId);
  if (!u) throw new Error('部隊がありません。');
  if (u.side !== 'player') throw new Error('義時の指揮下の部隊ではありません。');
  u.status = 'disbanded';
  removeOccupation(w, u);
}

export function setDestination(w, unitId, nodeId) {
  const u = (w.units ?? []).find((x) => x.id === unitId);
  if (!u || !playerControls(u)) throw new Error('義時の指揮下の部隊ではありません。');
  if (!node(w, nodeId)) throw new Error('その場所には行けません。');
  if (nodeId === u.location) {
    u.destination = null;
    u.path = [];
    u.order = 'hold';
    return null;
  }
  const p = findPath(w, u.location, nodeId);
  if (!p) throw new Error('道が通じていません。');
  u.destination = nodeId;
  u.path = p.path;
  u.progress = 0;
  u.order = 'move';
  return p;
}

export function setPolicy(w, unitId, policy) {
  const u = (w.units ?? []).find((x) => x.id === unitId);
  if (!u || !playerControls(u)) throw new Error('義時の指揮下の部隊ではありません。');
  if (!POLICY_LABELS[policy]) throw new Error('方針が不正です。');
  u.policy = policy;
}

// ---------- 動員（プレイヤーの行動） ----------

/**
 * 兵を集める。source: 'personal' | 'house' | 'ally'（houseId 指定）
 * 戻り値：通知の配列
 */
export function mobilize(w, source, houseId, date) {
  const pid = w.player.personId;
  const me = w.persons[pid];
  const loc = me.location;
  if (source === 'personal') {
    const t = personalTroops(w);
    if (t < 5) return [{ text: '義時直属の兵が集まらなかった（被官や所領が足りない）。', ids: [] }];
    const u = createUnit(w, { name: `${displayName(me)}勢`, side: 'player', ownerType: 'personal', ownerId: pid, houseId: me.houseId, commanderId: pid, troops: t, location: loc, training: 55 }, date);
    return [{ text: `${displayName(me)}は直属の兵を集めた（兵力 ${u.troops}）。`, ids: [] }];
  }
  if (source === 'house') {
    const h = w.houses[me.houseId];
    const head = h.headId;
    const full = houseTroops(w, h.id);
    let t = full;
    if (head !== pid) {
      const tr = getRelation(w, head, pid).trust;
      if (tr < 50 || willingness(w, head, pid) < 45) {
        addMemory(w, pid, head, 'refused', `${displayName(w.persons[head])}が北条家の兵を貸さなかった`, date, {});
        return [{ text: `${displayName(w.persons[head])}は北条家の兵を義時に預けることを許さなかった（信頼 ${tr}）。`, ids: [head] }];
      }
      t = Math.round(full * 0.5);
    }
    if (t < 5) return [{ text: '北条家に動かせる兵が残っていない。', ids: [] }];
    const u = createUnit(w, { name: `北条勢`, side: 'player', ownerType: 'house', ownerId: h.id, houseId: h.id, commanderId: pid, troops: t, location: w.persons[head]?.location ?? loc, training: 55 }, date);
    return [{ text: `北条家の兵が義時のもとに集まった（兵力 ${u.troops}${head !== pid ? '・当主の許しを得て半数' : ''}）。`, ids: [head] }];
  }
  if (source === 'ally') {
    const h = w.houses[houseId];
    const head = h?.headId;
    if (!head || w.persons[head]?.status !== 'alive') return [{ text: '頼める家ではない。', ids: [] }];
    if (isHostileStance(h.stance, playerStance(w))) return [{ text: `${h.name}は敵方である。`, ids: [head] }];
    const will = willingness(w, head, pid);
    const t = Math.round(houseTroops(w, h.id) * 0.5);
    if (will < 40 || t < 5) {
      addMemory(w, pid, head, 'refused', `${displayName(w.persons[head])}が出兵を断った`, date, {});
      return [{ text: `${displayName(w.persons[head])}は出兵の求めに応じなかった（命令拒否）。`, ids: [head] }];
    }
    const late = will < 55;
    const readyAt = late ? toIndex(date) + randomInt(w.random, 1, 2) : null;
    const u = createUnit(w, { name: `${h.name}勢`, side: 'player', ownerType: 'ally', ownerId: h.id, houseId: h.id, commanderId: head, troops: t, location: h.baseRegionId ?? w.persons[head].location, readyAt, training: 50 }, date);
    addMemory(w, head, pid, 'service', `${displayName(w.persons[pid])}の求めで出兵した`, date, {});
    return [{ text: late ? `${displayName(w.persons[head])}は出兵を約束したが、遅れて参じるという（遅参。兵力 ${u.troops}）。` : `${displayName(w.persons[head])}が兵を率いて参じた（兵力 ${u.troops}）。`, ids: [head] }];
  }
  return [];
}

// ---------- 守備勢・追討 ----------

/** 敵方の家の本拠に守備勢を置く（義時と敵対する陣営の家のみ） */
export function ensureGarrisons(w, date) {
  const ps = playerStance(w);
  for (const h of Object.values(w.houses)) {
    const head = w.persons[h.headId];
    const g = (w.units ?? []).find((u) => u.garrison && u.houseId === h.id && u.status === 'active');
    const hostile = isHostileStance(ps, h.stance);
    if (!hostile || h.fallen || !head || head.status !== 'alive' || !h.baseRegionId || !node(w, h.baseRegionId)) {
      if (g && !g.defends) g.status = 'disbanded';
      continue;
    }
    if (!g) {
      createUnit(w, { name: `${h.name}の守備勢`, side: 'npc', ownerType: 'npc', ownerId: h.id, houseId: h.id, commanderId: head.id, troops: houseTroops(w, h.id), location: h.baseRegionId, garrison: true, policy: 'defend', training: 55 }, date);
    }
  }
}

/**
 * 追討の軍勢を起こす（politics.executeCommand から呼ばれる）
 * byId：命じた者（義時なら義時の兵と北条家・幕府の兵、裁可者なら幕府軍）
 */
export function launchCampaign(w, targetId, byId, date, opts = {}) {
  const t = w.persons[targetId];
  const pid = w.player.personId;
  const kamakura = 'region_sagami_kamakura';
  const until = toIndex(date) + 6;
  // 追討軍
  const genjiTroops = Object.values(w.houses)
    .filter((h) => h.stance === 'genji' && h.id !== t.houseId && h.headId && w.persons[h.headId]?.status === 'alive')
    .reduce((s, h) => s + houseTroops(w, h.id), 0);
  const betto = w.offices?.office_samurai_betto?.holderId;
  const commander = byId === pid ? pid : betto && w.persons[betto]?.status === 'alive' && betto !== targetId ? betto : byId;
  const army = createUnit(w, {
    name: '追討軍',
    side: commander === pid || byId === pid ? 'player' : 'bakufu',
    ownerType: 'bakufu',
    ownerId: 'bakufu',
    houseId: w.persons[commander]?.houseId,
    commanderId: commander,
    troops: Math.round(genjiTroops * (opts.share ?? 0.3)),
    location: kamakura,
    campaignTarget: targetId,
    campaignUntil: until,
    policy: 'attack',
    training: 60,
    morale: 75,
    supplies: 3,
  }, date);
  const p = findPath(w, kamakura, t.location, { stance: 'genji' });
  if (p) {
    army.destination = t.location;
    army.path = p.path;
    army.order = 'move';
  }
  // 討たれる側：本拠の守備勢と、味方する者
  let defTroops = houseTroops(w, t.houseId);
  const helpers = [];
  for (const p2 of Object.values(w.persons)) {
    if (p2.status !== 'alive' || !p2.adult || p2.id === targetId || p2.fictional) continue;
    if (w.houses[p2.houseId]?.headId !== p2.id || p2.houseId === t.houseId) continue;
    if (willingness(w, p2.id, targetId) >= 65 && willingness(w, p2.id, targetId) > willingness(w, p2.id, commander) + 15) {
      defTroops += Math.round(houseTroops(w, p2.houseId) * 0.5);
      helpers.push(p2.id);
    }
  }
  createUnit(w, {
    name: `${displayName(t)}勢`,
    side: 'npc',
    ownerType: 'npc',
    ownerId: t.houseId,
    houseId: t.houseId,
    commanderId: targetId,
    defends: targetId,
    troops: Math.max(5, defTroops),
    location: t.location,
    policy: node(w, t.location)?.terrain === 'castle' ? 'endure' : 'defend',
    training: 55,
  }, date);
  return { army, helpers, path: p };
}

// ---------- 月次処理（手順7） ----------

export function rollWeather(w, date) {
  const p = [6, 7, 8, 9].includes(date.month) ? 0.4 : 0.2;
  w.weather = { rain: nextRandom(w.random) < p, month: { year: date.year, month: date.month } };
}

function ownerPays(w, u, amount) {
  if (u.ownerType === 'personal') {
    if (w.player.wealth >= amount) {
      w.player.wealth -= amount;
      return true;
    }
    return false;
  }
  if (u.ownerType === 'bakufu') {
    if ((w.bakufu?.treasury ?? 0) >= amount) {
      w.bakufu.treasury -= amount;
      return true;
    }
    return false;
  }
  const h = w.houses[u.houseId];
  if (h && (h.treasury ?? 0) >= amount) {
    h.treasury -= amount;
    return true;
  }
  return false;
}

/** 補給線：味方の押さえる地を通って、3つ以内の道のりで味方の地につながっているか */
export function supplyLineOk(w, u) {
  const st = unitStance(w, u);
  const friendly = (id) => {
    const s = nodeStance(w, id);
    return s === st || (st === 'genji' && s === 'genji');
  };
  if (friendly(u.location) && !isHostileStance(st, nodeStance(w, u.location))) return true;
  const adj = graph(w);
  let frontier = [u.location];
  const seen = new Set(frontier);
  for (let d = 0; d < 3; d++) {
    const next = [];
    for (const c of frontier) {
      for (const { to } of adj[c] ?? []) {
        if (seen.has(to)) continue;
        seen.add(to);
        if (isHostileStance(st, nodeStance(w, to))) continue;
        if (friendly(to)) return true;
        next.push(to);
      }
    }
    frontier = next;
  }
  return false;
}

function commanderWill(w, u) {
  return u.commanderId ? willingness(w, u.commanderId, w.player.personId) : 50;
}

export function stepMilitary(w, date, notify) {
  rollWeather(w, date);
  ensureGarrisons(w, date);
  const pid = w.player.personId;
  const kills = [];

  for (const u of w.units ?? []) {
    u.movedThisMonth = false;
    u.arrivedFrom = null;
    if (u.status === 'pending' && u.readyAt != null && toIndex(date) >= u.readyAt) {
      u.status = 'active';
      notify(`遅れていた${u.name}が到着しました（兵力 ${u.troops}）。`, [u.commanderId]);
    }
    if (u.commanderId && w.persons[u.commanderId]?.status !== 'alive' && u.status === 'active') {
      // 大将を失った軍勢は崩れる
      u.status = 'routed';
      removeOccupation(w, u);
    }
  }

  // 命令拒否・離反・寝返り（協力御家人の軍勢）
  for (const u of activeUnits(w).filter((x) => x.side === 'player' && x.ownerType === 'ally' && x.status === 'active')) {
    const will = commanderWill(w, u);
    const r = getRelation(w, u.commanderId, pid);
    if (will < 20 || (r.fear >= 60 && r.grudge >= 40 && nextRandom(w.random) < 0.3)) {
      u.side = 'npc';
      u.ownerType = 'npc';
      u.destination = null;
      u.path = [];
      u.order = 'hold';
      notify(`${displayName(w.persons[u.commanderId])}の軍勢が義時の指揮を離れました（離反）。`, [u.commanderId]);
      continue;
    }
    if (will < 30 && u.order === 'move') {
      u.order = 'hold';
      u.path = [];
      u.destination = null;
      notify(`${displayName(w.persons[u.commanderId])}は進軍の命令に従いませんでした（命令拒否）。`, [u.commanderId]);
    }
  }

  // 移動
  for (const u of activeUnits(w).filter((x) => x.status === 'active' && x.path?.length)) {
    if (u.order !== 'move') continue;
    let budget = DAYS_PER_MONTH * (u.troops > 200 ? 0.8 : 1) * (1 - u.fatigue / 250);
    let travelled = 0;
    while (u.path.length && budget > 0) {
      const next = u.path[0];
      const e = (graph(w)[u.location] ?? []).find((x) => x.to === next)?.e;
      if (!e) {
        u.path = [];
        break;
      }
      let need = edgeDays(w, e, date) - u.progress;
      if (isHostileStance(unitStance(w, u), nodeStance(w, next))) need *= 1.3;
      // 海路は冬に嵐に遭うことがある
      if (e.kind === 'sea' && isWinter(date) && nextRandom(w.random) < 0.15) {
        u.troops = Math.round(u.troops * 0.85);
        notify(`${u.name}は海路で嵐に遭い、兵を失いました。`, [u.commanderId]);
      }
      if (need > budget) {
        u.progress += budget;
        travelled += budget;
        budget = 0;
        break;
      }
      budget -= need;
      travelled += need;
      u.progress = 0;
      u.prevLocation = u.location;
      u.arrivedFrom = e;
      u.location = next;
      u.path.shift();
      u.movedThisMonth = true;
      // 敵地を通れば消耗する
      if (isHostileStance(unitStance(w, u), nodeStance(w, next))) u.troops = Math.round(u.troops * 0.97);
      // 敵の軍勢がいれば止まる
      if (unitsAt(w, next).some((x) => x !== u && hostileUnits(w, u, x))) {
        u.path = [];
        break;
      }
    }
    if (!u.path.length) {
      u.order = 'hold';
      u.destination = null;
    }
    u.fatigue = Math.min(100, u.fatigue + travelled / 2);
  }
  for (const u of activeUnits(w)) if (!u.movedThisMonth && u.status === 'active') u.fatigue = Math.max(0, u.fatigue - 25);

  // 補給
  for (const u of activeUnits(w).filter((x) => x.status === 'active')) {
    const upkeep = Math.ceil(u.troops / 20);
    const line = u.garrison || supplyLineOk(w, u);
    if (line && ownerPays(w, u, upkeep)) {
      u.supplies = Math.min(3, u.supplies + 0.5);
    } else {
      u.supplies -= 1;
    }
    if (u.supplies <= 0) {
      u.supplies = 0;
      u.morale = Math.max(0, u.morale - 15);
      u.troops = Math.round(u.troops * 0.92);
      if (u.side === 'player') notify(`${u.name}は兵糧が尽き、士気が落ちて逃亡する兵が出ています。`, [u.commanderId]);
    }
  }

  // 戦闘
  const nodes = [...new Set(activeUnits(w).filter((x) => x.status === 'active').map((x) => x.location))];
  for (const nid of nodes) {
    const here = unitsAt(w, nid);
    const groups = groupSides(w, here);
    if (groups.length < 2) continue;
    const [A, B] = groups;
    resolveBattle(w, nid, A, B, date, notify, kills);
  }

  // 籠城勢が敵のいない間に態勢を整える
  for (const u of activeUnits(w).filter((x) => x.status === 'active')) {
    if (u.morale < 70 && !unitsAt(w, u.location).some((x) => hostileUnits(w, u, x))) u.morale = Math.min(70, u.morale + 5);
  }

  // NPC の守備勢：隣に弱い敵がいれば打って出る
  for (const g of activeUnits(w).filter((x) => x.side === 'npc' && x.garrison && x.status === 'active')) {
    const cmd = w.persons[g.commanderId];
    if ((cmd?.personality?.riskTolerance ?? 50) < 50) continue;
    for (const { to } of graph(w)[g.location] ?? []) {
      const foes = unitsAt(w, to).filter((x) => hostileUnits(w, g, x));
      const foeTroops = foes.reduce((s, x) => s + x.troops, 0);
      if (foes.length && g.troops >= foeTroops * 1.3) {
        g.prevLocation = g.location;
        g.location = to;
        g.movedThisMonth = true;
        notify(`${g.name}が城を出て、${node(w, to).name}の${foes.map((f) => f.name).join('・')}に攻めかかりました。`, [g.commanderId]);
        resolveBattle(w, to, groupSides(w, unitsAt(w, to))[0], groupSides(w, unitsAt(w, to))[1] ?? [], date, notify, kills);
        break;
      }
    }
  }

  // 一時占拠
  updateOccupation(w, date);

  // 追討の終わり
  for (const u of activeUnits(w).filter((x) => x.campaignTarget)) {
    const t = w.persons[u.campaignTarget];
    const done = !t || t.status !== 'alive' || t.confined || t.exiled;
    const expired = u.campaignUntil != null && toIndex(date) > u.campaignUntil;
    if (done || expired) {
      u.status = 'disbanded';
      removeOccupation(w, u);
      if (expired && !done) notify(`${displayName(t)}の追討は期限を迎え、追討軍は引き揚げました（不首尾）。`, [t.id]);
    } else if (u.status === 'active' && u.location !== t.location && !u.path.length && u.side !== 'player') {
      const p = findPath(w, u.location, t.location, { stance: 'genji' });
      if (p) {
        u.path = p.path;
        u.destination = t.location;
        u.order = 'move';
      }
    }
  }
  for (const u of w.units ?? []) {
    if (u.defends && (w.persons[u.defends]?.status !== 'alive' || w.persons[u.defends]?.confined)) u.status = 'disbanded';
  }
  // 片付け：解散・壊滅した部隊は記録を残さない
  w.units = (w.units ?? []).filter((u) => u.status === 'active' || u.status === 'pending');
  return kills;
}

function groupSides(w, units) {
  const groups = [];
  for (const u of units) {
    const g = groups.find((gr) => !hostileUnits(w, gr[0], u));
    if (g) g.push(u);
    else groups.push([u]);
  }
  return groups.sort((a, b) => b.reduce((s, x) => s + x.troops, 0) - a.reduce((s, x) => s + x.troops, 0)).slice(0, 2);
}

function lead(units) {
  return units.slice().sort((a, b) => b.troops - a.troops)[0];
}

function cmdFactor(w, u) {
  const c = w.persons[u.commanderId];
  if (!c) return 0.85;
  return 0.8 + ((c.stats.leadership ?? 40) * 0.5 + (c.stats.military ?? 40) * 0.5) / 250;
}

/** 戦闘力。方針・地形・天候・疲労・兵糧・情報・奇襲を加味する */
function power(w, units, role, policy, ctx) {
  const n = node(w, ctx.nodeId);
  let p = units.reduce((s, u) => s + u.troops * (u.morale / 100) * (0.7 + u.training / 200) * cmdFactor(w, u) * (1 - u.fatigue / 200) * (u.supplies <= 0 ? 0.7 : 1), 0);
  if (role === 'defender') {
    if (n?.terrain === 'castle') p *= 1.5;
    else if (n?.terrain === 'mountain') p *= 1.25;
  } else if (ctx.viaRiver) p *= 0.85;
  if (policy === 'attack') p *= 1.15;
  if (policy === 'defend' && role === 'defender') p *= 1.15;
  if (ctx.rain) p *= policy === 'attack' ? 0.9 : 1;
  if (ctx.surprise) p *= 1.6;
  if (ctx.surpriseFail) p *= 0.8;
  if (ctx.info === 'なし') p *= 0.9;
  if (ctx.info === '高') p *= 1.05;
  return p * (0.85 + nextRandom(w.random) * 0.3);
}

/** 退く先：来た道を戻るか、敵のいない味方の地。なければ散り散りになる */
function retreatTo(w, u, foes = []) {
  const st = unitStance(w, u);
  const foeFrom = new Set(foes.map((f) => f.prevLocation));
  const back = u.prevLocation && u.prevLocation !== u.location ? u.prevLocation : null;
  const options = (graph(w)[u.location] ?? [])
    .map((x) => x.to)
    .filter((id) => !unitsAt(w, id).some((x) => hostileUnits(w, u, x)) && !foeFrom.has(id))
    .map((id) => ({ id, score: (id === back ? 3 : 0) + (nodeStance(w, id) === st ? 2 : 0) - (isHostileStance(st, nodeStance(w, id)) ? 3 : 0) }))
    .sort((a, b) => b.score - a.score);
  if (options.length) {
    u.location = options[0].id;
    u.path = [];
    u.order = 'hold';
  } else {
    u.status = 'routed';
    removeOccupation(w, u);
  }
}

export function resolveBattle(w, nodeId, A, B, date, notify, kills) {
  if (!A?.length || !B?.length) return null;
  const n = node(w, nodeId);
  const place = n?.name ?? nodeId;
  // 攻め手：今月動いて来た側。守り手：もとからいた側
  const aMoved = A.some((u) => u.movedThisMonth);
  const bMoved = B.some((u) => u.movedThisMonth);
  const [att, def] = aMoved && !bMoved ? [A, B] : bMoved && !aMoved ? [B, A] : [A, B];
  const la = lead(att);
  const ld = lead(def);
  const pa = la.policy;
  const pd = ld.policy;
  const pid = w.player.personId;
  const names = (g) => g.map((u) => u.name).join('・');
  const sum = (g) => g.reduce((s, u) => s + u.troops, 0);
  const report = { nodeId, attacker: names(att), defender: names(def), result: null };

  // 退却：戦わずに退く
  for (const [g, foe, pol] of [[att, def, pa], [def, att, pd]]) {
    if (pol === 'retreat') {
      const pursuit = lead(foe).policy === 'attack';
      for (const u of g) {
        u.troops = Math.round(u.troops * (pursuit ? 0.9 : 0.97));
        retreatTo(w, u, foe);
      }
      notify(`${place}：${names(g)}は戦わずに退きました${pursuit ? '（追撃を受けて兵を失う）' : ''}。`, g.map((u) => u.commanderId));
      report.result = 'retreat';
      return report;
    }
  }

  // 交渉：相手の大将がこちらに好意的か、兵力差が大きければ停戦・降伏
  for (const [g, foe, pol] of [[att, def, pa], [def, att, pd]]) {
    if (pol !== 'negotiate') continue;
    const me = lead(g);
    const them = lead(foe);
    const will = them.commanderId && me.commanderId ? willingness(w, them.commanderId, me.commanderId) : 30;
    const ratio = sum(foe) / Math.max(1, sum(g));
    if (will >= 45 || ratio < 0.5) {
      const surrender = ratio < 0.35 && !foe.some((u) => u.defends && u.defends === u.commanderId && w.persons[u.commanderId]?.personality?.honor > 80);
      for (const u of foe) {
        if (surrender && u.commanderId && u.commanderId !== pid) confinePerson(w, u.commanderId, date, me.commanderId);
        u.status = surrender ? 'disbanded' : u.status;
        if (!surrender) retreatTo(w, u, g);
      }
      notify(surrender ? `${place}：${names(foe)}は降伏しました。大将は捕らえられ、幽閉されます。` : `${place}：交渉がまとまり、${names(foe)}は兵を引きました（停戦）。`, foe.map((u) => u.commanderId));
      report.result = surrender ? 'surrender' : 'truce';
      return report;
    }
  }

  // 包囲・持久：城の守り手は決戦を避け、攻め手は兵糧を削られる
  if (n?.terrain === 'castle' && (pd === 'endure' || pa === 'siege')) {
    for (const u of def) {
      u.supplies -= 1;
      u.morale -= pa === 'siege' ? 10 : 4;
    }
    for (const u of att) {
      u.troops = Math.round(u.troops * 0.97);
      u.supplies -= pd === 'endure' ? 0.5 : 0;
      u.fatigue = Math.min(100, u.fatigue + 10);
    }
    const fallen = def.every((u) => u.supplies <= 0 || u.morale < 20);
    if (fallen) {
      for (const u of def) {
        if (u.commanderId && u.commanderId !== pid) confinePerson(w, u.commanderId, date, la.commanderId);
        u.status = 'disbanded';
      }
      notify(`${place}：兵糧の尽きた${names(def)}は城を開いて降伏しました。`, def.map((u) => u.commanderId));
      report.result = 'fell';
      return report;
    }
    notify(`${place}：${names(att)}が${names(def)}の籠る城を囲んでいます（守り手の兵糧 残り${Math.max(0, Math.min(...def.map((u) => u.supplies)))}か月）。`, [la.commanderId, ld.commanderId]);
    report.result = 'siege';
    return report;
  }

  // 夜襲
  const ctxA = { nodeId, rain: w.weather?.rain, viaRiver: la.arrivedFrom?.kind === 'river' };
  const ctxD = { nodeId, rain: w.weather?.rain };
  for (const [g, ctx, foe] of [[att, ctxA, def], [def, ctxD, att]]) {
    if (lead(g).policy !== 'night') continue;
    const c = w.persons[lead(g).commanderId];
    const foeC = w.persons[lead(foe).commanderId];
    const knowBonus = lead(g).side === 'player' && foeC && infoLevelAbout(w, foeC.id).level === '高' ? 0.15 : 0;
    const chance = 0.3 + (c?.stats.intellect ?? 40) / 300 + knowBonus - (foeC?.personality?.caution ?? 50) / 400;
    if (nextRandom(w.random) < chance) ctx.surprise = true;
    else ctx.surpriseFail = true;
  }
  // 情報：義時側は、敵将についての情報の確度に左右される
  for (const [g, ctx, foe] of [[att, ctxA, def], [def, ctxD, att]]) {
    if (lead(g).side === 'player' && lead(foe).commanderId) ctx.info = infoLevelAbout(w, lead(foe).commanderId).level;
  }

  let pA = power(w, att, 'attacker', pa, ctxA);
  let pD = power(w, def, 'defender', pd, ctxD);
  const ratio = pA / (pA + pD);
  const attWins = ratio >= 0.5;
  const [win, lose] = attWins ? [att, def] : [def, att];
  const d = Math.abs(ratio - 0.5) * 2;
  const loserLoss = 0.15 + 0.4 * d;
  const winnerLoss = Math.max(0.03, 0.12 - 0.08 * d) * (lead(win).policy === 'attack' ? 1.2 : 1);
  const before = { win: sum(win), lose: sum(lose) };
  for (const u of win) {
    u.troops = Math.max(1, Math.round(u.troops * (1 - winnerLoss)));
    u.morale = Math.min(100, u.morale + 5);
  }
  const routedCmds = [];
  for (const u of lose) {
    u.troops = Math.round(u.troops * (1 - loserLoss));
    u.morale = Math.max(0, u.morale - 20 - 20 * d);
    if (u.troops < u.initialTroops * 0.3 || d > 0.6) {
      u.status = 'routed';
      removeOccupation(w, u);
      if (u.commanderId) routedCmds.push(u);
    } else {
      retreatTo(w, u, win);
    }
  }
  let fate = '';
  for (const u of routedCmds) {
    const c = w.persons[u.commanderId];
    const r = nextRandom(w.random);
    if (r < 0.25) {
      kills.push({ personId: c.id, death: { kind: 'battle', cause: `${place}の戦いで討死`, historical: false } });
      fate += ` ${displayName(c)}は討ち取られた。`;
    } else if (r < 0.5 && c.id !== pid) {
      confinePerson(w, c.id, date, lead(win).commanderId);
      fate += ` ${displayName(c)}は捕らえられた。`;
    } else {
      fate += ` ${displayName(c)}は落ち延びた。`;
    }
  }
  const tag = ctxA.surprise || ctxD.surprise ? '（夜襲が功を奏した）' : ctxA.surpriseFail || ctxD.surpriseFail ? '（夜襲は見破られた）' : '';
  notify(
    `${place}の戦い：${names(att)}（兵力 ${attWins ? before.win : before.lose}）が${names(def)}（兵力 ${attWins ? before.lose : before.win}）を攻め、${names(win)}が勝ちました${tag}。${names(lose)}の損害は大きく${routedCmds.length ? '、軍勢は崩れました' : '、退きました'}。${fate}${w.weather?.rain ? '（雨）' : ''}`,
    [la.commanderId, ld.commanderId].filter(Boolean)
  );
  // 敗れた側の大将は勝者を恨み、勝った側は功を立てる
  if (la.commanderId && ld.commanderId) {
    const wc = lead(win).commanderId;
    const lc = lead(lose).commanderId;
    if (w.persons[lc]?.status === 'alive') addMemory(w, lc, wc, 'humiliation', `${place}の戦いで敗れた`, date, { grudge: 15 });
    const kd = w.houses.house_minamoto_kawachi?.headId;
    if (wc === pid && kd && kd !== pid && w.persons[kd]?.status === 'alive' && isHostileStance(playerStance(w), unitStance(w, lead(lose)))) {
      addMemory(w, kd, pid, 'merit', `${place}の戦いで勝った`, date, { trust: 4 });
    }
  }
  report.result = attWins ? 'attacker' : 'defender';
  return report;
}

// ---------- 一時占拠（仕様書 8-1） ----------

function unitHolder(u) {
  if (u.ownerType === 'personal') return { holderType: 'person', holderId: u.ownerId };
  if (u.ownerType === 'bakufu') return { holderType: 'bakufu', holderId: null };
  return { holderType: 'house', holderId: u.houseId };
}

export function updateOccupation(w, date) {
  for (const u of activeUnits(w).filter((x) => x.status === 'active' && x.side !== 'npc')) {
    const n = node(w, u.location);
    if (!n) continue;
    for (const e of Object.values(w.estates ?? {})) {
      if (e.regionId !== u.location) continue;
      const eff = rightsOf(w, e.id).find((r) => r.kind === 'effective');
      if (!eff || eff.holderType !== 'house') continue;
      const hs = w.houses[eff.holderId]?.stance;
      if (!isHostileStance(unitStance(w, u), hs) && !(u.campaignTarget && w.persons[u.campaignTarget]?.houseId === eff.holderId)) continue;
      if (rightsOf(w, e.id).some((r) => r.kind === 'occupation' && r.unitId === u.id)) continue;
      const r = addRight(w, e.id, { kind: 'occupation', ...unitHolder(u), certainty: 'D', note: `${u.name}による一時占拠` }, date);
      r.unitId = u.id;
    }
  }
  // 軍勢が去った地の一時占拠は解ける
  for (const r of w.landRights ?? []) {
    if (r.end || r.kind !== 'occupation') continue;
    const u = (w.units ?? []).find((x) => x.id === r.unitId && x.status === 'active');
    if (!u || u.location !== w.estates[r.estateId]?.regionId) r.end = { year: date.year, month: date.month, reason: 'withdrawn' };
  }
}

function removeOccupation(w, u) {
  for (const r of w.landRights ?? []) if (!r.end && r.kind === 'occupation' && r.unitId === u.id) r.end = { year: w.calendar.year, month: w.calendar.month, reason: 'withdrawn' };
}

export function describeUnit(w, u) {
  const c = w.persons[u.commanderId];
  return `${u.name}（${OWNER_LABELS[u.ownerType] || w.houses[u.houseId]?.name || ''}・大将 ${c ? displayName(c) : '—'}・兵力 ${u.troops}）`;
}

export function formatPathDays(p) {
  return p ? `${p.days}日・危険${p.danger}` : '道なし';
}

export { formatDate };
