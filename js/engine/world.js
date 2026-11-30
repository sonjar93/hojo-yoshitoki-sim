// シナリオデータから初期ワールドを作る。

import { initCourt } from './court.js';
import { GAME_VERSION, SCHEMA_VERSION } from './constants.js';
import { compareMonth, monthKey } from './calendar.js';
import { createRandomState, seedFrom } from './rng.js';
import { activationMonth, ageAt } from './persons.js';
import { instantiateOffices } from './politics.js';
import { instantiateLand } from './economy.js';
import { seedKnowledge } from './intel.js';

export function deepClone(v) {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}

export function isAdultAt(person, date, rules) {
  if (person.comingOfAge && person.comingOfAge.year != null) {
    return compareMonth(person.comingOfAge, date) <= 0;
  }
  const age = ageAt(person, date);
  if (age == null) return true; // 生年不詳で活動している人物は成人として扱う
  const threshold =
    person.comingOfAgeAge ?? (person.sex === 'female' ? rules.comingOfAgeFemale : rules.comingOfAgeMale);
  return age.value >= threshold;
}

/**
 * 人物が登場する年月。生年が分かれば出生年月、生年不詳で後年に記録に現れる人物は appearance。
 * 生年不詳で開始時から活動している人物は null（開始時点で存在）。
 */
export function presenceMonth(person) {
  // 時代の変わり目に登場する人物（年代別の御家人）は、生年にかかわらず登場の年月から物語に加わる
  if (person.appearance?.era) return { year: person.appearance.year, month: person.appearance.month };
  const act = activationMonth(person);
  if (act) return act;
  if (person.appearance) return { year: person.appearance.year, month: person.appearance.month };
  return null;
}

/** シナリオ上の人物を、指定年月時点の状態に初期化する（新規開始・旧セーブへの人物追加で共用） */
export function instantiatePerson(src, date, rules, w = null) {
  const p = deepClone(src);
  p.status = 'unborn';
  p.death = null;
  p.adult = false;
  p.historyDiverged = false;
  p.exp = {};
  p.location = p.residence ?? null;
  p.memory = [];
  delete p.spouseIds; // 婚姻は world.marriages で管理する（schema 2）

  const pres = presenceMonth(p);
  if (p.historicalDeath && compareMonth(p.historicalDeath, date) < 0) {
    p.status = 'dead';
    p.death = { ...p.historicalDeath, historical: true };
  } else if (pres == null) {
    p.status = p.presentAtStart === false ? 'unborn' : 'alive';
  } else if (compareMonth(pres, date) <= 0) {
    p.status = 'alive';
  }
  // 条件付き出生（婚姻が前提の子）で、時期が過ぎているのに条件を満たさない場合は生まれない
  if (p.status === 'alive' && p.birthCondition && w && !conditionHolds(w, p)) {
    p.status = 'unborn';
    p.birthCancelled = true;
  }
  p.adult = p.status === 'unborn' ? false : isAdultAt({ ...p, status: 'alive' }, date, rules);
  return p;
}

function conditionHolds(w, p) {
  const [a, b] = p.birthCondition.marriageOf ?? [];
  return (w.marriages ?? []).some((m) => (m.husbandId === a && m.wifeId === b) || (m.husbandId === b && m.wifeId === a));
}

/** 指定年月までに確定している史実の婚姻・主従・陣営をワールドに反映する */
export function applyScenarioStructures(w, scenario, date) {
  w.marriages ??= [];
  w.allegiances ??= [];
  w.eventState ??= { fired: {} };
  for (const m of scenario.marriages ?? []) {
    if (m.playerChoice) continue; // 義時の婚姻は史実でも自動では成立させない
    if (w.marriages.some((x) => x.id === m.id)) continue;
    if (!w.persons[m.husbandId] || !w.persons[m.wifeId]) continue;
    if (m.start && compareMonth(m.start, date) > 0) continue;
    w.marriages.push({ ...deepClone(m), end: null, historical: true, inGame: false });
    w.eventState.fired[`marriage:${m.id}`] = true;
  }
  for (const a of scenario.allegiances ?? []) {
    if (w.allegiances.some((x) => x.id === a.id)) continue;
    if (!w.persons[a.vassalId]) continue;
    if (a.since && compareMonth(a.since, date) > 0) continue;
    w.allegiances.push({ ...deepClone(a), end: null });
  }
  for (const h of Object.values(w.houses)) {
    for (const c of h.stanceChanges ?? []) {
      if (compareMonth(c, date) <= 0) {
        h.stance = c.stance;
        w.eventState.fired[`stance:${h.id}:${c.year}-${c.month}`] = true;
      }
    }
  }
}

