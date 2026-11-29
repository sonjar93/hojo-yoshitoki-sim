import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo, scenario } from './helpers.js';
import { formatDate, eraOf, addMonths } from '../js/engine/calendar.js';
import { createRandomState, nextRandom } from '../js/engine/rng.js';
import { reserveAction, cancelAction } from '../js/engine/actions.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { validateWorld } from '../js/engine/validate.js';
import { formatAge } from '../js/engine/persons.js';

test('和暦の変換', () => {
  assert.equal(formatDate({ year: 1180, month: 4 }), '治承4年（1180年）4月');
  assert.equal(formatDate({ year: 1183, month: 1 }, { withMonth: false }), '寿永2年（1183年）');
  assert.equal(formatDate({ year: 1224, month: 6 }, { day: 13 }), '貞応3年（1224年）6月13日');
  assert.equal(formatDate({ year: 1185, month: 8 }), '文治元年（1185年）8月');
  assert.deepEqual(eraOf({ year: 1219, month: 1 }), { name: '建保', year: 7 });
  assert.deepEqual(addMonths({ year: 1180, month: 12 }, 1), { year: 1181, month: 1 });
});

test('乱数は同じシードで同じ列を返す', () => {
  const a = createRandomState(42);
  const b = createRandomState(42);
  for (let i = 0; i < 10; i++) assert.equal(nextRandom(a), nextRandom(b));
});

test('同じシード・同じ操作なら結果が一致する（決定論的）', async () => {
  const run = async () => {
    let w = await newWorld(777);
    for (let i = 0; i < 24; i++) {
      reserveAction(w, 'train_martial');
      reserveAction(w, 'study');
      w = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) }).world;
    }
    return w.persons.person_hojo_yoshitoki.stats;
  };
  assert.deepEqual(await run(), await run());
});

test('シナリオデータの整合性（ID重複・参照・確度ラベル）', async () => {
  const s = await scenario();
  const ids = new Set();
  for (const p of s.persons) {
    assert.ok(!ids.has(p.id), `重複ID ${p.id}`);
    ids.add(p.id);
    assert.match(p.id, /^person_[a-z0-9_]+$/);
    assert.ok(['A', 'B', 'C', 'D'].includes(p.birth.certainty), `${p.id} の生年確度`);
    if (p.historicalDeath) assert.ok(['A', 'B', 'C', 'D'].includes(p.historicalDeath.certainty));
  }
  const w = await newWorld();
  const v = validateWorld(w);
  assert.deepEqual(v.errors, []);
});

test('開始前に故人の人物は死亡状態、1180年7月に後鳥羽が誕生', async () => {
  const w = await newWorld();
  assert.equal(w.persons.person_minamoto_yoshitomo.status, 'dead');
  assert.equal(w.persons.person_gotoba.status, 'unborn');
  const { world, notices } = advanceTo(w, 1180, 7);
  assert.equal(world.persons.person_gotoba.status, 'alive');
  const n = notices.find((x) => x.type === 'birth' && x.personIds.includes('person_gotoba'));
  assert.match(n.text, /治承4年（1180年）7月14日、高倉上皇の皇子・尊成親王（後の後鳥羽天皇）が誕生しました/);
});

test('行動の予約と取り消し、成長の反映', async () => {
  let w = await newWorld(5);
  reserveAction(w, 'train_martial');
  reserveAction(w, 'train_martial');
  assert.throws(() => reserveAction(w, 'study'), /使い切り/);
  cancelAction(w, 1);
  assert.equal(w.player.actionPoints, 1);
  const before = w.persons.person_hojo_yoshitoki.stats.military;
  for (let i = 0; i < 12; i++) {
    while (w.player.actionPoints > 0) reserveAction(w, 'train_martial');
    w = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) }).world;
  }
  assert.ok(w.persons.person_hojo_yoshitoki.stats.military > before);
  assert.equal(w.player.reservedActions.length, 0);
  assert.equal(w.player.actionPoints, w.player.maxActionPoints);
});

test('幼少の人物は元服して成人扱いになる（泰時：建久5年2月）', async () => {
  const { world, notices } = advanceTo(await newWorld(), 1194, 2);
  assert.equal(world.persons.person_hojo_yasutoki.adult, true);
  assert.ok(notices.some((n) => n.type === 'adult' && /金剛が元服し、頼時と名乗りました/.test(n.text)));
});

test('推定生年の年齢表示', async () => {
  const w = await newWorld();
  assert.equal(formatAge(w.persons.person_hojo_yoshitoki, w.calendar), '18歳');
  assert.equal(formatAge(w.persons.person_kajiwara_kagetoki, w.calendar), '41歳前後（推定）');
  assert.equal(formatAge(w.persons.person_oe_hiromoto, w.calendar), '33歳（異説あり）');
});

test('義時の死亡でゲームが終了し、以降は月を進められない', async () => {
  const { world } = advanceTo(await newWorld(), 1230, 1);
  assert.equal(world.persons.person_hojo_yoshitoki.status, 'dead');
  assert.deepEqual({ y: world.calendar.year, m: world.calendar.month }, { y: 1224, m: 6 });
  assert.equal(world.gameOver.lifespanCompleted, true);
  assert.throws(() => advanceMonth(world, { expectedMonthKey: monthKey(world.calendar) }), /終了/);
});
