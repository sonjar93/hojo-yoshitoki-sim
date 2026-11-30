// 政治・権限・影響力（仕様書 9章）
// - 役職と実際の権力を分離する。役職があっても支持・軍事力・資金・情報がなければ命令は通らない
// - 影響力は7段階。段階に応じて行動可能な範囲が広がる（第7段階は朝廷を扱う Phase 8 で解放）
// - 追討・追放・幽閉・暗殺などは、7つの要素で実行判定し、「命令できる／提案に留まる／非公式工作／不可能」を返す
// - 権限を越えた行動や粛清の連続は、人物・家・派閥ごとに不信と恐怖を積み上げる

import { compareMonth, formatDate, toIndex } from './calendar.js';
import { nextRandom } from './rng.js';
import { displayName, fullDisplayName } from './persons.js';
import {
  addMemory,
  bloodRelation,
  getRelation,
  isHostileStance,
  modifyRelation,
  stanceOf,
  vassalsOf,
  willingness,
  activeSpouses,
} from './relations.js';
import { activeFactions, alliancesOf, factionLedBy, factionsOf, campLeader } from './factions.js';
import { knows } from './npc.js';
import { deepClone } from './world.js';
import { confiscateHolder, holdingsOf, annualIncomeOf } from './economy.js';
import { infoLevelAbout, known } from './intel.js';
import { launchCampaign } from './military.js';
import { courtAllowsSupremacy, courtInfluenceBonus } from './court.js';
import { endAppointment, recordAppointment } from './appointments.js';

export const LEVELS = [
  { level: 1, label: '一御家人', scope: '個人交渉、家臣獲得、私的な贈答' },
  { level: 2, label: '北条家有力者', scope: '家中交渉、鎌倉殿への提案・推挙' },
  { level: 3, label: '幕府有力御家人', scope: '幕府への政策提案、他家との連携、恩賞の推薦' },
  { level: 4, label: '幕府中枢', scope: '人事・追討・所領処分への強い介入' },
  { level: 5, label: '執権等の中枢役職', scope: '幕府政務・御家人統制の主導' },
  { level: 6, label: '幕府実権者', scope: '将軍・御家人に対する広範な政治的影響' },
  { level: 7, label: '日本の最高権力者', scope: '朝廷を含む政治体制の実質的主導' },
];

// ---------- 鎌倉殿・役職 ----------

/** 鎌倉殿（頼朝流源氏の当主。源氏が絶えた後は迎えられた鎌倉殿） */
export function kamakuraDono(w) {
  const lord = w.kamakuraLordId;
  if (lord && w.persons[lord]?.status === 'alive') return lord;
  const id = w.houses.house_minamoto_kawachi?.headId;
  return id && w.persons[id]?.status === 'alive' ? id : null;
}

export function isRestrained(p) {
  return !!(p?.exiled || p?.confined);
}

/** 人事・恩賞・裁可を実際に行う者：成人した鎌倉殿 → 執権 → 尼御台（政子）の順 */
export function appointer(w) {
  const kd = kamakuraDono(w);
  if (kd && w.persons[kd].adult) return kd;
  const sh = w.offices?.office_shikken?.holderId;
  if (sh && w.persons[sh]?.status === 'alive' && !isRestrained(w.persons[sh])) return sh;
  const m = w.persons.person_hojo_masako;
  if (m?.status === 'alive' && !isRestrained(m)) return m.id;
  return kd;
}

export function instantiateOffices(scenario, date, w) {
  const out = {};
  for (const def of scenario.offices ?? []) {
    out[def.id] = { ...deepClone(def), active: false, holderId: null, history: [] };
  }
  if (w) {
    w.offices = out;
    establishOffices(w, date, () => {}, { quiet: true });
  }
  return out;
}

export function officesHeld(w, personId) {
  return Object.values(w.offices ?? {}).filter((o) => o.active && o.holderId === personId);
}

export function powersOf(w, personId) {
  const s = new Set();
  for (const o of officesHeld(w, personId)) for (const p of o.powers) s.add(p);
  if (kamakuraDono(w) === personId || appointer(w) === personId) s.add('supreme');
  return s;
}

export function setHolder(w, office, personId, date, reason, opts = {}) {
  const prev = office.holderId;
  const officeType = office.institution === '守護' ? 'shugo' : 'bakufu_office';
  if (prev) {
    const h = office.history.find((x) => x.personId === prev && !x.to);
    if (h) h.to = { year: date.year, month: date.month, reason };
    endAppointment(w, { personId: prev, officeId: office.id }, date, reason);
  }
  office.holderId = personId;
  if (personId) {
    office.history.push({ personId, from: { year: date.year, month: date.month }, to: null });
    recordAppointment(w, {
      personId, officeType, officeId: office.id, jurisdictionId: office.province ?? null, label: office.name, date,
      recommenderId: opts.recommenderId, certainty: (office.historicalHolders ?? []).includes(personId) ? 'B' : 'D',
    });
  }
}

