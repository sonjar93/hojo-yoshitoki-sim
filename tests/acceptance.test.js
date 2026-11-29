// 仕様書 17-1 の必須受入テストのうち、Phase 1 の範囲で判定できるもの
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { visiblePersons } from '../js/engine/world.js';
import { formatAge, ageAt } from '../js/engine/persons.js';
import { advanceMonth, MonthProcessError } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';

test('① 泰時は1180年開始時に未出生で、人物一覧にも出ない', async () => {
  const w = await newWorld();
  const y = w.persons.person_hojo_yasutoki;
  assert.equal(y.status, 'unborn');
  assert.ok(!visiblePersons(w).some((p) => p.id === y.id));
});

test('① 泰時は1183年の設定月に誕生通知が出る（月不詳のため年単位の文）', async () => {
  const { world, notices } = advanceTo(await newWorld(), 1183, 1);
  const y = world.persons.person_hojo_yasutoki;
  assert.equal(y.status, 'alive');
  const n = notices.find((x) => x.type === 'birth' && x.personIds.includes(y.id));
  assert.ok(n, '誕生通知がある');
  assert.equal(n.date.year, 1183);
  assert.match(n.text, /寿永2年（1183年）、北条義時の子・金剛（後の北条泰時）が誕生したとされます/);
  assert.doesNotMatch(n.text, /1月/, '推定月を断定表示しない');
  // 前月にはまだ生まれていない
  const before = advanceTo(await newWorld(), 1182, 12).world;
  assert.equal(before.persons.person_hojo_yasutoki.status, 'unborn');
});

test('② 生年不詳の人物（義村・能員）の年齢を断定しない', async () => {
  const w = await newWorld();
  for (const id of ['person_miura_yoshimura', 'person_hiki_yoshikazu']) {
    assert.equal(ageAt(w.persons[id], w.calendar), null);
    assert.equal(formatAge(w.persons[id], w.calendar), '不詳');
  }
});

test('③ 大江広元を1180年の鎌倉政務担当として配置しない', async () => {
  const w = await newWorld();
  const h = w.persons.person_oe_hiromoto;
  assert.equal(h.status, 'alive');
  assert.notEqual(h.location, 'region_sagami_kamakura');
  assert.doesNotMatch(h.role ?? '', /鎌倉/);
  const later = advanceTo(w, 1184, 6).world.persons.person_oe_hiromoto;
  assert.equal(later.location, 'region_sagami_kamakura');
});

test('⑥ 和田氏を三浦氏と別家として管理する', async () => {
  const w = await newWorld();
  assert.notEqual(w.persons.person_wada_yoshimori.houseId, w.persons.person_miura_yoshizumi.houseId);
  assert.equal(w.houses.house_wada.branchOf, 'house_miura_main');
});

test('⑨ 月次処理の二重実行を防ぐ', async () => {
  const w = await newWorld();
  const key = monthKey(w.calendar);
  const r = advanceMonth(w, { expectedMonthKey: key });
  // 同じ画面（古い年月）から再度実行 → 拒否
  assert.throws(() => advanceMonth(r.world, { expectedMonthKey: key }), (e) => e instanceof MonthProcessError && e.code === 'DOUBLE_EXECUTION');
  // 入力ワールドは変更されていない
  assert.equal(monthKey(w.calendar), key);
  assert.equal(w.lastCommittedMonth, key);
});

test('⑨ 処理途中で失敗しても何も確定しない', async () => {
  const w = await newWorld();
  const snapshot = JSON.stringify(w);
  assert.throws(() => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar), failAt: 'events' }));
  assert.equal(JSON.stringify(w), snapshot);
});

test('⑪ 史実の死亡は一度だけ処理され、既に死亡した人物には再発火しない', async () => {
  const { world, notices } = advanceTo(await newWorld(), 1181, 6);
  const deaths = notices.filter((n) => n.type === 'death' && n.personIds.includes('person_miura_yoshiaki'));
  assert.equal(deaths.length, 1);
  assert.equal(world.persons.person_miura_yoshiaki.status, 'dead');
  // 当主死亡で三浦氏の家督が義澄へ（暫定継承）
  assert.equal(world.houses.house_miura_main.headId, 'person_miura_yoshizumi');
});

test('⑪ 史実から分岐した人物は史実の死亡予定を使わない', async () => {
  const w = await newWorld();
  w.persons.person_miura_yoshiaki.historyDiverged = true;
  w.persons.person_miura_yoshiaki.stats.health = 100;
  const { world } = advanceTo(w, 1180, 9);
  // 確率モデルに切り替わるので、史実の死（衣笠城合戦での討死）は起こらない
  const p = world.persons.person_miura_yoshiaki;
  assert.ok(p.status === 'alive' || (p.death.kind === 'natural' && !p.death.historical));
});