export function createWorld(scenario, opts = {}) {
  const meta = scenario.meta;
  const start = { year: meta.start.year, month: meta.start.month };
  const seedInput = opts.seed ?? Date.now();
  const seed = typeof seedInput === 'number' ? seedInput >>> 0 : seedFrom(seedInput);
  const rules = meta.rules;

  const houses = {};
  for (const h of scenario.houses) houses[h.id] = deepClone(h);
  const regions = {};
  for (const r of scenario.regions ?? []) regions[r.id] = deepClone(r);

  const world = {
    meta: {
      gameVersion: GAME_VERSION,
      schemaVersion: SCHEMA_VERSION,
      scenarioId: meta.id,
      scenarioVersion: meta.version,
      createdAt: opts.now ?? new Date().toISOString(),
    },
    rules: deepClone(rules),
    calendar: start,
    lastCommittedMonth: monthKey(start),
    random: createRandomState(seed),
    persons: {},
    houses,
    regions,
    sources: deepClone(scenario.sources ?? []),
    marriages: [],
    allegiances: [],
    relationships: {},
    factions: [],
    alliances: [],
    npcState: {},
    npcLog: [],
    offices: {},
    recommendations: [],
    pledges: [],
    purges: [],
    bakufu: { treasury: 0 },
    player: {
      personId: meta.playerPersonId,
      maxActionPoints: rules.maxActionPoints,
      actionPoints: rules.maxActionPoints,
      reservedActions: [],
      wealth: rules.startingWealth ?? 20,
      negotiations: [],
      marriageCandidates: [],
      offers: [],
      ledger: [],
      residence: null,
    },
    log: [],
    logSeq: 0,
    notifications: [],
    eventState: { fired: {}, events: {}, flags: {} },
    kamakuraLordId: null,
    gameOver: null,
  };

  for (const src of scenario.persons) world.persons[src.id] = instantiatePerson(src, start, rules);
  applyScenarioStructures(world, scenario, start);
  // 婚姻が前提の子の判定は、婚姻を反映した後に行う
  for (const src of scenario.persons) {
    if (src.birthCondition) world.persons[src.id] = instantiatePerson(src, start, rules, world);
  }
  instantiateOffices(scenario, start, world);
  instantiateLand(scenario, start, world);
  world.mapEdges = deepClone(scenario.map?.edges ?? []);
  world.mapImage = deepClone(scenario.map?.image ?? null);
  world.units = [];
  initCourt(world, start);
  world.info = [];
  world.devReveal = false;
  seedKnowledge(world, start);
  world.scenarioMarriages = deepClone((scenario.marriages ?? []).filter((m) => m.start && compareMonth(m.start, start) > 0));

  addLog(world, start, 'system', meta.openingText ?? 'ゲームを開始しました。', [meta.playerPersonId]);
  world.notifications = world.log.slice();
  return world;
}

export function addLog(world, date, type, text, personIds = [], extra = {}) {
  world.logSeq = (world.logSeq ?? 0) + 1;
  const entry = {
    id: `log_${world.logSeq}`,
    date: { year: date.year, month: date.month },
    type,
    text,
    personIds,
    ...extra,
  };
  world.log.push(entry);
  return entry;
}

export function player(world) {
  return world.persons[world.player.personId];
}

/** 画面に出してよい人物（未出生・未登場は除外：仕様書 3-2） */
export function visiblePersons(world) {
  return Object.values(world.persons).filter((p) => p.status !== 'unborn');
}
