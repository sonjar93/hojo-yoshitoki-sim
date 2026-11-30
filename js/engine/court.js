// 朝廷・院政・官位（仕様書 12章）
// - 朝廷は単一のNPCではない。天皇・治天の君（院政を行う院）・摂関・公卿・院近臣を別々に扱う
// - 朝廷への影響力は 8 項目（12-3）で管理し、そこから「朝廷従属度」を算出する
// - 8 項目は義時の行動だけでなく、院の性格・鎌倉の軍事的優位・鎌倉殿の不在などで毎月ひとりでに動く
// - 官位と実際の軍事・土地支配は分ける。国司（受領）に任じられても、所領の実効支配は変わらない

import { compareMonth, formatDate, toIndex } from './calendar.js';
import { nextRandom } from './rng.js';
import { displayName } from './persons.js';
import { addMemory, getRelation, willingness } from './relations.js';
import { appointer, kamakuraDono, meritCount } from './politics.js';
import { endAppointment, recordAppointment } from './appointments.js';

// ---------- 史実データ（シナリオから読み込む。セーブには含めない） ----------

let COURT = { reigns: [], insei: [], regents: [], rankEvents: [], titles: [], initial: {} };

export function setCourtData(court) {
  COURT = { reigns: [], insei: [], regents: [], rankEvents: [], titles: [], initial: {}, ...(court ?? {}) };
}
export function courtData() {
  return COURT;
}

export const RANKS = [
  { id: 'none', name: '無位', tier: 0 },
  { id: 'ju5ge', name: '従五位下', tier: 1 },
  { id: 'ju5jo', name: '従五位上', tier: 2 },
  { id: 'sho5ge', name: '正五位下', tier: 3 },
  { id: 'sho5jo', name: '正五位上', tier: 4 },
  { id: 'ju4ge', name: '従四位下', tier: 5 },
  { id: 'ju4jo', name: '従四位上', tier: 6 },
  { id: 'sho4ge', name: '正四位下', tier: 7 },
  { id: 'sho4jo', name: '正四位上', tier: 8 },
  { id: 'ju3', name: '従三位', tier: 9 },
  { id: 'sho3', name: '正三位', tier: 10 },
  { id: 'ju2', name: '従二位', tier: 11 },
  { id: 'sho2', name: '正二位', tier: 12 },
  { id: 'ju1', name: '従一位', tier: 13 },
  { id: 'sho1', name: '正一位', tier: 14 },
];
const RANK_BY_ID = Object.fromEntries(RANKS.map((r) => [r.id, r]));

export const COURT_METRICS = {
  emperor: '天皇との関係',
  cloistered: '院（治天の君）との関係',
  courtiers: '院近臣・公卿への影響',
  regent: '摂関家との関係',
  appointments: '官位任命への介入',
  military: '軍事的優位',
  autonomy: '朝廷の自立性',
  antiBakufu: '朝廷内の反幕府派の結束',
};
/** 値が高いほど鎌倉に不利な項目 */
export const INVERSE_METRICS = new Set(['autonomy', 'antiBakufu']);

export function rankOf(p) {
  return RANK_BY_ID[p?.courtRank ?? 'none'] ?? RANKS[0];
}
export function rankName(id) {
  return RANK_BY_ID[id]?.name ?? '無位';
}
export function titleDef(id) {
  return COURT.titles.find((t) => t.id === id) ?? null;
}
export function titlesOf(p, activeOnly = true) {
  return (p?.courtTitles ?? []).filter((t) => !activeOnly || !t.to);
}
export function hasTitle(p, titleId) {
  return titlesOf(p).some((t) => t.titleId === titleId);
}
export function titleHolder(w, titleId) {
  return Object.values(w.persons).find((p) => p.status === 'alive' && hasTitle(p, titleId)) ?? null;
}
export function titleText(p) {
  const ts = titlesOf(p).map((t) => titleDef(t.titleId)?.name ?? t.titleId);
  const r = rankOf(p);
  return [r.tier ? r.name : null, ...ts].filter(Boolean).join('・');
}

