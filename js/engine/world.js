// シナリオデータから初期ワールドを作る。

import { GAME_VERSION, SCHEMA_VERSION } from './constants.js';
import { compareMonth, monthKey } from './calendar.js';
import { createRandomState, seedFrom } from './rng.js';
import { activationMonth, ageAt } from './persons.js';

export function deepClone(v) {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}

function isAdultAt(person, date, rules) {
  if (person.comingOfAge && person.comingOfAge.year != null) {
    return compareMonth(person.comingOfAge, date) <= 0;
  }
  const age = ageAt(person, date);
  if (age == null) return true; // 生年不詳で開始時に活動している人物は成人として扱う
  const threshold =
    person.comingOfAgeAge ?? (person.sex === 'female' ? rules.comingOfAgeFemale : rules.comingOfAgeMale);
  return age.value >= threshold;
}

export function createWorld(scenario, opts = {}) {
  const meta = scenario.meta;
  const start = { year: meta.start.year, month: meta.start.month };
  const seedInput = opts.seed ?? Date.now();
  const seed = typeof seedInput === 'number' ? seedInput >>> 0 : seedFrom(seedInput);
  const rules = meta.rules;

  const persons = {};
  for (const src of scenario.persons) {
    const p = deepClone(src);
    p.status = 'unborn';
    p.death = null;
    p.adult = false;
    p.historyDiverged = false;
    p.exp = {};
    p.location = p.residence ?? null;
    p.memory = [];

    const act = activationMonth(p);
    if (p.historicalDeath && compareMonth(p.historicalDeath, start) < 0) {
      // 開始前に死去した人物（家系図用）
      p.status = 'dead';
      p.death = { ...p.historicalDeath, historical: true };
    } else if (act == null) {
      p.status = p.presentAtStart === false ? 'unborn' : 'alive';
    } else if (compareMonth(act, start) <= 0) {
      p.status = 'alive';
    }
    p.adult = p.status === 'unborn' ? false : isAdultAt({ ...p, status: 'alive' }, start, rules);
    persons[p.id] = p;
  }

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
    persons,
    houses,
    regions,
    sources: deepClone(scenario.sources ?? []),
    player: {
      personId: meta.playerPersonId,
      maxActionPoints: rules.maxActionPoints,
      actionPoints: rules.maxActionPoints,
      reservedActions: [],
    },
    log: [],
    logSeq: 0,
    notifications: [],
    eventState: { fired: {} },
    gameOver: null,
  };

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

/** 画面に出してよい人物（未出生は除外：仕様書 3-2） */
export function visiblePersons(world) {
  return Object.values(world.persons).filter((p) => p.status !== 'unborn');
}

export { isAdultAt };
