// 天下掌握の評価（仕様書 14章）
// クリアは「執権になった」「承久の乱に勝った」だけでは判定しない。
// 朝廷従属度・幕府安定度・御家人統制度・鎌倉基盤・北条家安定度（各0〜100）と、義時が寿命を全うしたかで判定する。
// 判定の閾値はシナリオの rules.clear で調整できる（テストプレイで調整する前提の仮置き）。

import { toIndex } from './calendar.js';
import { displayName } from './persons.js';
import { getRelation, stanceOf, willingness } from './relations.js';
import { appointer, kamakuraDono, officesHeld, politicalSupport, isRestrained } from './politics.js';
import { subordination } from './court.js';
import { rightsOf } from './economy.js';
import { activeFactions } from './factions.js';

export const EVAL_ITEMS = [
  { key: 'court', label: '朝廷従属度', desc: '朝廷が軍事・人事・政治で幕府の優位を受け入れている' },
  { key: 'stability', label: '幕府安定度', desc: '御家人の大規模な反乱が抑えられ、政務が続いている' },
  { key: 'control', label: '御家人統制度', desc: '有力御家人が幕府の秩序に従い、命令・裁定が機能する' },
  { key: 'base', label: '鎌倉基盤', desc: '財政・軍事・行政・拠点が持続できる' },
  { key: 'hojo', label: '北条家安定度', desc: '家中の分裂や後継争いが政権を崩さない' },
];

export const DEFAULT_CLEAR = { court: 70, stability: 65, control: 70, base: 65, hojo: 70 };

const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

/** 幕府の政務を実際に率いている人物（義時が執権級なら義時） */
function ruler(w) {
  const pid = w.player.personId;
  const p = w.persons[pid];
  if (p?.status === 'alive' && officesHeld(w, pid).some((o) => o.id === 'office_shikken')) return pid;
  return appointer(w);
}

/** 御家人：源氏方の成人男子（北条家・鎌倉殿の一族・滅んだ家・架空人物を除く） */
export function majorGokenin(w) {
  return Object.values(w.persons).filter((p) => {
    if (p.status !== 'alive' || !p.adult || p.fictional || p.sex === 'female' || isRestrained(p)) return false;
    if (p.houseId === 'house_hojo_main' || p.houseId === 'house_minamoto_kawachi') return false;
    if (w.houses[p.houseId]?.fallen) return false;
    return stanceOf(w, p.id) === 'genji';
  });
}

function stability(w, date) {
  const notes = [];
  let v = 30;
  const kd = kamakuraDono(w);
  if (kd) v += 15;
  else notes.push('鎌倉殿が不在');
  const sh = w.offices?.office_shikken;
  if (sh?.active && sh.holderId) v += 10;
  const ap = appointer(w);
  if (ap) v += 10;
  else notes.push('政務を裁く者がいない');
  const now = toIndex(date);
  const purges = (w.purges ?? []).filter((x) => x.discovered && now - toIndex(x.date) < 36).length;
  if (purges) {
    v -= purges * 5;
    notes.push(`直近3年の粛清 ${purges}件`);
  }
  // 源氏方と敵対し、なお兵を持つ坂東の家（反乱の火種）
  const rebels = Object.values(w.houses).filter((h) => !h.fallen && h.stance === 'heike' && w.persons[h.headId]?.status === 'alive').length;
  v -= rebels * 4;
  const f = w.eventState?.flags ?? {};
  if (f.jokyu_bakufu_win) v += 15;
  if (f.jokyu_court_win) (v -= 35), notes.push('承久の乱で院方が勝った');
  if (f.wada_battle_bitter) (v -= 8), notes.push('和田合戦で鎌倉が戦場になった');
  if (f.maki_prevails) (v -= 8), notes.push('牧氏の企てが続いている');
  if (f.council13) v += 5;
  if (f.masako_guardian) (v += 4), notes.push('政子が幼い鎌倉殿を後見している');
  // 対立する派閥が多いほど不安定
  const facs = activeFactions(w).filter((x) => x.stance === 'genji');
  if (facs.length > 2) v -= (facs.length - 2) * 4;
  return { value: clamp(v), notes };
}

function control(w) {
  const notes = [];
  const r = ruler(w);
  const list = majorGokenin(w);
  if (!r || !list.length) return { value: r ? 50 : 20, notes: r ? [] : ['政務を率いる者がいない'] };
  const avgWill = list.reduce((s, p) => s + willingness(w, p.id, r), 0) / list.length;
  const sup = politicalSupport(w, r);
  const oppRatio = sup.opponents.filter((id) => list.some((p) => p.id === id)).length / list.length;
  const fearOnly = sup.fearful.length / Math.max(1, list.length);
  let v = avgWill * 0.75 + (1 - oppRatio) * 20 - fearOnly * 10;
  if (oppRatio > 0.3) notes.push('反発する有力御家人が多い');
  if (fearOnly > 0.3) notes.push('恐れだけで従う者が多い（反乱の危険）');
  // 幕府の要職を北条家が押さえていれば、命令・裁定が通りやすい
  const keyOffices = ['office_shikken', 'office_samurai_betto', 'office_mandokoro_betto'].filter((id) => {
    const o = w.offices?.[id];
    return o?.active && o.holderId && w.persons[o.holderId]?.houseId === 'house_hojo_main';
  }).length;
  v += keyOffices * 4;
  if (keyOffices) notes.push(`北条家が要職を${keyOffices}つ押さえている`);
  notes.push(`${displayName(w.persons[r])}のもとの御家人 ${list.length}人`);
  return { value: clamp(v), notes };
}