/** 役職の設置・廃止（史実の設置年月） */
export function establishOffices(w, date, notify, opts = {}) {
  for (const o of Object.values(w.offices ?? {})) {
    if (!o.active && !o.closed && o.established && compareMonth(o.established, date) <= 0) {
      o.active = true;
      const instExists = Object.values(w.offices).some((x) => x !== o && x.active && x.institution === o.institution);
      if (!opts.quiet) notify(instExists ? `${formatDate(date)}、${o.name}の職が設けられました（史実準拠）。` : `${formatDate(date)}、${o.institution}が置かれ、${o.name}の職が設けられました（史実準拠）。`, []);
    }
    if (o.active && o.abolished && compareMonth(o.abolished, date) <= 0 && (!o.abolished.byEvent || w.eventState?.flags?.jokyu_bakufu_win)) {
      const succ = w.offices[o.abolished.successor];
      const holder = o.holderId;
      setHolder(w, o, null, date, 'abolished');
      o.active = false;
      o.closed = true;
      if (succ && !succ.active) {
        succ.active = true;
        if (holder && validHolder(w, holder)) setHolder(w, succ, holder, date, 'appointed');
        if (!opts.quiet) notify(`${o.institution}は${succ.institution}に改められました（史実準拠）。`, holder ? [holder] : []);
      }
    }
  }
  fillVacancies(w, date, notify, opts);
}

function validHolder(w, id) {
  const p = w.persons[id];
  return p && p.status === 'alive' && p.adult && !isRestrained(p) && stanceOf(w, id) === 'genji';
}

const BANDO = new Set(['伊豆国', '相模国', '武蔵国', '下総国', '上総国', '安房国', '常陸国', '下野国', '上野国']);

export function appointmentScore(w, office, candId, apId) {
  const c = w.persons[candId];
  const r = getRelation(w, apId, candId);
  let s = r.trust * 0.35 + r.affection * 0.15 - r.wariness * 0.1 - r.grudge * 0.3 + (c.stats[office.stat] ?? 40) * 0.4;
  const nextHist = office.historicalHolders.find((id) => validHolder(w, id) && !office.history.some((h) => h.personId === id && h.to?.reason !== 'abolished'));
  if (nextHist === candId) s += 20; // 史実の就任者を優先（同じ条件なら歴史どおりに）
  for (const rec of w.recommendations ?? []) {
    if (rec.personId === candId && rec.officeId === office.id) s += 12 * (getRelation(w, apId, rec.by).trust / 50);
  }
  s += Math.min(10, meritCount(w, apId, candId) * 1.5);
  if (officesHeld(w, candId).some((o) => o.weight >= 25) && office.id !== 'office_shikken') s -= 25;
  return Math.round(s);
}

export function meritCount(w, holderId, aboutId, sinceIdx = -Infinity) {
  return (w.persons[holderId]?.memory ?? []).filter(
    (m) => m.aboutId === aboutId && (m.kind === 'merit' || m.kind === 'service') && toIndex(m.date) >= sinceIdx
  ).length;
}

/** 空席の役職を、裁可者が埋める */
export function fillVacancies(w, date, notify, opts = {}) {
  const ap = appointer(w);
  if (!ap) return;
  for (const o of Object.values(w.offices ?? {})) {
    if (!o.active) continue;
    if (o.holderId && validHolder(w, o.holderId)) continue;
    if (o.holderId) setHolder(w, o, null, date, 'vacated');
    const isShugo = o.institution === '守護';
    const cands = Object.values(w.persons).filter((p) => {
      if (!validHolder(w, p.id) || p.fictional || p.id === ap || p.sex === 'female') return false;
      const r = w.regions?.[p.location];
      if (isShugo) {
        // 守護は国単位：史実の在任者か、その国に本拠・所在を持つ御家人から選ぶ（いなければ空席のまま）
        const base = w.regions?.[w.houses[p.houseId]?.baseRegionId];
        return o.historicalHolders.includes(p.id) || r?.province === o.province || base?.province === o.province || base?.name === o.province;
      }
      return r && BANDO.has(r.province);
    });
    if (!cands.length) continue;
    const shugoHeld = (id) => Object.values(w.offices).filter((x) => x.institution === '守護' && x.holderId === id).length;
    const best = cands.map((p) => ({ id: p.id, s: appointmentScore(w, o, p.id, ap) - (isShugo ? shugoHeld(p.id) * 20 : 0) })).sort((a, b) => b.s - a.s)[0];
    setHolder(w, o, best.id, date, 'appointed');
    const hist = o.historicalHolders.includes(best.id);
    {
      notify(`${displayName(w.persons[best.id])}が${o.name}に任じられました${hist ? '' : '（史実とは異なる人事）'}。`, [best.id, ap]);
    }
    // 推挙した者への恩義
    for (const rec of w.recommendations ?? []) {
      if (rec.personId === best.id && rec.officeId === o.id && !rec.done) {
        rec.done = true;
        if (rec.by !== best.id) addMemory(w, best.id, rec.by, 'favor', `${o.name}に推挙してくれた`, date, { obligation: 15, affection: 6 });
      }
    }
  }
}

