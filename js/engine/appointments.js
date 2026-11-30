// 任官・補任・推挙の二重構造（仕様書 v1.1 1章）
// 朝廷が任じる官位・官職と、鎌倉殿・幕府が御家人に与える職・権益を別系統として記録する。
// 1件の任命ごとに、任命主体・推挙者・任地（管轄）・日付・任命文書・状態を残す（office_appointments）。
// 役職の保持は世襲を保証しない。子への継承には再任命・安堵が要る。

import { toIndex } from './calendar.js';
import { chitenId, emperorId } from './court.js';
import { kamakuraDono } from './politics.js';

export const OFFICE_TYPES = {
  court_rank: '位階',
  kokushi: '国司',
  court_office: '官職（京官など）',
  shugo: '守護',
  jito: '地頭職',
  bakufu_office: '幕府の役職',
  shokan: '荘官',
};
export const AUTHORITY_LABELS = {
  court: '朝廷（天皇）',
  retired_emperor: '院（治天の君）',
  shogun: '鎌倉殿',
  bakufu_council: '幕府の合議',
  manor_lord: '荘園領主',
};
export const STATUS_LABELS = { active: '在任', pending: '任命待ち', challenged: '解任要求あり', suspended: '停止中', dismissed: '離任' };
export const DOC_LABELS = { senji: '宣旨', inzen: '院宣', kuden: '口宣', kudashibumi: '下文', bakufu_document: '幕府の文書', other: 'その他' };

function ledger(w) {
  w.appointments ??= [];
  w.documents ??= [];
  w.apptSeq ??= 0;
  return w.appointments;
}

/** 朝廷の任官の主体：院政が行われていれば院、なければ朝廷（天皇） */
export function courtAuthority(w, date = w.calendar) {
  const ch = chitenId(w, date);
  return ch && ch !== emperorId(w, date) ? 'retired_emperor' : 'court';
}
/** 幕府の補任の主体：鎌倉殿が成人なら鎌倉殿、幼少・不在なら幕府の合議 */
export function bakufuAuthority(w) {
  const kd = kamakuraDono(w);
  return kd && w.persons[kd]?.adult ? 'shogun' : 'bakufu_council';
}

function issuerOf(w, authority, date) {
  if (authority === 'retired_emperor') return chitenId(w, date);
  if (authority === 'court') return emperorId(w, date);
  if (authority === 'shogun') return kamakuraDono(w);
  return null;
}

/** 任命の記録。戻り値は台帳の1件 */
export function recordAppointment(w, a) {
  const list = ledger(w);
  const date = a.date ?? w.calendar;
  const authority = a.authority ?? (['court_rank', 'kokushi', 'court_office'].includes(a.officeType) ? courtAuthority(w, date) : bakufuAuthority(w));
  w.apptSeq += 1;
  let documentId = null;
  if (a.docType !== null) {
    const docType = a.docType ?? (['court_rank', 'kokushi', 'court_office'].includes(a.officeType) ? (authority === 'retired_emperor' ? 'inzen' : 'senji') : a.officeType === 'shokan' ? 'other' : 'kudashibumi');
    documentId = `doc_${w.apptSeq}`;
    w.documents.push({ id: documentId, type: docType, issuerType: authority, issuerId: a.issuerId ?? issuerOf(w, authority, date), date: { year: date.year, month: date.month }, text: a.label ?? '' });
  }
  const rec = {
    id: `appt_${w.apptSeq}`,
    personId: a.personId ?? null,
    holderType: a.holderType ?? 'person',
    holderId: a.holderId ?? a.personId ?? null,
    officeType: a.officeType,
    officeId: a.officeId,
    jurisdictionId: a.jurisdictionId ?? null,
    label: a.label ?? null,
    authority,
    recommenderId: a.recommenderId ?? null,
    appointedAt: { year: date.year, month: date.month },
    dismissedAt: null,
    status: a.status ?? 'active',
    documentId,
    certainty: a.certainty ?? (a.historical ? 'A' : 'D'),
    note: a.note ?? '',
  };
  list.push(rec);
  return rec;
}

/** 離任（解任・死去・廃止など）。条件に合う在任中の記録をすべて閉じる */
export function endAppointment(w, match, date, reason = 'dismissed') {
  for (const r of ledger(w)) {
    if (r.dismissedAt || r.status === 'dismissed') continue;
    if (Object.entries(match).some(([k, v]) => r[k] !== v)) continue;
    r.status = 'dismissed';
    r.dismissedAt = { year: date.year, month: date.month, reason };
  }
}

export function setAppointmentStatus(w, apptId, status) {
  const r = ledger(w).find((x) => x.id === apptId);
  if (r) r.status = status;
  return r;
}

export function appointmentsOf(w, personId, { active = false } = {}) {
  return ledger(w).filter((r) => (r.personId === personId || (r.holderType === 'house' && w.houses[r.holderId]?.headId === personId)) && (!active || ['active', 'challenged', 'suspended'].includes(r.status)));
}

export function activeAppointment(w, officeType, officeId, jurisdictionId) {
  return ledger(w).find((r) => r.officeType === officeType && r.officeId === officeId && (jurisdictionId == null || r.jurisdictionId === jurisdictionId) && ['active', 'challenged', 'suspended'].includes(r.status)) ?? null;
}

/** 在任中の職の数（幕府側：守護・地頭・幕府の役職） */
export function bakufuPostCount(w, personId) {
  return appointmentsOf(w, personId, { active: true }).filter((r) => r.personId === personId && ['shugo', 'bakufu_office'].includes(r.officeType)).length;
}

export function documentOf(w, id) {
  return (w.documents ?? []).find((d) => d.id === id) ?? null;
}

export function monthsInOffice(r, date) {
  return Math.max(0, toIndex(date) - toIndex(r.appointedAt));
}


/** 中枢の機関（侍所・公文所／政所・問注所・執権） */
export const CENTRAL_OFFICES = ['office_samurai_betto', 'office_kumonjo_betto', 'office_mandokoro_betto', 'office_monchujo_shitsuji', 'office_shikken'];

/**
 * 兼任の負担と権力集中（仕様書 v1.1 5.3）
 * 幕府の職（守護を含む）を3つ以上兼ねると政務の負担で行動回数が1減る。
 * 中枢の機関を2つ以上握ると、他の御家人・北条一門・将軍家が警戒する
 */
export function workloadOf(w, personId) {
  const posts = bakufuPostCount(w, personId);
  const central = CENTRAL_OFFICES.filter((id) => w.offices?.[id]?.active && w.offices[id].holderId === personId).length;
  return { posts, central, apPenalty: posts >= 3 ? 1 : 0, concentration: central >= 2 };
}

/** 役職の実務掌握度（0〜100）：本人の実務の才と在任の長さ。幼少・病気・遠征中は代理が実務を担う */
export function practicalControl(w, office, date = w.calendar) {
  const p = w.persons[office.holderId];
  if (!p) return 0;
  const r = ledger(w).find((x) => x.officeId === office.id && x.personId === p.id && ['active', 'challenged', 'suspended'].includes(x.status));
  const months = r ? monthsInOffice(r, date) : 0;
  const stat = p.stats?.[office.stat ?? 'administration'] ?? 40;
  let v = stat * 0.6 + Math.min(30, months / 2);
  if (!p.adult) v = Math.min(v, 20);
  return Math.max(0, Math.min(100, Math.round(v)));
}
