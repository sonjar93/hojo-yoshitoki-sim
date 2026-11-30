// ワールドの整合性検査（ロード時・マイグレーション後に実行）

import { isValidMonth, monthKey } from './calendar.js';

const PERSON_STATUS = new Set(['unborn', 'alive', 'dead']);

export function validateWorld(w) {
  const errors = [];
  const warnings = [];
  const req = (cond, msg) => {
    if (!cond) errors.push(msg);
  };

  req(w && typeof w === 'object', 'ワールドデータがありません');
  if (!w || typeof w !== 'object') return { ok: false, errors, warnings };

  req(w.meta && w.meta.schemaVersion != null, 'meta.schemaVersion がありません');
  req(w.meta && w.meta.gameVersion, 'meta.gameVersion がありません');
  req(w.meta && w.meta.scenarioVersion, 'meta.scenarioVersion がありません');
  req(isValidMonth(w.calendar), '年月（calendar）が不正です');
  req(w.random && Number.isInteger(w.random.state), '乱数状態がありません');
  req(w.persons && typeof w.persons === 'object', '人物データがありません');
  req(w.houses && typeof w.houses === 'object', '家データがありません');
  req(Array.isArray(w.log), 'ログがありません');
  if (errors.length) return { ok: false, errors, warnings };

  if (w.lastCommittedMonth !== monthKey(w.calendar)) {
    errors.push(`月次処理の確定月（${w.lastCommittedMonth}）と現在月（${monthKey(w.calendar)}）が一致しません`);
  }
  if (w.processing) errors.push('月次処理の途中状態が保存されています');

  for (const [id, p] of Object.entries(w.persons)) {
    if (p.id !== id) errors.push(`人物IDの不一致: ${id}`);
    if (!PERSON_STATUS.has(p.status)) errors.push(`人物 ${id} の状態が不正: ${p.status}`);
    for (const ref of ['fatherId', 'motherId']) {
      if (p[ref] && !w.persons[p[ref]]) errors.push(`人物 ${id} の ${ref} が存在しない人物を参照: ${p[ref]}`);
    }
    if (p.houseId && !w.houses[p.houseId]) errors.push(`人物 ${id} の家が存在しない: ${p.houseId}`);
    if (p.status === 'dead' && !p.death) errors.push(`人物 ${id} は死亡状態だが死亡情報がない`);
    if (!p.stats) errors.push(`人物 ${id} の能力値がない`);
  }
  for (const [id, h] of Object.entries(w.houses)) {
    if (h.id !== id) errors.push(`家IDの不一致: ${id}`);
    if (h.headId && !w.persons[h.headId]) errors.push(`家 ${id} の当主が存在しない: ${h.headId}`);
    if (h.branchOf && !w.houses[h.branchOf]) errors.push(`家 ${id} の本家が存在しない: ${h.branchOf}`);
  }
  for (const m of w.marriages ?? []) {
    if (!w.persons[m.husbandId] || !w.persons[m.wifeId]) errors.push(`婚姻 ${m.id} が存在しない人物を参照`);
  }
  for (const a of w.allegiances ?? []) {
    if (!w.persons[a.vassalId]) errors.push(`主従 ${a.id} の家臣が存在しない`);
    if (a.kind === 'personal' && !w.persons[a.lordId]) errors.push(`主従 ${a.id} の主君が存在しない`);
    if (a.kind === 'house' && !w.houses[a.houseId]) errors.push(`主従 ${a.id} の家が存在しない`);
  }
  for (const key of Object.keys(w.relationships ?? {})) {
    const [a, b] = key.split('>');
    if (!w.persons[a] || !w.persons[b]) errors.push(`関係 ${key} が存在しない人物を参照`);
  }
  for (const f of w.factions ?? []) {
    if (!w.persons[f.leaderId]) errors.push(`派閥 ${f.id} の中心人物が存在しない`);
    for (const m of f.memberIds ?? []) if (!w.persons[m]) errors.push(`派閥 ${f.id} の構成員が存在しない: ${m}`);
  }
  for (const a of w.alliances ?? []) {
    if (!w.persons[a.aId] || !w.persons[a.bId]) errors.push(`同盟 ${a.id} が存在しない人物を参照`);
  }
  for (const r of w.landRights ?? []) {
    if (!w.estates?.[r.estateId]) errors.push(`権利 ${r.id} の所領が存在しない`);
    if (r.holderType === 'house' && !w.houses[r.holderId]) errors.push(`権利 ${r.id} の家が存在しない`);
    if (r.holderType === 'person' && !w.persons[r.holderId]) errors.push(`権利 ${r.id} の人物が存在しない`);
  }
  for (const u of w.units ?? []) {
    if (!w.regions?.[u.location]) errors.push(`部隊 ${u.id} の所在が地図にない: ${u.location}`);
    if (u.commanderId && !w.persons[u.commanderId]) errors.push(`部隊 ${u.id} の大将が存在しない`);
  }
  for (const r of w.info ?? []) {
    if (!w.persons[r.subjectId]) errors.push(`情報 ${r.id} の対象が存在しない`);
  }
  for (const r of w.player?.reservedActions ?? []) {
    if (typeof r !== 'object' || !r.actionId) errors.push('予定行動の形式が不正です');
  }
  // 朝廷・史実イベント（Phase 8）
  if (w.meta?.schemaVersion >= 8) {
    if (!w.court?.metrics) errors.push('朝廷の状態がありません');
    for (const [k, v] of Object.entries(w.court?.metrics ?? {})) if (!(v >= 0 && v <= 100)) errors.push(`朝廷の項目 ${k} が範囲外: ${v}`);
    if (w.kamakuraLordId && !w.persons[w.kamakuraLordId]) errors.push('鎌倉殿が存在しない人物を参照');
    for (const [id, st] of Object.entries(w.eventState?.events ?? {})) {
      if (!['announced', 'resolved'].includes(st.status)) errors.push(`イベント ${id} の状態が不正: ${st.status}`);
    }
  }
  const pl = w.player && w.persons[w.player.personId];
  if (!pl) errors.push('操作人物が存在しません');

  return { ok: errors.length === 0, errors, warnings };
}
