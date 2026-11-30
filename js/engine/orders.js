// 朝廷からの解任命令と使者（仕様書 v1.1 2章）
// - 朝廷・院は宣旨・院宣・口宣で、義時（または配下）の官職・任地の解任・停止・召還を命じる
// - 使者は京から移動し、到着まで月数がかかる。到着後、回答期限までに義時が応じ方を選ぶ
// - 対象は職ごとに管理する。複数の職のうち一部だけを狙うことがある
// - 国司・官位は朝廷側では原則として有効に解任される。守護・地頭は幕府の補任なので、朝廷の要求だけでは消えず、
//   幕府が追認するか拒むかで決まる（政治的圧力・権限競合として処理する）
// - 拒否の成功度は、政治段階・幕府内の支持・軍事的優位・命令書の権威・時代で変わる。拒否には代償が伴う

import { toIndex, fromIndex, formatDate } from './calendar.js';
import { nextRandom } from './rng.js';
import { displayName } from './persons.js';
import { addMemory, getRelation, kinshipLabel, willingness } from './relations.js';
import { appointer, influence, isRestrained, kamakuraDono, politicalSupport, setHolder } from './politics.js';
import { adjustCourt, chitenId, dropTitle, emperorId } from './court.js';
import { appointmentsOf, setAppointmentStatus, DOC_LABELS } from './appointments.js';
import { endRight, grantJitou } from './economy.js';
import { findPath } from './military.js';

export const ORDER_TYPES = { dismissal: '解任', suspension: '職務停止', recall: '召還' };
export const RESPONSE_LABELS = {
  accept: '受け入れる',
  negotiate: '交渉する',
  delay: '猶予を願う',
  replace: '別人への交替を申し出る',
  protect: '鎌倉殿・幕府に保護を求める',
  reject: '命令を拒む',
};
export const TARGET_STATUS = {
  requested: '解任要求',
  awaiting_bakufu: '幕府側の追認待ち',
  executed: '解任確定',
  blocked: '幕府が拒否（職を維持）',
  withdrawn: '撤回された',
  transferred: '別人に交替',
  unexecuted: '現地で未執行',
};
const DOC_AUTHORITY = { senji: 0.15, inzen: 0.1, kuden: 0.02 };
const COURT_SIDE = new Set(['court_rank', 'kokushi', 'court_office']);

function list(w) {
  w.orders ??= [];
  w.orderSeq ??= 0;
  return w.orders;
}
export function openOrders(w) {
  return list(w).filter((o) => !o.closed);
}
export function orderById(w, id) {
  return list(w).find((o) => o.id === id) ?? null;
}

/** 義時（の家）が持つ、朝廷が解任を求めうる職 */
export function targetablePosts(w, personId = w.player.personId) {
  return appointmentsOf(w, personId, { active: true }).filter((a) => a.status === 'active' && ['kokushi', 'court_office', 'shugo', 'jito'].includes(a.officeType) && a.personId === personId);
}

/** 命令書を発し、使者を京から送り出す */
export function createOrder(w, { issuerType, orderType = 'dismissal', docType, targetPersonId, posts, reason, date }) {
  list(w);
  w.orderSeq += 1;
  const target = w.persons[targetPersonId];
  const from = 'region_kyoto';
  const to = target?.location && w.regions[target.location]?.onMap ? target.location : 'region_sagami_kamakura';
  const path = findPath(w, from, to, date);
  const days = path?.days ?? 15;
  const months = Math.max(1, Math.ceil(days / 30));
  const issuerId = issuerType === 'retired_emperor' ? chitenId(w, date) : emperorId(w, date);
  const doc = docType ?? (issuerType === 'retired_emperor' ? 'inzen' : 'senji');
  const o = {
    id: `order_${w.orderSeq}`,
    issuerType,
    issuerId,
    orderType,
    docType: doc,
    targetPersonId,
    targets: posts.map((a) => ({ apptId: a.id, officeType: a.officeType, officeId: a.officeId, label: a.label, status: 'requested' })),
    reason,
    issuedAt: { year: date.year, month: date.month },
    messenger: { label: doc === 'inzen' ? '院の使者（北面の武士）' : doc === 'senji' ? '朝廷の使者（官使）' : '蔵人の使い', days },
    arrivalAt: toIndex(date) + months,
    deadline: toIndex(date) + months + 2,
    delayed: false,
    responseStatus: 'en_route',
    executionStatus: 'pending',
    log: [],
    closed: false,
  };
  for (const a of posts) setAppointmentStatus(w, a.id, 'challenged');
  list(w).push(o);
  return o;
}

