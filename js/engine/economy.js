// 所領・地域・経済（仕様書 8章）
// - 地図の階層：国（province）→ 郡・地域（region）→ 荘園・公領・郷（estate）
// - 土地は家単位で一括所有させず、権利を分ける：本所・領家／地頭職／在庁・国衙／知行／実効支配／一時占拠
// - 権利の持ち主（家・個人・幕府・外部の本所）と、現地を実際に押さえている者（実効支配）を別々に扱う
// - 収入は年貢（秋に多い）を基本に、治安・凶作・徴収能力・権利と実効支配の食い違いで変動する
// - 資金は「家計（家の蔵）」「個人資産」「幕府財政」に分ける
// 年貢高や取り分の比率はゲーム上の仮置き（確度D）。権利の確度は A・B＝確認済み、C＝推定、D＝仮配置。

import { compareMonth, formatDate, toIndex } from './calendar.js';
import { nextRandom } from './rng.js';
import { displayName } from './persons.js';
import { addMemory, getRelation, isHostileStance, stanceOf, willingness } from './relations.js';
import { deepClone } from './world.js';
import { endAppointment, recordAppointment } from './appointments.js';

export const RIGHT_LABELS = {
  honjo: '本所',
  ryoke: '領家',
  azukari: '預所',
  shokan: '荘官',
  jitou: '地頭職',
  zaichou: '在庁・国衙',
  chigyou: '知行',
  effective: '実効支配',
  occupation: '一時占拠',
};
export const ESTATE_TYPE_LABELS = { shoen: '荘園', kouryou: '公領', go: '郷', mikuriya: '御厨' };
export const LAND_TYPE_LABELS = { shoen: '荘園', kokugaryo: '公領（国衙領）', mixed: '荘園・公領の混在', disputed: '係争中' };
export const HONJO_KIND_LABELS = { shrine: '神社', temple: '寺院', imperial: '皇室', regent: '摂関家', noble: '公家', bakufu: '幕府（関東御領）', unknown: '不詳' };
export const CERTAINTY_STAGE = { A: '確認済み', B: '確認済み', C: '推定', D: '仮配置' };

const SHARE = { honjo: 0.35, jitou: 0.25, zaichou: 0.1, shokan: 0.05, azukari: 0.03 };
// 本所と領家がともにあれば、本所の取り分を分け合う
const RYOKE_SPLIT = 0.45;
export const JITO_MODE_LABELS = { normal: '通常（地頭が徴収し本所へ納入）', ukesho: '地頭請（定額を請け負う）', oryo: '押領（年貢を押さえている）' };
const SEASON = [0.667, 0.667, 0.667, 0.667, 0.667, 0.667, 0.667, 0.667, 2, 2, 2, 0.667]; // 9～11月に年貢

// ---------- 初期化 ----------

export function instantiateLand(scenario, date, w) {
  w.estates = {};
  w.landRights = [];
  w.landSeq = 0;
  w.bakufu ??= { treasury: 0 };
  w.famine ??= {};
  w.scenarioEstates = deepClone((scenario.estates ?? []).filter((e) => e.availableFrom && compareMonth(e.availableFrom, date) > 0));
  for (const e of scenario.estates ?? []) {
    if (e.availableFrom && compareMonth(e.availableFrom, date) > 0) continue;
    addEstate(w, e, date);
  }
  for (const h of Object.values(w.houses)) h.treasury ??= scenario.meta?.rules?.houseTreasury?.default ?? 30;
  w.landEvents = deepClone(scenario.landEvents ?? []);
  for (const ev of w.landEvents) {
    if (compareMonth(ev, date) <= 0) {
      applyLandEvent(w, ev, date);
      ev.done = true;
    }
  }

}

function addEstate(w, e, date) {
  const { rights, ...rest } = deepClone(e);
  w.estates[e.id] = { ...rest, security: 60, inspectedUntil: -1, dispute: null };
  for (const r of rights) addRight(w, e.id, r, date);
}

