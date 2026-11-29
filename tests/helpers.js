import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadScenario } from '../js/engine/scenario.js';
import { createWorld } from '../js/engine/world.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function scenario() {
  return loadScenario(path.join(root, 'data/scenario_1180'), async (p) => JSON.parse(await readFile(p, 'utf8')));
}

export async function newWorld(seed = 12345) {
  return createWorld(await scenario(), { seed, now: '2026-11-29T00:00:00.000Z' });
}

/** 指定年月まで月を進める。途中の通知をすべて返す */
export function advanceTo(world, year, month) {
  let w = world;
  const notices = [];
  while (w.calendar.year * 12 + w.calendar.month < year * 12 + month && !w.gameOver) {
    const r = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
    w = r.world;
    notices.push(...r.notices);
  }
  return { world: w, notices };
}
