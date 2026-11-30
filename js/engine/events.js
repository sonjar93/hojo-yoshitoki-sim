// 歴史イベント・歴史改変（仕様書 13章）
// 史実イベントは固定スクリプトで強制しない。発生可能期間・前提条件・関係人物・確率・プレイヤーの選択肢・
// 結果（重みつき）・代替結果・後続イベント・史実参照・履歴表示文を持つイベント定義（events.json）として扱う。
// - 前提の人物が死亡・失脚・離反していれば、史実のまま発生させず代替結果へ分岐する
// - 義時が関わるイベントは、発生の前の月に「迫る出来事」として選択肢を示す（月次処理の外で選ぶ）
// - 史実で事件により死亡した人物は、その事件のイベントが死を決める。事件が起きなければ生き延びる

import { addMonths, compareMonth, formatDate, toIndex } from './calendar.js';
import { nextRandom } from './rng.js';
import { displayName } from './persons.js';
import { addMemory, getRelation, modifyRelation } from './relations.js';
import { appointer, influence, kamakuraDono, politicalSupport, setHolder, removeFromOffices } from './politics.js';
import { activeFactions } from './factions.js';
import { confiscateHolder } from './economy.js';
import {
  adjustCourt,
  chitenId,
  dropTitle,
  emperorId,
  grantRank,
  grantTitle,
  hasTitle,
  setRequirementEvaluator,
  subordination,
} from './court.js';

let DEFS = [];
let BY_ID = {};
let ERAS = [];

/** 史実の時代区分（eras.json） */
export function setEraDefs(list) {
  ERAS = list ?? [];
}
export function eraDefs() {
  return ERAS;
}
/** いまの時代 */
export function currentEra(w, date = w.calendar) {
  return ERAS.filter((e) => compareMonth(e.from, date) <= 0).at(-1) ?? null;
}

/**
 * 時代の変わり目：その時代の名前と、新たに名の見える人々を知らせる。
 * 登場そのものは人物データの appearance（era つき）で月次処理の手順2が行う
 */
export function processEras(w, date, notify) {
  const st = es(w);
  for (const e of ERAS) {
    const key = `era:${e.id}`;
    if (st.fired[key] || compareMonth(e.from, date) > 0) continue;
    st.fired[key] = true;
    const newcomers = Object.values(w.persons).filter((p) => p.status === 'alive' && p.appearance?.era === e.id);
    const list = newcomers.map((p) => `${displayName(p)}（${w.houses[p.houseId]?.name ?? ''}）`).join('、');
    notify(`【時代】${e.name}：${e.text}${newcomers.length ? `　新たに名の見える人々：${list}。` : ''}（史実の時代区分）`, newcomers.map((p) => p.id));
    for (const p of newcomers) if (p.appearance?.text) notify(p.appearance.text, [p.id]);
    for (const p of newcomers) p.eraAnnounced = true;
  }
  // 時代の変わり目より後の月に名の見える人々（例：島津忠久は1185年8月）
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || !p.appearance?.era || p.eraAnnounced) continue;
    if (!st.fired[`era:${p.appearance.era}`]) continue;
    p.eraAnnounced = true;
    notify(p.appearance.text ?? `${displayName(p)}の名が見えるようになりました。`, [p.id]);
  }
}

export function setEventDefs(list) {
  DEFS = list ?? [];
  BY_ID = Object.fromEntries(DEFS.map((e) => [e.id, e]));
}
export function eventDefs() {
  return DEFS;
}
export function eventDef(id) {
  return BY_ID[id] ?? null;
}

function es(w) {
  w.eventState ??= { fired: {} };
  w.eventState.events ??= {};
  w.eventState.flags ??= {};
  return w.eventState;
}
export function eventStatus(w, id) {
  return es(w).events[id] ?? null;
}
export function hasFlag(w, f) {
  return !!es(w).flags[f];
}

// ---------- 人物の別名 ----------