export function addRight(w, estateId, r, date) {
  w.landSeq = (w.landSeq ?? 0) + 1;
  const right = {
    id: `right_${w.landSeq}`,
    estateId,
    kind: r.kind,
    holderType: r.holderType,
    holderId: r.holderId ?? null,
    certainty: r.certainty ?? 'D',
    note: r.note ?? '',
    since: r.since ?? (date ? { year: date.year, month: date.month } : null),
    end: null,
  };
  w.landRights.push(right);
  // 地頭職は鎌倉殿・幕府の補任、荘官は荘園領主の任命として台帳に残す（仕様書 v1.1）
  if ((right.kind === 'jitou' || right.kind === 'shokan') && ['person', 'house'].includes(right.holderType) && date) {
    const pid = right.holderType === 'person' ? right.holderId : w.houses[right.holderId]?.headId ?? null;
    recordAppointment(w, {
      personId: pid, holderType: right.holderType, holderId: right.holderId, officeType: right.kind === 'jitou' ? 'jito' : 'shokan', officeId: right.id,
      jurisdictionId: estateId, label: `${w.estates[estateId]?.name ?? ''}の${right.kind === 'jitou' ? '地頭職' : right.role ?? r.role ?? '荘官'}`, date,
      authority: right.kind === 'shokan' ? 'manor_lord' : undefined, recommenderId: r.recommenderId, certainty: right.certainty,
    });
  }
  return right;
}

export function endRight(w, right, date, reason) {
  right.end = { year: date.year, month: date.month, reason };
  if (right.kind === 'jitou' || right.kind === 'shokan') endAppointment(w, { officeId: right.id }, date, reason);
}

export function rightsOf(w, estateId) {
  return (w.landRights ?? []).filter((r) => r.estateId === estateId && !r.end);
}

/** 現地を実際に押さえている者。軍勢による一時占拠があれば、そちらが優先する */
export function effectiveRight(w, estateId) {
  const rs = rightsOf(w, estateId);
  return rs.find((r) => r.kind === 'occupation') ?? rs.find((r) => r.kind === 'effective') ?? null;
}

export function holdingsOf(w, holderType, holderId) {
  return (w.landRights ?? []).filter((r) => !r.end && r.holderType === holderType && r.holderId === holderId);
}

export function holderName(w, r) {
  if (r.holderType === 'house') return w.houses[r.holderId]?.name ?? '（不明な家）';
  if (r.holderType === 'person') return displayName(w.persons[r.holderId]);
  if (r.holderType === 'bakufu') return '幕府（関東御領）';
  const e = w.estates[r.estateId];
  return r.kind === 'honjo' ? e?.honjoText ?? '本所' : '不詳';
}

/** 権利者を代表する人物（家なら当主、幕府なら政務を裁く者） */
export function holderPerson(w, holderType, holderId, appointerId) {
  if (holderType === 'house') return w.houses[holderId]?.headId ?? null;
  if (holderType === 'person') return holderId;
  if (holderType === 'bakufu') return appointerId ?? null;
  return null;
}

function sameHolder(a, b) {
  return a && b && a.holderType === b.holderType && a.holderId === b.holderId;
}

// ---------- 権利の移動 ----------

export function setEffective(w, estateId, holderType, holderId, date, certainty = 'D', note = '') {
  for (const r of rightsOf(w, estateId)) if (r.kind === 'effective' || r.kind === 'occupation') endRight(w, r, date, 'replaced');
  return addRight(w, estateId, { kind: 'effective', holderType, holderId, certainty, note }, date);
}

function applyLandEvent(w, ev, date) {
  const s = ev.set;
  if (!w.estates[ev.estateId]) return;
  if (s.kind === 'effective') setEffective(w, ev.estateId, s.holderType, s.holderId, date, s.certainty, ev.text);
  else addRight(w, ev.estateId, s, date);
}

/** 所領の没収：家・個人の権利（本所・在庁を除く）を幕府（関東御領）に移す */
export function confiscateHolder(w, holderType, holderId, date, reason) {
  const moved = [];
  for (const r of holdingsOf(w, holderType, holderId)) {
    if (r.kind === 'honjo' || r.kind === 'zaichou') continue;
    endRight(w, r, date, `confiscated:${reason}`);
    if (!moved.includes(r.estateId)) moved.push(r.estateId);
  }
  for (const id of moved) {
    if (!rightsOf(w, id).some((r) => r.holderType === 'bakufu' && r.kind === 'chigyou')) {
      addRight(w, id, { kind: 'chigyou', holderType: 'bakufu', certainty: 'D', note: `没収（${reason}）` }, date);
    }
    if (!effectiveRight(w, id)) addRight(w, id, { kind: 'effective', holderType: 'bakufu', certainty: 'D', note: '没収地' }, date);
  }
  return moved;
}

