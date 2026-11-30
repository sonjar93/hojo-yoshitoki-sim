// 推挙の依頼・任官運動・任命への反対運動（仕様書 v1.1 1.2〜1.3）
// 推挙はボタン一つで確定しない。候補者の適格度・推挙者の影響力・任命者との関係・反対勢力・空席と先例の
// 重み付き評価で、成功・延期・反対運動・失敗に分かれる。推挙が成れば、候補者は推挙者に恩義を負う。
// NPC も官職・地頭職を求めて推挙を願い出る（官職欲求）。その任命待ちに義時が反対運動を起こせる。

import { toIndex } from './calendar.js';
import { nextRandom } from './rng.js';
import { ageAt, displayName } from './persons.js';
import { addMemory, getRelation, kinshipLabel, stanceOf, willingness } from './relations.js';
import { appointer, isRestrained, kamakuraDono, meritCount, officesHeld, politicalSupport, setHolder } from './politics.js';
import { bakufuPool, grantJitou } from './economy.js';
import { grantTitle, hasTitle, titleDef, titleHolder, rankOf, courtData } from './court.js';
import { recordAppointment, setAppointmentStatus } from './appointments.js';
import { known } from './intel.js';

export const REQUEST_KINDS = { court: '朝廷の官職（任官）', bakufu: '幕府の役職・守護（補任）', jito: '地頭職（補任）' };
const BAKUFU_STAT = (o) => o.stat ?? 'administration';

const clamp = (v) => Math.max(0, Math.min(100, v));

/** 義時が推挙を願い出られる候補者：自分・親族・家臣（被官）・同盟者 */
export function candidatesForPlayer(w) {
  const pid = w.player.personId;
  return Object.values(w.persons).filter((p) => {
    if (p.status !== 'alive' || !p.adult || isRestrained(p)) return false;
    if (p.id === pid) return true;
    if (kinshipLabel(w, pid, p.id)) return true;
    if ((w.allegiances ?? []).some((a) => !a.end && a.lordId === pid && a.retainerId === p.id)) return true;
    return (w.alliances ?? []).some((a) => !a.end && ((a.aId === pid && a.bId === p.id) || (a.bId === pid && a.aId === p.id)));
  });
}

/** 推挙を頼める有力者：鎌倉殿・政務を裁く者・幕府の役職者・家格の高い当主・朝廷の公卿（官職のみ） */
export function recommendersFor(w, kind) {
  const pid = w.player.personId;
  const kd = kamakuraDono(w);
  const ap = appointer(w);
  return Object.values(w.persons).filter((p) => {
    if (p.status !== 'alive' || !p.adult || p.id === pid || isRestrained(p) || p.fictional) return false;
    if (p.id === kd || p.id === ap) return true;
    if (kind === 'court' && w.houses[p.houseId]?.stance === 'court' && p.houseId !== 'house_imperial') return true;
    if (stanceOf(w, p.id) !== 'genji') return false;
    return officesHeld(w, p.id).length > 0 || (w.houses[p.houseId]?.headId === p.id && (w.houses[p.houseId]?.prestige ?? 0) >= 55);
  });
}

/** 望める職の一覧 */
export function requestTargets(w, kind) {
  if (kind === 'court') return courtData().titles.filter((t) => t.requestable).map((t) => ({ id: t.id, label: t.name, holderId: titleHolder(w, t.id)?.id ?? null, minTier: t.minTier ?? 0 }));
  if (kind === 'bakufu') return Object.values(w.offices ?? {}).filter((o) => o.active && o.id !== 'office_shikken').map((o) => ({ id: o.id, label: o.name, holderId: o.holderId }));
  return bakufuPool(w).map((e) => ({ id: e.id, label: `${e.name}（${e.province}）`, holderId: null }));
}

function recommenderWeight(w, recId, kind) {
  const r = w.persons[recId];
  if (!r) return 0;
  if (recId === kamakuraDono(w) || recId === appointer(w)) return 30;
  let v = Math.min(20, officesHeld(w, recId).length * 10) + (w.houses[r.houseId]?.prestige ?? 30) / 6;
  if (kind === 'court' && w.houses[r.houseId]?.stance === 'court') v += 8; // 公卿の口利き
  return v;
}

/**
 * 推挙の評価（0〜100）。内訳を返す
 * 候補者適格度・推挙者影響力・任命者との関係・反対勢力・空席と先例
 */
