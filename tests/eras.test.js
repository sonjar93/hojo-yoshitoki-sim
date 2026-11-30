// 年代別の御家人：時代の変わり目に、その時代に名の見える人々が加わる
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo, scenario } from './helpers.js';
import { deepClone } from '../js/engine/world.js';
import { validateWorld } from '../js/engine/validate.js';
import { migrateWorld } from '../js/engine/migration.js';
import { SCHEMA_VERSION } from '../js/engine/constants.js';
import { currentEra, eraDefs } from '../js/engine/events.js';

test('時代区分のデータ：資料の年代区分（1180〜1221）を持つ', async () => {
  await scenario();
  const ids = eraDefs().map((e) => e.from.year);
  for (const y of [1180, 1183, 1185, 1189, 1199, 1203, 1213, 1219, 1221]) assert.ok(ids.includes(y), `${y}年`);
});

test('開始時には、のちの時代の御家人はまだいない（未登場）', async () => {
  const w = await newWorld(1);
  for (const id of ['person_nakahara_chikayoshi', 'person_nikaido_yukimasa', 'person_iga_mitsusue', 'person_miura_taneyoshi', 'person_fujiwara_hideyasu']) {
    assert.equal(w.persons[id].status, 'unborn', id);
  }
  // 1180年の勢力は開始時から存在する（甲斐源氏・木曾義仲・佐竹氏など頼朝方とは別の源氏も）
  for (const id of ['person_takeda_nobuyoshi', 'person_kiso_yoshinaka', 'person_satake_hideyoshi', 'person_oyama_tomomasa']) assert.equal(w.persons[id].status, 'alive', id);
  assert.notEqual(w.houses.house_kiso.stance, 'genji', '木曾義仲は頼朝方と同一にしない');
});

test('時代が変わると、その時代の人々が登場し、知らせが出る', async () => {
  const { world: w, notices } = advanceTo(await newWorld(2), 1185, 5);
  assert.equal(w.persons.person_nakahara_chikayoshi.status, 'alive');
  assert.equal(w.persons.person_nikaido_yukimasa.status, 'alive');
  assert.equal(w.persons.person_iga_mitsusue.status, 'unborn');
  const age = notices.filter((n) => n.type === 'age');
  assert.ok(age.some((n) => n.text.includes('義仲の入京') && n.text.includes('中原親能')));
  assert.ok(age.some((n) => n.text.includes('平氏滅亡の後') && n.text.includes('二階堂行政')));
  assert.equal(currentEra(w).id, 'era_1185');
  // 生年の分かる人物も、年齢は生年から数える
  assert.ok(w.persons.person_nakahara_chikayoshi.adult);
  assert.deepEqual(validateWorld(w).errors, []);
});

test('個人ごとの陣営：承久の乱で院方についた御家人は、幕府が勝てば処断される', async () => {
  const base = advanceTo(await newWorld(4), 1221, 4).world;
  if (base.gameOver) return;
  const hot = deepClone(base);
  Object.assign(hot.court.metrics, { antiBakufu: 90, autonomy: 90, cloistered: 0, emperor: 0, regent: 0, courtiers: 0 });
  const w = advanceTo(hot, 1221, 7).world;
  if (w.eventState.events.jokyu_battle?.outcome !== 'bakufu_victory') return;
  assert.equal(w.persons.person_miura_taneyoshi.status, 'dead', '三浦胤義（兄の義村は幕府方）');
  assert.equal(w.persons.person_miura_yoshimura.status === 'alive' || w.persons.person_miura_yoshimura.death.kind === 'natural', true);
  assert.equal(w.persons.person_iga_mitsusue.status, 'dead', '京都守護・伊賀光季は院方に討たれる');
});

test('旧セーブ（schema 8）の移行：過ぎた時代の人物を補い、時代の知らせは繰り返さない', async () => {
  const sc = await scenario();
  const w = advanceTo(await newWorld(3), 1200, 1).world;
  const old = deepClone(w);
  for (const id of Object.keys(old.persons)) if (old.persons[id].appearance?.era || ['person_takeda_nobuyoshi', 'person_kiso_yoshinaka', 'person_chiba_tanemasa'].includes(id)) delete old.persons[id];
  for (const k of Object.keys(old.eventState.fired)) if (k.startsWith('era:')) delete old.eventState.fired[k];
  old.meta.schemaVersion = 8;
  const { world: m } = migrateWorld(old, { scenario: sc });
  assert.equal(m.meta.schemaVersion, SCHEMA_VERSION);
  assert.equal(m.persons.person_nikaido_yukimasa.status, 'alive');
  assert.equal(m.persons.person_kiso_yoshinaka.status, 'dead', '1184年に討死済み');
  assert.ok(m.eventState.fired['era:era_1199']);
  assert.deepEqual(validateWorld(m).errors, []);
  const r = advanceTo(m, 1201, 1);
  assert.ok(!r.notices.some((n) => n.type === 'age' && n.text.includes('頼朝亡き後')));
});