export function removeFromOffices(w, personId, date, reason) {
  for (const o of officesHeld(w, personId)) setHolder(w, o, null, date, reason);
}

// ---------- 影響力 ----------

export function influence(w, personId = w.player.personId) {
  const p = w.persons[personId];
  const out = { score: 0, level: 1, label: LEVELS[0].label, breakdown: [], capNote: null };
  if (!p || p.status !== 'alive') return out;
  const add = (v, text) => {
    const r = Math.round(v);
    if (r) out.breakdown.push({ v: r, text });
    out.score += r;
  };
  const h = w.houses[p.houseId];
  const isHead = h?.headId === personId;
  add(isHead ? (h.prestige ?? 30) * 0.3 : (h?.prestige ?? 30) * 0.1, isHead ? `${h.name}の当主` : `${h?.name ?? ''}の一員`);
  const offs = officesHeld(w, personId);
  if (offs.length) add(Math.max(...offs.map((o) => o.weight)) + (offs.length - 1) * 5, `役職：${offs.map((o) => o.name).join('・')}`);
  const led = factionLedBy(w, personId);
  if (led) add(Math.min(30, 5 + led.memberIds.length * 4), `派閥「${displayName(p)}派」を率いる`);
  else if (factionsOf(w, personId).length) add(3, '派閥に所属');
  add(alliancesOf(w, personId).length * 3, '同盟・起請文');
  const land = annualIncomeOf(w, 'person', personId) + (isHead ? annualIncomeOf(w, 'house', h.id) * 0.5 : 0);
  add(Math.min(12, land / 20), '所領');
  if (personId === w.player.personId && w.player.residence) add(2, '鎌倉の屋敷');
  add(vassalsOf(w, personId, 'personal').length * 2, '被官');
  for (const s of activeSpouses(w, personId)) add((w.houses[w.persons[s]?.houseId]?.prestige ?? 0) * 0.1, '姻戚');
  const kd = kamakuraDono(w);
  if (kd && kd !== personId) add(getRelation(w, kd, personId).trust * 0.15, '鎌倉殿の信任');
  const sup = politicalSupport(w, personId);
  add(Math.min(20, sup.supporters.length * 1.5), `支持者 ${sup.supporters.length}人`);
  const ap = appointer(w);
  if (ap && ap !== personId) add(Math.min(10, meritCount(w, ap, personId)), '奉公・功績');
  add((p.stats.politics ?? 30) * 0.05, '政治の才');
  add(courtInfluenceBonus(w, personId), '官位・官職');
  // 仕様書 v1.1：朝廷信用・国衙への影響力・荘園領主との関係
  if (personId === w.player.personId && w.court?.metrics) add(Math.min(5, ((w.court.metrics.cloistered + w.court.metrics.courtiers) / 2) / 20), '朝廷信用');
  const zaichou = (w.landRights ?? []).filter((r) => !r.end && r.kind === 'zaichou' && ((r.holderType === 'person' && r.holderId === personId) || (isHead && r.holderType === 'house' && r.holderId === h.id))).length;
  if (zaichou) add(Math.min(4, zaichou * 2), '国衙への影響力（在庁）');
  const jitoEst = Object.values(w.estates ?? {}).filter((e) => (w.landRights ?? []).some((r) => !r.end && r.estateId === e.id && r.kind === 'jitou' && ((r.holderType === 'person' && r.holderId === personId) || (isHead && r.holderType === 'house' && r.holderId === h.id))));
  if (jitoEst.length) add(Math.max(-4, Math.min(3, (jitoEst.reduce((s2, e) => s2 + (e.honjoRelation ?? 50), 0) / jitoEst.length - 50) / 10)), '荘園領主との関係');
  if (personId === w.player.personId && w.eventState?.flags?.player_council) add(6, '十三人の合議');
  out.score = Math.max(0, Math.min(120, out.score));

  // 段階（役職などの条件つき）
  let level = 1;
  const hojoHead = w.houses.house_hojo_main?.headId;
  const strongInHouse = isHead || (hojoHead && getRelation(w, hojoHead, personId).trust >= 50 && p.adult);
  if ((isHead && w.houses[p.houseId]?.id === 'house_hojo_main') || (out.score >= 22 && strongInHouse)) level = 2;
  if (out.score >= 38 && level >= 2) level = 3;
  if (out.score >= 52 && level >= 3 && (offs.length || led)) level = 4;
  if (out.score >= 65 && level >= 4 && offs.some((o) => ['office_shikken', 'office_mandokoro_betto'].includes(o.id))) level = 5;
  const kdMinorOrAbsent = !kd || !w.persons[kd].adult || (kd && willingness(w, kd, personId) >= 70);
  if (out.score >= 80 && level >= 5 && offs.some((o) => o.id === 'office_shikken') && kdMinorOrAbsent) level = 6;
  if (level >= 6 && courtAllowsSupremacy(w)) level = 7;
  else if (level >= 6) out.capNote = '第7段階には、朝廷が幕府の優位を受け入れていること（朝廷従属度が高く、反幕府派の結束が弱いこと）が必要です。';
  const cap = w.rules?.influenceCap ?? 7;
  if (level > cap) level = cap;
  out.level = level;
  out.label = LEVELS[level - 1].label;
  out.scope = LEVELS[level - 1].scope;
  return out;
}

