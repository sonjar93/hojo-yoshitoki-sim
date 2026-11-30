// Phase 5：所領・経済・屋敷・任官
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { reserveAction, retainerCap } from '../js/engine/actions.js';
import {
  estateIncome,
  rightsOf,
  effectiveRight,
  holdingsOf,
  setEffective,
  grantJitou,
  bakufuPool,
  contestableEstates,
  confiscateHolder,
  runEconomy,
} from '../js/engine/economy.js';
import { appointer, executeCommand, judgeCommand } from '../js/engine/politics.js';
import { setRelation, addMemory } from '../js/engine/relations.js';
import { validateWorld } from '../js/engine/validate.js';

const Y = 'person_hojo_yoshitoki';
/** Phase 4・5 の判定を検証するため、情報の制限（Phase 6）を外す */
const reveal = (w) => { w.devReveal = true; return w; };
const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
const sink = () => {};
const OCT = { year: 1181, month: 10 }; // 年貢の月

test('土地は国→郡・地域→荘園・郷の階層で、家単位の一括所有にしない', async () => {
  const w = await newWorld();
  for (const e of Object.values(w.estates)) {
    assert.ok(e.province, `${e.id} に国がある`);
    if (e.regionId) assert.ok(w.regions[e.regionId], `${e.id} の地域が存在する`);
  }
  // 確度は A～D（確認済み・推定・仮配置）で付いている
  for (const r of w.landRights) assert.ok(['A', 'B', 'C', 'D'].includes(r.certainty));
  // 大庭御厨：本所（伊勢神宮）と現地の支配者（大庭氏）は別
  const oba = rightsOf(w, 'estate_sagami_oba');
  assert.ok(oba.some((r) => r.kind === 'honjo' && r.holderType === 'external'));
  assert.equal(effectiveRight(w, 'estate_sagami_oba').holderId, 'house_oba');
});

test('本所の取り分は現地の武士には入らない', async () => {
  const w = reveal(advanceTo(await newWorld(), 1180, 9).world); // 大庭景親はまだ存命
  const res = estateIncome(w, w.estates.estate_sagami_oba, OCT);
  const honjo = res.find((x) => x.right.kind === 'honjo');
  const local = res.filter((x) => x.right.holderId === 'house_oba').reduce((s, x) => s + x.amount, 0);
  assert.ok(honjo.amount > 0);
  assert.ok(local < w.estates.estate_sagami_oba.annualYield / 12 * 2, '現地の取り分は全体より少ない');
});

test('権利と実効支配の分離：権利者が現地を押さえていないと、収入の半分は押さえている者に渡る（押領）', async () => {
  const w = await newWorld();
  const e = w.estates.estate_sagami_wada;
  // 義時に地頭職を与え、現地は和田氏が押さえたままにする
  w.landRights.push({ id: 'right_test', estateId: e.id, kind: 'jitou', holderType: 'person', holderId: Y, certainty: 'B', note: '', since: w.calendar, end: null });
  const res = estateIncome(w, e, OCT);
  const mine = res.find((x) => x.right.holderId === Y).amount;
  const seized = res.find((x) => x.seized);
  assert.ok(seized && seized.right.holderId === 'house_wada');
  assert.ok(e.dispute, '紛争として記録される');
  // 現地を押さえれば満額
  setEffective(w, e.id, 'person', Y, w.calendar);
  const res2 = estateIncome(w, e, OCT);
  assert.ok(res2.find((x) => x.right.holderId === Y && x.right.kind === 'jitou').amount > mine * 1.5);
  assert.ok(contestableEstates(w).length === 0);
});

test('凶作の年は年貢が半減する', async () => {
  const w = await newWorld();
  const e = w.estates.estate_sagami_miura;
  const normal = estateIncome(w, e, OCT).reduce((s, x) => s + x.amount, 0);
  w.famine['相模国'] = 1181;
  const bad = estateIncome(w, e, OCT).reduce((s, x) => s + x.amount, 0);
  assert.ok(Math.abs(bad - normal / 2) < 0.01);
});

test('家計・個人資産・幕府財政は別々に動く', async () => {
  const w = await newWorld();
  const before = { house: w.houses.house_miura_main.treasury, me: w.player.wealth, bakufu: w.bakufu.treasury };
  runEconomy(w, OCT, sink, { apId: appointer(w) });
  assert.ok(w.houses.house_miura_main.treasury > before.house, '三浦氏の収入は三浦氏の蔵へ');
  assert.ok(w.player.wealth > before.me, '義時には時政からの手当');
  // 義時の手当は北条家の蔵から出る。蔵が空なら手当はない
  const w2 = await newWorld();
  w2.houses.house_hojo_main.treasury = 0;
  w2.estates.estate_izu_hojo.annualYield = 0;
  const m = w2.player.wealth;
  runEconomy(w2, { year: 1181, month: 3 }, sink, { apId: appointer(w2) });
  assert.equal(w2.player.wealth, m);
});

test('義時の手当は、当主（時政）の義時への信頼で変わる', async () => {
  const a = await newWorld();
  const b = await newWorld();
  setRelation(b, 'person_hojo_tokimasa', Y, { trust: 95 }, b.calendar);
  setRelation(a, 'person_hojo_tokimasa', Y, { trust: 5 }, a.calendar);
  runEconomy(a, { year: 1181, month: 3 }, sink, {});
  runEconomy(b, { year: 1181, month: 3 }, sink, {});
  assert.ok(b.player.wealth > a.player.wealth);
});

