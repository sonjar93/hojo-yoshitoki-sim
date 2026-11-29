// ⑩ 旧セーブの移行で人物・所領・関係を保持する
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { newWorld, scenario } from './helpers.js';
import { createSaveManager, MemoryStorage } from '../js/engine/save.js';
import { migrateWorld, MigrationError } from '../js/engine/migration.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { activeSpouses } from '../js/engine/relations.js';
import { SCHEMA_VERSION } from '../js/engine/constants.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// v0.1.0（schema 1）の実際のゲームコードで作った、元暦2年3月のセーブ
const FIXTURE = path.join(here, 'fixtures/save_v0.1.0_schema1_1185-03.json');

async function loadV1(storage) {
  const raw = await readFile(FIXTURE, 'utf8');
  storage.setItem('hojo-yoshitoki:save:manual:1', raw);
  return JSON.parse(JSON.parse(raw).payload);
}

test('⑩ v0.1.0（schema 1）のセーブを読み込むと 最新 schema に移行され、人物・家・年月・能力が保持される', async () => {
  const storage = new MemoryStorage();
  const old = await loadV1(storage);
  const sm = createSaveManager(storage, { scenario: await scenario() });
  const r = sm.load('manual:1');
  const w = r.world;
  assert.equal(r.migrated, true);
  assert.equal(w.meta.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(w.calendar, old.calendar);
  for (const [id, p] of Object.entries(old.persons)) {
    assert.ok(w.persons[id], `${id} が残っている`);
    assert.equal(w.persons[id].status, p.status, `${id} の生死`);
    assert.deepEqual(w.persons[id].stats, p.stats, `${id} の能力`);
  }
  for (const id of Object.keys(old.houses)) assert.equal(w.houses[id].headId, old.houses[id].headId);
  // 配偶者は婚姻レコードへ
  assert.deepEqual(activeSpouses(w, 'person_minamoto_yoritomo'), ['person_hojo_masako']);
  assert.equal(w.persons.person_hojo_masako.spouseIds, undefined);
  // 予約行動は新形式へ
  assert.deepEqual(w.player.reservedActions, [{ actionId: 'train_martial' }]);
  // 旧セーブに無かった人物は、その時点の状態で追加（姫の前は1190年登場なので未登場）
  assert.equal(w.persons.person_hime_no_mae.status, 'unborn');
  assert.equal(w.persons.person_maki_no_kata.status, 'alive');
  // 過去の陣営変化は反映済み
  assert.equal(w.houses.house_chiba.stance, 'genji');
  // 変換前の原本と移行ログ
  assert.ok(storage.getItem('hojo-yoshitoki:migbak:manual:1'));
  assert.equal(w.meta.migrationLog.length, SCHEMA_VERSION - 1);
  assert.deepEqual(w.factions, []);
  // 移行後もそのまま月を進められる
  const next = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) }).world;
  assert.equal(next.calendar.month, 4);
});

test('将来の schema 追加も同じ仕組みで移行できる', async () => {
  const w = await newWorld();
  const r = migrateWorld(w, {
    targetVersion: SCHEMA_VERSION + 1,
    migrations: { [SCHEMA_VERSION]: (x) => { x.futureField = []; return x; } },
  });
  assert.equal(r.world.meta.schemaVersion, SCHEMA_VERSION + 1);
  assert.deepEqual(r.world.futureField, []);
  assert.deepEqual(r.world.persons, w.persons);
});

test('新しいschemaのセーブは古いゲームで開かず、理由を示す', async () => {
  const w = await newWorld();
  w.meta.schemaVersion = 99;
  assert.throws(() => migrateWorld(w), (e) => e instanceof MigrationError && /新しいバージョン/.test(e.message));
});

test('移行処理が欠けている場合はエラー', async () => {
  const w = await newWorld();
  assert.throws(() => migrateWorld(w, { migrations: {}, targetVersion: SCHEMA_VERSION + 1 }), /移行処理がありません/);
});
