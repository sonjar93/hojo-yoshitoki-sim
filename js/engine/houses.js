// 家・家督相続（仕様書 4-3）
// 当主死亡時は、血縁順位だけでなく、指名（遺言）・成人か否か・家中の支持・実力で相続を判定する。
// 上位2人が拮抗した場合は「相続争いの兆し」を記録し、敗れた側に怨恨を残す。

import { displayName } from './persons.js';
import { addMemory, bloodRelation, getRelation } from './relations.js';

export function successionCandidates(w, house, deceasedId) {
  const baseline = house.successionBaseline ?? [];
  const members = Object.values(w.persons).filter(
    (p) => p.status === 'alive' && p.houseId === house.id && p.id !== deceasedId && !p.fictionalRetainer
  );
  const out = [];
  for (const c of members) {
    let score = 0;
    const why = [];
    const idx = baseline.indexOf(c.id);
    if (idx >= 0) {
      score += Math.max(10, 50 - idx * 8);
      why.push('史実上の継承順');
    }
    if (house.heirId === c.id) {
      score += 60;
      why.push('当主の指名（遺言）');
    }
    const rel = deceasedId ? bloodRelation(w, deceasedId, c.id) : null;
    if (rel?.kind === 'child') {
      score += c.sex === 'female' ? 0 : 22;
      why.push('子');
    } else if (rel?.kind === 'sibling') {
      score += c.sex === 'female' ? 0 : 10;
      why.push('兄弟');
    } else if (rel?.kind === 'grandchild') {
      score += 8;
    }
    if (c.sex === 'female') score -= 25;
    if (c.adult) score += 25;
    else score -= 20;
    // 家中の支持（成人した一族の好意・信頼の平均）
    const supporters = members.filter((m) => m.id !== c.id && m.adult);
    if (supporters.length) {
      const avg =
        supporters.reduce((s, m) => {
          const r = getRelation(w, m.id, c.id);
          return s + (r.affection + r.trust) / 2;
        }, 0) / supporters.length;
      score += (avg - 40) * 0.3;
    }
    score += ((c.stats.politics ?? 40) + (c.stats.leadership ?? 40)) / 20;
    out.push({ personId: c.id, score: Math.round(score), why });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** 当主死亡時の家督相続を処理し、通知文を返す */
export function resolveSuccession(w, house, deceasedId, date) {
  const cands = successionCandidates(w, house, deceasedId);
  const texts = [];
  if (!cands.length) {
    house.headId = null;
    texts.push({ text: `${house.name}の当主が不在となりました（後継者は未登録）。`, ids: [] });
    return texts;
  }
  const [top, second] = cands;
  house.headId = top.personId;
  if (house.heirId === top.personId || house.heirId === deceasedId) house.heirId = null;
  const winner = w.persons[top.personId];
  texts.push({
    text: `${house.name}の家督は${displayName(winner)}が継ぎました（${top.why.join('・') || '家中の判断'}）。`,
    ids: [winner.id],
  });
  if (second && w.persons[second.personId].adult && top.score - second.score < 8) {
    const loser = w.persons[second.personId];
    addMemory(w, loser.id, winner.id, 'humiliation', `${house.name}の家督を${displayName(winner)}に奪われた`, date, {
      grudge: 15,
      affection: -10,
    });
    texts.push({
      text: `${displayName(loser)}も家督を望んでおり、${house.name}に相続争いの火種が残りました。`,
      ids: [loser.id, winner.id],
    });
  }
  return texts;
}

/** 当主が後継者を指名する（義時が当主の場合に使う） */
export function designateHeir(w, houseId, heirId) {
  const h = w.houses[houseId];
  if (!h) throw new Error('家がありません。');
  const p = w.persons[heirId];
  if (!p || p.status !== 'alive' || p.houseId !== houseId) throw new Error('この人物は後継者に指名できません。');
  h.heirId = heirId;
}
