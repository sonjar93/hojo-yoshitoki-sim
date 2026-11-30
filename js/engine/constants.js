// バージョン情報。セーブデータの互換性判定に使う。
// schemaVersion を上げたら js/engine/migration.js に移行処理を必ず追加すること。
export const GAME_VERSION = '0.10.0';
export const SCHEMA_VERSION = 10;
export const SAVE_FORMAT = 'hojo-yoshitoki-save';

// 史実データの確度ラベル（仕様書 16-2）
export const CERTAINTY = {
  A: '確実性高',
  B: '有力説',
  C: '推定',
  D: 'ゲーム仮説',
};

export const ABILITY_LABELS = {
  politics: '政治',
  military: '軍事',
  intellect: '知略',
  administration: '行政',
  negotiation: '交渉',
  leadership: '統率',
  intelligence: '諜報',
  culture: '教養',
  health: '健康',
};

export const PERSONALITY_LABELS = {
  ambition: '野心',
  loyalty: '忠誠傾向',
  caution: '慎重さ',
  suspicion: '猜疑心',
  honor: '名誉心',
  cooperation: '協調性',
  temper: '短気',
  mercy: '慈悲',
  riskTolerance: 'リスク許容度',
};

export const DEATH_KIND_LABELS = {
  natural: '病死・自然死',
  battle: '戦死',
  execution: '処刑・誅殺',
  assassination: '暗殺',
  suicide: '自害',
  unknown: '不明',
};