export function resolveId(w, id, date = w.calendar) {
  switch (id) {
    case 'player': return w.player.personId;
    case 'kamakura': return kamakuraDono(w);
    case 'chiten': return chitenId(w, date);
    case 'emperor': return emperorId(w, date);
    case 'hojoHead': return w.houses.house_hojo_main?.headId ?? null;
    case 'appointer': return appointer(w);
    default: return id;
  }
}

// ---------- 条件 ----------

const restrained = (p) => !!(p?.exiled || p?.confined);

export function evalCond(w, c, ctx = {}) {
  const date = ctx.date ?? w.calendar;
  const P = (id) => w.persons[resolveId(w, id, date)];
  const [k] = Object.keys(c);
  const v = c[k];
  switch (k) {
    case 'alive': return P(v)?.status === 'alive';
    case 'dead': return P(v)?.status === 'dead';
    case 'free': return P(v)?.status === 'alive' && !restrained(P(v));
    case 'restrained': return P(v)?.status === 'alive' && restrained(P(v));
    case 'adult': return P(v)?.status === 'alive' && !!P(v).adult;
    case 'stance': return w.houses[v[0]]?.stance === v[1] && !w.houses[v[0]]?.fallen;
    case 'notStance': return !(w.houses[v[0]]?.stance === v[1] && !w.houses[v[0]]?.fallen);
    case 'fallen': return !!w.houses[v]?.fallen;
    case 'flag': return hasFlag(w, v);
    case 'notFlag': return !hasFlag(w, v);
    case 'choice': return ctx.choice === v;
    case 'choiceIn': return v.includes(ctx.choice);
    case 'outcome': return eventStatus(w, v[0])?.outcome === v[1];
    case 'resolved': return eventStatus(w, v)?.status === 'resolved';
    case 'notResolved': return eventStatus(w, v)?.status !== 'resolved';
    case 'relation': return getRelation(w, resolveId(w, v[0], date), resolveId(w, v[1], date))[v[2]] >= v[3];
    case 'relationBelow': return getRelation(w, resolveId(w, v[0], date), resolveId(w, v[1], date))[v[2]] < v[3];
    case 'influence': return influence(w).level >= v;
    case 'influenceBelow': return influence(w).level < v;
    case 'court': return (w.court?.metrics?.[v[0]] ?? 0) >= v[1];
    case 'courtBelow': return (w.court?.metrics?.[v[0]] ?? 0) < v[1];
    case 'subordination': return subordination(w) >= v;
    case 'subordinationBelow': return subordination(w) < v;
    case 'kamakura': return kamakuraDono(w) === resolveId(w, v, date) && !!kamakuraDono(w);
    case 'chiten': return chitenId(w, date) === resolveId(w, v, date);
    case 'head': return w.houses[v[0]]?.headId === resolveId(w, v[1], date);
    case 'holds': return w.offices?.[v[0]]?.holderId === resolveId(w, v[1], date);
    case 'hasTitle': return hasTitle(P(v[0]), v[1]);
    case 'notTitle': return !hasTitle(P(v[0]), v[1]);
    case 'opponents': return politicalSupport(w, resolveId(w, v[0], date)).opponents.length >= v[1];
    case 'supporters': return politicalSupport(w, resolveId(w, v[0], date)).supporters.length >= v[1];
    case 'wealth': return (w.player.wealth ?? 0) >= v;
    case 'after': return compareMonth(date, v) >= 0;
    case 'before': return compareMonth(date, v) < 0;
    case 'any': return v.some((x) => evalCond(w, x, ctx));
    case 'not': return !evalCond(w, v, ctx);
    default: throw new Error(`未知の条件 ${k}`);
  }
}

export function evalAll(w, list, ctx) {
  return (list ?? []).every((c) => evalCond(w, c, ctx));
}

setRequirementEvaluator((w, list, date) => evalAll(w, list, { date }));

// ---------- 効果 ----------

function applyEffects(w, list, ctx) {
  for (const e of list ?? []) applyEffect(w, e, ctx);
}