function base(w) {
  const notes = [];
  const t = w.bakufu?.treasury ?? 0;
  const finance = Math.min(20, t / 40);
  const bakufuLand = Object.values(w.estates ?? {}).filter((e) => rightsOf(w, e.id).some((x) => x.holderType === 'bakufu' || x.kind === 'jitou')).length;
  const land = Math.min(20, bakufuLand * 1.5);
  const offices = Object.values(w.offices ?? {}).filter((o) => o.active && o.holderId);
  const admin = Math.min(15, offices.length * 1.5);
  const mil = (w.court?.metrics?.military ?? 0) * 0.25;
  let v = finance + land + admin + mil;
  if (w.offices?.office_rokuhara?.active) (v += 10), notes.push('六波羅探題で西国を押さえている');
  const ks = w.offices?.office_kyoto_shugo;
  if (ks?.active && w.persons[ks.holderId]?.houseId === 'house_hojo_main') (v += 5), notes.push('京都守護を北条家が務めている');
  if (w.player.residence) v += 3;
  // 北条家とその一族が持つ地頭職（鎌倉を支える所領）
  const hojoJitou = (w.landRights ?? []).filter((r) => !r.end && r.kind === 'jitou' && ((r.holderType === 'house' && r.holderId === 'house_hojo_main') || (r.holderType === 'person' && w.persons[r.holderId]?.houseId === 'house_hojo_main'))).length;
  v += Math.min(10, hojoJitou * 2);
  if (t < 50) notes.push('幕府の蔵が乏しい');
  return { value: clamp(v), notes };
}

function hojo(w) {
  const notes = [];
  const h = w.houses.house_hojo_main;
  const head = w.persons[h?.headId];
  if (!head || head.status !== 'alive') return { value: 10, notes: ['北条家の当主が不在'] };
  let v = 15;
  if (head.adult && !isRestrained(head)) v += 10;
  const members = Object.values(w.persons).filter((p) => p.status === 'alive' && p.houseId === h.id && p.adult && p.id !== head.id && !p.fictional);
  const heirs = members.filter((p) => p.sex !== 'female');
  if (heirs.length) v += 15;
  else notes.push('成人した男子の後継候補がいない');
  if (h.heirId && w.persons[h.heirId]?.status === 'alive') (v += 15), notes.push(`後継者に${displayName(w.persons[h.heirId])}を指名済み`);
  if (members.length) {
    const avg = members.reduce((s, p) => {
      const r = getRelation(w, p.id, head.id);
      return s + (r.trust + r.affection) / 2;
    }, 0) / members.length;
    v += avg * 0.4;
    const rivals = members.filter((p) => getRelation(w, p.id, head.id).grudge >= 40);
    if (rivals.length) (v -= rivals.length * 10), notes.push(`当主に恨みを持つ一族 ${rivals.length}人`);
  }
  v += (h.prestige ?? 30) * 0.1;
  if (w.eventState?.flags?.maki_prevails) v -= 10;
  return { value: clamp(v), notes };
}

/** 現時点の評価。lifespan は義時の死後のみ確定 */
export function evaluate(w, date = w.calendar) {
  const thresholds = { ...DEFAULT_CLEAR, ...(w.rules?.clear ?? {}) };
  const items = {
    court: { value: subordination(w), notes: [] },
    stability: stability(w, date),
    control: control(w),
    base: base(w),
    hojo: hojo(w),
  };
  const p = w.persons[w.player.personId];
  const natural = p?.status === 'dead' && p.death?.kind === 'natural';
  const lifespan = p?.status === 'alive' ? null : natural;
  const unmet = EVAL_ITEMS.filter((x) => items[x.key].value < thresholds[x.key]).map((x) => x.key);
  const cleared = lifespan === true && unmet.length === 0;
  return { items, thresholds, lifespan, unmet, cleared };
}

export function evaluationSummary(ev) {
  if (ev.cleared) return '天下掌握：朝廷を従え、鎌倉の基盤を固め、義時は天寿を全うしました。';
  if (ev.lifespan === true) return `生涯を終えたが天下掌握は未達（届かなかった項目：${ev.unmet.map((k) => EVAL_ITEMS.find((x) => x.key === k).label).join('・')}）`;
  if (ev.lifespan === false) return '義時は志半ばで倒れました。';
  return ev.unmet.length ? `未達の項目：${ev.unmet.map((k) => EVAL_ITEMS.find((x) => x.key === k).label).join('・')}` : 'すべての項目が基準に届いています。あとは義時が天寿を全うすること。';
}