/** 拒否の成功度（0〜1）と内訳。テスト・画面で使う */
export function refusalChance(w, order, { protect = false } = {}) {
  const pid = order.targetPersonId;
  const factors = [];
  const add = (label, v) => {
    factors.push({ label, value: Math.round(v * 100) });
    return v;
  };
  const lv = influence(w, pid).level;
  let p = add(`政治的地位（影響力 第${lv}段階）`, [0, 0.05, 0.1, 0.22, 0.35, 0.5, 0.62, 0.75][lv] ?? 0.05);
  const sup = politicalSupport(w, pid);
  p += add('幕府内の支持', Math.max(-0.1, Math.min(0.15, (sup.supporters.length - sup.opponents.length) * 0.03)));
  p += add('軍事的優位', ((w.court?.metrics?.military ?? 0) / 100) * 0.2);
  p -= add('命令書の権威', DOC_AUTHORITY[order.docType] ?? 0.1);
  if (w.eventState?.flags?.jokyu_bakufu_win) p += add('承久の乱後の幕府の優位', 0.2);
  if (protect) {
    const ap = appointer(w);
    const backer = ap && ap !== pid ? ap : kamakuraDono(w);
    if (backer && backer !== pid) p += add('鎌倉殿・幕府の保護', (willingness(w, backer, pid) - 40) / 200);
  }
  return { chance: Math.max(0.02, Math.min(0.95, p)), factors };
}

function closeIfDone(w, o, date) {
  const st = o.targets.map((t) => t.status);
  if (st.every((s) => ['executed', 'blocked', 'withdrawn', 'transferred'].includes(s))) {
    o.closed = true;
    o.executionStatus = st.every((s) => s === 'executed' || s === 'transferred') ? 'executed' : st.every((s) => s === 'blocked' || s === 'withdrawn') ? 'blocked' : 'partial';
    o.closedAt = { year: date.year, month: date.month };
  }
}

function dismissPost(w, o, t, date, reason) {
  const pid = o.targetPersonId;
  if (COURT_SIDE.has(t.officeType)) {
    dropTitle(w, pid, t.officeId, date, reason);
  } else if (t.officeType === 'shugo') {
    const off = w.offices[t.officeId];
    if (off?.holderId === pid) setHolder(w, off, null, date, reason);
  } else if (t.officeType === 'jito') {
    const r = (w.landRights ?? []).find((x) => x.id === t.officeId && !x.end);
    if (r) endRight(w, r, date, reason);
  }
  t.status = 'executed';
}

function keepPost(w, t) {
  t.status = 'blocked';
  setAppointmentStatus(w, t.apptId, 'active');
}

/**
 * 義時の回答。response：accept / negotiate / delay / replace / protect / reject
 * opts.replacementId：交替させる親族・家臣
 */