function applyEffect(w, e, ctx) {
  const { date, helpers } = ctx;
  if (e.chance != null && nextRandom(w.random) >= e.chance) return;
  const id = (x) => resolveId(w, x, date);
  const P = (x) => w.persons[id(x)];
  const [k] = Object.keys(e).filter((x) => !['chance', 'kind', 'cause', 'months', 'place', 'lock', 'text', 'then', 'else'].includes(x));
  const v = e[k];
  switch (k) {
    case 'if':
      applyEffects(w, evalAll(w, v, ctx) ? e.then : e.else, ctx);
      return;
    case 'kill': {
      const p = P(v);
      if (p?.status !== 'alive') return;
      const hd = p.historicalDeath;
      const historical = !!ctx.historical && hd?.eventId === ctx.event.id;
      helpers.kill(p, {
        kind: e.kind ?? 'battle',
        cause: e.cause ?? hd?.cause,
        day: historical && compareMonth(hd, date) === 0 ? hd.day : undefined,
        leap: historical ? hd.leap : undefined,
        historical,
        eventId: ctx.event.id,
      });
      if (!historical) p.historyDiverged = true;
      return;
    }
    case 'risk': {
      // 義時自身の危険（選択の結果）
      const p = w.persons[w.player.personId];
      if (p?.status === 'alive' && nextRandom(w.random) < v) {
        helpers.kill(p, { kind: e.kind ?? 'battle', cause: e.cause ?? `${ctx.event.name}で落命`, historical: false, eventId: ctx.event.id });
      }
      return;
    }
    case 'confine': {
      const p = P(v);
      if (p?.status !== 'alive') return;
      p.confined = { since: { year: date.year, month: date.month }, until: toIndex(date) + (e.months ?? 600), by: 'event', place: e.place ?? null };
      removeFromOffices(w, p.id, date, 'confined');
      return;
    }
    case 'exile': {
      const p = P(v);
      if (p?.status !== 'alive') return;
      p.exiled = { since: { year: date.year, month: date.month }, by: 'event', place: e.place ?? null };
      p.location = 'region_exile';
      removeFromOffices(w, p.id, date, 'exiled');
      for (const f of activeFactions(w)) f.memberIds = f.memberIds.filter((x) => x !== p.id);
      confiscateHolder(w, 'person', p.id, date, '配流');
      return;
    }
    case 'release': {
      const p = P(v);
      if (p) {
        delete p.confined;
        delete p.exiled;
      }
      return;
    }
    case 'stance': {
      const h = w.houses[v[0]];
      if (!h) return;
      h.stance = v[1];
      if (e.lock) h.stanceLocked = true;
      return;
    }
    case 'fallHouse': {
      const h = w.houses[v];
      if (!h) return;
      h.fallen = { year: date.year, month: date.month, eventId: ctx.event.id };
      h.stanceLocked = true;
      for (const u of w.units ?? []) if (u.houseId === h.id && u.status === 'active') u.status = 'disbanded';
      confiscateHolder(w, 'house', h.id, date, '滅亡');
      return;
    }
    case 'setHead': {
      const h = w.houses[v[0]];
      const pid = v[1] == null ? null : id(v[1]);
      if (!h) return;
      if (pid && w.persons[pid]?.status !== 'alive') return;
      h.headId = pid;
      if (h.heirId === pid) h.heirId = null;
      return;
    }
    case 'kamakuraLord': {
      const pid = id(v);
      if (pid && w.persons[pid]?.status === 'alive') w.kamakuraLordId = pid;
      return;
    }
    case 'office': {
      const o = w.offices?.[v[0]];
      if (!o) return;
      const pid = v[1] == null ? null : id(v[1]);
      if (pid && w.persons[pid]?.status !== 'alive') return;
      if (!o.active) o.active = true;
      setHolder(w, o, pid, date, 'appointed');
      return;
    }
    case 'establishOffice': {
      const o = w.offices?.[v];
      if (o && !o.active) {
        o.active = true;
        o.closed = false;
        o.establishedAt = { year: date.year, month: date.month };
      }
      return;
    }
    case 'abolishOffice': {
      const o = w.offices?.[v];
      if (o?.active) {
        setHolder(w, o, null, date, 'abolished');
        o.active = false;
        o.closed = true;
      }
      return;
    }
    case 'rank':
      if (P(v[0])?.status === 'alive') grantRank(w, id(v[0]), v[1], date);
      return;
    case 'title':
      if (P(v[0])?.status === 'alive') grantTitle(w, id(v[0]), v[1], date);
      return;
    case 'dropTitle':
      if (P(v[0])) dropTitle(w, id(v[0]), v[1], date);
      return;
    case 'court':
      adjustCourt(w, v);
      return;
    case 'relation': {
      const a = id(v[0]);
      const b = id(v[1]);
      if (w.persons[a]?.status === 'alive' && w.persons[b]) modifyRelation(w, a, b, v[2], date);
      return;
    }
    case 'memory': {
      const a = id(v[0]);
      const b = id(v[1]);
      if (w.persons[a]?.status === 'alive' && w.persons[b]) addMemory(w, a, b, v[2], fill(w, v[3], date), date, v[4] ?? {});
      return;
    }
    case 'merit': {
      const ap = appointer(w);
      const pid = w.player.personId;
      if (!ap || ap === pid || w.persons[pid]?.status !== 'alive') return;
      for (let i = 0; i < Math.max(1, Math.ceil(v / 2)); i++) {
        addMemory(w, ap, pid, 'merit', e.text ?? `${ctx.event.name}での働き`, date, { trust: v });
      }
      return;
    }
    case 'prestige': {
      const h = w.houses[v[0]];
      if (h) h.prestige = Math.max(0, Math.min(100, (h.prestige ?? 30) + v[1]));
      return;
    }
    case 'wealth':
      w.player.wealth = Math.max(0, (w.player.wealth ?? 0) + v);
      return;
    case 'bakufuTreasury':
      w.bakufu ??= { treasury: 0 };
      w.bakufu.treasury = (w.bakufu.treasury ?? 0) + v;
      return;
    case 'flag':
      es(w).flags[v] = { year: date.year, month: date.month };
      return;
    case 'unflag':
      delete es(w).flags[v];
      return;
    case 'move': {
      const p = P(v[0]);
      if (p?.status === 'alive' && !p.exiled) p.location = v[1];
      return;
    }
    case 'diverge': {
      const p = P(v);
      if (p) p.historyDiverged = true;
      return;
    }
    case 'notice':
      helpers.notify(fill(w, v, date), [], null, 'event');
      return;
    default:
      throw new Error(`未知の効果 ${k}`);
  }
}

