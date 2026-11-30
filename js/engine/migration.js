// セーブデータの互換性処理（仕様書 2-3）
// MIGRATIONS[n] は schemaVersion n のワールドを n+1 に変換する関数 (world, ctx) => world。
// ctx.scenario があれば、旧セーブに無いシナリオ上の人物・家の項目・史実の婚姻を補う。
// 変換は必ず複製に対して行い、元データは保存層がバックアップしてから渡す。

import { SCHEMA_VERSION } from './constants.js';
import { applyScenarioStructures, deepClone, instantiatePerson } from './world.js';
import { instantiateOffices } from './politics.js';
import { instantiateLand } from './economy.js';
import { seedKnowledge } from './intel.js';
import { compareMonth } from './calendar.js';
import { initCourt, courtData, applyRankEvent } from './court.js';
import { markLegacyEvents, eraDefs } from './events.js';
import { recordAppointment } from './appointments.js';
import { establishOffices } from './politics.js';
import { courtData as courtDefs } from './court.js';

const HOUSE_DEFAULTS = { prestige: 30, stance: 'neutral', surname: '', heirId: null };
const RULE_DEFAULTS = { startingWealth: 20, monthlyAllowance: 4, monthlyAllowanceHead: 10 };

/** schema 1 → 2：婚姻・主従・関係値・人物の記憶（Phase 2） */
function migrate1to2(w, ctx = {}) {
  const sc = ctx.scenario;
  // 婚姻：人物ごとの spouseIds を婚姻レコードに変換
  w.marriages = [];
  const seen = new Set();
  for (const p of Object.values(w.persons)) {
    for (const s of p.spouseIds ?? []) {
      const key = [p.id, s].sort().join('|');
      if (seen.has(key) || !w.persons[s]) continue;
      seen.add(key);
      const husband = p.sex === 'female' ? s : p.id;
      const wife = husband === p.id ? s : p.id;
      const def = sc?.marriages?.find((m) => m.husbandId === husband && m.wifeId === wife);
      w.marriages.push({
        id: def?.id ?? `marriage_migrated_${seen.size}`,
        husbandId: husband,
        wifeId: wife,
        start: def?.start ?? null,
        end: null,
        certainty: def?.certainty ?? 'B',
        historical: true,
        inGame: false,
        note: def?.note ?? '旧セーブから移行',
      });
    }
    delete p.spouseIds;
    p.memory ??= [];
  }
  w.relationships ??= {};
  w.allegiances ??= [];

  w.rules = { ...RULE_DEFAULTS, ...(sc?.meta?.rules ?? {}), ...w.rules };
  w.player.reservedActions = (w.player.reservedActions ?? []).map((r) => (typeof r === 'string' ? { actionId: r } : r));
  w.player.wealth ??= w.rules.startingWealth;
  w.player.negotiations ??= [];
  w.player.marriageCandidates ??= [];

  // 家：新しい項目を補う
  for (const h of Object.values(w.houses)) {
    const def = sc?.houses?.find((x) => x.id === h.id) ?? {};
    for (const [k, v] of Object.entries(HOUSE_DEFAULTS)) if (h[k] === undefined) h[k] = def[k] ?? v;
    if (h.stanceChanges === undefined && def.stanceChanges) h.stanceChanges = deepClone(def.stanceChanges);
  }

  if (sc) {
    // 旧セーブに無い家・人物を、現在の年月に合わせた状態で追加
    for (const h of sc.houses) if (!w.houses[h.id]) w.houses[h.id] = deepClone(h);
    const added = [];
    for (const src of sc.persons) {
      if (w.persons[src.id]) continue;
      w.persons[src.id] = instantiatePerson(src, w.calendar, w.rules);
      added.push(src.id);
    }
    applyScenarioStructures(w, sc, w.calendar);
    for (const id of added) {
      const src = sc.persons.find((x) => x.id === id);
      if (src.birthCondition) w.persons[id] = instantiatePerson(src, w.calendar, w.rules, w);
    }
    w.scenarioMarriages = deepClone((sc.marriages ?? []).filter((m) => m.start && compareMonth(m.start, w.calendar) > 0));
    // 既存人物にも、新しく追加されたシナリオ項目（移動予定など）を補う
    for (const src of sc.persons) {
      const p = w.persons[src.id];
      if (!p) continue;
      for (const k of ['scheduledMoves', 'birthCondition', 'appearance', 'historicalHint', 'knownAliveUntil']) {
        if (p[k] === undefined && src[k] !== undefined) p[k] = deepClone(src[k]);
      }
      if (src.familyNote && p.familyNote !== src.familyNote) p.familyNote = src.familyNote;
    }
    // 過去の移動予定は「処理済み」とみなす（移行で過去の通知を出さない）
    for (const p of Object.values(w.persons)) {
      for (const mv of p.scheduledMoves ?? []) {
        const id = `move:${p.id}:${mv.year}-${mv.month}`;
        if (compareMonth(mv, w.calendar) <= 0 && !w.eventState.fired[id]) {
          w.eventState.fired[id] = true;
          if (p.status === 'alive' && p.id !== w.player.personId) p.location = mv.location;
        }
      }
    }
    w.meta.scenarioVersion = sc.meta.version;
  } else {
    w.scenarioMarriages ??= [];
  }
  return w;
}