export function assessRequest(w, { candidateId, kind, targetId, recommenderId, donation = 0 }) {
  const c = w.persons[candidateId];
  const ap = kind === 'court' ? null : appointer(w);
  const factors = [];
  const add = (label, v) => {
    factors.push({ label, value: Math.round(v) });
    return v;
  };
  let s = 0;
  // 候補者の適格度
  const house = w.houses[c.houseId];
  let suit = (house?.prestige ?? 30) / 5 + Math.min(15, meritCount(w, ap ?? kamakuraDono(w) ?? candidateId, candidateId) * 2);
  if (kind === 'bakufu') suit += ((c.stats?.[BAKUFU_STAT(w.offices[targetId] ?? {})] ?? 40) - 40) / 3;
  if (kind === 'court') suit += rankOf(c).tier * 2 - (titleDef(targetId)?.minTier ?? 0) * 4;
  const age = ageAt(c, w.calendar)?.value ?? null;
  if (age != null && (age < 18 || age > 65)) suit -= 6;
  s += add('候補者の家格・功績・能力', suit);
  // 推挙者の影響力
  s += add('推挙者の影響力', recommenderWeight(w, recommenderId, kind));
  // 任命者との関係
  if (ap && ap !== candidateId) s += add('任命者（政務を裁く者）の意向', (willingness(w, ap, candidateId) - 50) / 2);
  if (kind === 'court') s += add('朝廷の人事への介入・院近臣への働きかけ', (w.court?.metrics?.appointments ?? 0) / 5 + (w.court?.metrics?.courtiers ?? 0) / 8 - (w.court?.metrics?.antiBakufu ?? 0) / 8);
  // 反対勢力：候補者を恨む有力者
  const rivals = opponentsOf(w, candidateId);
  if (rivals.length) s += add(`反対勢力（${rivals.map((x) => displayName(w.persons[x])).join('・')}）`, -rivals.length * 8);
  // 空席・先例
  let vac = 0;
  if (kind === 'bakufu') {
    const o = w.offices[targetId];
    vac = o?.holderId ? -30 : 10;
    if ((o?.historicalHolders ?? []).includes(candidateId)) vac += 10;
  } else if (kind === 'court') {
    vac = titleHolder(w, targetId) ? -20 : 5;
  } else vac = 8;
  s += add('空席・先例', vac);
  if (donation) s += add('任官運動・献金', Math.min(15, donation / 4));
  return { score: clamp(Math.round(30 + s)), factors, rivals };
}

/** 候補者の任官に反対しそうな有力者（候補者を恨み、役職か家格を持つ者） */
export function opponentsOf(w, candidateId) {
  return Object.values(w.persons)
    .filter((p) => p.status === 'alive' && p.adult && p.id !== candidateId && !p.fictional && !isRestrained(p))
    .filter((p) => getRelation(w, p.id, candidateId).grudge >= 40 && (officesHeld(w, p.id).length || (w.houses[p.houseId]?.headId === p.id && (w.houses[p.houseId]?.prestige ?? 0) >= 45)))
    .map((p) => p.id);
}

function appoint(w, req, date) {
  const { candidateId: cid, kind, targetId, recommenderId } = req;
  if (kind === 'bakufu') {
    const o = w.offices[targetId];
    if (!o?.active || o.holderId) return false;
    setHolder(w, o, cid, date, 'appointed', { recommenderId });
    return true;
  }
  if (kind === 'court') {
    if (hasTitle(w.persons[cid], targetId)) return false;
    return grantTitle(w, cid, targetId, date, { recommenderId });
  }
  if (!bakufuPool(w).some((e) => e.id === targetId)) return false;
  grantJitou(w, targetId, 'person', cid, date, '推挙による補任');
  const r = (w.appointments ?? []).filter((x) => x.officeType === 'jito' && x.jurisdictionId === targetId).at(-1);
  if (r) r.recommenderId = recommenderId;
  return true;
}

function targetLabel(w, kind, targetId) {
  if (kind === 'court') return titleDef(targetId)?.name ?? targetId;
  if (kind === 'bakufu') return w.offices[targetId]?.name ?? targetId;
  return `${w.estates[targetId]?.name ?? targetId}の地頭職`;
}

/**
 * 推挙の依頼（義時の行動）。戻り値：通知の配列
 * 結果：成功／延期（任命待ち）／反対運動／失敗／推挙を断られる
 */
