// 月次処理（仕様書 2-1）。
// 入力ワールドは変更せず、複製に対して手順1～9を順に適用し、全手順が成功した場合のみ新しいワールドを返す。
// 途中で例外が出た場合は何も確定しない（呼び出し側は元のワールドをそのまま使い続ける）。

import { addMonths, compareMonth, eraChangeAt, formatDate, monthKey } from './calendar.js';
import { nextRandom } from './rng.js';
import { ageAt, birthNotice, displayName, fullDisplayName } from './persons.js';
import { addLog, deepClone, isAdultAt, presenceMonth } from './world.js';
import { executeAction, payUpkeep, processOffers } from './actions.js';
import { runNpcs, checkDefections } from './npc.js';
import { updateFactions } from './factions.js';
import { establishOffices, releaseConfined, appointer } from './politics.js';
import { runEconomy, annualRewards } from './economy.js';
import { runInformation } from './intel.js';
import { stepMilitary } from './military.js';
import { DEATH_KIND_LABELS } from './constants.js';
import { addMemory, driftRelationships, activeMarriagesOf, spouseIdOf } from './relations.js';
import { birthConditionMet, endMarriage, formMarriage, processFertility } from './marriage.js';
import { resolveSuccession } from './houses.js';
import { eventOwnsDeath, processEras, processEvents } from './events.js';
import { kokushiIncome, stepCourt } from './court.js';
import { evaluate, evaluationSummary } from './evaluation.js';
import { endAppointment, workloadOf } from './appointments.js';
import { processAppointments } from './recommend.js';
import { stepOrders } from './orders.js';
import { stepManors } from './manors.js';
import { stepMasako } from './masako.js';
import { kamakuraDono } from './politics.js';

export class MonthProcessError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const STEPS = [
  { id: 'snapshot', name: '月初セーブ' },
  { id: 'lifecycle', name: '年齢・出生・成長・成人・死亡判定' },
  { id: 'economy', name: '収入・支出・所領・治安・凶作' },
  { id: 'information', name: '情報の取得・風聞・偽情報の露見' },
  { id: 'npc', name: 'NPCの意思決定・派閥・離反' },
  { id: 'playerActions', name: 'プレイヤー行動の実行' },
  { id: 'military', name: '軍勢の移動・補給・戦闘・一時占拠' },
  { id: 'events', name: '史実イベント・朝廷・婚姻・陣営・人物の移動' },
  { id: 'commit', name: 'ログ確定・月次処理確定' },
];

/**
 * @param world 現在の確定済みワールド
 * @param opts.expectedMonthKey 画面が表示している年月。食い違えば二重実行とみなして拒否
 * @param opts.onSnapshot(world) 手順1で呼ばれる（セーブ層が処理前状態を保存する）
 */