// ---------- 支持と反発 ----------

/** 坂東の源氏方の有力者のうち、人物 id を支持する者・反発する者・恐れて従う者 */
export function politicalSupport(w, id) {
  const res = { supporters: [], opponents: [], fearful: [] };
  for (const n of Object.values(w.persons)) {
    if (n.status !== 'alive' || !n.adult || n.id === id || n.fictional || isRestrained(n)) continue;
    if (stanceOf(w, n.id) !== stanceOf(w, id)) continue;
    if (!knows(w, n.id, id)) continue;
    const will = willingness(w, n.id, id);
    const r = getRelation(w, n.id, id);
    const pledged = (w.pledges ?? []).some((x) => x.from === n.id && x.to === id && !x.broken);
    if (will >= 60 || (pledged && will >= 40)) res.supporters.push(n.id);
    else if (will <= 25 || r.grudge >= 40) res.opponents.push(n.id);
    else if (r.fear >= 60 && will < 40) res.fearful.push(n.id);
  }
  return res;
}

/** 抽象的な兵力（Phase 7 の部隊実装までの暫定）：本人・一族の成人・被官・同盟者の一部 */
export function militaryStrength(w, id) {
  const p = w.persons[id];
  if (!p || p.status !== 'alive') return 0;
  let s = (p.stats.military ?? 30) + (p.stats.leadership ?? 30);
  const h = w.houses[p.houseId];
  if (h?.headId === id) {
    for (const m of Object.values(w.persons)) {
      if (m.houseId === h.id && m.id !== id && m.status === 'alive' && m.adult && m.sex !== 'female' && !isRestrained(m)) s += (m.stats.military ?? 30) * 0.6;
    }
    s += (h.prestige ?? 30) * 1.5;
  }
  s += vassalsOf(w, id, 'personal').length * 20;
  for (const a of alliancesOf(w, id)) {
    const o = a.aId === id ? a.bId : a.aId;
    if (w.persons[o]?.status === 'alive') s += ((w.persons[o].stats.military ?? 30) + (w.houses[w.persons[o].houseId]?.prestige ?? 30)) * 0.5;
  }
  return Math.round(s);
}

/** 家・派閥ごとの義時への不信（警戒と怨恨の平均）と恐怖 */
export function distrustSummary(w, targetId = w.player.personId) {
  const groups = (members) => {
    const ms = members.filter((m) => w.persons[m]?.status === 'alive' && w.persons[m].adult && m !== targetId);
    if (!ms.length) return null;
    let d = 0;
    let f = 0;
    for (const m of ms) {
      const r = getRelation(w, m, targetId);
      d += (r.wariness + r.grudge) / 2;
      f += r.fear;
    }
    return { distrust: Math.round(d / ms.length), fear: Math.round(f / ms.length), n: ms.length };
  };
  const houses = Object.values(w.houses)
    .map((h) => ({ id: h.id, name: h.name, ...groups(Object.values(w.persons).filter((p) => p.houseId === h.id && !p.fictional).map((p) => p.id)) }))
    .filter((x) => x.n);
  const factions = activeFactions(w)
    .map((f) => ({ id: f.id, leaderId: f.leaderId, ...groups([f.leaderId, ...f.memberIds]) }))
    .filter((x) => x.n);
  return { houses, factions };
}

// ---------- 実行判定（仕様書 9-1） ----------

export const COMMANDS = {
  exile: { name: '追放', powers: ['exile', 'supreme'], cost: 10, purge: true },
  confine: { name: '幽閉', powers: ['confine', 'supreme'], cost: 5, purge: true },
  tsuitou: { name: '追討', powers: ['supreme'], cost: 30, purge: true, military: true },
  assassinate: { name: '暗殺', powers: [], cost: 20, purge: true, covertOnly: true },
  confiscate: { name: '所領没収', powers: ['supreme', 'all_bakufu'], cost: 5, purge: true },
};