export function respondOrder(w, orderId, response, date, opts = {}) {
  const o = orderById(w, orderId);
  if (!o || o.closed) throw new Error('応じられる命令がありません。');
  if (o.responseStatus === 'en_route') throw new Error('使者はまだ到着していません。');
  const out = [];
  const note = (text) => {
    out.push({ text, ids: [o.issuerId].filter(Boolean) });
    o.log.push({ date: { year: date.year, month: date.month }, text });
  };
  const open = o.targets.filter((t) => ['requested', 'awaiting_bakufu', 'unexecuted'].includes(t.status));
  const chiten = chitenId(w, date);
  if (response === 'accept') {
    o.responseStatus = 'accepted';
    for (const t of open) dismissPost(w, o, t, date, 'court_order');
    adjustCourt(w, { cloistered: 4, courtiers: 2 });
    note(`${open.map((t) => t.label).join('・')}を退くことを受け入れた。朝廷との関係はやや和らいだ。`);
  } else if (response === 'delay') {
    if (o.delayed) throw new Error('猶予はすでに一度願い出ています。');
    o.delayed = true;
    o.deadline += 2;
    o.responseStatus = 'delayed';
    note(`回答の猶予を願い出た（期限は${formatDate(fromIndex(o.deadline))}まで延びた）。`);
  } else if (response === 'negotiate') {
    o.responseStatus = 'negotiated';
    const m = w.court?.metrics ?? {};
    const p = Math.min(0.75, 0.1 + ((m.cloistered ?? 0) + (m.courtiers ?? 0)) / 300 + (m.appointments ?? 0) / 400);
    if (nextRandom(w.random) < p) {
      for (const t of open) {
        t.status = 'withdrawn';
        setAppointmentStatus(w, t.apptId, 'active');
      }
      note(`院近臣・公卿を通じた交渉が実り、命令は取り下げられた（見込み ${Math.round(p * 100)}%）。`);
    } else {
      note(`交渉したが、朝廷は命令を取り下げなかった（見込み ${Math.round(p * 100)}%）。期限までに改めて応じる必要がある。`);
    }
  } else if (response === 'replace') {
    const rep = w.persons[opts.replacementId];
    if (!rep || rep.status !== 'alive' || !rep.adult || isRestrained(rep) || !(kinshipLabel(w, o.targetPersonId, rep.id) || (w.allegiances ?? []).some((a) => !a.end && a.lordId === o.targetPersonId && a.retainerId === rep.id))) {
      throw new Error('交替させる親族・家臣を選んでください。');
    }
    o.responseStatus = 'negotiated';
    for (const t of open) {
      if (COURT_SIDE.has(t.officeType)) {
        dismissPost(w, o, t, date, 'court_order');
        continue;
      }
      dismissPost(w, o, t, date, 'replaced');
      if (t.officeType === 'shugo') setHolder(w, w.offices[t.officeId], rep.id, date, 'appointed', { recommenderId: o.targetPersonId });
      if (t.officeType === 'jito') {
        const r = (w.landRights ?? []).find((x) => x.id === t.officeId);
        if (r) grantJitou(w, r.estateId, 'person', rep.id, date, '朝廷の要求による交替');
      }
      t.status = 'transferred';
    }
    adjustCourt(w, { cloistered: 2 });
    note(`${displayName(rep)}を後任に立てて職を譲った。朝廷の面目は立ち、家の権益は保たれた。`);
  } else if (response === 'reject' || response === 'protect') {
    o.responseStatus = 'rejected';
    const { chance } = refusalChance(w, o, { protect: response === 'protect' });
    let kept = 0;
    for (const t of open) {
      if (COURT_SIDE.has(t.officeType)) {
        // 国司・官位は朝廷側では有効に解任される。拒んでも官職上の資格は失う
        dismissPost(w, o, t, date, 'court_order');
        continue;
      }
      if (nextRandom(w.random) < chance) {
        keepPost(w, t);
        kept += 1;
      } else {
        dismissPost(w, o, t, date, 'bakufu_ratified');
      }
    }
    // 拒否の代償：朝廷・院との対立、院宣の権威の低下
    adjustCourt(w, { cloistered: -8, antiBakufu: 4, autonomy: -2 });
    if (chiten && w.persons[chiten]?.adult) addMemory(w, chiten, o.targetPersonId, 'humiliation', '院宣・宣旨を拒まれた', date, { grudge: 10, wariness: 6 });
    if (response === 'protect') {
      const ap = appointer(w);
      if (ap && ap !== o.targetPersonId) addMemory(w, ap, o.targetPersonId, 'burden', '朝廷との争いで保護を求められた', date, { trust: kept ? 2 : -4 });
    }
    const courtSide = open.filter((t) => COURT_SIDE.has(t.officeType)).map((t) => t.label);
    note(`命令を${response === 'protect' ? '幕府の保護のもとで' : ''}拒んだ（拒否の見込み ${Math.round(chance * 100)}%）。${kept ? `守護・地頭の職${kept}つは幕府が追認せず維持した。` : ''}${open.length - kept - courtSide.length > 0 ? '幕府は朝廷の要求を追認し、一部の職を失った。' : ''}${courtSide.length ? `${courtSide.join('・')}は朝廷側で解任された（官職上の資格を失った）。` : ''}朝廷・院との関係は悪化した。`);
  } else {
    throw new Error('応じ方を選んでください。');
  }
  closeIfDone(w, o, date);
  return out;
}

