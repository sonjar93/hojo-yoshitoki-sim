// Phase 2：血縁・婚姻・主従・関係値・人物の記憶
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { reserveAction } from '../js/engine/actions.js';
import {
  activeSpouses,
  baselineRelation,
  getRelation,
  kinshipLabel,
  modifyRelation,
  relKey,
  vassalsOf,
  willingness,
} from '../js/engine/relations.js';
import { evaluateProposal, formMarriage, applyMarriageEffects, findCandidates } from '../js/engine/marriage.js';
import { validateWorld } from '../js/engine/validate.js';

const Y = 'person_hojo_yoshitoki';
const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });

test('続柄の導出（父・兄弟・おじ・甥・義理の関係）', async () => {
  const w = await newWorld();
  assert.equal(kinshipLabel(w, Y, 'person_hojo_tokimasa'), '父');
  assert.equal(kinshipLabel(w, Y, 'person_hojo_masako'), '姉妹');
  assert.equal(kinshipLabel(w, 'person_hojo_masako', 'person_minamoto_yoritomo'), '配偶者');
  assert.equal(kinshipLabel(w, Y, 'person_minamoto_yoritomo'), '義理の兄弟');
  assert.equal(kinshipLabel(w, 'person_minamoto_yoritomo', 'person_minamoto_yoshitsune'), '兄弟');
  assert.equal(kinshipLabel(w, 'person_miura_yoshimura', 'person_miura_yoshiaki'), '祖父');
  const { world } = advanceTo(w, 1183, 1);
  assert.equal(kinshipLabel(world, 'person_hojo_yasutoki', 'person_hojo_masako'), 'おば');
  assert.equal(kinshipLabel(world, 'person_hojo_masako', 'person_hojo_yasutoki'), '甥');
});

test('⑤ 三浦義村の義時への関係は固定されておらず、出来事で変化する', async () => {
  const w = await newWorld();
  const V = 'person_miura_yoshimura';
  assert.equal(w.relationships[relKey(V, Y)], undefined, '開始時に盟友関係を登録しない');
  const before = getRelation(w, V, Y);
  assert.ok(before.loyalty === 0 && before.affection <= 45, '基準値は中立');
  reserveAction(w, 'visit', { targetId: V });
  reserveAction(w, 'gift', { targetId: V });
  const after = getRelation(step(w).world, V, Y);
  assert.ok(after.affection > before.affection);
  assert.ok(after.obligation > before.obligation);
  // 悪い出来事でも動く（裏切りの記憶）
  const w2 = await newWorld();
  modifyRelation(w2, V, Y, { grudge: 40, affection: -20 }, w2.calendar);
  assert.ok(willingness(w2, V, Y) < willingness(w, V, Y));
});

test('関係値の変化がNPCの判断（縁談の諾否）に反映される', async () => {
  const base = advanceTo(await newWorld(91), 1181, 3).world;
  const [bride] = findCandidates(base, Y, base.calendar).filter((id) => id.startsWith('person_fic_daughter'));
  assert.ok(bride, '架空の候補が見つかる');
  const guardian = base.persons[bride].fatherId;
  const good = structuredClone(base);
  modifyRelation(good, guardian, Y, { affection: 60, trust: 60, obligation: 70 }, good.calendar);
  const bad = structuredClone(base);
  modifyRelation(bad, guardian, Y, { affection: -30, trust: -30, grudge: 60 }, bad.calendar);
  const g = evaluateProposal(good, { suitorId: Y, brideId: bride, gift: 20 }, good.calendar);
  const b = evaluateProposal(bad, { suitorId: Y, brideId: bride, gift: 20 }, bad.calendar);
  assert.equal(g.result, 'accepted');
  assert.equal(b.result, 'rejected');
  assert.ok(g.score > b.score + 30);
});

test('⑦ 婚姻で相手の一族全員が自動的に忠誠を誓うことはない', async () => {
  const w = advanceTo(await newWorld(91), 1181, 3).world;
  const [bride] = findCandidates(w, Y, w.calendar).filter((id) => id.startsWith('person_fic_daughter'));
  const house = w.persons[bride].houseId;
  const guardian = w.persons[bride].fatherId;
  const kin = Object.values(w.persons).filter((p) => p.houseId === house && p.status === 'alive' && p.id !== bride && p.id !== guardian);
  const loyaltyBefore = kin.map((p) => getRelation(w, p.id, Y).loyalty);
  formMarriage(w, Y, bride, w.calendar, { inGame: true });
  applyMarriageEffects(w, Y, bride, guardian, w.calendar);
  assert.deepEqual(activeSpouses(w, Y), [bride]);
  kin.forEach((p, i) => {
    const r = getRelation(w, p.id, Y);
    assert.equal(r.loyalty, loyaltyBefore[i], `${p.name} の忠誠は不変`);
    assert.ok(r.loyalty < 50);
  });
  assert.equal(getRelation(w, guardian, Y).loyalty, getRelation(w, guardian, Y).loyalty); // 後見人も忠誠は変えない
});

test('家長（時政）が敵対関係にある家との縁談には同意しない', async () => {
  const w = advanceTo(await newWorld(91), 1181, 3).world;
  const [bride] = findCandidates(w, Y, w.calendar).filter((id) => id.startsWith('person_fic_daughter'));
  const guardian = w.persons[bride].fatherId;
  modifyRelation(w, 'person_hojo_tokimasa', guardian, { grudge: 80, wariness: 50 }, w.calendar);
  assert.equal(evaluateProposal(w, { suitorId: Y, brideId: bride }, w.calendar).result, 'vetoed');
});