function infoAccuracy(w, pid, tid) {
  if (pid !== w.player.personId) return knows(w, pid, tid) ? { level: '中', ok: true } : { level: 'なし', ok: false };
  // 義時が集めた情報の確度と鮮度（仕様書 10章）
  const lv = infoLevelAbout(w, tid);
  return { level: lv.level, ok: lv.level !== 'なし', score: lv.score };
}

function isShogunFamily(w, tid) {
  const kd = kamakuraDono(w);
  return tid === kd || (w.persons[tid]?.houseId === 'house_minamoto_kawachi');
}

export function pickExecutor(w, pid) {
  return vassalsOf(w, pid, 'personal')
    .map((a) => w.persons[a.vassalId])
    .filter((v) => v?.status === 'alive' && !isRestrained(v))
    .sort((a, b) => getRelation(w, b.id, pid).loyalty - getRelation(w, a.id, pid).loyalty)[0] ?? null;
}

/**
 * 命令の実行判定。戻り値 { mode, factors, reason, executorId }
 * mode: 'command'（命令できる）/ 'proposal'（提案に留まる）/ 'covert'（非公式工作）/ 'impossible'
 */
export function judgeCommand(w, actionId, targetId, actorId = w.player.personId) {
  const def = COMMANDS[actionId];
  const t = w.persons[targetId];
  const me = w.persons[actorId];
  const factors = [];
  const f = (key, label, ok, text) => factors.push({ key, label, ok, text });
  if (!t || t.status !== 'alive') return { mode: 'impossible', factors, reason: '相手は存命ではありません。' };
  if (targetId === actorId) return { mode: 'impossible', factors, reason: '自分自身は対象にできません。' };
  if (t.houseId === 'house_imperial') return { mode: 'impossible', factors, reason: '天皇・院・皇族を処分することはできません（朝廷の権威を残すことが前提です）。' };

  const powers = powersOf(w, actorId);
  const hasAuth = def.powers.some((p) => powers.has(p));
  const offs = officesHeld(w, actorId).map((o) => o.name);
  f('authority', '①正式な権限', hasAuth, hasAuth ? `${offs.join('・') || '裁可者'}の権限で行える` : def.covertOnly ? '正式な手続きでは行えない' : `${def.name}を命じる権限がない`);

  const sup = actorId === w.player.personId && !w.devReveal ? estimatedActionSupport(w, actorId, targetId) : actionSupport(w, actorId, targetId);
  f('support', '②政治的支持', sup.for >= sup.against, `賛成とみられる者 ${sup.for}・反対とみられる者 ${sup.against}${sup.unknown != null ? `・本心の分からない者 ${sup.unknown}（義時の見立て）` : ''}`);

  const ms = militaryStrength(w, actorId);
  const ts = militaryStrength(w, targetId);
  const milOk = !def.military || ms >= ts * 0.8;
  f('military', '③軍事力', milOk, `義時側 ${ms}・相手側 ${ts}${def.military ? '' : '（参考）'}`);

  const wealth = w.player.wealth ?? 0;
  f('funds', '④資金', wealth >= def.cost, `必要 ${def.cost}貫・所持 ${wealth}貫`);

  const info = infoAccuracy(w, actorId, targetId);
  f('info', '⑤情報の確度', info.ok, `相手についての情報：${info.level}`);

  const kd = kamakuraDono(w);
  const ap = appointer(w);
  const national = isHostileStance(stanceOf(w, actorId), stanceOf(w, targetId)) || stanceOf(w, targetId) === 'court' || t.houseId === 'house_imperial';
  let reactionOk = true;
  let reactionText = '';
  if (national) {
    reactionOk = false;
    reactionText = '朝廷・他陣営の人物：追討には院宣・宣旨と鎌倉殿の命が必要（Phase 8）';
  } else if (isShogunFamily(w, targetId)) {
    reactionOk = false;
    reactionText = '将軍家への露骨な介入は許されない';
  } else if (ap && ap !== actorId) {
    const a = willingness(w, ap, actorId);
    const b = willingness(w, ap, targetId);
    reactionOk = a >= b;
    reactionText = `${displayName(w.persons[ap])}の意向：義時 ${a}・相手 ${b}`;
  } else {
    reactionText = '裁可者は義時自身';
  }
  f('reaction', '⑥鎌倉殿・朝廷の反応', reactionOk, reactionText);

  const ex = pickExecutor(w, actorId);
  const exLoy = ex ? getRelation(w, ex.id, actorId).loyalty : 0;
  const exOk = def.covertOnly ? !!ex && exLoy >= 50 : true;
  f('executor', '⑦実行者の忠誠', exOk, ex ? `${displayName(ex)}（忠誠 ${exLoy}）` : def.covertOnly ? '実行を任せられる被官がいない' : '正式な手続きで執行');

  const lvl = influence(w, actorId).level;
  // 判定
  if (def.covertOnly) {
    if (national || isShogunFamily(w, targetId)) return { mode: 'impossible', factors, reason: reactionText };
    if (!info.ok || info.level === '低') return { mode: 'impossible', factors, reason: '相手の動静（所在・警護）が十分にわかっていない（情報の確度「中」以上が必要）' };
    if (!exOk) return { mode: 'impossible', factors, reason: '実行を任せられる忠実な被官がいない' };
    if (wealth < def.cost) return { mode: 'impossible', factors, reason: '資金が足りない' };
    return { mode: 'covert', factors, reason: '非公式工作として試みる（発覚の危険あり）', executorId: ex.id };
  }
  if (national) return { mode: 'impossible', factors, reason: reactionText };
  if (isShogunFamily(w, targetId)) return { mode: 'impossible', factors, reason: reactionText };
  if (!info.ok) return { mode: 'impossible', factors, reason: '相手の動静がわからない' };
  if (wealth < def.cost) return { mode: 'impossible', factors, reason: '資金が足りない' };
  if (hasAuth && sup.for >= sup.against && reactionOk && milOk) {
    return { mode: 'command', factors, reason: '命令として実行できる' };
  }
  if (ap && ap !== actorId && knows(w, actorId, ap) && lvl >= 2) {
    return { mode: 'proposal', factors, reason: `${displayName(w.persons[ap])}への提案に留まる（裁可は相手次第）` };
  }
  return { mode: 'impossible', factors, reason: lvl < 2 ? '影響力が足りず、提案する立場にもない（第2段階以上が必要）' : '提案する相手がいない' };
}