export function grantRank(w, personId, rankId, date, opts = {}) {
  const p = w.persons[personId];
  if (!p || !RANK_BY_ID[rankId]) return false;
  if (rankOf(p).tier >= RANK_BY_ID[rankId].tier) return false;
  endAppointment(w, { personId, officeType: 'court_rank' }, date, 'promoted');
  recordAppointment(w, { personId, officeType: 'court_rank', officeId: rankId, label: RANK_BY_ID[rankId].name, recommenderId: opts.recommenderId, date, certainty: opts.certainty, historical: opts.historical });
  p.courtRank = rankId;
  (p.courtHistory ??= []).push({ date: { year: date.year, month: date.month }, kind: 'rank', id: rankId });
  return true;
}

export function grantTitle(w, personId, titleId, date, opts = {}) {
  const p = w.persons[personId];
  const def = titleDef(titleId);
  if (!p || !def || hasTitle(p, titleId)) return false;
  // 同じ官職は同時に一人（征夷大将軍・国守など）
  if (def.unique !== false) {
    for (const o of Object.values(w.persons)) if (o.id !== personId && hasTitle(o, titleId)) dropTitle(w, o.id, titleId, date);
  }
  (p.courtTitles ??= []).push({ titleId, from: { year: date.year, month: date.month }, to: null });
  (p.courtHistory ??= []).push({ date: { year: date.year, month: date.month }, kind: 'title', id: titleId });
  recordAppointment(w, { personId, officeType: def.kind === 'kami' ? 'kokushi' : 'court_office', officeId: titleId, jurisdictionId: def.province ?? null, label: def.name, recommenderId: opts.recommenderId, date, certainty: opts.certainty, historical: opts.historical });
  // 国司・京職・武官は、任官に見合う位階を伴う（摂関・大臣などの位階は史実データで別に与える）
  if (['kami', 'capital', 'guard'].includes(def.kind) && def.minTier && rankOf(p).tier < def.minTier) grantRank(w, personId, RANKS[def.minTier].id, date, opts);
  return true;
}

export function dropTitle(w, personId, titleId, date, reason = 'resigned') {
  const p = w.persons[personId];
  for (const t of titlesOf(p)) if (t.titleId === titleId) t.to = { year: date.year, month: date.month, reason };
  endAppointment(w, { personId, officeId: titleId }, date, reason);
}

// ---------- 天皇・治天の君・摂関 ----------

function usable(w, p) {
  return p && p.status === 'alive' && !p.exiled && !p.confined;
}

/** データの並び（年月順）を新しい方からたどり、条件を満たす最初の人物を返す */
function pickFromTimeline(w, list, date, evalReq) {
  for (const e of list.slice().reverse()) {
    if (compareMonth(e.from, date) > 0) continue;
    if (e.requires?.length && !evalReq(e.requires)) continue;
    if (e.personId) {
      if (usable(w, w.persons[e.personId])) return e;
      continue;
    }
    return e; // 未登録の人物（名前のみ）
  }
  return null;
}

let REQ = () => true;
/** events.js が条件評価関数を登録する（循環参照を避けるため） */
export function setRequirementEvaluator(fn) {
  REQ = fn;
}

export function emperorEntry(w, date = w.calendar) {
  return pickFromTimeline(w, COURT.reigns, date, (r) => REQ(w, r, date));
}
export function chitenEntry(w, date = w.calendar) {
  return pickFromTimeline(w, COURT.insei, date, (r) => REQ(w, r, date));
}
export function regentEntry(w, date = w.calendar) {
  return pickFromTimeline(w, COURT.regents, date, (r) => REQ(w, r, date));
}
export function emperorId(w, date) {
  return emperorEntry(w, date)?.personId ?? null;
}
/** 治天の君。院政がなければ天皇（親政） */
export function chitenId(w, date) {
  return chitenEntry(w, date)?.personId ?? emperorId(w, date);
}
export function regentId(w, date) {
  return regentEntry(w, date)?.personId ?? null;
}
function entryName(w, e) {
  if (!e) return null;
  return e.personId ? displayName(w.persons[e.personId]) : e.name;
}

