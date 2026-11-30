// Phase 9：UI統合・バランス・長期プレイ（1180年から義時の死まで継続プレイ可能）
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { advanceMonth, killPerson } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { deepClone } from '../js/engine/world.js';
import { validateWorld } from '../js/engine/validate.js';
import { createSaveManager, wrapLocalStorage } from '../js/engine/save.js';
import { designateHeir } from '../js/engine/houses.js';
import { setRelation } from '../js/engine/relations.js';
import { EVAL_ITEMS, evaluate, majorGokenin } from '../js/engine/evaluation.js';
import { eventDefs, pendingDecisions } from '../js/engine/events.js';

const Y = 'person_hojo_yoshitoki';

class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  key(i) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}

let cache1206 = null;
async function w1206() {
  if (!cache1206) cache1206 = advanceTo(await newWorld(2), 1206, 1).world;
  return deepClone(cache1206);
}

test('天下掌握の評価：5項目が0〜100で、目安と未達の項目を返す', async () => {
  const w = await w1206();
  const ev = evaluate(w);
  for (const it of EVAL_ITEMS) {
    const v = ev.items[it.key].value;
    assert.ok(v >= 0 && v <= 100, `${it.key}=${v}`);
    assert.ok(ev.thresholds[it.key] > 0);
  }
  assert.equal(ev.lifespan, null, '存命中は寿命完遂が未確定');
  assert.equal(ev.cleared, false, '存命中はクリアにならない');
});

test('評価は義時の働きに応える：後継者の指名と一族の和、御家人の信頼', async () => {
  const w = await w1206();
  const h = w.houses.house_hojo_main;
  assert.equal(h.headId, Y);
  const before = evaluate(w).items;
  designateHeir(w, h.id, 'person_hojo_yasutoki');
  assert.ok(evaluate(w).items.hojo.value > before.hojo.value);
  for (const p of majorGokenin(w)) setRelation(w, p.id, Y, { affection: 90, trust: 90, loyalty: 60, fear: 10, wariness: 0, obligation: 60, grudge: 0 }, w.calendar);
  assert.ok(evaluate(w).items.control.value > before.control.value);
});

test('クリアは天寿を全うし、すべての項目が目安に届いたときだけ', async () => {
  const w = await w1206();
  const ctx = { date: { year: 1206, month: 2 }, notices: [] };
  // 暗殺されれば、ほかの項目にかかわらずゲームオーバー
  const a = deepClone(w);
  killPerson(a, ctx, a.persons[Y], { kind: 'assassination', cause: 'テスト', historical: false });
  assert.equal(a.gameOver.cleared, false);
  assert.equal(a.gameOver.lifespanCompleted, false);
  assert.ok(a.gameOver.epilogue.some((l) => l.includes('家督')), '終幕に北条家の行方');
  // 天寿でも、目安に届かない項目があれば未達
  const b = deepClone(w);
  b.rules.clear = { court: 101, stability: 0, control: 0, base: 0, hojo: 0 };
  killPerson(b, ctx, b.persons[Y], { kind: 'natural', cause: '病死', historical: false });
  assert.equal(b.gameOver.cleared, false);
  assert.deepEqual(b.gameOver.unmet, ['court']);
  assert.match(b.gameOver.text, /未達/);
  // 目安をすべて満たして天寿を全うすればクリア
  const c = deepClone(w);
  c.rules.clear = { court: 0, stability: 0, control: 0, base: 0, hojo: 0 };
  killPerson(c, ctx, c.persons[Y], { kind: 'natural', cause: '病死', historical: false });
  assert.equal(c.gameOver.cleared, true);
  assert.match(c.gameOver.text, /天下掌握/);
});

test('何もしない義時は、史実の流れだけでは天下掌握に届かない', async () => {
  const w = advanceTo(await newWorld(3), 1226, 1).world;
  assert.ok(w.gameOver);
  assert.equal(w.gameOver.cleared, false);
  assert.ok(w.gameOver.unmet.length >= 1);
});

test('義時が関わる史実の出来事は、どれも前の月に予告される（まとめて進めても選び損ねない）', async () => {
  let w = await newWorld(5);
  const announced = new Set();
  while (!w.gameOver && w.calendar.year < 1215) {
    const r = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
    w = r.world;
    for (const d of pendingDecisions(w)) announced.add(d.eventId);
  }
  for (const [id, st] of Object.entries(w.eventState.events)) {
    const def = eventDefs().find((d) => d.id === id);
    if (st.status !== 'resolved' || !st.choice) continue;
    assert.ok(announced.has(id), `${def.name} は予告されてから解決した`);
  }
});

test('長期プレイ：途中でセーブして読み込み直しても、義時の死まで続けられる', async () => {
  const storage = new MemoryStorage();
  const saves = createSaveManager(wrapLocalStorage(storage), { now: () => '2026-11-30T00:00:00.000Z' });
  let w = await newWorld(6);
  w = advanceTo(w, 1200, 1).world;
  saves.saveManual(w, 1, '1200年');
  const loaded = saves.load('manual:1').world;
  assert.deepEqual(loaded.court, w.court);
  let x = loaded;
  let lastYear = x.calendar.year;
  while (!x.gameOver && x.calendar.year < 1240) {
    x = advanceMonth(x, { expectedMonthKey: monthKey(x.calendar) }).world;
    if (x.calendar.year !== lastYear && x.calendar.year % 10 === 0) {
      assert.deepEqual(validateWorld(x).errors, [], `${x.calendar.year}年`);
      saves.saveAuto(x);
    }
    lastYear = x.calendar.year;
  }
  assert.ok(x.gameOver, '義時の死でゲームが終わる');
  assert.ok(x.gameOver.evaluation);
  assert.deepEqual(validateWorld(x).errors, []);
});
