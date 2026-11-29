import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { createSaveManager, MemoryStorage, SaveError } from '../js/engine/save.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';

let clock = 0;
const now = () => new Date(Date.UTC(2026, 10, 29) + clock++ * 1000).toISOString();

test('セーブ → ロードで状態が完全に一致する（乱数状態も含む）', async () => {
  const sm = createSaveManager(new MemoryStorage(), { now });
  const { world } = advanceTo(await newWorld(), 1181, 3);
  const slot = sm.saveManual(world, 1, 'テスト');
  const r = sm.load(slot);
  assert.deepEqual(r.world, world);
  // ロード後に進めた結果も一致
  const a = advanceMonth(world, { expectedMonthKey: monthKey(world.calendar) }).world;
  const b = advanceMonth(r.world, { expectedMonthKey: monthKey(r.world.calendar) }).world;
  assert.deepEqual(a, b);
});

test('自動セーブは月ごとに作られ、直近24か月分（12か月以上）を保持する', async () => {
  const sm = createSaveManager(new MemoryStorage(), { now });
  let w = await newWorld();
  sm.saveAuto(w);
  for (let i = 0; i < 30; i++) {
    w = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) }).world;
    sm.saveAuto(w);
  }
  const autos = sm.listSlots().filter((s) => s.kind === 'auto');
  assert.equal(autos.length, 24);
  assert.ok(autos.some((s) => s.slot === `auto:${monthKey(w.calendar)}`));
});

test('破損したセーブはバックアップ（書き込み前の版）から復元する', async () => {
  const storage = new MemoryStorage();
  const sm = createSaveManager(storage, { now });
  const w1 = await newWorld();
  sm.saveManual(w1, 2);
  const w2 = advanceTo(w1, 1180, 6).world;
  sm.saveManual(w2, 2); // 1回目の内容が :bak に退避される
  const key = 'hojo-yoshitoki:save:manual:2';
  const env = JSON.parse(storage.getItem(key));
  env.payloadZ = env.payloadZ.slice(0, 100) + 'X' + env.payloadZ.slice(101); // 改ざん → チェックサム不一致
  storage.setItem(key, JSON.stringify(env));
  assert.equal(sm.listSlots().find((s) => s.slot === 'manual:2').intact, false);
  const r = sm.load('manual:2');
  assert.equal(r.restoredFromBackup, true);
  assert.deepEqual(r.world.calendar, w1.calendar);
});

test('バックアップも壊れていればエラーを返す', async () => {
  const storage = new MemoryStorage();
  const sm = createSaveManager(storage, { now });
  storage.setItem('hojo-yoshitoki:save:manual:3', '{broken');
  assert.throws(() => sm.load('manual:3'), SaveError);
});

test('月次処理ジャーナル：途中終了を検知して処理前状態へ戻せる', async () => {
  const storage = new MemoryStorage();
  const sm = createSaveManager(storage, { now });
  const w = await newWorld();
  sm.beginProcessing(w);
  advanceMonth(w, { expectedMonthKey: monthKey(w.calendar), onSnapshot: (x) => sm.savePreAdvance(x) });
  // ここでクラッシュしたと想定（endProcessing が呼ばれない）
  const rec = sm.checkRecovery();
  assert.equal(rec.needed, true);
  const r = sm.load(rec.slot);
  assert.deepEqual(r.world.calendar, w.calendar);
  sm.endProcessing();
  assert.equal(sm.checkRecovery().needed, false);
});

test('処理中のワールドは通常セーブとして保存できない', async () => {
  const sm = createSaveManager(new MemoryStorage(), { now });
  const w = await newWorld();
  w.processing = { monthKey: '1180-05', completedSteps: [] };
  assert.throws(() => sm.saveManual(w, 1), /途中/);
});

test('書き出し・読み込み（ファイル経由）', async () => {
  const sm = createSaveManager(new MemoryStorage(), { now });
  const w = advanceTo(await newWorld(), 1182, 9).world;
  const text = sm.exportText(w);
  const r = sm.importText(text);
  assert.deepEqual(r.world, w);
});

test('ブラウザの保存容量の範囲で、長期プレイでも24か月分の自動セーブを残せる', async () => {
  // localStorage の上限（約500万文字）を模した容量制限つきストレージ
  class LimitedStorage extends MemoryStorage {
    setItem(k, v) {
      let total = 0;
      for (const [key, val] of this.map) if (key !== k) total += key.length + val.length;
      if (total + k.length + String(v).length > 5_000_000) throw new Error('QuotaExceededError');
      super.setItem(k, v);
    }
  }
  const storage = new LimitedStorage();
  const sm = createSaveManager(storage, { now });
  let w = advanceTo(await newWorld(5), 1215, 1).world;
  for (let i = 1; i <= 5; i++) sm.saveManual(w, i);
  for (let i = 0; i < 30; i++) {
    w = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) }).world;
    sm.savePreAdvance(w);
    sm.saveAuto(w);
  }
  const autos = sm.listSlots().filter((s) => s.kind === 'auto');
  assert.ok(autos.length >= 12, `自動セーブ ${autos.length} 件`);
  assert.deepEqual(sm.load(autos[0].slot).world.meta.schemaVersion, w.meta.schemaVersion);
});