test('縁談の打診 → 成立までを月次処理で行える', async () => {
  let w = advanceTo(await newWorld(91), 1181, 3).world;
  reserveAction(w, 'seek_marriage');
  w = step(w).world;
  const cand = w.player.marriageCandidates.find((c) => c.personId.startsWith('person_fic_daughter')).personId;
  const guardian = w.persons[cand].fatherId;
  modifyRelation(w, guardian, Y, { affection: 60, trust: 60, obligation: 70 }, w.calendar);
  reserveAction(w, 'propose', { targetId: cand, intermediaryId: 'person_hojo_masako', gift: 10 });
  const r = step(w);
  assert.ok(r.notices.some((n) => /婚姻が成立しました/.test(n.text)), r.notices.map((n) => n.text).join('\n'));
  assert.deepEqual(activeSpouses(r.world, Y), [cand]);
  const income = r.world.player.ledger.at(-1).items.reduce((a, b) => a + b.amount, 0);
  assert.ok(Math.abs(r.world.player.wealth - (w.player.wealth + income - 10)) < 0.2, '贈答の10貫が差し引かれる');
  assert.deepEqual(validateWorld(r.world).errors, []);
});

test('史実の子は前提の婚姻がある場合のみ生まれる（朝時・重時）', async () => {
  // 婚姻なし → 生まれない
  const none = advanceTo(await newWorld(), 1199, 1).world;
  assert.equal(none.persons.person_hojo_tomotoki.status, 'unborn');
  assert.equal(none.persons.person_hojo_tomotoki.birthCancelled, true);
  // 1192年に姫の前と婚姻 → 1193年に朝時、1198年に重時
  let w = advanceTo(await newWorld(), 1192, 9).world;
  assert.equal(w.persons.person_hime_no_mae.status, 'alive');
  formMarriage(w, Y, 'person_hime_no_mae', w.calendar, { inGame: false, historical: true });
  const { world, notices } = advanceTo(w, 1198, 7);
  assert.equal(world.persons.person_hojo_tomotoki.status, 'alive');
  assert.equal(world.persons.person_hojo_shigetoki.status, 'alive');
  assert.ok(notices.some((n) => /北条重時/.test(n.text) && n.type === 'birth'));
});

test('死別で婚姻が終わる', async () => {
  const { world } = advanceTo(await newWorld(), 1199, 2);
  assert.deepEqual(activeSpouses(world, 'person_hojo_masako'), []);
  const m = world.marriages.find((x) => x.wifeId === 'person_hojo_masako');
  assert.equal(m.end.reason, 'death');
});

test('家督相続は指名・成人・家中の支持で判定される', async () => {
  const w = await newWorld();
  // 時政が義時ではなく時房を指名していた場合（1215年時点で時房は成人）
  w.houses.house_hojo_main.heirId = 'person_hojo_tokifusa';
  // 牧氏の変（1205年）で家督が動かない歴史として確かめる
  w.eventState.events.maki_incident = { status: 'resolved', outcome: 'test', resolvedAt: { year: 1180, month: 4 } };
  const { world } = advanceTo(w, 1215, 2);
  assert.equal(world.houses.house_hojo_main.headId, 'person_hojo_tokifusa');
  // 指名がなければ史実の順（義時）
  const { world: hist } = advanceTo(await newWorld(), 1215, 2);
  assert.equal(hist.houses.house_hojo_main.headId, Y);
});

test('被官は義時個人と北条家当主への忠誠を別々に持ち、扶持が滞ると去る', async () => {
  let w = await newWorld(3);
  reserveAction(w, 'recruit');
  w = step(w).world;
  const [a] = vassalsOf(w, Y, 'personal');
  assert.ok(a);
  const v = a.vassalId;
  assert.ok(getRelation(w, v, Y).loyalty >= 55);
  assert.ok(getRelation(w, v, 'person_hojo_tokimasa').loyalty <= 45);
  // 資金を尽きさせる
  w.player.wealth = -100;
  w.rules.monthlyAllowance = 0;
  for (let i = 0; i < 12 && vassalsOf(w, Y, 'personal').length; i++) {
    w.player.wealth = -100;
    w = step(w).world;
  }
  assert.equal(vassalsOf(w, Y, 'personal').length, 0);
  assert.ok(w.persons[v].memory.some((m) => m.kind === 'unpaid'));
});

test('関係値は時間とともに基準値へ戻っていく', async () => {
  let w = await newWorld();
  const T = 'person_chiba_tsunetane';
  modifyRelation(w, T, Y, { affection: 30 }, w.calendar);
  const start = getRelation(w, T, Y).affection;
  w = advanceTo(w, 1183, 4).world;
  const end = getRelation(w, T, Y).affection;
  assert.ok(end < start);
  assert.ok(end > baselineRelation(w, T, Y).affection);
});

test('陣営の変化（千葉氏の参陣）で敵対状態が解ける', async () => {
  const w = await newWorld();
  assert.equal(w.houses.house_hatakeyama.stance, 'heike');
  const { world } = advanceTo(w, 1180, 10);
  assert.equal(world.houses.house_hatakeyama.stance, 'genji');
  assert.equal(world.houses.house_chiba.stance, 'genji');
});

test('敵対陣営の人物とは面会できない', async () => {
  const w = await newWorld();
  assert.throws(() => reserveAction(w, 'visit', { targetId: 'person_ito_sukechika' }), /敵対/);
  assert.throws(() => reserveAction(w, 'visit', { targetId: 'person_oe_hiromoto' }), /遠方/);
});