/** schema 2 → 3：NPCの意思決定・派閥・同盟・申し入れ（Phase 3） */
function migrate2to3(w) {
  w.factions ??= [];
  w.alliances ??= [];
  w.npcState ??= {};
  w.npcLog ??= [];
  w.player.offers ??= [];
  return w;
}

/** schema 3 → 4：役職・影響力・推挙・支持の約束・粛清の記録（Phase 4） */
function migrate3to4(w, ctx = {}) {
  w.recommendations ??= [];
  w.pledges ??= [];
  w.purges ??= [];
  if (!w.offices || !Object.keys(w.offices).length) {
    if (ctx.scenario) {
      // 旧セーブ：シナリオに三善康信など新しい人物があれば補ってから、現時点の役職を設ける
      for (const h of ctx.scenario.houses) if (!w.houses[h.id]) w.houses[h.id] = deepClone(h);
      for (const r of ctx.scenario.regions ?? []) if (!w.regions[r.id]) w.regions[r.id] = deepClone(r);
      for (const src of ctx.scenario.persons) {
        if (!w.persons[src.id]) w.persons[src.id] = instantiatePerson(src, w.calendar, w.rules);
        const p = w.persons[src.id];
        if (src.scheduledMoves && !p.scheduledMoves) p.scheduledMoves = deepClone(src.scheduledMoves);
      }
      // 現在より前の移動予定は反映済みとする
      for (const p of Object.values(w.persons)) {
        for (const mv of p.scheduledMoves ?? []) {
          const id = `move:${p.id}:${mv.year}-${mv.month}`;
          if (compareMonth(mv, w.calendar) <= 0 && !w.eventState.fired[id]) {
            w.eventState.fired[id] = true;
            if (p.status === 'alive') p.location = mv.location;
          }
        }
      }
      w.rules = { ...(ctx.scenario.meta.rules ?? {}), ...w.rules };
      instantiateOffices(ctx.scenario, w.calendar, w);
      w.meta.scenarioVersion = ctx.scenario.meta.version;
    } else {
      w.offices = {};
    }
  }
  return w;
}

/** schema 4 → 5：所領・土地の権利・家計・幕府財政・屋敷（Phase 5） */
function migrate4to5(w, ctx = {}) {
  w.bakufu ??= { treasury: 0 };
  w.player.ledger ??= [];
  w.player.residence ??= null;
  if (ctx.scenario) {
    for (const o of ctx.scenario.offices ?? []) {
      if (!w.offices[o.id]) w.offices[o.id] = { ...deepClone(o), active: false, holderId: null, history: [] };
    }
    instantiateLand(ctx.scenario, w.calendar, w);
    w.rules = { ...w.rules, ...(ctx.scenario.meta.rules ?? {}) };
    w.meta.scenarioVersion = ctx.scenario.meta.version;
  } else {
    w.estates ??= {};
    w.landRights ??= [];
    for (const h of Object.values(w.houses)) h.treasury ??= 30;
  }
  delete w.rules.monthlyAllowance;
  delete w.rules.monthlyAllowanceHead;
  return w;
}

