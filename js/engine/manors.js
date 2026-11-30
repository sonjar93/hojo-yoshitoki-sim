// 荘園公領制の運営（仕様書 v1.1 4.4〜4.5）
// 地頭と荘園領主（本所・領家）の交渉・紛争を長期の政治システムとして扱う。
// - 地頭請：地頭が定額の年貢を請け負う。収入は安定し、地頭の現地支配が強まる
// - 押領・年貢抑留：本所への納入を止める。短期の収入は増えるが、訴訟・朝廷／寺社との関係悪化・処分の危険
// - 和与：未納の一部を払って和解する
// - 下地中分：領主と地頭が土地を分けて争いを終わらせる
// - 寄進：本所（寺社など）に寄進して関係を修復する
// - 本所の訴え：未納が続けば本所が幕府・朝廷に訴える（本所AI）。寺社・皇室・摂関家の領は反発が大きい

import { toIndex } from './calendar.js';
import { nextRandom } from './rng.js';
import { displayName } from './persons.js';
import { addMemory } from './relations.js';
import { appointer, influence } from './politics.js';
import { adjustCourt } from './court.js';
import { addRight, endRight, rightsOf, setEffective, HONJO_KIND_LABELS } from './economy.js';
import { activeAppointment } from './appointments.js';
import { createOrder } from './orders.js';

/** 本所の種別ごとの反発の強さ（寺社・皇室・摂関家の領を侵すと政治的反発が大きい） */
const KIND_WEIGHT = { temple: 0.15, shrine: 0.15, imperial: 0.15, regent: 0.1, noble: 0.05, unknown: 0.05, bakufu: 0 };

export function jitoRight(w, estateId) {
  return rightsOf(w, estateId).find((r) => r.kind === 'jitou' && r.holderType !== 'external') ?? null;
}

/** 義時（または義時が当主の家）が地頭である所領 */
export function playerJitoEstates(w) {
  const pid = w.player.personId;
  const house = w.persons[pid]?.houseId;
  const head = w.houses[house]?.headId === pid;
  return Object.values(w.estates).filter((e) => {
    const r = jitoRight(w, e.id);
    return r && ((r.holderType === 'person' && r.holderId === pid) || (head && r.holderType === 'house' && r.holderId === house));
  });
}

function hasLord(w, estateId) {
  return rightsOf(w, estateId).some((r) => r.kind === 'honjo' || r.kind === 'ryoke');
}

export function honjoRelation(e) {
  return e.honjoRelation ?? 50;
}
function adjustLord(e, d) {
  e.honjoRelation = Math.max(0, Math.min(100, honjoRelation(e) + d));
}

/** 地頭としての所領の操作ができるか（理由の文字列。null なら可能） */
export function manorBlocker(w, kind, estateId) {
  const e = w.estates[estateId];
  if (!e) return '所領を選んでください。';
  if (kind === 'kishin') return hasLord(w, estateId) ? null : 'この所領には寄進先の本所・領家がいません。';
  if (!playerJitoEstates(w).some((x) => x.id === estateId)) return '義時（または義時の家）が地頭である所領でなければなりません。';
  if (!hasLord(w, estateId)) return '本所・領家のいない所領です（年貢の納入先がない）。';
  const mode = e.jitoMode ?? 'normal';
  if (kind === 'ukesho' && mode === 'ukesho') return 'すでに地頭請の所領です。';
  if (kind === 'oryo' && mode === 'oryo') return 'すでに年貢を押さえています。';
  if (kind === 'wayo' && !(e.arrears > 0 || mode === 'oryo')) return '和与するほどの争いがありません。';
  if (kind === 'chubun' && !(e.arrears > 0 || mode === 'oryo' || e.lawsuits)) return '下地中分は、本所との争いがある所領で行います。';
  if (kind === 'chubun' && e.partitioned) return 'すでに下地中分された所領です。';
  return null;
}

