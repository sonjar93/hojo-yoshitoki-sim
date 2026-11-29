// セーブ管理（仕様書 2-2 / 16-3）
// - 毎月開始時の自動セーブ（既定で直近24か月分を保持）
// - 手動セーブ枠
// - 書き込み前バックアップ（<key>:bak）
// - チェックサムによる整合性検査と、破損時のバックアップからの復元
// - 月次処理のジャーナル（処理中に落ちた場合の復元）
// - マイグレーション（変換前の原本を migbak: に保存）

import { GAME_VERSION, SAVE_FORMAT, SCHEMA_VERSION } from './constants.js';
import { formatDate, monthKey } from './calendar.js';
import { migrateWorld, normalizeWorld } from './migration.js';
import { validateWorld } from './validate.js';
import { compressText, decompressText } from './compress.js';

const PREFIX = 'hojo-yoshitoki:';
const MIN_AUTOSAVES = 12; // 仕様書 2-2：直近12か月以上

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    this.map.set(k, String(v));
  }
  removeItem(k) {
    this.map.delete(k);
  }
  keys() {
    return [...this.map.keys()];
  }
}

/** window.localStorage を keys() 付きの形に包む */
export function wrapLocalStorage(ls) {
  return {
    getItem: (k) => ls.getItem(k),
    setItem: (k, v) => ls.setItem(k, v),
    removeItem: (k) => ls.removeItem(k),
    keys: () => {
      const out = [];
      for (let i = 0; i < ls.length; i++) out.push(ls.key(i));
      return out;
    },
  };
}

export class SaveError extends Error {}

export function buildEnvelope(world, { kind, label, now, migrationLog = [], compress = false }) {
  const payload = JSON.stringify(world);
  const meta = {
    gameVersion: GAME_VERSION,
    schemaVersion: world.meta.schemaVersion,
    scenarioVersion: world.meta.scenarioVersion,
    saveDate: now,
    inGameDate: { ...world.calendar },
    inGameDateText: formatDate(world.calendar),
    randomSeed: world.random.seed,
    lastCommittedMonth: world.lastCommittedMonth,
    kind,
    label: label ?? '',
    gameOver: !!world.gameOver,
    migrationLog,
  };
  if (compress) {
    const z = compressText(payload);
    return { format: SAVE_FORMAT, meta, encoding: 'lzw15-utf8', payloadZ: z, zsum: fnv1a(z), checksum: fnv1a(payload) };
  }
  return { format: SAVE_FORMAT, meta, payload, checksum: fnv1a(payload) };
}

/** 文字列からエンベロープを読み、検査・移行して world を返す */
export function openEnvelope(text, opts = {}) {
  let env;
  try {
    env = JSON.parse(text);
  } catch {
    throw new SaveError('セーブデータを読み取れません（JSONとして壊れています）。');
  }
  if (env?.format !== SAVE_FORMAT) throw new SaveError('このゲームのセーブデータではありません。');
  if (env.encoding === 'lzw15-utf8') {
    if (typeof env.payloadZ !== 'string' || fnv1a(env.payloadZ) !== env.zsum) {
      throw new SaveError('セーブデータが破損しています（チェックサム不一致）。');
    }
    try {
      env.payload = decompressText(env.payloadZ);
    } catch {
      throw new SaveError('セーブデータを展開できません。');
    }
  }
  if (typeof env.payload !== 'string' || fnv1a(env.payload) !== env.checksum) {
    throw new SaveError('セーブデータが破損しています（チェックサム不一致）。');
  }
  let world;
  try {
    world = JSON.parse(env.payload);
  } catch {
    throw new SaveError('セーブデータ本体を読み取れません。');
  }
  const { world: migrated, log, migrated: didMigrate } = migrateWorld(world, opts);
  normalizeWorld(migrated);
  const v = validateWorld(migrated);
  if (!v.ok) throw new SaveError(`整合性検査に失敗しました：${v.errors.slice(0, 5).join(' / ')}`);
  return { world: migrated, envelope: env, migrated: didMigrate, migrationLog: log };
}

