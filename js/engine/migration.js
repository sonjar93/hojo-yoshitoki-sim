// セーブデータの互換性処理（仕様書 2-3）
// MIGRATIONS[n] は schemaVersion n のワールドを n+1 に変換する関数。
// 変換は必ず複製に対して行い、元データは保存層がバックアップしてから渡す。

import { SCHEMA_VERSION } from './constants.js';
import { deepClone } from './world.js';

export const MIGRATIONS = {
  // 例）1: (w) => { w.newField = ...; return w; },
};

export class MigrationError extends Error {}

export function migrateWorld(world, opts = {}) {
  const migrations = opts.migrations ?? MIGRATIONS;
  const target = opts.targetVersion ?? SCHEMA_VERSION;
  const from = world?.meta?.schemaVersion;
  if (!Number.isInteger(from)) throw new MigrationError('schemaVersion が不明なセーブデータです。');
  if (from > target) {
    throw new MigrationError(
      `このセーブデータ（schema ${from}）は新しいバージョンのゲームで作られています。現在のゲーム（schema ${target}）では開けません。新しいバージョンで起動するか、バックアップから復元してください。`
    );
  }
  let w = deepClone(world);
  const log = [];
  for (let v = from; v < target; v++) {
    const fn = migrations[v];
    if (!fn) throw new MigrationError(`schema ${v} → ${v + 1} の移行処理がありません。`);
    w = fn(w) ?? w;
    w.meta.schemaVersion = v + 1;
    log.push({ fromVersion: v, toVersion: v + 1, migratedAt: opts.now ?? new Date().toISOString(), result: 'ok' });
  }
  return { world: w, log, migrated: log.length > 0 };
}

/** 後方互換のため、欠けている任意フィールドを既定値で補う（schemaVersion を上げない軽微な追加用） */
export function normalizeWorld(w) {
  w.eventState ??= { fired: {} };
  w.eventState.fired ??= {};
  w.notifications ??= [];
  w.logSeq ??= w.log?.length ?? 0;
  w.sources ??= [];
  w.regions ??= {};
  for (const p of Object.values(w.persons ?? {})) {
    p.exp ??= {};
    p.memory ??= [];
    p.historyDiverged ??= false;
  }
  return w;
}