/** 恩賞として幕府の所領に地頭職を与える（現地の実効支配も地頭に移る） */
export function grantJitou(w, estateId, holderType, holderId, date, note = '恩賞') {
  for (const r of rightsOf(w, estateId)) {
    if (r.holderType === 'bakufu' && (r.kind === 'chigyou' || r.kind === 'effective')) endRight(w, r, date, 'granted');
    // 一つの所領に地頭は一人：新たな補任は前任の地頭職を改める
    if (r.kind === 'jitou' && !(r.holderType === holderType && r.holderId === holderId)) endRight(w, r, date, 'replaced');
  }
  addRight(w, estateId, { kind: 'jitou', holderType, holderId, certainty: 'D', note }, date);
  setEffective(w, estateId, holderType, holderId, date, 'D', note);
}

/** 幕府が自由に与えられる所領（関東御領で、まだ地頭のいないもの） */
export function bakufuPool(w) {
  return Object.values(w.estates).filter(
    (e) => rightsOf(w, e.id).some((r) => r.holderType === 'bakufu' && r.kind === 'chigyou') && !rightsOf(w, e.id).some((r) => r.kind === 'jitou')
  );
}

// ---------- 収入 ----------

function collectRate(w, r, apId) {
  const pid = holderPerson(w, r.holderType, r.holderId, apId);
  const admin = pid ? w.persons[pid]?.stats?.administration ?? 40 : 60;
  // 義時個人の所領は、役目「家政」の被官がいれば取り立てがよくなる
  const steward = r.holderType === 'person' && r.holderId === w.player.personId
    ? (w.allegiances ?? []).filter((a) => !a.end && a.lordId === w.player.personId && a.role === 'steward').length * 0.08
    : 0;
  return Math.min(1, 0.6 + admin / 250 + steward);
}

/** 1か月分の収入の配分。戻り値 [{ right, amount }]。地頭の徴収と本所への納入・得分も記録する（estate.ledger） */
export function estateIncome(w, estate, date, apId) {
  const rights = rightsOf(w, estate.id);
  const eff = effectiveRight(w, estate.id);
  let factor = Math.min(1.1, estate.security / 80) * SEASON[date.month - 1];
  if (w.famine?.[estate.province] === date.year) factor *= 0.5;
  if (estate.inspectedUntil > toIndex(date)) factor *= 1.1;
  const base = (estate.annualYield / 12) * factor;
  const out = [];
  let rest = 1;
  const hasRyoke = rights.some((r) => r.kind === 'ryoke');
  for (const kind of ['honjo', 'ryoke', 'jitou', 'zaichou', 'shokan', 'azukari']) {
    const rs = rights.filter((r) => r.kind === kind);
    if (!rs.length) continue;
    let share = kind === 'ryoke' ? SHARE.honjo * RYOKE_SPLIT : kind === 'honjo' && hasRyoke ? SHARE.honjo * (1 - RYOKE_SPLIT) : SHARE[kind];
    rest -= share;
    for (const r of rs) out.push({ right: r, share: share / rs.length });
  }
  // 残り：知行の持ち主（なければ実効支配者）
  const chig = rights.filter((r) => r.kind === 'chigyou');
  if (chig.length) for (const r of chig) out.push({ right: r, share: rest / chig.length });
  else if (eff) out.push({ right: eff, share: rest });

  // 地頭の在り方：地頭請（定額）・押領（本所への納入を止める）
  const jito = rights.find((r) => r.kind === 'jitou' && r.holderType !== 'external');
  const mode = jito ? estate.jitoMode ?? 'normal' : 'normal';
  const lord = (r) => r.kind === 'honjo' || r.kind === 'ryoke';
  let seized = 0;
  let toLord = 0;
  let owed = 0;
  const res = [];
  estate.dispute = estate.arrears > 0 ? { kind: 'arrears' } : null;
  for (const o of out) {
    let amt = base * o.share;
    if (jito && lord(o.right)) {
      if (mode === 'ukesho') amt = ((estate.ukeshoAmount ?? 0) / 12) * (o.share / (SHARE.honjo || 1));
      owed += amt;
      if (mode === 'oryo') {
        // 押領：本所・領家に届くはずの年貢を地頭が押さえる（未納として積み上がる）
        estate.arrears = (estate.arrears ?? 0) + amt;
        seized += amt;
        continue;
      }
      toLord += amt;
      res.push({ right: o.right, amount: amt });
      continue;
    }
    if (o.right.holderType === 'external') {
      res.push({ right: o.right, amount: amt });
      continue;
    }
    amt *= collectRate(w, o.right, apId);
    // 権利者が現地を押さえていなければ、半分しか届かず、残りは実効支配者が押さえる（押領）
    if (eff && !sameHolder(o.right, eff) && !lord(o.right) && o.right.kind !== 'zaichou' && o.right !== eff) {
      seized += amt * 0.5;
      amt *= 0.5;
      estate.dispute = { claimant: { type: o.right.holderType, id: o.right.holderId }, occupant: { type: eff.holderType, id: eff.holderId } };
    }
    res.push({ right: o.right, amount: amt });
  }
  if (mode === 'ukesho' && jito) {
    // 地頭請：本所への定額を差し引いた残りは地頭の取り分
    const surplus = Math.max(0, base * SHARE.honjo - toLord);
    if (surplus) res.push({ right: jito, amount: surplus * collectRate(w, jito, apId) });
  }
  if (seized) res.push({ right: mode === 'oryo' && jito ? jito : eff, amount: seized, seized: true });
  if (jito) {
    const L = (estate.ledger && estate.ledger.year === date.year) ? estate.ledger : (estate.ledger = { year: date.year, collected: 0, toLord: 0, owed: 0, jitoTokubun: 0, withheld: 0 });
    L.collected += base;
    L.toLord += toLord;
    L.owed += owed;
    L.withheld += mode === 'oryo' ? owed : 0;
    L.jitoTokubun += res.filter((x) => x.right === jito).reduce((s2, x) => s2 + x.amount, 0);
  }
  return res;
}