export function createSaveManager(storage, opts = {}) {
  const now = opts.now ?? (() => new Date().toISOString());
  const autosaveKeep = opts.autosaveKeep ?? 24;
  const manualSlots = opts.manualSlots ?? 5;
  const migrationOpts = { migrations: opts.migrations, targetVersion: opts.targetVersion, scenario: opts.scenario };

  const k = (name) => PREFIX + name;

  function writeSafe(key, value) {
    const prev = storage.getItem(key);
    try {
      if (prev != null) storage.setItem(key + ':bak', prev);
      storage.setItem(key, value);
    } catch (e) {
      throw new SaveError(`保存に失敗しました（容量不足の可能性）：${e.message}`);
    }
    if (storage.getItem(key) !== value) throw new SaveError('保存後の読み戻し確認に失敗しました。');
  }

  function save(world, slotName, kind, label) {
    if (world.processing) throw new SaveError('月次処理の途中状態は通常セーブとして保存できません。');
    const env = buildEnvelope(world, { kind, label, now: now(), compress: true });
    const text = JSON.stringify(env);
    try {
      writeSafe(k(`save:${slotName}`), text);
    } catch (e) {
      // 容量不足：古い自動セーブを最低保持数まで減らして再試行
      if (!pruneAutosaves(MIN_AUTOSAVES)) throw e;
      writeSafe(k(`save:${slotName}`), text);
    }
    return slotName;
  }

  function saveAuto(world) {
    const slot = `auto:${monthKey(world.calendar)}`;
    save(world, slot, 'auto', '自動セーブ（月初）');
    pruneAutosaves();
    return slot;
  }

  /** 戻り値：削除したかどうか */
  function pruneAutosaves(keep = autosaveKeep) {
    const autos = listSlots().filter((s) => s.kind === 'auto');
    autos.sort((a, b) => (a.slot < b.slot ? 1 : -1)); // 新しい順
    const drop = autos.slice(keep);
    for (const s of drop) {
      storage.removeItem(k(`save:${s.slot}`));
      storage.removeItem(k(`save:${s.slot}`) + ':bak');
    }
    // :bak は書き込み前の退避用。自動セーブは月ごとに別の枠なので不要
    for (const s of autos) storage.removeItem(k(`save:${s.slot}`) + ':bak');
    return drop.length > 0;
  }

  function saveManual(world, index, label) {
    if (!(index >= 1 && index <= manualSlots)) throw new SaveError('手動セーブ枠の番号が不正です。');
    return save(world, `manual:${index}`, 'manual', label || `手動セーブ ${index}`);
  }

  function savePreAdvance(world) {
    return save(world, 'pre-advance', 'pre-advance', '月次処理前のバックアップ');
  }

  function readMeta(slot) {
    const raw = storage.getItem(k(`save:${slot}`));
    if (raw == null) return null;
    try {
      const env = JSON.parse(raw);
      const intact = env.encoding ? fnv1a(env.payloadZ ?? '') === env.zsum : fnv1a(env.payload) === env.checksum;
      return { slot, ...env.meta, intact };
    } catch {
      return { slot, kind: slot.split(':')[0], intact: false };
    }
  }

  function listSlots() {
    return storage
      .keys()
      .filter((key) => key.startsWith(k('save:')) && !key.endsWith(':bak'))
      .map((key) => readMeta(key.slice(k('save:').length)))
      .filter(Boolean);
  }

  function load(slot) {
    const key = k(`save:${slot}`);
    const raw = storage.getItem(key);
    if (raw == null) throw new SaveError(`セーブ「${slot}」がありません。`);
    let first;
    try {
      const r = openEnvelope(raw, migrationOpts);
      if (r.migrated) {
        storage.setItem(k(`migbak:${slot}`), raw); // 変換前の原本
        r.world.meta.migrationLog = [...(r.world.meta.migrationLog ?? []), ...r.migrationLog];
      }
      return { ...r, restoredFromBackup: false, slot };
    } catch (e) {
      first = e;
    }
    const bak = storage.getItem(key + ':bak');
    if (bak != null) {
      try {
        const r = openEnvelope(bak, migrationOpts);
        return { ...r, restoredFromBackup: true, slot, error: first.message };
      } catch {
        /* バックアップも壊れている */
      }
    }
    throw first;
  }

  function latestPlayable() {
    const metas = listSlots().filter((m) => m.intact && m.kind !== 'pre-advance');
    metas.sort((a, b) => (a.saveDate < b.saveDate ? 1 : -1));
    return metas[0] ?? null;
  }

  function remove(slot) {
    storage.removeItem(k(`save:${slot}`));
    storage.removeItem(k(`save:${slot}`) + ':bak');
  }

  // --- 月次処理ジャーナル ---
  function beginProcessing(world) {
    storage.setItem(
      k('journal'),
      JSON.stringify({ status: 'processing', fromMonth: monthKey(world.calendar), startedAt: now() })
    );
  }
  function endProcessing() {
    storage.removeItem(k('journal'));
  }
  /** 前回、月次処理の途中で終了していたか */
  function checkRecovery() {
    const raw = storage.getItem(k('journal'));
    if (!raw) return { needed: false };
    try {
      const j = JSON.parse(raw);
      return { needed: true, fromMonth: j.fromMonth, startedAt: j.startedAt, slot: 'pre-advance' };
    } catch {
      return { needed: true, slot: 'pre-advance' };
    }
  }

  function exportText(world) {
    return JSON.stringify(buildEnvelope(world, { kind: 'export', label: '書き出し', now: now() }), null, 0);
  }

  function importText(text) {
    return openEnvelope(text, migrationOpts);
  }

  return {
    saveAuto,
    saveManual,
    savePreAdvance,
    load,
    listSlots,
    latestPlayable,
    remove,
    beginProcessing,
    endProcessing,
    checkRecovery,
    exportText,
    importText,
    manualSlots,
    autosaveKeep,
    schemaVersion: SCHEMA_VERSION,
  };
}