/** 義時の見立てによる賛否（集めた情報にもとづく。本心の分からない者は数えない） */
export function estimatedActionSupport(w, actorId, targetId) {
  let pro = 0;
  let con = 0;
  let unknown = 0;
  for (const n of Object.values(w.persons)) {
    if (n.status !== 'alive' || !n.adult || n.fictional || isRestrained(n) || n.id === actorId || n.id === targetId) continue;
    if (stanceOf(w, n.id) !== stanceOf(w, actorId)) continue;
    if (!knows(w, n.id, actorId) && !knows(w, n.id, targetId)) continue;
    const k = known(w, n.id, 'disposition');
    if (!k || k.confidence < 15) {
      unknown++;
      continue;
    }
    const v = k.value;
    const toMe = v.affection * 0.45 + v.trust * 0.3 - v.wariness * 0.25 - v.grudge * 0.6 + 10;
    const toT = getRelation(w, n.id, targetId).affection * 0.45 + 15; // 相手への感情はおおまかな推測
    if (toMe - toT >= 10) pro++;
    else if (toMe - toT <= -10) con++;
  }
  return { for: pro, against: con, unknown };
}

/** 処分への賛否：義時と相手のどちらに好意的か */
export function actionSupport(w, actorId, targetId) {
  let pro = 0;
  let con = 0;
  for (const n of Object.values(w.persons)) {
    if (n.status !== 'alive' || !n.adult || n.fictional || isRestrained(n) || n.id === actorId || n.id === targetId) continue;
    if (stanceOf(w, n.id) !== stanceOf(w, actorId)) continue;
    if (!knows(w, n.id, actorId) && !knows(w, n.id, targetId)) continue;
    const d = willingness(w, n.id, actorId) - willingness(w, n.id, targetId);
    if (d >= 10) pro++;
    else if (d <= -10) con++;
  }
  return { for: pro, against: con };
}

// ---------- 処分の執行 ----------

function evidenceAgainst(w, judgeId, targetId) {
  let e = 0;
  for (const m of w.persons[judgeId]?.memory ?? []) {
    if (m.aboutId === targetId && ['betrayal', 'promise_broken'].includes(m.kind)) e += 15;
  }
  if ((w.npcState?.[targetId]?.plot?.discovered ?? false)) e += 30;
  if (isHostileStance(stanceOf(w, judgeId), stanceOf(w, targetId)) || w.houses[w.persons[targetId].houseId]?.stance === 'neutral') e += 20;
  return e;
}

/** 提案を裁可者が判断する */
export function decideProposal(w, actionId, actorId, targetId) {
  const ap = appointer(w);
  const sup = actionSupport(w, actorId, targetId);
  // 義時が示す証拠：相手の害意についての情報（偽りでも、裁可者がそれを信じれば通る）
  let shown = 0;
  if (actorId === w.player.personId) {
    const k = known(w, targetId, 'plot');
    if (k?.value) shown = Math.min(25, k.confidence * 0.35);
  }
  const score =
    shown +
    willingness(w, ap, actorId) * 0.5 -
    willingness(w, ap, targetId) * 0.5 +
    (sup.for - sup.against) * 3 +
    evidenceAgainst(w, ap, targetId) -
    (actionId === 'tsuitou' ? 15 : actionId === 'exile' ? 8 : 0) +
    (nextRandom(w.random) - 0.5) * 10;
  return { approved: score >= 10, score: Math.round(score), judgeId: ap };
}