function credit(w, holderType, holderId, amount, ledger) {
  if (!amount) return;
  if (holderType === 'house' && w.houses[holderId]) w.houses[holderId].treasury = (w.houses[holderId].treasury ?? 0) + amount;
  else if (holderType === 'person') {
    if (holderId === w.player.personId) {
      w.player.wealth = (w.player.wealth ?? 0) + amount;
      ledger?.('所領（個人）', amount);
    } else {
      const h = w.houses[w.persons[holderId]?.houseId];
      if (h) h.treasury = (h.treasury ?? 0) + amount;
    }
  } else if (holderType === 'bakufu') w.bakufu.treasury = (w.bakufu.treasury ?? 0) + amount;
}

/**
 * 月次処理の手順3。収入・手当・扶持・治安・凶作。
 * opts.apId：幕府の政務を裁く者（politics.appointer）。循環参照を避けるため呼び出し側から渡す。
 */
export function runEconomy(w, date, notify, opts = {}) {
  const pid = w.player.personId;
  const me = w.persons[pid];
  const items = [];
  const ledger = (label, amount) => items.push({ label, amount: Math.round(amount * 10) / 10 });

  // 年に一度（7月）凶作の判定
  if (date.month === 7) {
    const provinces = [...new Set(Object.values(w.estates).map((e) => e.province))];
    for (const pr of provinces) {
      if (nextRandom(w.random) < 0.08) {
        w.famine[pr] = date.year;
        notify(`${pr}は日照りと長雨で不作となり、今年の年貢は大きく減りそうです。`, []);
      }
    }
  }
  // 新たに使えるようになる所領（平家没官領など）
  const addedTexts = new Set();
  for (const e of w.scenarioEstates ?? []) {
    if (e.added || compareMonth(e.availableFrom, date) > 0) continue;
    if (e.requiresFlag && !w.eventState?.flags?.[e.requiresFlag]) {
      // 前提の出来事が起きないまま時が過ぎれば、その所領は生じない（例：承久の乱で幕府が勝たなかった）
      if (compareMonth({ year: e.availableFrom.year + 3, month: e.availableFrom.month }, date) <= 0) e.added = 'never';
      continue;
    }
    e.added = true;
    addEstate(w, e, date);
    addedTexts.add(e.addedText ?? '平家から没収された所領（平家没官領）が鎌倉殿に与えられ、幕府が恩賞として与えられる所領が増えました（史実準拠。個々の所在は仮配置）。');
  }
  for (const t of addedTexts) notify(t, []);
  for (const ev of w.landEvents ?? []) {
    if (!ev.done && compareMonth(ev, date) <= 0) {
      ev.done = true;
      applyLandEvent(w, ev, date);
      if (ev.text) notify(ev.text, []);
    }
  }

  // 敵対して滅んだ家・討たれて滅んだ家の所領は没収（没官）。
  // 病死などで後継者が未登録なだけの源氏方の家は、未登録の一族が引き継いだものとして所領を残す
  for (const h of Object.values(w.houses)) {
    if (h.headId || !holdingsOf(w, 'house', h.id).some((r) => r.kind !== 'honjo' && r.kind !== 'zaichou')) continue;
    const last = h.lastHeadDeath;
    const destroyed = h.stance !== 'genji' || (last && last.kind !== 'natural');
    if (!destroyed) continue;
    const moved = confiscateHolder(w, 'house', h.id, date, '没官');
    if (moved.length) notify(`${h.name}の所領（${moved.map((id) => w.estates[id].name).join('・')}）は没収され、幕府の預かりとなりました（没官領）。`, []);
  }

  // 収入
  const headShare = {};
  for (const e of Object.values(w.estates)) {
    for (const { right, amount } of estateIncome(w, e, date, opts.apId)) {
      if (right.holderType === 'external') continue;
      credit(w, right.holderType, right.holderId, amount, ledger);
      if (right.holderType === 'house') headShare[right.holderId] = (headShare[right.holderId] ?? 0) + amount;
    }
    // 治安：現地を押さえる者の行政力に向かってゆっくり変わる。紛争中は下がる
    const eff = effectiveRight(w, e.id);
    const ctrl = eff ? holderPerson(w, eff.holderType, eff.holderId, opts.apId) : null;
    const target = Math.min(90, 40 + (ctrl ? w.persons[ctrl]?.stats?.administration ?? 40 : 20) * 0.5) - (e.dispute ? 15 : 0);
    e.security += Math.sign(target - e.security) * Math.min(2, Math.abs(target - e.security));
    e.security = Math.max(10, Math.min(100, Math.round(e.security)));
  }
  // 関東御分国（1184年以降）からの幕府の収入
  if (compareMonth({ year: 1184, month: 6 }, date) <= 0) w.bakufu.treasury += w.rules.bakufuMonthlyFromProvinces ?? 6;

  // 義時の手当：当主なら家の収入の3割を取り、そうでなければ当主から手当を受ける
  if (me?.status === 'alive') {
    const h = w.houses[me.houseId];
    if (h?.headId === pid) {
      const take = (headShare[h.id] ?? 0) * 0.3;
      h.treasury -= take;
      w.player.wealth += take;
      ledger('家の取り分（当主）', take);
    } else if (h?.headId && w.persons[h.headId]?.status === 'alive') {
      const want = 1 + getRelation(w, h.headId, pid).trust / 25;
      const pay = Math.max(0, Math.min(want, h.treasury ?? 0));
      h.treasury -= pay;
      w.player.wealth += pay;
      ledger(`${displayName(w.persons[h.headId])}からの手当`, pay);
    }
  }
  // 家政・幕府の諸経費（寺社への奉納、館の維持、郎党の養いなど。ゲーム上の仮置き）
  for (const h of Object.values(w.houses)) if (h.treasury > 0) h.treasury *= 0.985;
  if (w.bakufu.treasury > 0) w.bakufu.treasury *= 0.98;
  for (const h of Object.values(w.houses)) h.treasury = Math.round((h.treasury ?? 0) * 10) / 10;
  w.bakufu.treasury = Math.round(w.bakufu.treasury * 10) / 10;
  w.player.wealth = Math.round(w.player.wealth * 10) / 10;
  return items;
}