export function advanceMonth(world, opts = {}) {
  const currentKey = monthKey(world.calendar);
  if (world.gameOver) throw new MonthProcessError('GAME_OVER', 'ゲームは既に終了しています。');
  if (world.processing) {
    throw new MonthProcessError('IN_PROGRESS', '月次処理が途中のデータです。復元してから進めてください。');
  }
  if (opts.expectedMonthKey !== undefined && opts.expectedMonthKey !== currentKey) {
    throw new MonthProcessError(
      'DOUBLE_EXECUTION',
      `二重実行を防止しました（画面: ${opts.expectedMonthKey} / データ: ${currentKey}）。`
    );
  }
  if (world.lastCommittedMonth !== currentKey) {
    throw new MonthProcessError('NOT_COMMITTED', `現在月 ${currentKey} が確定していません。`);
  }

  const next = addMonths(world.calendar, 1);
  const w = deepClone(world);
  const ctx = { date: next, key: monthKey(next), notices: [], completed: [] };
  w.processing = { monthKey: ctx.key, completedSteps: [] };

  const handlers = {
    snapshot: () => opts.onSnapshot?.(world),
    lifecycle: () => stepLifecycle(w, ctx),
    economy: () => {
      const ap = appointer(w);
      const n = (text, ids) => notice(w, ctx, 'land', text, ids ?? []);
      const items = runEconomy(w, ctx.date, n, { apId: ap });
      payUpkeep(w, ctx.date, (text, ids) => notice(w, ctx, 'house', text, ids), (label, amount) => items.push({ label, amount }));
      const kokushi = w.persons[w.player.personId]?.status === 'alive' ? kokushiIncome(w, w.player.personId) : 0;
      if (kokushi > 0) {
        w.player.wealth = (w.player.wealth ?? 0) + kokushi;
        items.push({ label: '国司の得分', amount: kokushi });
      }
      annualRewards(w, ctx.date, n, ap);
      w.player.ledger = [...(w.player.ledger ?? []), { date: { ...ctx.date }, items }].slice(-12);
    },
    information: () => runInformation(w, ctx.date, (text, ids) => notice(w, ctx, 'intel', text, ids ?? [])),
    npc: () => {
      driftRelationships(w, ctx.date);
      const n = (text, ids, type) => notice(w, ctx, type ?? 'npc', text, ids ?? []);
      runNpcs(w, ctx.date, n);
      updateFactions(w, ctx.date, (f, text, ids) => notice(w, ctx, 'faction', text, ids ?? [f.leaderId]));
      checkDefections(w, ctx.date, n);
    },
    playerActions: () => {
      stepPlayerActions(w, ctx);
      // 追討・暗殺・刺客などによる死（その月の行動の結果）
      for (const k of w.pendingKills ?? []) {
        const p = w.persons[k.personId];
        if (p?.status === 'alive') {
          p.historyDiverged = true;
          killPerson(w, ctx, p, k.death);
        }
      }
      w.pendingKills = [];
    },
    military: () => {
      const kills = stepMilitary(w, ctx.date, (text, ids, type) => notice(w, ctx, type ?? 'war', text, (ids ?? []).filter(Boolean)));
      for (const k of kills) {
        const p = w.persons[k.personId];
        if (p?.status === 'alive') {
          p.historyDiverged = true;
          killPerson(w, ctx, p, k.death);
        }
      }
    },
    events: () => stepEvents(w, ctx),
    commit: () => stepCommit(w, ctx),
  };

  for (const step of STEPS) {
    if (opts.failAt === step.id) throw new MonthProcessError('TEST_FAILURE', `テスト用の失敗: ${step.id}`);
    if (w.gameOver && !['commit'].includes(step.id) && ctx.completed.includes('lifecycle')) {
      ctx.completed.push(step.id); // 義時が死去した月は以降の処理を省略
      continue;
    }
    handlers[step.id]();
    w.processing && w.processing.completedSteps.push(step.id);
    ctx.completed.push(step.id);
  }
  return { world: w, notices: ctx.notices };
}

function notice(w, ctx, type, text, personIds = [], extra = {}) {
  const entry = addLog(w, ctx.date, type, text, personIds.filter(Boolean), extra);
  ctx.notices.push(entry);
  return entry;
}

function parentLabel(w, p) {
  if (p.birthParentText) return p.birthParentText;
  const f = p.fatherId ? w.persons[p.fatherId] : null;
  if (f) return `${displayName(f)}の子`;
  const m = p.motherId ? w.persons[p.motherId] : null;
  if (m) return `${displayName(m)}の子`;
  return null;
}

export function killPerson(w, ctx, p, death) {
  if (p.status !== 'alive') return false;
  // 義時の死：家督相続などで状態が変わる前の、生前最後の姿で天下掌握を評価する
  const finalEval = p.id === w.player.personId ? evaluate(w, ctx.date) : null;
  // 官職・役職は死によって離任する（家に属する地頭職は家に残るが、継承には安堵が要る）
  endAppointment(w, { personId: p.id, holderType: 'person' }, ctx.date, 'death');
  p.status = 'dead';
  // JSON保存で消える undefined を残さない（セーブ前後で状態を完全一致させるため）
  const clean = Object.fromEntries(Object.entries(death).filter(([, v]) => v !== undefined && v !== null));
  p.death = { year: ctx.date.year, month: ctx.date.month, ...clean };
  const kindLabel = DEATH_KIND_LABELS[death.kind] ?? '';
  const note = death.historical && death.kind !== 'natural' && death.eventDependent && !death.eventId ? '（史実準拠）' : '';
  const age = ageAt(p, ctx.date);
  const ageText = age ? `享年${age.value}${age.estimated ? '（推定）' : ''}` : '享年不詳';
  notice(
    w,
    ctx,
    'death',
    `${formatDate(ctx.date, { day: death.day, leap: death.leap })}、${fullDisplayName(p)}が死去しました（${death.cause ?? kindLabel}・${ageText}）。${note}`,
    [p.id]
  );
  // 死別による婚姻の終了
  for (const m of activeMarriagesOf(w, p.id)) {
    endMarriage(w, m, ctx.date, 'death');
    const s = w.persons[spouseIdOf(m, p.id)];
    if (s && (s.id === w.player.personId || p.id === w.player.personId)) {
      notice(w, ctx, 'house', `${displayName(s)}は${displayName(p)}と死別しました。`, [s.id, p.id]);
    }
  }
  // 主従の終了（個人に仕える被官）
  for (const a of w.allegiances ?? []) {
    if (a.end) continue;
    if (a.vassalId === p.id || (a.kind === 'personal' && a.lordId === p.id)) {
      a.end = { year: ctx.date.year, month: ctx.date.month, reason: 'death' };
    }
  }
  // 家督相続（仕様書 4-3）
  for (const h of Object.values(w.houses)) {
    if (h.headId !== p.id) continue;
    h.lastHeadDeath = { kind: death.kind, year: ctx.date.year, month: ctx.date.month };
    for (const t of resolveSuccession(w, h, p.id, ctx.date)) notice(w, ctx, 'house', t.text, t.ids);
  }
  if (p.id === w.player.personId) {
    const natural = death.kind === 'natural';
    const ev = finalEval;
    ev.lifespan = natural;
    ev.cleared = natural && ev.unmet.length === 0;
    w.gameOver = {
      reason: natural ? 'natural_death' : 'death',
      date: { ...ctx.date },
      lifespanCompleted: natural,
      cleared: ev.cleared,
      evaluation: Object.fromEntries(Object.entries(ev.items).map(([k, v]) => [k, v.value])),
      thresholds: ev.thresholds,
      unmet: ev.unmet,
      text: natural
        ? `${p.name}は天寿を全うしました。${evaluationSummary(ev)}`
        : `${p.name}は${death.cause ?? kindLabel}により生涯を閉じました。ゲームオーバーです。`,
      epilogue: epilogue(w),
    };
  }
  return true;
}