function fill(w, text, date = w.calendar) {
  if (!text) return text;
  return text
    .replaceAll('{player}', displayName(w.persons[w.player.personId]))
    .replaceAll('{kamakura}', kamakuraDono(w) ? displayName(w.persons[kamakuraDono(w)]) : '鎌倉殿')
    .replaceAll('{chiten}', chitenId(w, date) ? displayName(w.persons[chitenId(w, date)]) : '院');
}

// ---------- 時期 ----------

/** イベントの発生可能期間 { from, to }。後続イベントは先行イベントの解決月から数える */
export function windowOf(w, def) {
  if (def.afterEvent) {
    const st = eventStatus(w, def.afterEvent.id);
    if (st?.status !== 'resolved' || (def.afterEvent.outcome && st.outcome !== def.afterEvent.outcome)) return null;
    const from = addMonths(st.resolvedAt, def.afterEvent.offset ?? 1);
    return { from, to: addMonths(from, def.afterEvent.span ?? 0) };
  }
  return { from: def.from, to: def.to ?? def.from };
}

/** 史実の死がこのイベントに委ねられているか（未解決のイベントがある間は自然死の判定もしない） */
export function eventOwnsDeath(w, p) {
  const eid = p.historicalDeath?.eventId;
  if (!eid || !BY_ID[eid]) return false;
  return eventStatus(w, eid)?.status !== 'resolved';
}

// ---------- 迫る出来事（義時の選択） ----------

function availableChoices(w, def, date) {
  return (def.choices ?? []).filter((c) => evalAll(w, c.requires, { date }));
}