/** 地頭請：定額の請負（本所の同意が要る） */
export function contractUkesho(w, estateId, date) {
  const e = w.estates[estateId];
  const p = Math.min(0.9, honjoRelation(e) / 100 + 0.2 - (e.arrears > 0 ? 0.2 : 0));
  if (nextRandom(w.random) >= p) {
    adjustLord(e, -3);
    return [{ text: `${e.name}の本所は地頭請に応じなかった（見込み ${Math.round(p * 100)}%）。`, ids: [] }];
  }
  e.jitoMode = 'ukesho';
  e.ukeshoAmount = Math.round((e.annualTribute ?? e.annualYield * 0.35) * 0.9);
  const j = jitoRight(w, estateId);
  setEffective(w, estateId, j.holderType, j.holderId, date, 'D', '地頭請により現地を請け負う');
  adjustLord(e, 8);
  return [{ text: `${e.name}で地頭請が成立した。本所には毎年${e.ukeshoAmount}貫を納め、残りと現地の管理は地頭に委ねられる。`, ids: [] }];
}

/** 押領：本所への年貢の納入を止める */
export function withholdTribute(w, estateId, date) {
  const e = w.estates[estateId];
  e.jitoMode = 'oryo';
  adjustLord(e, -20);
  const kw = KIND_WEIGHT[e.honjoKind ?? 'unknown'] ?? 0.05;
  if (kw >= 0.1) adjustCourt(w, { antiBakufu: 2, cloistered: -2 });
  return [{ text: `${e.name}の年貢を押さえ、本所（${HONJO_KIND_LABELS[e.honjoKind ?? 'unknown']}）への納入を止めた。目先の収入は増えるが、訴えられるおそれがある。`, ids: [] }];
}

/** 和与：未納の半分を払って和解する */
export function settleWayo(w, estateId, date) {
  const e = w.estates[estateId];
  const pay = Math.round((e.arrears ?? 0) / 2);
  if ((w.player.wealth ?? 0) < pay) return [{ text: `和与に要る${pay}貫が足りない。`, ids: [] }];
  w.player.wealth -= pay;
  e.arrears = 0;
  e.jitoMode = e.jitoMode === 'oryo' ? 'normal' : e.jitoMode;
  adjustLord(e, 20);
  return [{ text: `${e.name}の本所と和与した（未納の半分${pay}貫を納めた）。争いは収まり、関係は持ち直した。`, ids: [] }];
}

/** 下地中分：土地を分ける（本所の同意が要る）。地頭の側は本所への納入のない所領になる */
export function partitionChubun(w, estateId, date) {
  const e = w.estates[estateId];
  const p = Math.min(0.85, 0.35 + (100 - honjoRelation(e)) / 300 + (e.lawsuits ?? 0) * 0.1);
  if (nextRandom(w.random) >= p) return [{ text: `${e.name}の本所は下地中分に応じなかった（見込み ${Math.round(p * 100)}%）。`, ids: [] }];
  const j = jitoRight(w, estateId);
  const half = Math.round(e.annualYield / 2);
  const id = `${e.id}_chubun`;
  w.estates[id] = { ...structuredClone(e), id, name: `${e.name}（地頭方）`, annualYield: half, annualTribute: 0, arrears: 0, jitoMode: 'normal', honjoText: null, partitioned: true, partOf: e.id, ledger: null, dispute: null, note: '下地中分により地頭が一円に支配する側' };
  addRight(w, id, { kind: 'chigyou', holderType: j.holderType, holderId: j.holderId, certainty: 'D', note: '下地中分（地頭方）' }, date);
  addRight(w, id, { kind: 'effective', holderType: j.holderType, holderId: j.holderId, certainty: 'D', note: '下地中分（地頭方）' }, date);
  e.annualYield -= half;
  e.annualTribute = Math.round((e.annualTribute ?? 0) / 2);
  e.arrears = 0;
  e.jitoMode = 'normal';
  e.partitioned = true;
  e.name = `${e.name.replace(/（領家方）$/, '')}（領家方）`;
  endRight(w, j, date, 'chubun');
  for (const r of rightsOf(w, estateId)) if (r.kind === 'effective' && r.holderType === j.holderType && r.holderId === j.holderId) endRight(w, r, date, 'chubun');
  adjustLord(e, 10);
  return [{ text: `${e.name}は下地中分され、地頭方（年貢${half}の土地）は地頭が一円に支配し、領家方は本所が支配することになった。争いは終わったが、両者は分かたれた。`, ids: [] }];
}