/** 終幕：義時の死の時点での家族と北条家・鎌倉の様子（操作人物は引き継がない） */
function epilogue(w) {
  const lines = [];
  const h = w.houses.house_hojo_main;
  const head = w.persons[h?.headId];
  lines.push(head ? `北条家の家督は${fullDisplayName(head)}が継ぎました。` : '北条家には家督を継ぐ者がいませんでした。');
  const kd = kamakuraDono(w);
  lines.push(kd ? `鎌倉殿は${fullDisplayName(w.persons[kd])}です。` : '鎌倉殿は不在のままです。');
  const pid = w.player.personId;
  const kin = Object.values(w.persons).filter((x) => x.status === 'alive' && (x.fatherId === pid || x.motherId === pid || activeMarriagesOf(w, pid).some(() => false)));
  if (kin.length) lines.push(`義時の子のうち存命なのは、${kin.map((x) => displayName(x)).join('・')}です。`);
  const wives = Object.values(w.persons).filter((x) => x.status === 'alive' && (w.marriages ?? []).some((m) => (m.husbandId === pid && m.wifeId === x.id) || (m.wifeId === pid && m.husbandId === x.id)));
  if (wives.length) lines.push(`${wives.map((x) => displayName(x)).join('・')}が義時を見送りました。`);
  return lines;
}

// 自然寿命の確率モデル（史実の死亡予定を持たない、または史実から分岐した人物に適用）
export function monthlyDeathChance(age, health) {
  const a = age ?? 40;
  let base;
  if (a < 5) base = 0.003;
  else if (a < 15) base = 0.0008;
  else if (a < 40) base = 0.001;
  else if (a < 50) base = 0.002;
  else if (a < 60) base = 0.004;
  else if (a < 70) base = 0.008;
  else if (a < 80) base = 0.015;
  else base = 0.03;
  const h = Math.max(0, Math.min(100, health ?? 60));
  return base * (1.5 - h / 100);
}

