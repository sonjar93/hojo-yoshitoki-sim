import test from 'node:test';
import assert from 'node:assert/strict';
import { compressText, decompressText } from '../js/engine/compress.js';
import { newWorld, advanceTo } from './helpers.js';
import { createRandomState, nextRandom } from '../js/engine/rng.js';

test('圧縮と復元で元の文字列に戻る（日本語・記号・空文字・反復）', () => {
  const cases = ['', 'a', 'あ', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '北条義時'.repeat(1000), '{"x":"\\u0000\\n🏯"}', 'abababababababab'];
  for (const c of cases) assert.equal(decompressText(compressText(c)), c);
});

test('辞書が満杯になる長い乱雑なデータでも正しく復元できる', () => {
  const r = createRandomState(7);
  let s = '';
  for (let i = 0; i < 300000; i++) s += String.fromCharCode(32 + Math.floor(nextRandom(r) * 2000));
  assert.equal(decompressText(compressText(s)), s);
  const z = compressText(s);
  for (let i = 0; i < z.length; i++) {
    const c = z.charCodeAt(i);
    assert.ok(c >= 0x20 && c < 0xd800, 'サロゲート領域の文字を含まない');
  }
});

test('長期プレイのセーブは十分に小さくなる', async () => {
  const { world } = advanceTo(await newWorld(1), 1200, 1);
  const json = JSON.stringify(world);
  const z = compressText(json);
  assert.equal(decompressText(z), json);
  assert.ok(z.length < json.length / 3, `圧縮率 ${(z.length / json.length).toFixed(2)}`);
});