/** 年末（12月）に、幕府が功ある御家人へ所領を与える（NPC への恩賞） */
export function annualRewards(w, date, notify, apId) {
  if (date.month !== 12 || !apId) return;
  const pool = bakufuPool(w);
  if (!pool.length) return;
  const cands = Object.values(w.houses)
    .map((h) => h.headId)
    .filter((id) => id && id !== apId && id !== w.player.personId && w.persons[id]?.status === 'alive' && !w.persons[id].exiled && stanceOf(w, id) === 'genji')
    .map((id) => ({ id, s: getRelation(w, apId, id).trust + getRelation(w, apId, id).affection * 0.5 - holdingsOf(w, 'house', w.persons[id].houseId).filter((r) => r.kind === 'jitou').length * 15 }))
    .filter((x) => x.s >= 70)
    .sort((a, b) => b.s - a.s);
  const c = cands[0];
  if (!c) return;
  const e = pool[Math.floor(nextRandom(w.random) * pool.length)];
  const hId = w.persons[c.id].houseId;
  grantJitou(w, e.id, 'house', hId, date, '鎌倉殿の恩賞');
  addMemory(w, c.id, apId, 'favor', `${e.name}の地頭職を賜った`, date, { obligation: 12, loyalty: 4 });
  notify(`${displayName(w.persons[apId])}は${displayName(w.persons[c.id])}に恩賞として${e.name}の地頭職を与えました。`, [c.id, apId]);
}

