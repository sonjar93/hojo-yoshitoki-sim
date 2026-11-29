// Phase 1 のプレイヤー行動：自己研鑽による成長のみ。
// 政治・婚姻・諜報・軍事などの行動は後続 Phase で追加する。

import { nextRandom } from './rng.js';
import { ageAt, displayName } from './persons.js';
import { ABILITY_LABELS } from './constants.js';

export const ACTIONS = {
  train_martial: {
    id: 'train_martial',
    name: '武芸鍛錬',
    description: '弓馬の稽古に励む。軍事・統率が伸びやすい。',
    gains: { military: 40, leadership: 20 },
  },
  study: {
    id: 'study',
    name: '学問',
    description: '書を読み、故実を学ぶ。教養・知略・行政が伸びやすい。',
    gains: { culture: 35, intellect: 25, administration: 15 },
  },
  household_duty: {
    id: 'household_duty',
    name: '家中の務め',
    description: '北条家の家政や使いを手伝う。政治・交渉・行政が伸びやすい。',
    gains: { politics: 25, negotiation: 25, administration: 20 },
  },
  rest: {
    id: 'rest',
    name: '休養',
    description: '身体を休める。健康が回復する。',
    gains: {},
    healthRecover: 4,
  },
};

const EXP_PER_POINT = 100;

function ageFactor(age) {
  if (age == null) return 1.0;
  if (age <= 25) return 1.3;
  if (age <= 40) return 1.0;
  if (age <= 55) return 0.7;
  return 0.4;
}

export function canAct(world) {
  const p = world.persons[world.player.personId];
  if (!p || p.status !== 'alive') return { ok: false, reason: '操作人物が活動できません。' };
  if (!p.adult) return { ok: false, reason: '幼少のため行動できません。' };
  if (world.gameOver) return { ok: false, reason: 'ゲームは終了しています。' };
  return { ok: true };
}

export function reserveAction(world, actionId) {
  if (!ACTIONS[actionId]) throw new Error(`未知の行動: ${actionId}`);
  const c = canAct(world);
  if (!c.ok) throw new Error(c.reason);
  if (world.player.actionPoints <= 0) throw new Error('今月の行動可能数を使い切りました。');
  world.player.reservedActions.push(actionId);
  world.player.actionPoints -= 1;
}

export function cancelAction(world, index) {
  const removed = world.player.reservedActions.splice(index, 1);
  if (removed.length) world.player.actionPoints += 1;
}

/** 月次処理の手順6で呼ばれる。成長結果のログ文を返す */
export function executeAction(world, actionId, date) {
  const p = world.persons[world.player.personId];
  const def = ACTIONS[actionId];
  const texts = [];
  const age = ageAt(p, date)?.value ?? null;
  const factor = ageFactor(age);
  const ups = [];

  for (const [stat, base] of Object.entries(def.gains)) {
    const roll = 0.6 + nextRandom(world.random) * 0.8; // 0.6～1.4倍
    const gain = Math.round(base * factor * roll);
    p.exp[stat] = (p.exp[stat] ?? 0) + gain;
    while (p.exp[stat] >= EXP_PER_POINT && (p.stats[stat] ?? 0) < 100) {
      p.exp[stat] -= EXP_PER_POINT;
      p.stats[stat] = (p.stats[stat] ?? 0) + 1;
      ups.push(stat);
    }
  }
  if (def.healthRecover) {
    p.stats.health = Math.min(100, (p.stats.health ?? 50) + def.healthRecover);
  }

  let text = `${displayName(p)}は${def.name}に励んだ。`;
  if (ups.length) {
    const counts = {};
    for (const s of ups) counts[s] = (counts[s] ?? 0) + 1;
    text += Object.entries(counts)
      .map(([s, n]) => `${ABILITY_LABELS[s]}+${n}`)
      .join('、');
  } else if (def.healthRecover) {
    text += `健康が回復した（${p.stats.health}）。`;
  }
  texts.push(text);
  return texts;
}