/** 寄進：本所・領家（寺社など）に寄進する */
export function donateKishin(w, estateId, date, amount = 20) {
  const e = w.estates[estateId];
  w.player.wealth -= amount;
  adjustLord(e, 15);
  const h = w.houses[w.persons[w.player.personId].houseId];
  if (h) h.prestige = Math.min(100, (h.prestige ?? 30) + 1);
  return [{ text: `${e.name}の本所（${HONJO_KIND_LABELS[e.honjoKind ?? 'unknown']}）に${amount}貫を寄進した。本所との関係が深まり、家の名も上がった。`, ids: [] }];
}

/**
 * 本所AI（月次）：未納が積み上がった所領で、本所が幕府に訴える。
 * 幕府の裁定で地頭が負ければ、未納の弁済か地頭職の停止。地頭が勝てば、本所は朝廷に訴え、朝廷の解任要求に発展しうる
 */
export function stepManors(w, date, notify) {
  for (const e of Object.values(w.estates)) {
    const j = jitoRight(w, e.id);
    if (!j || !hasLord(w, e.id)) continue;
    const owe = e.arrears ?? 0;
    const tribute = e.annualTribute ?? e.annualYield * 0.35;
    if (owe < tribute * 0.5) continue;
    if (e.lastSuit != null && toIndex(date) - e.lastSuit < 12) continue;
    if (nextRandom(w.random) > 0.25) continue;
    e.lastSuit = toIndex(date);
    e.lawsuits = (e.lawsuits ?? 0) + 1;
    const holderPid = j.holderType === 'person' ? j.holderId : w.houses[j.holderId]?.headId;
    const isPlayer = holderPid === w.player.personId;
    const kw = KIND_WEIGHT[e.honjoKind ?? 'unknown'] ?? 0.05;
    const lv = holderPid ? influence(w, holderPid).level : 1;
    const p = Math.max(0.15, Math.min(0.85, 0.45 + kw + (owe > tribute ? 0.1 : 0) - lv * 0.05));
    const who = holderPid ? displayName(w.persons[holderPid]) : '地頭';
    notify(`${e.name}の本所（${HONJO_KIND_LABELS[e.honjoKind ?? 'unknown']}）が、地頭${who}の年貢未納（${Math.round(owe)}貫）を幕府に訴えました。`, holderPid ? [holderPid] : []);
    if (nextRandom(w.random) < p) {
      // 本所の勝訴：未納の弁済を命じられる。払えなければ地頭職を停止される
      const payer = isPlayer ? w.player : null;
      if (payer && payer.wealth >= owe) {
        payer.wealth -= owe;
        notify(`幕府は本所の訴えを認め、${who}は未納の${Math.round(owe)}貫を弁済しました。`, holderPid ? [holderPid] : []);
      } else if (!isPlayer && w.houses[j.holderType === 'house' ? j.holderId : w.persons[j.holderId]?.houseId]?.treasury >= owe) {
        w.houses[j.holderType === 'house' ? j.holderId : w.persons[j.holderId]?.houseId].treasury -= owe;
        notify(`幕府は本所の訴えを認め、${who}は未納分を弁済しました。`, holderPid ? [holderPid] : []);
      } else {
        endRight(w, j, date, 'lawsuit_lost');
        notify(`幕府は本所の訴えを認めました。${who}は未納を弁済できず、${e.name}の地頭職を停止されました。`, holderPid ? [holderPid] : []);
      }
      e.arrears = 0;
      e.jitoMode = 'normal';
      adjustLord(e, 10);
      const ap = appointer(w);
      if (isPlayer && ap && ap !== holderPid) addMemory(w, ap, holderPid, 'burden', `${e.name}の年貢未納で本所に訴えられた`, date, { trust: -4 });
    } else {
      // 地頭の勝訴：本所は朝廷に訴える。朝廷はこの地頭職の停止を求めうる
      adjustLord(e, -10);
      notify(`幕府は地頭${who}を退けませんでした。${e.name}の本所は朝廷に訴え出ています。`, holderPid ? [holderPid] : []);
      if (isPlayer && kw >= 0.05) {
        const appt = activeAppointment(w, 'jito', j.id);
        if (appt && nextRandom(w.random) < 0.5 + kw) {
          createOrder(w, { issuerType: 'court', targetPersonId: holderPid, posts: [appt], reason: `${e.name}の本所からの訴え（年貢の未納）`, date });
        }
      }
    }
  }
}
