// 人物データの解釈（出生・年齢・表示名）。
// 出生データの種類（仕様書 3-2）:
//   exact    年月日（または年月）が史料で確認できる
//   year     生年のみ確認。月はシナリオ設定値（scenarioMonth）で推定と明記
//   multiple 生年に複数説。theories と adoptedTheory を保持
//   unknown  生年不詳。年齢は表示しない（「不詳」）
//   fictional 架空人物。シナリオの出生規則で生成

import { compareMonth, formatDate } from './calendar.js';

export const DEFAULT_SCENARIO_MONTH = 1;

/** 採用する生年情報を正規化して返す */
export function resolveBirth(person) {
  const b = person.birth ?? { kind: 'unknown' };
  switch (b.kind) {
    case 'exact':
      return {
        kind: 'exact',
        year: b.year,
        month: b.month ?? null,
        day: b.day ?? null,
        monthKnown: b.month != null,
        approx: false,
      };
    case 'year':
      return {
        kind: 'year',
        year: b.year,
        month: b.scenarioMonth ?? DEFAULT_SCENARIO_MONTH,
        day: null,
        monthKnown: false,
        approx: !!b.approx,
      };
    case 'multiple': {
      const t = b.theories?.[b.adoptedTheory ?? 0];
      return {
        kind: 'multiple',
        year: t?.year ?? null,
        month: b.scenarioMonth ?? DEFAULT_SCENARIO_MONTH,
        day: null,
        monthKnown: false,
        approx: false,
      };
    }
    case 'fictional':
      return {
        kind: 'fictional',
        year: b.year,
        month: b.month ?? DEFAULT_SCENARIO_MONTH,
        day: null,
        monthKnown: true,
        approx: false,
      };
    default:
      return { kind: 'unknown', year: null, month: null, day: null, monthKnown: false, approx: false };
  }
}

/** 人物が「生まれる（有効化される）」年月。生年不詳なら null */
export function activationMonth(person) {
  const r = resolveBirth(person);
  if (r.year == null) return null;
  return { year: r.year, month: r.month ?? DEFAULT_SCENARIO_MONTH };
}

/**
 * 年齢（数え年）。生年不詳なら null を返し、絶対に推測値を作らない。
 * 戻り値 { value, estimated, label }
 */
export function ageAt(person, date) {
  const r = resolveBirth(person);
  if (r.year == null) return null;
  if (person.status === 'unborn') return null;
  const end = person.status === 'dead' && person.death ? person.death : date;
  const value = end.year - r.year + 1;
  const estimated = r.approx || r.kind === 'multiple';
  return { value, estimated, kind: r.kind };
}

export function formatAge(person, date) {
  const a = ageAt(person, date);
  if (a == null) return '不詳';
  let s = `${a.value}歳`;
  if (a.kind === 'multiple') s += '（異説あり）';
  else if (a.estimated) s += '前後（推定）';
  return s;
}

export function displayName(person) {
  if (!person) return '（不明な人物）';
  if (!person.adult && person.childName) return person.childName;
  return person.name;
}

/** 幼名表示時は「金剛（後の北条泰時）」の形にする */
export function fullDisplayName(person) {
  if (!person) return '（不明な人物）';
  if (!person.adult && person.childName) return `${person.childName}（後の${person.name}）`;
  return person.name;
}

export function birthText(person) {
  const b = person.birth ?? { kind: 'unknown' };
  const r = resolveBirth(person);
  switch (b.kind) {
    case 'exact':
      return formatDate({ year: r.year, month: r.month ?? 1 }, { withMonth: r.month != null, day: r.day });
    case 'year':
      return `${formatDate({ year: r.year, month: r.month }, { withMonth: false })}${r.approx ? '頃' : ''}（月は不詳）`;
    case 'multiple':
      return (
        b.theories
          .map((t, i) => `${t.year}年説${i === (b.adoptedTheory ?? 0) ? '（採用）' : ''}`)
          .join('・')
      );
    case 'fictional':
      return `${r.year}年（架空人物）`;
    default:
      return '不詳';
  }
}

/** 出生通知文。月が確定していなければ年単位の文にする（仕様書 3-2） */
export function birthNotice(person, parentText) {
  const r = resolveBirth(person);
  const who = parentText ? `${parentText}・${fullDisplayName(person)}` : fullDisplayName(person);
  if (r.monthKnown) {
    return `${formatDate({ year: r.year, month: r.month }, { day: r.day })}、${who}が誕生しました。`;
  }
  return `${formatDate({ year: r.year, month: r.month }, { withMonth: false })}、${who}が誕生したとされます（誕生月は不詳）。`;
}

export function isBornBy(person, date) {
  const a = activationMonth(person);
  if (a == null) return null;
  return compareMonth(a, date) <= 0;
}
