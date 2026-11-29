// 決定論的な乱数（mulberry32）。状態はワールドに保存し、ロード後も同じ結果を再現する。

export function seedFrom(value) {
  // 文字列・数値どちらからでも32bitシードを作る
  const s = String(value);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function createRandomState(seed) {
  const s = seed >>> 0;
  return { seed: s, state: s, draws: 0 };
}

/** 0以上1未満の乱数を返し、random.state を進める */
export function nextRandom(random) {
  let t = (random.state = (random.state + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  random.draws = (random.draws ?? 0) + 1;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randomInt(random, min, max) {
  return min + Math.floor(nextRandom(random) * (max - min + 1));
}