/**
 * 月次処理：命令の発出（朝廷AI）・使者の到着・回答期限
 */
export function stepOrders(w, date, notify) {
  const pid = w.player.personId;
  const now = toIndex(date);
  for (const o of openOrders(w)) {
    if (o.responseStatus === 'en_route' && now >= o.arrivalAt) {
      o.responseStatus = 'pending';
      for (const t of o.targets) if (!COURT_SIDE.has(t.officeType) && t.status === 'requested') t.status = 'awaiting_bakufu';
      notify(`【使者】${o.messenger.label}が${DOC_LABELS[o.docType]}を携えて到着しました。${displayName(w.persons[o.issuerId])}の名で、${o.targets.map((t) => t.label).join('・')}の${ORDER_TYPES[o.orderType]}を求めています（理由：${o.reason}）。${formatDate(fromIndex(o.deadline))}までに応じ方を決めてください。`, [o.issuerId, o.targetPersonId].filter(Boolean), 'order');
      continue;
    }
    if (o.responseStatus !== 'en_route' && now >= o.deadline && !o.closed) {
      // 回答しなかった：朝廷側の職は解任され、守護・地頭は現地で未執行のまま残る
      o.responseStatus = 'ignored';
      for (const t of o.targets.filter((x) => ['requested', 'awaiting_bakufu'].includes(x.status))) {
        if (COURT_SIDE.has(t.officeType)) dismissPost(w, o, t, date, 'court_order');
        else {
          t.status = 'blocked';
          setAppointmentStatus(w, t.apptId, 'active');
        }
      }
      adjustCourt(w, { cloistered: -6, antiBakufu: 3 });
      notify(`朝廷の命令に回答しないまま期限が過ぎました。朝廷側の官職は解任され、守護・地頭の職は現地で執行されないまま残りました。院の不興を買っています。`, [o.issuerId].filter(Boolean), 'order');
      closeIfDone(w, o, date);
    }
  }
  // 朝廷AI：関係が悪ければ、義時の職の一部に解任を求める
  const me = w.persons[pid];
  if (!me || me.status !== 'alive' || openOrders(w).some((o) => o.targetPersonId === pid)) return;
  const posts = targetablePosts(w, pid);
  if (!posts.length) return;
  const m = w.court?.metrics ?? {};
  const ch = chitenId(w, date);
  const grudge = ch ? getRelation(w, ch, pid).grudge : 0;
  const pressure = (m.antiBakufu ?? 0) - (m.cloistered ?? 0) / 2 + grudge / 2 - (w.eventState?.flags?.jokyu_bakufu_win ? 60 : 0);
  if (pressure < 25 || nextRandom(w.random) > Math.min(0.15, pressure / 400)) return;
  const n = Math.max(1, Math.min(posts.length, 1 + Math.floor(nextRandom(w.random) * Math.min(3, posts.length))));
  const chosen = posts.slice().sort((a, b) => (b.officeType === 'kokushi') - (a.officeType === 'kokushi') || nextRandom(w.random) - 0.5).slice(0, n);
  const reasons = ['院近臣との対立', '過度な勢力の拡大', '荘園領主からの訴え', '政治的な見せしめ', '朝廷への奉仕の怠り'];
  const reason = chosen.some((a) => a.officeType === 'jito' && w.estates[a.jurisdictionId]?.arrears > 0) ? '荘園領主からの訴え（年貢の未納）' : reasons[Math.floor(nextRandom(w.random) * reasons.length)];
  const issuerType = ch && ch !== emperorId(w, date) ? 'retired_emperor' : 'court';
  const o = createOrder(w, { issuerType, targetPersonId: pid, posts: chosen, reason, date });
  if (w.court?.seen && toIndex(date) - toIndex(w.court.seen.at) <= 6) {
    notify(`京から知らせ：朝廷が${displayName(me)}の${chosen.map((a) => a.label).join('・')}の解任を求める${DOC_LABELS[o.docType]}を出し、使者が鎌倉へ向かったようです（到着は${formatDate(fromIndex(o.arrivalAt))}ごろ）。`, [o.issuerId].filter(Boolean), 'order');
  }
}