test('滅んだ敵対勢力の所領は没収され（没官領）、恩賞として与えられる', async () => {
  // 大庭景親が史実どおり斬られた歴史で確かめる（助命される分岐もあるため、そうなるシードを選ぶ）
  let w = null;
  for (const seed of [12345, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    w = reveal(advanceTo(await newWorld(seed), 1180, 11).world);
    if (w.persons.person_oba_kagechika.status === 'dead') break;
  }
  // 大庭景親（1180年10月に斬首）の大庭御厨は幕府の預かり
  assert.ok(rightsOf(w, 'estate_sagami_oba').some((r) => r.holderType === 'bakufu'));
  assert.ok(rightsOf(w, 'estate_sagami_oba').some((r) => r.kind === 'honjo'), '本所の権利は残る');
  assert.ok(bakufuPool(w).some((e) => e.id === 'estate_sagami_oba'));
  grantJitou(w, 'estate_sagami_oba', 'person', Y, w.calendar);
  assert.equal(effectiveRight(w, 'estate_sagami_oba').holderId, Y);
  assert.ok(!bakufuPool(w).some((e) => e.id === 'estate_sagami_oba'));
});

test('病死で後継者が未登録なだけの源氏方の家は、所領を失わない', async () => {
  const w = reveal(advanceTo(await newWorld(), 1201, 6).world); // 千葉常胤は1201年3月に病死
  assert.ok(holdingsOf(w, 'house', 'house_chiba').some((r) => r.kind === 'effective'));
});

test('平家没官領は1184年に幕府のものになる', async () => {
  const before = reveal(advanceTo(await newWorld(), 1184, 2).world);
  assert.ok(!before.estates.estate_mokkan_1);
  const after = advanceTo(before, 1184, 3).world;
  assert.ok(after.estates.estate_mokkan_1);
  assert.ok(bakufuPool(after).length >= 5);
});

test('訴訟：権利の確度と裁く者の意向で、現地の支配を取り戻せる', async () => {
  let w = reveal(advanceTo(await newWorld(), 1185, 1).world);
  const e = 'estate_sagami_wada';
  w.landRights.push({ id: 'right_t', estateId: e, kind: 'jitou', holderType: 'person', holderId: Y, certainty: 'A', note: '', since: w.calendar, end: null });
  const judge = w.offices.office_monchujo_shitsuji.holderId;
  setRelation(w, judge, Y, { affection: 90, trust: 90 }, w.calendar);
  setRelation(w, judge, 'person_wada_yoshimori', { affection: 10, trust: 10 }, w.calendar);
  reserveAction(w, 'lawsuit', { targetId: e });
  w = step(w).world;
  assert.equal(effectiveRight(w, e).holderId, Y);
  assert.ok(w.persons.person_wada_yoshimori.memory.some((m) => m.aboutId === Y && m.kind === 'humiliation'));
});

test('所領没収は実行判定を経て行われ、没収地は幕府の預かりになる', async () => {
  const w = reveal(advanceTo(await newWorld(), 1205, 1).world);
  w.houses.house_hojo_main.headId = Y;
  w.offices.office_shikken.active = true;
  w.offices.office_shikken.holderId = Y;
  w.player.wealth = 100;
  const T = 'person_wada_yoshimori';
  for (const p of Object.values(w.persons)) if (p.status === 'alive' && p.id !== T) setRelation(w, p.id, T, { affection: 10, trust: 5 }, w.calendar);
  const j = judgeCommand(w, 'confiscate', T);
  assert.notEqual(j.mode, 'impossible');
  executeCommand(w, 'confiscate', T, w.calendar);
  assert.ok(!holdingsOf(w, 'house', 'house_wada').some((r) => r.kind === 'effective'));
  assert.ok(rightsOf(w, 'estate_sagami_wada').some((r) => r.holderType === 'bakufu'));
});

test('鎌倉に屋敷を構えると被官を多く置ける', async () => {
  let w = reveal(advanceTo(await newWorld(), 1180, 11).world); // 義時は10月に鎌倉へ
  w.player.wealth = 100;
  const cap = retainerCap(w);
  reserveAction(w, 'build_residence');
  w = step(w).world;
  assert.ok(w.player.residence);
  assert.equal(retainerCap(w), cap + 2);
});

test('守護は1185年11月に置かれ、史実の守護が任じられる', async () => {
  const w = reveal(advanceTo(await newWorld(), 1185, 11).world);
  assert.equal(w.offices.office_shugo_sagami.holderId, 'person_miura_yoshizumi');
  assert.equal(w.offices.office_shugo_shimousa.holderId, 'person_chiba_tsunetane');
  assert.equal(w.offices.office_shugo_izu.holderId, 'person_hojo_tokimasa');
});

test('30年間の進行で、所領・資金の整合性が保たれる', async () => {
  const { world } = advanceTo(await newWorld(11), 1210, 1);
  assert.deepEqual(validateWorld(world).errors, []);
  for (const e of Object.values(world.estates)) {
    const effs = rightsOf(world, e.id).filter((r) => r.kind === 'effective');
    assert.ok(effs.length <= 1, `${e.name} の実効支配者は一人`);
    assert.ok(e.security >= 10 && e.security <= 100);
  }
  assert.ok(Number.isFinite(world.player.wealth));
  assert.ok(world.bakufu.treasury >= 0);
});
