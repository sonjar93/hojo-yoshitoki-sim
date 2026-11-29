// version.json（キャッシュ対策）がゲームの版番号・モジュール一覧と一致しているか
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { GAME_VERSION } from '../js/engine/constants.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function listJs(dir) {
  const out = [];
  for (const e of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...(await listJs(rel)));
    else if (e.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

test('version.json の版番号とモジュール一覧が最新', async () => {
  const info = JSON.parse(await readFile(path.join(root, 'version.json'), 'utf8'));
  assert.equal(info.version, GAME_VERSION, 'constants.js の GAME_VERSION と version.json を揃えてください');
  assert.deepEqual([...info.modules].sort(), (await listJs('js')).sort(), 'version.json の modules を更新してください');
});