/** 粛清の記録と、周囲の不信・恐怖・怨恨（仕様書 9-3） */
export function recordPurge(w, actorId, targetId, kind, date, { discovered = true } = {}) {
  w.purges ??= [];
  w.purges.push({ by: actorId, targetId, kind, date: { year: date.year, month: date.month }, discovered });
  if (!discovered) return;
  const now = toIndex(date);
  const recent = w.purges.filter((x) => x.by === actorId && x.discovered && now - toIndex(x.date) < 60).length;
  const t = w.persons[targetId];
  for (const n of Object.values(w.persons)) {
    if (n.status !== 'alive' || !n.adult || n.fictional || n.id === actorId || n.id === targetId) continue;
    if (!knows(w, n.id, actorId)) continue;
    const kin = bloodRelation(w, n.id, targetId);
    const sameHouse = n.houseId === t.houseId;
    const sameFaction = factionsOf(w, targetId).some((f) => f.leaderId === n.id || f.memberIds.includes(n.id));
    const d = { wariness: 3 + 3 * recent, fear: 2 + 2 * recent };
    if ((n.personality?.ambition ?? 50) >= 65) d.grudge = 2 * (recent - 1);
    if (kin && kin.degree <= 3) Object.assign(d, { grudge: (d.grudge ?? 0) + 25, affection: -15 });
    else if (sameHouse) Object.assign(d, { grudge: (d.grudge ?? 0) + 15, affection: -10 });
    else if (sameFaction) Object.assign(d, { grudge: (d.grudge ?? 0) + 10, affection: -5 });
    addMemory(w, n.id, actorId, kin || sameHouse ? 'humiliation' : 'secret', `${displayName(w.persons[actorId])}が${displayName(t)}を${COMMANDS[kind]?.name ?? kind}した`, date, d);
  }
}

export function exilePerson(w, targetId, date, byId) {
  const t = w.persons[targetId];
  t.exiled = { since: { year: date.year, month: date.month }, by: byId };
  t.location = 'region_exile';
  removeFromOffices(w, targetId, date, 'exiled');
  for (const f of activeFactions(w)) f.memberIds = f.memberIds.filter((x) => x !== targetId);
  confiscateHolder(w, 'person', targetId, date, '追放');
}

export function confinePerson(w, targetId, date, byId, months = 12) {
  const t = w.persons[targetId];
  t.confined = { since: { year: date.year, month: date.month }, until: toIndex(date) + months, by: byId };
  removeFromOffices(w, targetId, date, 'confined');
}

/** 幽閉の期限切れなど（毎月） */
export function releaseConfined(w, date, notify) {
  for (const p of Object.values(w.persons)) {
    if (p.confined && p.status === 'alive' && toIndex(date) >= p.confined.until) {
      delete p.confined;
      notify(`${displayName(p)}の幽閉が解かれました。`, [p.id]);
    }
  }
}

/**
 * 命令・提案・非公式工作を実行する（月次処理の手順6）。戻り値は通知の配列。
 */