/** schema 5 → 6：情報レコード・被官の役目（Phase 6） */
function migrate5to6(w) {
  if (!w.info) {
    w.info = [];
    seedKnowledge(w, w.calendar);
  }
  w.devReveal ??= false;
  for (const a of w.allegiances ?? []) if (a.kind === 'personal' && a.lordId === w.player.personId) a.role ??= 'report';
  return w;
}

/** schema 6 → 7：地図・軍勢（Phase 7） */
function migrate6to7(w, ctx = {}) {
  w.units ??= [];
  if (ctx.scenario?.map) {
    for (const r of ctx.scenario.regions) {
      if (!w.regions[r.id]) w.regions[r.id] = deepClone(r);
      else Object.assign(w.regions[r.id], { ...deepClone(r), name: w.regions[r.id].name ?? r.name });
    }
    w.mapEdges = deepClone(ctx.scenario.map.edges);
    w.mapImage = deepClone(ctx.scenario.map.image);
    w.meta.scenarioVersion = ctx.scenario.meta.version;
  } else {
    w.mapEdges ??= [];
  }
  return w;
}

/** schema 7 → 8：朝廷・院政・官位・史実イベント（Phase 8） */
function migrate7to8(w, ctx = {}) {
  const sc = ctx.scenario;
  const date = w.calendar;
  w.eventState ??= { fired: {} };
  w.eventState.events ??= {};
  w.eventState.flags ??= {};
  w.kamakuraLordId ??= null;
  w.rules.influenceCap = 7;
  if (sc) {
    // 新しく登録した人物（安徳天皇・九条兼実など）と家・役職を補う
    for (const src of sc.persons) {
      if (!w.persons[src.id]) w.persons[src.id] = instantiatePerson(src, date, w.rules, w);
      const p = w.persons[src.id];
      // 事件による死をイベントに委ねる（未来の死のみ）
      if (src.historicalDeath?.eventId && p.historicalDeath && !p.historicalDeath.eventId) p.historicalDeath.eventId = src.historicalDeath.eventId;
      if (src.courtRank && !p.courtRank) p.courtRank = src.courtRank;
    }
    for (const h of sc.houses) {
      if (!w.houses[h.id]) w.houses[h.id] = deepClone(h);
      else if (h.successionBaseline) w.houses[h.id].successionBaseline = deepClone(h.successionBaseline);
    }
    for (const o of sc.offices ?? []) {
      if (!w.offices[o.id]) w.offices[o.id] = { ...deepClone(o), active: false, holderId: null, history: [] };
      else if (o.abolished) w.offices[o.id].abolished = deepClone(o.abolished);
    }
    w.meta.scenarioVersion = sc.meta.version;
  }
  // 既に過ぎた史実イベントは、史実どおり起きたものとして記録する（旗だけ立て、結果は再現しない）
  markLegacyEvents(w, date);
  // 平家が史実どおり滅んでいれば家を滅亡扱いに
  if (w.eventState.flags.heike_fallen && w.houses.house_taira_main) w.houses.house_taira_main.fallen ??= { year: 1185, month: 3, eventId: 'dannoura' };
  if (!w.court) {
    initCourt(w, date);
    // 過ぎた叙位任官のうち、存命の人物に関わるものを反映する
    w.court.fired ??= {};
    courtData().rankEvents.forEach((e, i) => {
      if (compareMonth(e.date, date) > 0) return;
      w.court.fired[e.id ?? `rank_${i}`] = true;
      applyRankEvent(w, e, e.date);
    });
  }
  return w;
}