export function pendingDecisions(w) {
  const out = [];
  for (const def of DEFS) {
    const st = eventStatus(w, def.id);
    if (st?.status !== 'announced') continue;
    const win = windowOf(w, def);
    out.push({
      eventId: def.id,
      name: def.name,
      text: fill(w, def.announceText ?? ''),
      resolveAt: win?.from ?? null,
      chosen: st.choice ?? null,
      defaultChoice: def.defaultChoice ?? null,
      choices: (def.choices ?? []).map((c) => ({
        id: c.id,
        label: c.label,
        desc: c.desc ?? '',
        historical: !!c.historical,
        available: evalAll(w, c.requires, { date: w.calendar }),
      })),
    });
  }
  return out;
}

export function chooseEventOption(w, eventId, choiceId) {
  const def = BY_ID[eventId];
  const st = eventStatus(w, eventId);
  if (!def || st?.status !== 'announced') throw new Error('いま選べる出来事ではありません。');
  const c = (def.choices ?? []).find((x) => x.id === choiceId);
  if (!c) throw new Error('選択肢がありません。');
  if (!evalAll(w, c.requires, { date: w.calendar })) throw new Error('この選択肢は選べません。');
  st.choice = choiceId;
}

// ---------- 月次処理（手順8） ----------

/**
 * helpers: { notify(text, ids, certainty, type), kill(person, death) }
 */
export function processEvents(w, date, helpers) {
  const state = es(w);
  for (const def of DEFS) {
    const st = state.events[def.id];
    if (st?.status === 'resolved') continue;
    const win = windowOf(w, def);
    if (!win) continue;
    const ctxBase = { date, helpers, event: def };

    // 予告（前の月）：義時が関われるなら選択肢を示す
    const ann = def.announce ?? (def.choices?.length ? 1 : 0);
    if (!st && ann > 0 && compareMonth(date, addMonths(win.from, -ann)) >= 0 && compareMonth(date, win.from) < 0) {
      const pl = w.persons[w.player.personId];
      if (pl?.status === 'alive' && evalAll(w, def.announceWhen ?? def.requires, ctxBase) && availableChoices(w, def, date).length) {
        state.events[def.id] = { status: 'announced', announcedAt: { year: date.year, month: date.month }, choice: null };
        helpers.notify(`【迫る出来事】${def.name}：${fill(w, def.announceText ?? '', date)}（「本拠」で義時の態度を選べます）`, (def.persons ?? []).map((x) => resolveId(w, x, date)), null, 'decision');
      }
      continue;
    }
    if (compareMonth(date, win.from) < 0) continue;

    // 代替結果：前提の人物が死亡・失脚・離反していれば、史実のまま起こさない
    const alt = (def.alternatives ?? []).find((a) => evalAll(w, a.when, ctxBase));
    if (alt) {
      resolve(w, def, date, helpers, { alternative: alt });
      continue;
    }
    let prob = def.probability ?? 1;
    for (const m of def.probabilityMods ?? []) if (evalAll(w, m.when, ctxBase)) prob += m.add;
    if (evalAll(w, def.requires, ctxBase) && nextRandom(w.random) < prob) {
      resolve(w, def, date, helpers, {});
    } else if (compareMonth(date, win.to) >= 0) {
      resolve(w, def, date, helpers, { lapse: true });
    }
  }
}