export function executeCommand(w, actionId, targetId, date, actorId = w.player.personId) {
  const def = COMMANDS[actionId];
  const t = w.persons[targetId];
  const me = displayName(w.persons[actorId]);
  const tn = fullDisplayName(t);
  const j = judgeCommand(w, actionId, targetId, actorId);
  const out = [];
  if (j.mode === 'impossible') return [{ text: `${def.name}は行えなかった（${j.reason}）。`, ids: [targetId] }];
  w.player.wealth -= def.cost;

  if (j.mode === 'covert') return executeAssassination(w, actorId, targetId, j.executorId, date);

  let byId = actorId;
  if (j.mode === 'proposal') {
    const d = decideProposal(w, actionId, actorId, targetId);
    const judge = w.persons[d.judgeId];
    if (!d.approved) {
      addMemory(w, d.judgeId, actorId, 'refused', `${me}の${def.name}の進言を退けた`, date, { trust: -3 });
      // 進言が相手に漏れる
      addMemory(w, targetId, actorId, 'humiliation', `${me}が自分の${def.name}を進言した`, date, { grudge: 20, affection: -15, wariness: 15 });
      return [{ text: `${me}は${tn}の${def.name}を${displayName(judge)}に進言したが、退けられた。進言は相手の耳にも入ったようだ。`, ids: [targetId, d.judgeId] }];
    }
    byId = d.judgeId;
    out.push({ text: `${displayName(judge)}は${me}の進言を容れ、${tn}の${def.name}を命じた。`, ids: [targetId, d.judgeId] });
  }

  if (actionId === 'exile') {
    exilePerson(w, targetId, date, byId);
    out.push({ text: `${tn}は追放されました。`, ids: [targetId] });
  } else if (actionId === 'confiscate') {
    const h = w.houses[t.houseId];
    const moved = [...confiscateHolder(w, 'person', targetId, date, '没収')];
    if (h?.headId === targetId) moved.push(...confiscateHolder(w, 'house', h.id, date, '没収'));
    out.push({ text: moved.length ? `${tn}の所領（${moved.map((id) => w.estates[id].name).join('・')}）は没収され、幕府の預かりとなりました。` : `${tn}には没収すべき所領がありませんでした。`, ids: [targetId] });
  } else if (actionId === 'confine') {
    confinePerson(w, targetId, date, byId);
    out.push({ text: `${tn}は幽閉されました（1年）。`, ids: [targetId] });
  } else if (actionId === 'tsuitou') {
    // 追討軍を起こす。合戦は地図上で月ごとに進む（仕様書 11章）
    t.historyDiverged = true;
    const c = launchCampaign(w, targetId, byId, date);
    out.push({
      text: `追討軍（兵力 ${c.army.troops}、大将 ${displayName(w.persons[c.army.commanderId])}）が鎌倉を発ち、${tn}のいる${w.regions?.[t.location]?.name ?? '地'}へ向かいます${c.path ? `（およそ${c.path.days}日）` : ''}。${c.helpers.length ? `${c.helpers.map((id) => displayName(w.persons[id])).join('・')}が${tn}に味方しています。` : ''}`,
      ids: [targetId, c.army.commanderId, ...c.helpers],
    });
  }
  addMemory(w, targetId, actorId, 'humiliation', `${me}によって${def.name}された`, date, { grudge: 50, affection: -40 });
  recordPurge(w, actorId, targetId, actionId, date);
  if (j.mode === 'command' && !powersOf(w, actorId).has('supreme')) {
    // 自らの職権での処分でも、鎌倉殿の許しを得ずに行えば不興を買う
    const kd = kamakuraDono(w);
    if (kd && kd !== actorId) modifyRelation(w, kd, actorId, { wariness: 5 }, date);
  }
  return out;
}

function executeAssassination(w, actorId, targetId, executorId, date) {
  const t = w.persons[targetId];
  const ex = w.persons[executorId];
  const me = displayName(w.persons[actorId]);
  const tn = fullDisplayName(t);
  const guard = (t.stats.leadership ?? 40) / 250 + vassalsOf(w, targetId, 'personal').length * 0.05 + (w.npcState?.[targetId]?.guardUntil > toIndex(date) ? 0.2 : 0);
  const pSuccess = Math.max(0.1, Math.min(0.8, 0.35 + ((ex.stats.intelligence ?? 40) + (ex.stats.military ?? 40)) / 400 - guard));
  const pDiscover = Math.max(0.1, 0.5 - (ex.stats.intelligence ?? 40) / 250);
  const success = nextRandom(w.random) < pSuccess;
  const discovered = nextRandom(w.random) < pDiscover;
  const out = [];
  if (success) {
    t.historyDiverged = true;
    w.pendingKills ??= [];
    w.pendingKills.push({ personId: targetId, death: { kind: 'assassination', cause: discovered ? `${me}の手の者に殺害される` : '急死（暗殺と噂される）', historical: false } });
    out.push({ text: `${displayName(ex)}は命を果たし、${tn}を討った。${discovered ? '…しかし、義時の指図であることが露見した。' : '義時の関与は知られていない。'}`, ids: [targetId, executorId] });
  } else {
    addMemory(w, targetId, actorId, discovered ? 'betrayal' : 'secret', discovered ? `${me}に命を狙われた` : '何者かに命を狙われた', date, discovered ? { grudge: 70, affection: -50, wariness: 40 } : { wariness: 20 });
    out.push({ text: `${displayName(ex)}は${tn}を討ち損じた。${discovered ? '義時の指図であることが露見した。' : '関与は知られずに済んだ。'}`, ids: [targetId, executorId] });
  }
  recordPurge(w, actorId, targetId, 'assassinate', date, { discovered });
  if (discovered) {
    const ap = appointer(w);
    if (ap && ap !== actorId) {
      addMemory(w, ap, actorId, 'betrayal', `${me}が暗殺を企てた`, date, { trust: -30, wariness: 30, affection: -20 });
      if (willingness(w, ap, actorId) < 25) {
        removeFromOffices(w, actorId, date, 'dismissed');
        out.push({ text: `${displayName(w.persons[ap])}の怒りを買い、${me}は役職を解かれた。`, ids: [ap] });
      }
    }
  }
  return out;
}
