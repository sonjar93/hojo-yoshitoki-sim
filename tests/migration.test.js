// ⑩ 旧セーブの移行で人物・所領・関係を保持する
// 本番の移行表はまだ空（schema 1 が最初の公開形式）のため、仮の schema 2 への移行を注入して仕組みを検証する。
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { createSaveManager, MemoryStorage } from '../js/engine/save.js';
import { migrateWorld, MigrationError } from '../js/engine/migration.js';

const testMigrations = {
  1: (w) => {
    // 例：将来の関係データ（Phase 2）を追加する移行
    w.relationships = [];
    for (const p of Object.values(w.persons)) p.relationshipIds = [];
    return w;
  },
};

test('⑩ 旧schemaのセーブを読み込むと移行され、人物・家・年月が保持される', async () => {
  const storage = new MemoryStorage();
  const oldSm = createSaveManager(storage, { now: () => '2026-11-29T00:00:00.000Z' });
  const w = advanceTo(await newWorld(), 1185, 3).world;
  oldSm.saveManual(w, 1);

  const newSm = createSaveManager(storage, { migrations: testMigrations, targetVersion: 2 });
  const r = newSm.load('manual:1');
  assert.equal(r.migrated, true);
  assert.equal(r.world.meta.schemaVersion, 2);
  assert.deepEqual(r.world.relationships, []);
  assert.deepEqual(Object.keys(r.world.persons).sort(), Object.keys(w.persons).sort());
  for (const id of Object.keys(w.persons)) {
    assert.equal(r.world.persons[id].status, w.persons[id].status);
    assert.deepEqual(r.world.persons[id].stats, w.persons[id].stats);
  }
  assert.deepEqual(r.world.houses, w.houses);
  assert.deepEqual(r.world.calendar, w.calendar);
  assert.equal(r.world.meta.migrationLog.length, 1);
  // 変換前の原本が残っている
  assert.ok(storage.getItem('hojo-yoshitoki:migbak:manual:1'));
});

test('新しいschemaのセーブは古いゲームで開かず、理由を示す', async () => {
  const w = await newWorld();
  w.meta.schemaVersion = 99;
  assert.throws(() => migrateWorld(w), (e) => e instanceof MigrationError && /新しいバージョン/.test(e.message));
});

test('移行処理が欠けている場合はエラー', async () => {
  const w = await newWorld();
  assert.throws(() => migrateWorld(w, { migrations: {}, targetVersion: 2 }), /移行処理がありません/);
});