export function requestRecommendation(w, req, date) {
  const pid = w.player.personId;
  const { candidateId, kind, targetId, recommenderId } = req;
  const label = targetLabel(w, kind, targetId);
  const cn = displayName(w.persons[candidateId]);
  const rn = displayName(w.persons[recommenderId]);
  // ① 推挙者が引き受けるか（口利きには見返りが要る）
  const will = willingness(w, recommenderId, pid) + (candidateId === pid ? 0 : 5) + Math.min(10, (req.donation ?? 0) / 3);
  if (will < 45) {
    addMemory(w, pid, recommenderId, 'refused', `${label}への推挙を断られた`, date, {});
    return [{ text: `${rn}は、${cn}を${label}に推挙することを引き受けなかった。`, ids: [recommenderId] }];
  }
  const a = assessRequest(w, req);
  const roll = nextRandom(w.random) * 100;
  // 推挙者は恩を売り、候補者（と義時）は恩義を負う
  addMemory(w, candidateId, recommenderId, 'favor', `${label}に推挙してくれた`, date, { obligation: 12 });
  if (candidateId !== pid) addMemory(w, candidateId, pid, 'favor', `${label}への推挙を取り計らってくれた`, date, { obligation: 10, trust: 4 });
  // 反対運動
  if (a.rivals.length && nextRandom(w.random) < Math.min(0.7, 0.25 * a.rivals.length)) {
    const rv = a.rivals[0];
    addMemory(w, rv, candidateId, 'rivalry', `${cn}の${label}任官に反対した`, date, { grudge: 5 });
    if (a.score + 10 < roll) return [{ text: `${displayName(w.persons[rv])}らが反対運動を起こし、${cn}の${label}への任命は見送られた（評価 ${a.score}）。`, ids: [rv, recommenderId] }];
    return [delay(w, req, a, date, `${displayName(w.persons[rv])}らの反対運動で審議が長引いている`)];
  }
  if (roll < a.score - 10 && appoint(w, req, date)) {
    return [{ text: `${rn}の推挙により、${cn}は${label}に任じられた（評価 ${a.score}）。`, ids: [recommenderId, candidateId] }];
  }
  if (roll < a.score + 15) return [delay(w, req, a, date, '先例と空席の確認に時間がかかっている')];
  return [{ text: `${rn}は${cn}を${label}に推挙したが、任命には至らなかった（評価 ${a.score}）。`, ids: [recommenderId] }];
}

function delay(w, req, a, date, why) {
  const rec = recordAppointment(w, {
    personId: req.candidateId, officeType: req.kind === 'court' ? (titleDef(req.targetId)?.kind === 'kami' ? 'kokushi' : 'court_office') : req.kind === 'jito' ? 'jito' : w.offices[req.targetId]?.institution === '守護' ? 'shugo' : 'bakufu_office',
    officeId: req.targetId, jurisdictionId: req.kind === 'jito' ? req.targetId : null, label: targetLabel(w, req.kind, req.targetId),
    recommenderId: req.recommenderId, status: 'pending', date, docType: null,
  });
  rec.request = { ...req, score: a.score, resolveAt: toIndex(date) + 1 + Math.floor(nextRandom(w.random) * 2), opposedBy: [], byPlayer: req.byPlayer ?? true };
  return { text: `${displayName(w.persons[req.candidateId])}の${rec.label}への任命は延期された（${why}。任命待ち）。`, ids: [req.candidateId, req.recommenderId] };
}

export function pendingAppointments(w) {
  return (w.appointments ?? []).filter((r) => r.status === 'pending' && r.request);
}

/** 任命待ちを月次で解決する（手順8）。NPC の官職欲求による願い出もここで生じる */
export function processAppointments(w, date, notify) {
  for (const r of pendingAppointments(w)) {
    if (toIndex(date) < r.request.resolveAt) continue;
    const c = w.persons[r.personId];
    const a = c?.status === 'alive' && !isRestrained(c) ? assessRequest(w, r.request) : { score: 0 };
    const score = a.score + 5 - r.request.opposedBy.length * 20;
    if (nextRandom(w.random) * 100 < score && appoint(w, r.request, date)) {
      setAppointmentStatus(w, r.id, 'dismissed');
      r.dismissedAt = { year: date.year, month: date.month, reason: 'superseded' };
      notify(`任命待ちだった${displayName(c)}は、${r.label}に任じられました。`, [r.personId]);
    } else {
      setAppointmentStatus(w, r.id, 'dismissed');
      r.dismissedAt = { year: date.year, month: date.month, reason: r.request.opposedBy.length ? 'opposed' : 'rejected' };
      notify(`${displayName(c)}の${r.label}への任命は、結局見送られました${r.request.opposedBy.length ? '（反対運動による）' : ''}。`, [r.personId]);
    }
  }
  npcRequests(w, date, notify);
}