/** schema 8 → 9：年代別の御家人・勢力（時代の変わり目に登場する人物） */
function migrate8to9(w, ctx = {}) {
  const sc = ctx.scenario;
  const date = w.calendar;
  w.eventState.fired ??= {};
  if (sc) {
    for (const h of sc.houses) {
      if (!w.houses[h.id]) w.houses[h.id] = deepClone(h);
      else if (h.successionBaseline) w.houses[h.id].successionBaseline = deepClone(h.successionBaseline);
    }
    for (const src of sc.persons) {
      if (w.persons[src.id]) continue;
      const p = instantiatePerson(src, date, w.rules, w);
      if (p.status === 'alive' && p.appearance?.era) {
        p.appearedAt = { year: date.year, month: date.month };
        p.eraAnnounced = compareMonth({ year: p.appearance.year, month: p.appearance.month }, date) < 0;
      }
      w.persons[src.id] = p;
    }
    for (const s of sc.sources ?? []) if (!w.sources.some((x) => x.id === s.id)) w.sources.push(deepClone(s));
    w.meta.scenarioVersion = sc.meta.version;
  }
  // 既に過ぎた時代の知らせは出さない
  for (const e of eraDefs()) if (compareMonth(e.from, date) <= 0) w.eventState.fired[`era:${e.id}`] = true;
  return w;
}

/** schema 9 → 10：任命台帳・朝廷の命令・荘園公領制・幕府機構の拡張（仕様書 v1.1） */
function migrate9to10(w, ctx = {}) {
  const sc = ctx.scenario;
  const date = w.calendar;
  w.orders ??= [];
  w.documents ??= [];
  // 任命台帳を、これまでの役職・官位・地頭職から起こす（失われる記録がないように）
  if (!w.appointments) {
    w.appointments = [];
    for (const o of Object.values(w.offices ?? {})) {
      for (const h of o.history ?? []) {
        const r = recordAppointment(w, { personId: h.personId, officeType: o.institution === '守護' ? 'shugo' : 'bakufu_office', officeId: o.id, jurisdictionId: o.province ?? null, label: o.name, date: h.from, certainty: (o.historicalHolders ?? []).includes(h.personId) ? 'B' : 'D', docType: null });
        if (h.to) {
          r.status = 'dismissed';
          r.dismissedAt = { ...h.to };
        }
      }
    }
    for (const p of Object.values(w.persons)) {
      for (const t of p.courtTitles ?? []) {
        const def = courtDefs().titles.find((x) => x.id === t.titleId);
        const r = recordAppointment(w, { personId: p.id, officeType: def?.kind === 'kami' ? 'kokushi' : 'court_office', officeId: t.titleId, jurisdictionId: def?.province ?? null, label: def?.name ?? t.titleId, date: t.from, docType: null });
        if (t.to || p.status === 'dead') {
          r.status = 'dismissed';
          r.dismissedAt = t.to ? { ...t.to } : { ...(p.death ?? date) };
        }
      }
      if (p.courtRank && p.courtRank !== 'none' && p.status === 'alive') recordAppointment(w, { personId: p.id, officeType: 'court_rank', officeId: p.courtRank, label: p.courtRank, date: (p.courtHistory ?? []).filter((x) => x.kind === 'rank').at(-1)?.date ?? date, docType: null });
    }
    for (const r of w.landRights ?? []) {
      if (r.kind !== 'jitou' || !['person', 'house'].includes(r.holderType)) continue;
      const pid = r.holderType === 'person' ? r.holderId : w.houses[r.holderId]?.headId ?? null;
      const a = recordAppointment(w, { personId: pid, holderType: r.holderType, holderId: r.holderId, officeType: 'jito', officeId: r.id, jurisdictionId: r.estateId, label: `${w.estates[r.estateId]?.name ?? ''}の地頭職`, date: r.since ?? date, certainty: r.certainty, docType: null });
      if (r.end) {
        a.status = 'dismissed';
        a.dismissedAt = { ...r.end };
      }
    }
  }
  if (sc) {
    const srcE = Object.fromEntries((sc.estates ?? []).map((e) => [e.id, e]));
    for (const e of Object.values(w.estates)) {
      const s = srcE[e.id] ?? srcE[e.partOf];
      e.landType ??= s?.landType ?? ({ go: 'kokugaryo', kouryou: 'kokugaryo' }[e.type] ?? 'shoen');
      if (e.landType === 'shoen') {
        e.honjoKind ??= s?.honjoKind ?? 'unknown';
        e.annualTribute ??= s?.annualTribute ?? Math.round(e.annualYield * 0.35);
      }
    }
    // 新しく加えた所領（西国の平家没官領・承久の没収地）
    const known = new Set([...Object.keys(w.estates), ...(w.scenarioEstates ?? []).map((e) => e.id)]);
    for (const e of sc.estates ?? []) if (e.availableFrom && !known.has(e.id)) (w.scenarioEstates ??= []).push(deepClone(e));
    for (const o of sc.offices ?? []) {
      if (!w.offices[o.id]) w.offices[o.id] = { ...deepClone(o), active: false, holderId: null, history: [] };
      else Object.assign(w.offices[o.id], { authority: deepClone(o.authority), powers: deepClone(o.powers), province: o.province ?? w.offices[o.id].province, eligibility: o.eligibility });
    }
    establishOffices(w, date, () => {}, { quiet: true });
    for (const s of sc.sources ?? []) if (!w.sources.some((x) => x.id === s.id)) w.sources.push(deepClone(s));
    w.meta.scenarioVersion = sc.meta.version;
  }
  return w;
}