// ---------- 状態 ----------

export function initCourt(w, date) {
  const m = { emperor: 10, cloistered: 10, courtiers: 5, regent: 10, appointments: 0, military: 5, autonomy: 95, antiBakufu: 20, ...(COURT.initial?.metrics ?? {}) };
  w.court = {
    metrics: m,
    seen: null, // 義時が最後に得た朝廷の様子（仕様書 10章：知り得た範囲だけを表示）
    emperor: null,
    chiten: null,
    regent: null,
    fired: {},
    pressure: 0,
  };
  syncHeads(w, date, () => {}, true);
  militaryTarget(w, date, true);
  return w.court;
}

function clamp(v) {
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function adjustCourt(w, deltas) {
  if (!w.court) return;
  for (const [k, v] of Object.entries(deltas ?? {})) {
    if (k in w.court.metrics) w.court.metrics[k] = clamp(w.court.metrics[k] + v);
  }
}

/** 朝廷従属度（0〜100）：軍事・人事・政治で幕府の優位を受け入れている度合い */
export function subordination(w, m = w.court?.metrics) {
  if (!m) return 0;
  const rel = (m.emperor + m.cloistered + m.courtiers + m.regent) / 4;
  return clamp(rel * 0.2 + m.appointments * 0.15 + m.military * 0.25 + (100 - m.autonomy) * 0.25 + (100 - m.antiBakufu) * 0.15);
}

export function subordinationLabel(v) {
  if (v >= 80) return '朝廷は鎌倉の意向に逆らえない';
  if (v >= 60) return '朝廷は鎌倉の意向を重んじる';
  if (v >= 40) return '朝廷と鎌倉は互いに牽制している';
  if (v >= 20) return '朝廷は鎌倉を意に介さない';
  return '鎌倉は朝廷にとって辺境の一勢力にすぎない';
}

/** 鎌倉の軍事的優位の目安（史実の展開ではなく、この歴史で起きたことから決まる） */
function militaryTarget(w, date, apply = false) {
  const f = w.eventState?.flags ?? {};
  let t = 5;
  if (kamakuraDono(w) && compareMonth(date, { year: 1180, month: 10 }) >= 0 && !f.no_kyohei) t = 25;
  if (f.heike_fallen) t += 25;
  if (f.oshu_conquered) t += 10;
  if (f.shugo_jito_chokkyo) t += 5;
  if (f.jokyu_bakufu_win) t = 95;
  if (f.jokyu_court_win) t = Math.min(t, 25);
  // 鎌倉の内紛（直近1年の粛清）は優位を損なう
  const recent = (w.purges ?? []).filter((p) => toIndex(date) - toIndex(p.date ?? date) <= 12).length;
  t -= recent * 3;
  if (apply && w.court) w.court.metrics.military = clamp(t);
  return clamp(t);
}

function syncHeads(w, date, notify, quiet = false) {
  const c = w.court;
  const em = emperorEntry(w, date);
  const ch = chitenEntry(w, date);
  const rg = regentEntry(w, date);
  const key = (e) => (e ? e.personId ?? e.name : null);
  if (key(em) !== c.emperor) {
    if (!quiet && em) notify(`${formatDate(date)}、${entryName(w, em)}が皇位につきました${em.certainty ? '（史実準拠）' : ''}。`, em.personId ? [em.personId] : [], em.certainty);
    if (!quiet && !em) notify('皇位を継ぐ者が定まらず、朝廷は混乱しています。', []);
    c.emperor = key(em);
  }
  if (key(ch) !== c.chiten) {
    if (!quiet) {
      if (ch) notify(`${entryName(w, ch)}が院政を行い、治天の君として朝廷を主導することになりました。`, ch.personId ? [ch.personId] : [], ch.certainty);
      else if (em) notify(`院政を行う院がいなくなり、${entryName(w, em)}のもとで朝廷の政が行われます。`, em.personId ? [em.personId] : []);
    }
    c.chiten = key(ch);
  }
  if (key(rg) !== c.regent) {
    if (!quiet && rg) notify(`${entryName(w, rg)}が摂政・関白として朝廷の政務を担うことになりました${rg.personId ? '' : '（未登録の人物）'}。`, rg.personId ? [rg.personId] : [], rg.certainty);
    c.regent = key(rg);
  }
}

export function courtHeads(w, date = w.calendar) {
  const em = emperorEntry(w, date);
  const ch = chitenEntry(w, date);
  const rg = regentEntry(w, date);
  return {
    emperor: em ? { id: em.personId ?? null, name: entryName(w, em) } : null,
    chiten: ch ? { id: ch.personId ?? null, name: entryName(w, ch) } : null,
    regent: rg ? { id: rg.personId ?? null, name: entryName(w, rg) } : null,
  };
}

// ---------- 毎月の変化（義時の行動とは独立に動く） ----------

/**
 * 院・天皇・摂関の交代、史実の叙位任官、8項目の自然な変化、国司の得分。
 * 戻り値なし。通知は notify(text, ids, certainty) で行う
 */
export function stepCourt(w, date, notify) {
  if (!w.court) initCourt(w, date);
  const c = w.court;
  syncHeads(w, date, notify);
  runRankEvents(w, date, notify);

  const m = c.metrics;
  const ch = w.persons[chitenId(w, date)];
  const rg = w.persons[regentId(w, date)];
  const kd = kamakuraDono(w);
  const kdWeak = !kd || !w.persons[kd]?.adult;
  const f = w.eventState?.flags ?? {};
  const pers = ch?.personality ?? { ambition: 50 };
  const chAdult = ch?.adult ?? false;

  // 軍事的優位：この歴史で起きたことに追いつく
  const mt = militaryTarget(w, date);
  m.military = clamp(m.military + (mt - m.military) / 3);

  // 朝廷の自立性：院の野心が強いほど高まり、鎌倉の軍事的優位で抑えられる
  let auto = 35 + (chAdult ? (pers.ambition - 50) * 0.6 : -5) - m.military * 0.35 + (kdWeak ? 8 : 0) + (f.jokyu_bakufu_win ? -30 : 0);
  if (!kd && compareMonth(date, { year: 1180, month: 10 }) < 0) auto = 95; // 鎌倉方がまだ存在しない
  // 反幕府派の結束：野心ある院のもとで、鎌倉が弱いと見れば強まる
  let anti = 20 + (chAdult ? (pers.ambition - 50) * 0.7 + ((pers.honor ?? 50) - 50) * 0.2 : 0) - m.military * 0.25 + (kdWeak ? 15 : 0) + (f.shogun_vacant ? 10 : 0);
  if (rg && (rg.personality?.ambition ?? 50) < 70 && w.persons[rg.id]?.houseId === 'house_kujo') anti -= 6; // 鎌倉と結ぶ摂関家
  if (chAdult && pers.ambition >= 80 && chitenEntry(w, date)?.personId === ch.id) anti += 8; // 野心ある院は院近臣・西面の武士を抱える
  anti -= (m.cloistered - 30) * 0.3; // 院との関係が良ければ反発は和らぐ
  anti += c.pressure * 0.5; // 鎌倉からの圧力は反発を生む
  if (f.jokyu_bakufu_win) anti -= 30;
  const drift = (key, target, rate) => {
    m[key] = clamp(m[key] + (clamp(target) - m[key]) * rate + (nextRandom(w.random) - 0.5) * 2);
  };
  drift('autonomy', auto, 0.12);
  drift('antiBakufu', anti, 0.1);
  // 関係の4項目は、働きかけがなければ少しずつ薄れる
  for (const k of ['emperor', 'cloistered', 'courtiers', 'regent']) {
    if (m[k] > 30) m[k] = clamp(m[k] - 0.4);
  }
  // 天皇が幼ければ天皇との関係は院・摂関に従う
  const em = w.persons[emperorId(w, date)];
  if (em && !em.adult) m.emperor = clamp((m.emperor * 2 + m.cloistered + m.regent) / 4);
  // 人事への介入は、軍事的優位と院との関係で保たれる
  drift('appointments', Math.min(m.appointments + 2, m.military * 0.6 + m.cloistered * 0.2 + (f.shugo_jito_chokkyo ? 10 : 0)), 0.05);
  c.pressure = Math.max(0, c.pressure - 1);

  // 京に通じた役職（京都守護・六波羅探題）を北条家が押さえていれば、朝廷の様子が定期的に伝わる
  const liaison = Object.values(w.offices ?? {}).find((o) => o.active && o.powers?.includes('court_liaison') && o.holderId && (w.persons[o.holderId]?.houseId === w.persons[w.player.personId]?.houseId || o.holderId === w.player.personId));
  if (liaison && date.month % 3 === 0) observeCourt(w, date, liaison.powers.includes('court_watch') ? 'high' : 'mid', liaison.name);
}

function runRankEvents(w, date, notify) {
  const fired = (w.court.fired ??= {});
  COURT.rankEvents.forEach((e, i) => {
    const key = e.id ?? `rank_${i}`;
    if (fired[key] || compareMonth(e.date, date) > 0) return;
    fired[key] = true;
    if (compareMonth(e.date, date) < 0 && !e.catchUp) return; // 過ぎたものは追わない（移行時は別処理）
    applyRankEvent(w, e, date, notify);
  });
}

export function applyRankEvent(w, e, date, notify = () => {}) {
  const pid = e.personId === 'kamakura' ? kamakuraDono(w) : e.personId;
  const p = w.persons[pid];
  if (!p || p.status !== 'alive') return false;
  if (e.requires?.length && !REQ(w, e.requires, date)) return false;
  let changed = false;
  const o = { certainty: e.certainty, historical: true };
  if (e.rank) changed = grantRank(w, pid, e.rank, date, o) || changed;
  for (const t of e.titles ?? []) changed = grantTitle(w, pid, t, date, o) || changed;
  for (const t of e.drop ?? []) {
    if (hasTitle(p, t)) {
      dropTitle(w, pid, t, date);
      changed = true;
    }
  }
  if (changed && e.text) notify(e.text.replace('{name}', displayName(p)), [pid], e.certainty);
  return changed;
}

// ---------- 義時が知り得た朝廷の様子 ----------

export function observeCourt(w, date, quality = 'mid', source = '使者') {
  if (!w.court) return;
  const noise = quality === 'high' ? 3 : quality === 'mid' ? 8 : 15;
  const values = {};
  for (const [k, v] of Object.entries(w.court.metrics)) {
    values[k] = clamp(v + (nextRandom(w.random) - 0.5) * 2 * noise);
  }
  w.court.seen = { at: { year: date.year, month: date.month }, values, quality, source };
}

/** 画面用：義時が知る朝廷の8項目と従属度（開発用表示なら実際の値） */
export function courtView(w, date = w.calendar) {
  const c = w.court;
  if (!c) return null;
  if (w.devReveal) return { values: { ...c.metrics }, subordination: subordination(w), age: 0, quality: 'dev', source: '開発用表示' };
  if (!c.seen) return { values: null, subordination: null, age: null, quality: 'none', source: null };
  const age = toIndex(date) - toIndex(c.seen.at);
  return { values: c.seen.values, subordination: subordination(w, c.seen.values), age, quality: age > 12 ? 'low' : c.seen.quality, source: c.seen.source };
}

// ---------- 国司（受領）の得分 ----------

/** 国司として受け取る得分（月額・抽象値）。所領の実効支配とは別 */
export function kokushiIncome(w, personId) {
  const p = w.persons[personId];
  return titlesOf(p).reduce((s, t) => s + (titleDef(t.titleId)?.income ?? 0), 0);
}

// ---------- 義時の朝廷工作 ----------

export function requestableTitles(w) {
  const p = w.persons[w.player.personId];
  const tier = rankOf(p).tier;
  return COURT.titles.filter((t) => t.requestable && !hasTitle(p, t.id) && (t.minTier ?? 0) <= tier + 1);
}

/** 官位を望む（鎌倉殿の推挙 → 朝廷の判断）。戻り値：通知の配列 */
export function requestTitle(w, titleId, date) {
  const pid = w.player.personId;
  const me = w.persons[pid];
  const def = titleDef(titleId);
  if (!def) return [{ text: '望む官職が定まらなかった。', ids: [] }];
  const kd = kamakuraDono(w);
  const ap = appointer(w);
  const recommender = kd && w.persons[kd].adult ? kd : ap;
  if (!recommender || recommender === pid) return requestToCourt(w, def, date, null);
  // ① 鎌倉殿（または政務を裁く者）の推挙：御家人が勝手に任官することは許されない
  const will = willingness(w, recommender, pid) + Math.min(15, meritCount(w, recommender, pid) * 2) - (def.minTier ?? 0) * 3;
  if (will < 55) {
    addMemory(w, pid, recommender, 'refused', `${def.name}への推挙を断られた`, date, {});
    return [{ text: `${displayName(w.persons[recommender])}は${displayName(me)}を${def.name}に推挙しなかった（推挙の見込みが立たない）。`, ids: [recommender] }];
  }
  return requestToCourt(w, def, date, recommender);
}

function requestToCourt(w, def, date, recommender) {
  const pid = w.player.personId;
  const me = w.persons[pid];
  const m = w.court.metrics;
  const holder = titleHolder(w, def.id);
  // ② 朝廷の判断：人事への介入・院近臣への働きかけ・院との関係・反幕府派の結束
  let chance = 0.3 + m.appointments * 0.004 + m.courtiers * 0.003 + m.cloistered * 0.002 - m.antiBakufu * 0.003 - (def.minTier ?? 0) * 0.04;
  if (holder) chance -= 0.25;
  if (recommender) chance += 0.1;
  chance = Math.max(0.05, Math.min(0.9, chance));
  const ok = nextRandom(w.random) < chance;
  const via = recommender ? `${displayName(w.persons[recommender])}の推挙を受け、` : '';
  if (!ok) {
    adjustCourt(w, { courtiers: 1 });
    return [{ text: `${via}${displayName(me)}は${def.name}への任官を朝廷に願い出たが、朝廷は応じなかった（見込み ${Math.round(chance * 100)}%）。`, ids: recommender ? [recommender] : [] }];
  }
  grantTitle(w, pid, def.id, date, { recommenderId: recommender });
  const h = w.houses[me.houseId];
  if (h) h.prestige = Math.min(100, (h.prestige ?? 30) + 2);
  if (recommender) addMemory(w, pid, recommender, 'favor', `${def.name}に推挙してくれた`, date, { obligation: 10 });
  adjustCourt(w, { appointments: 2 });
  // 任官は同輩の妬みも招く
  for (const o of Object.values(w.persons)) {
    if (o.status === 'alive' && o.adult && o.id !== pid && !o.fictional && w.houses[o.houseId]?.stance === 'genji' && (o.personality?.ambition ?? 50) >= 65) {
      if (nextRandom(w.random) < 0.3) addMemory(w, o.id, pid, 'envy', `${displayName(me)}が${def.name}に任じられた`, date, { wariness: 3 });
    }
  }
  const note = def.kind === 'kami' ? '（国司の得分を得るが、その国の所領を支配するわけではない）' : '';
  return [{ text: `${via}${displayName(me)}は${rankName(me.courtRank)}に叙され、${def.name}に任じられた${note}。`, ids: recommender ? [recommender] : [] }];
}

export const COURT_TARGETS = {
  chiten: { label: '院（治天の君）', metric: 'cloistered', also: { antiBakufu: -2 } },
  emperor: { label: '天皇', metric: 'emperor', also: {} },
  regent: { label: '摂関家', metric: 'regent', also: { autonomy: -1 } },
  courtiers: { label: '院近臣・公卿', metric: 'courtiers', also: { appointments: 1 } },
};

/** 朝廷へ献上する */
export function courtGift(w, target, date, amount = 30) {
  const t = COURT_TARGETS[target];
  if (!t) return [{ text: '献上する相手が定まらなかった。', ids: [] }];
  const heads = courtHeads(w, date);
  const personId = target === 'chiten' ? heads.chiten?.id : target === 'emperor' ? heads.emperor?.id : target === 'regent' ? heads.regent?.id : null;
  const recent = (w.court.giftLog ?? []).filter((g) => g.target === target && toIndex(date) - g.at < 6).length;
  const gain = Math.max(2, Math.round((amount / 2.5) / (1 + recent)));
  adjustCourt(w, { [t.metric]: gain, ...t.also });
  (w.court.giftLog ??= []).push({ target, at: toIndex(date) });
  w.court.giftLog = w.court.giftLog.filter((g) => toIndex(date) - g.at < 12);
  if (personId && w.persons[personId]?.adult) addMemory(w, personId, w.player.personId, 'gift', `${displayName(w.persons[w.player.personId])}から献上を受けた`, date, { affection: 3, obligation: 4 });
  const who = personId ? displayName(w.persons[personId]) : t.label;
  return [{ text: `${displayName(w.persons[w.player.personId])}は${who}に献上した（${amount}貫・${COURT_METRICS[t.metric]} +${gain}）。`, ids: personId ? [personId] : [] }];
}

/** 京へ使者を送り、朝廷の様子を探る */
export function courtEnvoy(w, date) {
  observeCourt(w, date, 'mid', '京への使者');
  adjustCourt(w, { courtiers: 1 });
  const s = subordination(w, w.court.seen.values);
  return [{ text: `京から使者が戻り、朝廷の様子が伝えられた（見立て：${subordinationLabel(s)}）。`, ids: [] }];
}

/** 朝廷に圧力をかける（人事への介入を強めるが、反発を招く） */
export function courtPressure(w, date) {
  adjustCourt(w, { appointments: 8, autonomy: -6, antiBakufu: 5, cloistered: -4 });
  w.court.pressure = (w.court.pressure ?? 0) + 8;
  const ch = chitenId(w, date);
  if (ch && w.persons[ch]?.adult) addMemory(w, ch, w.player.personId, 'humiliation', '鎌倉から朝廷の人事に口を挟まれた', date, { grudge: 8, wariness: 6 });
  return [{ text: `鎌倉は朝廷の人事に強く口を挟んだ。朝廷は従ったが、院の周辺には反発が広がっている。`, ids: ch ? [ch] : [] }];
}

/** 影響力の第7段階に必要な朝廷の状態 */
export function courtAllowsSupremacy(w) {
  const m = w.court?.metrics;
  return !!m && subordination(w) >= 70 && m.antiBakufu < 40;
}

export function courtInfluenceBonus(w, personId) {
  const p = w.persons[personId];
  return Math.min(10, rankOf(p).tier * 1.5 + titlesOf(p).length);
}