function resolve(w, def, date, helpers, { alternative, lapse }) {
  const state = es(w);
  const st = (state.events[def.id] ??= { status: 'announced', announcedAt: null, choice: null });
  const pl = w.persons[w.player.personId];
  let choice = st.choice;
  if (choice && !(def.choices ?? []).some((c) => c.id === choice && evalAll(w, c.requires, { date }))) choice = null;
  if (!choice && def.defaultChoice && st.announcedAt) choice = def.defaultChoice;
  if (pl?.status !== 'alive') choice = null;
  const ctx = { date, helpers, event: def, choice, historical: false };
  const ids = (def.persons ?? []).map((x) => resolveId(w, x, date)).filter(Boolean);
  let text = '';
  let outcomeId = null;
  let historical = false;
  if (alternative) {
    outcomeId = `alt:${alternative.id}`;
    applyEffects(w, alternative.effects, ctx);
    text = alternative.text;
  } else if (lapse) {
    outcomeId = 'lapsed';
    applyEffects(w, def.onLapse?.effects, ctx);
    text = def.onLapse?.text;
  } else {
    const opts = (def.outcomes ?? [])
      .filter((o) => evalAll(w, o.when, ctx))
      .map((o) => {
        let wt = o.weight ?? 0;
        for (const m of o.mods ?? []) if (evalAll(w, m.when, ctx)) wt += m.add;
        return { o, wt: Math.max(0, wt) };
      })
      .filter((x) => x.wt > 0);
    const total = opts.reduce((s, x) => s + x.wt, 0);
    let r = nextRandom(w.random) * total;
    const pick = opts.find((x) => (r -= x.wt) < 0) ?? opts[opts.length - 1];
    if (pick) {
      const o = pick.o;
      outcomeId = o.id;
      historical = !!o.historical;
      ctx.historical = historical;
      const ch = (def.choices ?? []).find((c) => c.id === choice);
      applyEffects(w, ch?.effects, ctx);
      applyEffects(w, o.effects, ctx);
      text = o.text;
    } else {
      outcomeId = 'none';
    }
  }
  st.status = 'resolved';
  st.outcome = outcomeId;
  st.choice = choice;
  st.historical = historical;
  st.resolvedAt = { year: date.year, month: date.month };
  if (text) {
    const chLabel = choice && st.announcedAt ? (def.choices ?? []).find((c) => c.id === choice)?.label : null;
    helpers.notify(`${def.name}：${fill(w, text, date)}${chLabel ? `（義時の選択：${chLabel}）` : ''}${historical ? '' : alternative || lapse ? '' : '（史実と異なる展開）'}`, ids, historical ? def.history?.certainty ?? null : null, 'event', { eventId: def.id, historical });
  }
  // このイベントに死を委ねていた人物が生き延びたら、以後は自然寿命で判定する
  for (const p of Object.values(w.persons)) {
    if (p.status === 'alive' && p.historicalDeath?.eventId === def.id) {
      p.historyDiverged = true;
      if (p.id !== w.player.personId) helpers.notify(`${displayName(p)}は、史実では「${p.historicalDeath.cause}」とされますが、この歴史では生き延びました。`, [p.id], null, 'event');
    }
  }
}

/** 旧セーブの移行用：既に過ぎたイベントを史実どおり起きたものとして記録し、旗だけ立てる */
export function markLegacyEvents(w, date) {
  const state = es(w);
  for (const def of DEFS) {
    if (state.events[def.id] || def.afterEvent) continue;
    if (compareMonth(def.to ?? def.from, date) > 0) continue;
    const o = (def.outcomes ?? []).find((x) => x.historical);
    state.events[def.id] = { status: 'resolved', outcome: o?.id ?? 'legacy', choice: null, historical: true, resolvedAt: { ...(def.to ?? def.from) }, legacy: true };
    const walk = (list) => {
      for (const e of list ?? []) {
        if (e.flag) state.flags[e.flag] = { ...(def.from) };
        if (e.kamakuraLord && w.persons[e.kamakuraLord]?.status === 'alive') w.kamakuraLordId = e.kamakuraLord;
        if (e.establishOffice && w.offices?.[e.establishOffice]) w.offices[e.establishOffice].active = true;
      }
    };
    walk(o?.effects);
  }
  // 後続イベント（先行イベントの解決月から数える）も、期間を過ぎていれば解決済みにする
  for (const def of DEFS) {
    if (!def.afterEvent || state.events[def.id]) continue;
    const win = windowOf(w, def);
    if (win && compareMonth(win.to, date) <= 0) state.events[def.id] = { status: 'resolved', outcome: 'legacy', historical: true, resolvedAt: { ...win.to }, legacy: true };
  }
}

/** 年表用：解決したイベントの一覧（史実どおりか否か） */
export function eventHistory(w) {
  return DEFS.map((d) => ({ def: d, st: eventStatus(w, d.id) }))
    .filter((x) => x.st?.status === 'resolved')
    .sort((a, b) => toIndex(a.st.resolvedAt) - toIndex(b.st.resolvedAt));
}

export { formatDate };