export const MIGRATIONS = {
  1: migrate1to2,
  2: migrate2to3,
  3: migrate3to4,
  4: migrate4to5,
  5: migrate5to6,
  6: migrate6to7,
  7: migrate7to8,
  8: migrate8to9,
  9: migrate9to10,
};

export class MigrationError extends Error {}

export function migrateWorld(world, opts = {}) {
  const migrations = opts.migrations ?? MIGRATIONS;
  const target = opts.targetVersion ?? SCHEMA_VERSION;
  const from = world?.meta?.schemaVersion;
  if (!Number.isInteger(from)) throw new MigrationError('schemaVersion が不明なセーブデータです。');
  if (from > target) {
    throw new MigrationError(
      `このセーブデータ（schema ${from}）は新しいバージョンのゲームで作られています。現在のゲーム（schema ${target}）では開けません。新しいバージョンで起動するか、バックアップから復元してください。`
    );
  }
  let w = deepClone(world);
  const log = [];
  for (let v = from; v < target; v++) {
    const fn = migrations[v];
    if (!fn) throw new MigrationError(`schema ${v} → ${v + 1} の移行処理がありません。`);
    w = fn(w, { scenario: opts.scenario }) ?? w;
    w.meta.schemaVersion = v + 1;
    log.push({ fromVersion: v, toVersion: v + 1, migratedAt: opts.now ?? new Date().toISOString(), result: 'ok' });
  }
  return { world: w, log, migrated: log.length > 0 };
}

/** 後方互換のため、欠けている任意フィールドを既定値で補う（schemaVersion を上げない軽微な追加用） */
export function normalizeWorld(w) {
  w.eventState ??= { fired: {} };
  w.eventState.fired ??= {};
  w.eventState.events ??= {};
  w.eventState.flags ??= {};
  w.notifications ??= [];
  w.logSeq ??= w.log?.length ?? 0;
  w.sources ??= [];
  w.regions ??= {};
  w.marriages ??= [];
  w.allegiances ??= [];
  w.relationships ??= {};
  w.scenarioMarriages ??= [];
  w.factions ??= [];
  w.alliances ??= [];
  w.npcState ??= {};
  w.npcLog ??= [];
  w.player && (w.player.offers ??= []);
  w.offices ??= {};
  w.recommendations ??= [];
  w.pledges ??= [];
  w.purges ??= [];
  w.estates ??= {};
  w.landRights ??= [];
  w.bakufu ??= { treasury: 0 };
  w.info ??= [];
  for (const p of Object.values(w.persons ?? {})) {
    p.exp ??= {};
    p.memory ??= [];
    p.historyDiverged ??= false;
  }
  return w;
}