function stepLifecycle(w, ctx) {
  const date = ctx.date;
  const persons = Object.values(w.persons);

  // 出生・登場
  for (const p of persons) {
    if (p.status !== 'unborn' || p.birthCancelled) continue;
    const pres = presenceMonth(p);
    if (!pres || compareMonth(pres, date) > 0) continue;
    if (!birthConditionMet(w, p)) {
      p.birthCancelled = true; // 前提の婚姻がないため、この歴史では生まれない
      continue;
    }
    p.status = 'alive';
    p.location = p.residence ?? p.location;
    if (p.appearance?.era) {
      // 時代の変わり目の登場：個別の知らせは出さず、時代の知らせにまとめる（events.js）
      p.adult = p.birth?.kind === 'unknown' ? true : isAdultAt(p, date, w.rules);
      p.appearedAt = { year: date.year, month: date.month };
    } else if (p.birth?.kind === 'unknown' && p.appearance) {
      p.adult = true;
      notice(w, ctx, 'move', p.appearance.text ?? `${fullDisplayName(p)}が記録に現れます。`, [p.id], { certainty: p.appearance.certainty });
    } else {
      p.adult = false;
      notice(w, ctx, 'birth', birthNotice(p, parentLabel(w, p)), [p.id, p.fatherId, p.motherId]);
    }
  }
  // ゲーム内で成立した婚姻からの出生（架空人物）
  processFertility(w, date, (child, text) => notice(w, ctx, 'birth', text, [child.id, child.fatherId, child.motherId]));

  // 成人（元服・裳着）
  for (const p of persons) {
    if (p.status !== 'alive' || p.adult) continue;
    if (isAdultAt(p, date, w.rules)) {
      p.adult = true;
      const coa = p.comingOfAge;
      const label = p.sex === 'female' ? '成人' : '元服';
      let nameText = coa?.name ? `し、${coa.name}と名乗りました` : 'しました';
      const before = p.childName ?? p.name;
      if (p.pendingAdultName) {
        nameText = `し、${p.pendingAdultName}と名乗りました`;
        p.aliases = [...(p.aliases ?? []), p.name];
        p.name = p.pendingAdultName;
        p.childName = null;
        delete p.pendingAdultName;
      }
      const cert = coa?.certainty ? '' : '（時期はゲーム上の規則による）';
      notice(w, ctx, 'adult', `${formatDate(date)}、${before}が${label}${nameText}${cert}。`, [p.id]);
    }
  }

  // 死亡（同じ月の史実の死亡は日付順に通知する）
  const byDay = (p) => p.historicalDeath?.day ?? 99;
  for (const p of persons.slice().sort((a, b) => byDay(a) - byDay(b))) {
    if (p.status !== 'alive') continue;
    const hd = p.historicalDeath;
    if (hd && !p.historyDiverged) {
      if (eventOwnsDeath(w, p)) continue; // 事件による死は、その事件のイベントが決める（仕様書13章）
      if (compareMonth(hd, date) <= 0) {
        killPerson(w, ctx, p, {
          kind: hd.kind,
          cause: hd.cause,
          day: compareMonth(hd, date) === 0 ? hd.day : null,
          leap: hd.leap,
          historical: true,
          eventDependent: hd.kind !== 'natural',
        });
      }
      continue; // 史実の死亡予定がある人物は、それまで自然死判定をしない
    }
    // 史料で後年の活動が確認できる人物は、その年までは自然死させない
    if (p.knownAliveUntil && date.year <= p.knownAliveUntil.year) continue;
    const age = ageAt(p, date)?.value ?? null;
    if (nextRandom(w.random) < monthlyDeathChance(age, p.stats?.health)) {
      killPerson(w, ctx, p, { kind: 'natural', cause: '病死', historical: false });
    }
  }
}

function stepPlayerActions(w, ctx) {
  const reserved = w.player.reservedActions;
  const p = w.persons[w.player.personId];
  if (p?.status === 'alive') {
    for (const r of processOffers(w, ctx.date)) notice(w, ctx, r.type ?? 'action', r.text, r.ids ?? []);
  }
  if (!reserved.length) return;
  if (!p || p.status !== 'alive') {
    notice(w, ctx, 'action', '予定していた行動は実行されませんでした。', []);
    return;
  }
  for (const entry of reserved) {
    for (const r of executeAction(w, entry, ctx.date)) {
      notice(w, ctx, r.type ?? 'action', r.text, r.ids ?? [p.id]);
    }
  }
}

