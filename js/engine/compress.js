// セーブデータの圧縮（外部ライブラリなし）。
// 文字列を UTF-8 のバイト列にして LZW で圧縮し、各コード（15ビット未満）を1文字の UTF-16 に詰める。
// サロゲート領域（0xD800～）を避けるため、コードには 0x20 を足して保存する。
// ブラウザの保存領域（localStorage はおよそ500万文字）に多くのセーブを残すために使う。

const OFFSET = 0x20;
const MAX_CODES = 32768 - OFFSET - 1;

export function compressText(str) {
  const bytes = new TextEncoder().encode(str);
  if (!bytes.length) return '';
  let dict = new Map();
  let next = 256;
  const out = [];
  let w = bytes[0];
  for (let i = 1; i < bytes.length; i++) {
    const c = bytes[i];
    const key = w * 256 + c; // (前置コード, 次のバイト) を一意な数値に
    const hit = dict.get(key);
    if (hit !== undefined) {
      w = hit;
      continue;
    }
    out.push(String.fromCharCode(w + OFFSET));
    if (next < MAX_CODES) {
      dict.set(key, next++);
    } else {
      // 辞書が満杯になったら初期化（復元側も同じ規則で初期化する）
      dict = new Map();
      next = 256;
    }
    w = c;
  }
  out.push(String.fromCharCode(w + OFFSET));
  // 大きな配列を join で連結
  return out.join('');
}

export function decompressText(z) {
  if (!z) return '';
  let prefix = new Int32Array(MAX_CODES + 1);
  let last = new Uint8Array(MAX_CODES + 1);
  let first = new Uint8Array(MAX_CODES + 1);
  let next = 256;
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1;
    last[i] = i;
    first[i] = i;
  }
  const out = [];
  const stack = [];
  const emit = (code) => {
    stack.length = 0;
    let c = code;
    while (c >= 0) {
      stack.push(last[c]);
      c = prefix[c];
    }
    for (let k = stack.length - 1; k >= 0; k--) out.push(stack[k]);
  };
  let prev = z.charCodeAt(0) - OFFSET;
  emit(prev);
  for (let i = 1; i < z.length; i++) {
    const code = z.charCodeAt(i) - OFFSET;
    let firstByte;
    if (code < next) {
      firstByte = first[code];
    } else if (code === next) {
      firstByte = first[prev]; // KwKwK の場合
    } else {
      throw new Error('圧縮データが壊れています。');
    }
    if (next < MAX_CODES) {
      prefix[next] = prev;
      last[next] = firstByte;
      first[next] = first[prev];
      next++;
      emit(code);
      prev = code;
    } else {
      // 圧縮側と同じ時点で辞書を初期化
      next = 256;
      emit(code);
      prev = code;
    }
  }
  return new TextDecoder().decode(Uint8Array.from(out));
}
