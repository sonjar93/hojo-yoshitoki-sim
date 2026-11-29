// 暦の処理。ゲーム内の「月」は和暦の月番号として扱う（1～12）。
// 閏月は月単位進行では独立した月として扱わず、データ側で leap: true として記録のみ行う。

// 改元の開始年月（簡略化：改元月の1日から新元号とみなす）
export const ERAS = [
  { name: '寛治', year: 1087, month: 4 },
  { name: '嘉保', year: 1094, month: 12 },
  { name: '永長', year: 1096, month: 12 },
  { name: '承徳', year: 1097, month: 11 },
  { name: '康和', year: 1099, month: 8 },
  { name: '長治', year: 1104, month: 2 },
  { name: '嘉承', year: 1106, month: 4 },
  { name: '天仁', year: 1108, month: 8 },
  { name: '天永', year: 1110, month: 7 },
  { name: '永久', year: 1113, month: 7 },
  { name: '元永', year: 1118, month: 4 },
  { name: '保安', year: 1120, month: 4 },
  { name: '天治', year: 1124, month: 4 },
  { name: '大治', year: 1126, month: 1 },
  { name: '天承', year: 1131, month: 1 },
  { name: '長承', year: 1132, month: 8 },
  { name: '保延', year: 1135, month: 4 },
  { name: '永治', year: 1141, month: 7 },
  { name: '康治', year: 1142, month: 4 },
  { name: '天養', year: 1144, month: 2 },
  { name: '久安', year: 1145, month: 7 },
  { name: '仁平', year: 1151, month: 1 },
  { name: '久寿', year: 1154, month: 10 },
  { name: '保元', year: 1156, month: 4 },
  { name: '平治', year: 1159, month: 4 },
  { name: '永暦', year: 1160, month: 1 },
  { name: '応保', year: 1161, month: 9 },
  { name: '長寛', year: 1163, month: 3 },
  { name: '永万', year: 1165, month: 6 },
  { name: '仁安', year: 1166, month: 8 },
  { name: '嘉応', year: 1169, month: 4 },
  { name: '承安', year: 1171, month: 4 },
  { name: '安元', year: 1175, month: 7 },
  { name: '治承', year: 1177, month: 8 },
  { name: '養和', year: 1181, month: 7 },
  { name: '寿永', year: 1182, month: 5 },
  { name: '元暦', year: 1184, month: 4 },
  { name: '文治', year: 1185, month: 8 },
  { name: '建久', year: 1190, month: 4 },
  { name: '正治', year: 1199, month: 4 },
  { name: '建仁', year: 1201, month: 2 },
  { name: '元久', year: 1204, month: 2 },
  { name: '建永', year: 1206, month: 4 },
  { name: '承元', year: 1207, month: 10 },
  { name: '建暦', year: 1211, month: 3 },
  { name: '建保', year: 1213, month: 12 },
  { name: '承久', year: 1219, month: 4 },
  { name: '貞応', year: 1222, month: 4 },
  { name: '元仁', year: 1224, month: 11 },
  { name: '嘉禄', year: 1225, month: 4 },
  { name: '安貞', year: 1227, month: 12 },
  { name: '寛喜', year: 1229, month: 3 },
  { name: '貞永', year: 1232, month: 4 },
  { name: '天福', year: 1233, month: 4 },
  { name: '文暦', year: 1234, month: 11 },
  { name: '嘉禎', year: 1235, month: 9 },
  { name: '暦仁', year: 1238, month: 11 },
  { name: '延応', year: 1239, month: 2 },
  { name: '仁治', year: 1240, month: 7 },
  { name: '寛元', year: 1243, month: 2 },
];

export function monthKey(d) {
  return `${d.year}-${String(d.month).padStart(2, '0')}`;
}

export function parseMonthKey(key) {
  const m = /^(\d{3,4})-(\d{2})$/.exec(key ?? '');
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) };
}

export function toIndex(d) {
  return d.year * 12 + (d.month - 1);
}

export function fromIndex(i) {
  return { year: Math.floor(i / 12), month: (i % 12) + 1 };
}

export function addMonths(d, n) {
  return fromIndex(toIndex(d) + n);
}

/** a < b なら負、同月なら0、a > b なら正 */
export function compareMonth(a, b) {
  return toIndex(a) - toIndex(b);
}

export function isValidMonth(d) {
  return (
    d != null &&
    Number.isInteger(d.year) &&
    Number.isInteger(d.month) &&
    d.month >= 1 &&
    d.month <= 12
  );
}

export function eraOf(d) {
  let found = null;
  for (const era of ERAS) {
    if (compareMonth(era, d) <= 0) found = era;
    else break;
  }
  if (!found) return null;
  return { name: found.name, year: d.year - found.year + 1 };
}

function eraYearText(era) {
  return era.year === 1 ? '元年' : `${era.year}年`;
}

/**
 * 例: 治承4年（1180年）4月
 * opts.withMonth=false で年のみ（月が不確定な場合の表示）
 */
export function formatDate(d, opts = {}) {
  const { withMonth = true, day = null, leap = false } = opts;
  // 年のみ表示のときは、その年の主な元号ではなく指定月時点の元号を使う
  const era = eraOf(d);
  const head = era ? `${era.name}${eraYearText(era)}（${d.year}年）` : `${d.year}年`;
  if (!withMonth) return head;
  const monthText = `${leap ? '閏' : ''}${d.month}月`;
  return `${head}${monthText}${day ? `${day}日` : ''}`;
}

/** 改元が起きた月なら新元号を返す */
export function eraChangeAt(d) {
  return ERAS.find((e) => e.year === d.year && e.month === d.month) ?? null;
}