function stepEvents(w, ctx) {
  const pn = (text, ids) => notice(w, ctx, 'office', text, ids ?? []);
  releaseConfined(w, ctx.date, pn);
  const era = eraChangeAt(ctx.date);
  if (era) notice(w, ctx, 'era', `改元：元号が「${era.name}」に改められました。`, []);

  // 史実の婚姻（義時が当事者のものは自動成立させない）
  for (const m of w.scenarioMarriages ?? []) {
    const id = `marriage:${m.id}`;
    if (m.playerChoice || w.eventState.fired[id] || compareMonth(m.start, ctx.date) > 0) continue;
    w.eventState.fired[id] = true;
    const h = w.persons[m.husbandId];
    const f = w.persons[m.wifeId];
    if (h?.status !== 'alive' || f?.status !== 'alive') continue;
    if (activeMarriagesOf(w, f.id).length) continue;
    const created = formMarriage(w, h.id, f.id, ctx.date, { historical: true, certainty: m.certainty, note: m.note });
    created.id = m.id;
    notice(w, ctx, 'house', `${displayName(f)}が${displayName(h)}に嫁ぎました（史実準拠）。`, [h.id, f.id], { certainty: m.certainty });
  }

  // 陣営の変化（史実準拠。条件分岐は Phase 3・8）
  for (const h of Object.values(w.houses)) {
    for (const c of h.stanceChanges ?? []) {
      const id = `stance:${h.id}:${c.year}-${c.month}`;
      if (w.eventState.fired[id] || compareMonth(c, ctx.date) > 0) continue;
      w.eventState.fired[id] = true;
      if (!h.headId || w.persons[h.headId]?.status !== 'alive' || h.stanceLocked || h.fallen) continue;
      h.stance = c.stance;
      notice(w, ctx, 'move', c.text, [h.headId], { certainty: c.certainty });
    }
  }

  // 史実基準の人物の移動・登場（例：大江広元の鎌倉下向）
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || !p.scheduledMoves) continue;
    for (const mv of p.scheduledMoves) {
      const id = `move:${p.id}:${mv.year}-${mv.month}`;
      if (w.eventState.fired[id]) continue;
      if (compareMonth(mv, ctx.date) <= 0) {
        w.eventState.fired[id] = true;
        if (p.id === w.player.personId && mv.skipForPlayer) continue;
        p.location = mv.location;
        if (mv.role) p.role = mv.role;
        if (mv.text) notice(w, ctx, 'move', mv.text, [p.id], { certainty: mv.certainty });
      }
    }
  }

  // 任命待ち（推挙・官職欲求）の審議
  processAppointments(w, ctx.date, (text, ids) => notice(w, ctx, 'office', text, ids ?? []));
  // 時代の変わり目（その時代に名の見える人々の登場）
  processEras(w, ctx.date, (text, ids) => notice(w, ctx, 'age', text, ids ?? []));
  // 史実イベント（発生条件・選択・代替結果つき）
  processEvents(w, ctx.date, {
    notify: (text, ids, certainty, type, extra) => notice(w, ctx, type ?? 'event', text, (ids ?? []).filter(Boolean), { ...(certainty ? { certainty } : {}), ...(extra ?? {}) }),
    kill: (p, death) => killPerson(w, ctx, p, death),
  });
  // 朝廷：天皇・院・摂関の交代、叙位任官、朝廷との関係の自然な変化
  stepCourt(w, ctx.date, (text, ids, certainty) => notice(w, ctx, 'court', text, ids ?? [], certainty ? { certainty } : {}));

  // 権力集中への警戒：中枢の機関を2つ以上握る義時を、有力者が警戒する
  const load = workloadOf(w, w.player.personId);
  if (load.concentration && w.persons[w.player.personId]?.status === 'alive') {
    const watchers = Object.values(w.persons).filter((p) => p.status === 'alive' && p.adult && !p.fictional && p.id !== w.player.personId && ((p.personality?.ambition ?? 50) >= 60 || p.id === 'person_hojo_masako' || p.houseId === 'house_minamoto_kawachi'));
    for (const p of watchers) if (nextRandom(w.random) < 0.08) addMemory(w, p.id, w.player.personId, 'wariness', '幕府の中枢の職を一手に握っている', ctx.date, { wariness: 3 });
    if (!w.player.concentrationWarned) {
      w.player.concentrationWarned = true;
      notice(w, ctx, 'office', '義時が幕府の中枢の職を兼ねて握ったことで、御家人や北条一門、将軍家の周辺に警戒が広がり始めています。', []);
    }
  } else w.player.concentrationWarned = false;

  // 朝廷の解任命令と使者、本所の訴え（仕様書 v1.1）
  stepOrders(w, ctx.date, (text, ids, type) => notice(w, ctx, type ?? 'order', text, ids ?? []));
  stepManors(w, ctx.date, (text, ids) => notice(w, ctx, 'land', text, ids ?? []));
  stepMasako(w, ctx.date, (text, ids) => notice(w, ctx, 'politics', text, ids ?? []));

  // 役職の設置・廃止と、空席の補充（人事）。移動・登場の後に行う
  establishOffices(w, ctx.date, pn);
}

function stepCommit(w, ctx) {
  w.calendar = { ...ctx.date };
  w.lastCommittedMonth = ctx.key;
  w.player.reservedActions = [];
  // 兼任の負担：幕府の職を3つ以上兼ねると、政務に追われて行動回数が1減る
  const load = workloadOf(w, w.player.personId);
  w.player.workload = load;
  w.player.actionPoints = Math.max(1, w.player.maxActionPoints - load.apPenalty);
  w.notifications = ctx.notices.slice();
  delete w.processing;
}
