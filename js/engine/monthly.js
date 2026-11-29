// 月次処理（仕様書 2-1）。
// 入力ワールドは変更せず、複製に対して手順1～9を順に適用し、全手順が成功した場合のみ新しいワールドを返す。
// 途中で例外が出た場合は何も確定しない（呼び出し側は元のワールドをそのまま使い続ける）。

import { addMonths, compareMonth, eraChangeAt, formatDate, monthKey } from './calendar.js';
import { nextRandom } from './rng.js';
import { activationMonth, ageAt, birthNotice, displayName, fullDisplayName } from './persons.js';
import { addLog, deepClone, isAdultAt } from './world.js';
import { executeAction } from './actions.js';
import { DEATH_KIND_LABELS } from './constants.js';

export class MonthProcessError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const STEPS = [
  { id: 'snapshot', name: '月初セーブ' },
  { id: 'lifecycle', name: '年齢・出生・成長・成人・死亡判定' },
  { id: 'economy', name: '経済更新（Phase 5で実装）' },
  { id: 'information', name: '情報処理（Phase 6で実装）' },
  { id: 'npc', name: 'NPC行動（Phase 3で実装）' },
  { id: 'playerActions', name: 'プレイヤー行動の実行' },
  { id: 'military', name: '軍事処理（Phase 7で実装）' },
  { id: 'events', name: '歴史イベント・人物の移動' },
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
    economy: () => {},
    information: () => {},
    npc: () => {},
    playerActions: () => stepPlayerActions(w, ctx),
    military: () => {},
    events: () => stepEvents(w, ctx),
    commit: () => stepCommit(w, ctx),
  };

  for (const step of STEPS) {
    if (opts.failAt === step.id) throw new MonthProcessError('TEST_FAILURE', `テスト用の失敗: ${step.id}`);
    handlers[step.id]();
    w.processing && w.processing.completedSteps.push(step.id);
    ctx.completed.push(step.id);
  }
  return { world: w, notices: ctx.notices };
}

function notice(w, ctx, type, text, personIds = [], extra = {}) {
  const entry = addLog(w, ctx.date, type, text, personIds, extra);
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
  p.status = 'dead';
  // JSON保存で消える undefined を残さない（セーブ前後で状態を完全一致させるため）
  const clean = Object.fromEntries(Object.entries(death).filter(([, v]) => v !== undefined && v !== null));
  p.death = { year: ctx.date.year, month: ctx.date.month, ...clean };
  const kindLabel = DEATH_KIND_LABELS[death.kind] ?? '';
  const note = death.historical && death.kind !== 'natural' && death.eventDependent
    ? '（史実準拠。事件の分岐はイベント実装後に有効）'
    : '';
  const age = ageAt(p, ctx.date);
  const ageText = age ? `享年${age.value}${age.estimated ? '（推定）' : ''}` : '享年不詳';
  notice(
    w,
    ctx,
    'death',
    `${formatDate(ctx.date, { day: death.day, leap: death.leap })}、${fullDisplayName(p)}が死去しました（${death.cause ?? kindLabel}・${ageText}）。${note}`,
    [p.id]
  );
  // 家の当主が亡くなった場合の暫定継承（本格的な相続判定は Phase 2）
  for (const h of Object.values(w.houses)) {
    if (h.headId !== p.id) continue;
    const nextHead = (h.successionBaseline ?? [])
      .map((id) => w.persons[id])
      .find((c) => c && c.status === 'alive' && c.id !== p.id);
    h.headId = nextHead ? nextHead.id : null;
    notice(
      w,
      ctx,
      'house',
      nextHead
        ? `${h.name}の家督は${displayName(nextHead)}に移りました（史実基準の暫定継承）。`
        : `${h.name}の当主が不在となりました（後継者は未登録）。`,
      nextHead ? [nextHead.id] : []
    );
  }
  if (p.id === w.player.personId) {
    const natural = death.kind === 'natural';
    w.gameOver = {
      reason: natural ? 'natural_death' : 'death',
      date: { ...ctx.date },
      lifespanCompleted: natural,
      text: natural
        ? `${p.name}は天寿を全うしました。（天下掌握の評価は後続Phaseで実装予定のため、現時点では「生涯を終えたが天下掌握は未達」として記録します）`
        : `${p.name}は${kindLabel}により生涯を閉じました。ゲームオーバーです。`,
    };
  }
  return true;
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

  // 出生
  for (const p of persons) {
    if (p.status !== 'unborn') continue;
    const act = activationMonth(p);
    if (act && compareMonth(act, date) <= 0) {
      p.status = 'alive';
      p.adult = false;
      p.location = p.residence ?? p.location;
      notice(w, ctx, 'birth', birthNotice(p, parentLabel(w, p)), [p.id, p.fatherId, p.motherId].filter(Boolean));
    }
  }

  // 成人（元服・裳着）
  for (const p of persons) {
    if (p.status !== 'alive' || p.adult) continue;
    if (isAdultAt(p, date, w.rules)) {
      p.adult = true;
      const coa = p.comingOfAge;
      const label = p.sex === 'female' ? '成人' : '元服';
      const nameText = coa?.name ? `し、${coa.name}と名乗りました` : 'しました';
      const cert = coa?.certainty ? '' : '（時期はゲーム上の規則による）';
      notice(w, ctx, 'adult', `${formatDate(date)}、${p.childName ?? p.name}が${label}${nameText}${cert}。`, [p.id]);
    }
  }

  // 死亡（同じ月の史実の死亡は日付順に通知する）
  const byDay = (p) => p.historicalDeath?.day ?? 99;
  for (const p of persons.slice().sort((a, b) => byDay(a) - byDay(b))) {
    if (p.status !== 'alive') continue;
    const hd = p.historicalDeath;
    if (hd && !p.historyDiverged) {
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
    const age = ageAt(p, date)?.value ?? null;
    if (nextRandom(w.random) < monthlyDeathChance(age, p.stats?.health)) {
      killPerson(w, ctx, p, { kind: 'natural', cause: '病死', historical: false });
    }
  }
}

function stepPlayerActions(w, ctx) {
  const reserved = w.player.reservedActions;
  const p = w.persons[w.player.personId];
  if (!reserved.length) return;
  if (!p || p.status !== 'alive') {
    notice(w, ctx, 'action', '予定していた行動は実行されませんでした。', []);
    return;
  }
  for (const actionId of reserved) {
    for (const text of executeAction(w, actionId, ctx.date)) {
      notice(w, ctx, 'action', text, [p.id]);
    }
  }
}

function stepEvents(w, ctx) {
  const era = eraChangeAt(ctx.date);
  if (era) notice(w, ctx, 'era', `改元：元号が「${era.name}」に改められました。`, []);

  // 史実基準の人物の移動・登場（例：大江広元の鎌倉下向）
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || !p.scheduledMoves) continue;
    for (const mv of p.scheduledMoves) {
      const id = `move:${p.id}:${mv.year}-${mv.month}`;
      if (w.eventState.fired[id]) continue;
      if (compareMonth(mv, ctx.date) <= 0) {
        w.eventState.fired[id] = true;
        p.location = mv.location;
        if (mv.role) p.role = mv.role;
        notice(w, ctx, 'move', mv.text, [p.id], { certainty: mv.certainty });
      }
    }
  }
}

function stepCommit(w, ctx) {
  w.calendar = { ...ctx.date };
  w.lastCommittedMonth = ctx.key;
  w.player.reservedActions = [];
  w.player.actionPoints = w.player.maxActionPoints;
  w.notifications = ctx.notices.slice();
  delete w.processing;
}