// ---------- 訴訟・見回り ----------

const CERT_SCORE = { A: 40, B: 30, C: 15, D: 5 };

/** 義時（または義時が当主の家）が権利を持つのに、他者が押さえている所領 */
export function contestableEstates(w) {
  const pid = w.player.personId;
  const me = w.persons[pid];
  const myHouse = w.houses[me?.houseId]?.headId === pid ? me.houseId : null;
  const mine = (r) => (r.holderType === 'person' && r.holderId === pid) || (myHouse && r.holderType === 'house' && r.holderId === myHouse);
  return Object.values(w.estates)
    .map((e) => {
      const claim = rightsOf(w, e.id).find((r) => mine(r) && ['jitou', 'chigyou', 'zaichou'].includes(r.kind));
      const eff = effectiveRight(w, e.id);
      if (!claim || !eff || mine(eff)) return null;
      return { estate: e, claim, eff };
    })
    .filter(Boolean);
}

export function judgeLawsuit(w, estateId, judgeId) {
  const pid = w.player.personId;
  const c = contestableEstates(w).find((x) => x.estate.id === estateId);
  if (!c) return null;
  const opp = holderPerson(w, c.eff.holderType, c.eff.holderId, judgeId);
  let score = CERT_SCORE[c.claim.certainty] ?? 5;
  score += willingness(w, judgeId, pid) * 0.4 - (opp ? willingness(w, judgeId, opp) * 0.4 : 0);
  if (opp && (isHostileStance(stanceOf(w, judgeId), stanceOf(w, opp)) || w.houses[w.persons[opp]?.houseId]?.stance === 'neutral')) score += 20;
  if (c.eff.holderType === 'bakufu') score -= 10;
  return { score: Math.round(score), opponentId: opp, claim: c.claim, eff: c.eff };
}

export function resolveLawsuit(w, estateId, judgeId, date) {
  const j = judgeLawsuit(w, estateId, judgeId);
  const e = w.estates[estateId];
  const pid = w.player.personId;
  if (!j) return [{ text: '訴えるべき所領の争いがありません。', ids: [] }];
  const roll = (nextRandom(w.random) - 0.5) * 20;
  const judge = displayName(w.persons[judgeId]);
  if (j.score + roll >= 20) {
    setEffective(w, estateId, j.claim.holderType, j.claim.holderId, date, j.claim.certainty, '訴訟で認められた');
    if (j.opponentId) addMemory(w, j.opponentId, pid, 'humiliation', `${e.name}の訴訟で${displayName(w.persons[pid])}に敗れた`, date, { grudge: 20, affection: -10 });
    return [{ text: `${judge}は${e.name}をめぐる訴えで義時側の権利を認めました。現地の支配が義時側に戻ります。`, ids: [judgeId, j.opponentId].filter(Boolean) }];
  }
  if (j.opponentId) addMemory(w, j.opponentId, pid, 'humiliation', `${displayName(w.persons[pid])}に${e.name}のことで訴えられた`, date, { grudge: 10 });
  return [{ text: `${judge}は${e.name}をめぐる訴えを退けました（証拠となる権利の確度：${CERT_SCORE[j.claim.certainty] ? j.claim.certainty : '—'}）。`, ids: [judgeId] }];
}

/** 見回りできる所領：義時個人、または義時の家の所領 */
export function inspectableEstates(w) {
  const pid = w.player.personId;
  const hId = w.persons[pid]?.houseId;
  return Object.values(w.estates).filter((e) =>
    rightsOf(w, e.id).some((r) => (r.holderType === 'person' && r.holderId === pid) || (r.holderType === 'house' && r.holderId === hId))
  );
}

/** 所領からの年間収入の見込み（影響力・画面表示用） */
export function annualIncomeOf(w, holderType, holderId) {
  let sum = 0;
  for (const r of holdingsOf(w, holderType, holderId)) {
    const e = w.estates[r.estateId];
    if (!e || r.kind === 'effective' && rightsOf(w, e.id).some((x) => x.kind === 'chigyou')) continue;
    const share = r.kind in SHARE ? SHARE[r.kind] : 1 - rightsOf(w, e.id).filter((x) => x.kind in SHARE).reduce((s, x) => s + SHARE[x.kind], 0);
    sum += e.annualYield * Math.max(0, share);
  }
  return Math.round(sum);
}

export function describeDate(d) {
  return d ? formatDate(d) : '開始以前';
}