/** NPC の官職欲求：野心のある御家人の当主が、推挙を得て国司・地頭職を願い出る */
function npcRequests(w, date, notify) {
  if (nextRandom(w.random) > 0.12) return;
  const ap = appointer(w);
  if (!ap || date.year < 1185) return;
  const pid = w.player.personId;
  const cands = Object.values(w.persons).filter((p) => p.status === 'alive' && p.adult && !p.fictional && p.id !== pid && !isRestrained(p) && stanceOf(w, p.id) === 'genji' && w.houses[p.houseId]?.headId === p.id && (p.personality?.ambition ?? 50) >= 60 && p.houseId !== 'house_minamoto_kawachi');
  if (!cands.length) return;
  const c = cands[Math.floor(nextRandom(w.random) * cands.length)];
  if (pendingAppointments(w).some((r) => r.personId === c.id)) return;
  const pool = bakufuPool(w);
  const titles = courtData().titles.filter((t) => t.kind === 'kami' && !titleHolder(w, t.id) && (t.minTier ?? 0) <= rankOf(c).tier + 1);
  const kind = pool.length && nextRandom(w.random) < 0.6 ? 'jito' : titles.length ? 'court' : null;
  if (!kind) return;
  const targetId = kind === 'jito' ? pool[Math.floor(nextRandom(w.random) * pool.length)].id : titles[Math.floor(nextRandom(w.random) * titles.length)].id;
  submitNpcRequest(w, { candidateId: c.id, kind, targetId, recommenderId: kamakuraDono(w) ?? ap }, date);
  notify(`${displayName(c)}が${targetLabel(w, kind, targetId)}を望み、推挙を得て願い出ました（任命待ち。反対運動を起こすこともできます）。`, [c.id]);
}

/** NPC の願い出を任命待ちとして受け付ける */
export function submitNpcRequest(w, req, date) {
  const r = { ...req, byPlayer: false };
  return delay(w, r, assessRequest(w, r), date, '願い出が審議されている');
}

/**
 * 任命への反対運動（義時の行動）。競争相手の弱点（害意の噂などの情報）か、同調する有力者が要る
 */
export function opposeAppointment(w, apptId, date) {
  const pid = w.player.personId;
  const r = pendingAppointments(w).find((x) => x.id === apptId);
  if (!r) return [{ text: '反対できる任命待ちがありません。', ids: [] }];
  const c = w.persons[r.personId];
  const weakness = ['plot', 'grudge'].some((f) => known(w, c.id, f)?.value) ? 1 : 0;
  const allies = opponentsOf(w, c.id).filter((x) => x !== pid && willingness(w, x, pid) >= 50);
  const sup = politicalSupport(w, pid).supporters.length;
  let p = 0.2 + weakness * 0.25 + allies.length * 0.12 + Math.min(0.2, sup * 0.03);
  p = Math.min(0.85, p);
  addMemory(w, c.id, pid, 'rivalry', `${r.label}への任官に反対された`, date, { grudge: 20, wariness: 10 });
  for (const a of allies) addMemory(w, a, pid, 'favor', '反対運動で手を組んだ', date, { trust: 4 });
  if (nextRandom(w.random) < p) {
    r.request.opposedBy.push(pid);
    // 派閥対立の激化：候補者の同盟者・推挙者も義時を警戒する
    if (r.recommenderId) addMemory(w, r.recommenderId, pid, 'rivalry', `${displayName(c)}の任官に反対した`, date, { wariness: 6 });
    return [{ text: `${displayName(c)}の${r.label}への任官に反対する運動が実を結びつつある（見込み ${Math.round(p * 100)}%で成功。任命の審議で不利になる）。`, ids: [c.id] }];
  }
  return [{ text: `${displayName(c)}の${r.label}への任官に反対したが、同調する者が少なく、恨みだけを買った（見込み ${Math.round(p * 100)}%）。`, ids: [c.id] }];
}

