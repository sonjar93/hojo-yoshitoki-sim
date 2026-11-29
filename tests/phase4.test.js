// Phase 4：政治・影響力・権限・恩賞・追討・追放
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { reserveAction, createRetainer } from '../js/engine/actions.js';
import {
  influence,
  judgeCommand,
  appointer,
  officesHeld,
  executeCommand,
  distrustSummary,
  politicalSupport,
  recordPurge,
  decideProposal,
} from '../js/engine/politics.js';
import { getRelation, setRelation, modifyRelation, addMemory } from '../js/engine/relations.js';
import { candidateActions, updateGoals, executeNpcAction } from '../js/engine/npc.js';
import { validateWorld } from '../js/engine/validate.js';

const Y = 'person_hojo_yoshitoki';
/** Phase 4・5 の判定を検証するため、情報の制限（Phase 6）を外す */
const reveal = (w) => { w.devReveal = true; return w; };
const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
const sink = () => {};

/** 義時を執権・北条家当主にした状態（判定の検証用） */
function makeShikken(w) {
  w.houses.house_hojo_main.headId = Y;
  w.offices.office_shikken.active = true;
  w.offices.office_shikken.holderId = Y;
  w.player.wealth = 200;
  return w;
}

test('影響力は1180年の開始時に第1段階（一御家人）', async () => {
  const w = await newWorld();
  const inf = influence(w);
  assert.equal(inf.level, 1);
  assert.equal(inf.label, '一御家人');
});

test('⑧ 権限なしで全国規模の追討（平家・朝廷方）は命じられない', async () => {
  const w = await newWorld();
  const j = judgeCommand(w, 'tsuitou', 'person_taira_kiyomori');
  assert.equal(j.mode, 'impossible');
  assert.match(j.reason, /宣旨|権限|影響力/);
  // 執権になっても、朝廷の宣旨なしに全国追討は命じられない
  makeShikken(w);
  assert.notEqual(judgeCommand(w, 'tsuitou', 'person_taira_kiyomori').mode, 'command');
  assert.equal(judgeCommand(w, 'tsuitou', 'person_goshirakawa').mode, 'impossible');
});

test('権限不足 → 提案に留まる／影響力不足 → 不可能、を区別する', async () => {
  const w = reveal(advanceTo(await newWorld(), 1185, 1).world);
  w.player.wealth = 100;
  const T = 'person_kajiwara_kagetoki';
  // 第1段階：提案もできない
  assert.equal(influence(w).level, 1);
  assert.equal(judgeCommand(w, 'exile', T).mode, 'impossible');
  // 北条家当主になれば第2段階以上：鎌倉殿への提案に留まる
  w.houses.house_hojo_main.headId = Y;
  for (const id of ['person_miura_yoshizumi', 'person_wada_yoshimori', 'person_chiba_tsunetane', 'person_adachi_morinaga']) setRelation(w, id, Y, { affection: 80, trust: 70 }, w.calendar);
  assert.ok(influence(w).level >= 2);
  const j = judgeCommand(w, 'exile', T);
  assert.equal(j.mode, 'proposal');
  assert.equal(j.factors.find((f) => f.key === 'authority').ok, false);
});

test('職権・支持・鎌倉殿の意向がそろえば命令として実行できる。支持が足りなければ提案に留まる', async () => {
  const w = makeShikken(reveal(advanceTo(await newWorld(), 1205, 1).world));
  const T = 'person_hatakeyama_shigetada';
  const ap = appointer(w);
  setRelation(w, ap, Y, { affection: 80, trust: 80 }, w.calendar);
  setRelation(w, ap, T, { affection: 20, trust: 10 }, w.calendar);
  for (const id of ['person_miura_yoshimura', 'person_wada_yoshimori', 'person_chiba_tsunetane', 'person_oe_hiromoto']) {
    setRelation(w, id, Y, { affection: 80, trust: 75 }, w.calendar);
    setRelation(w, id, T, { affection: 25, trust: 20 }, w.calendar);
  }
  assert.equal(judgeCommand(w, 'exile', T).mode, 'command');
  // 世論が相手に味方すると命令できない（②政治的支持の不足）
  for (const p of Object.values(w.persons)) {
    if (p.status !== 'alive' || !p.adult || p.id === Y || p.id === T || p.houseId === 'house_hojo_main') continue;
    setRelation(w, p.id, Y, { affection: 20, trust: 10 }, w.calendar);
    setRelation(w, p.id, T, { affection: 85, trust: 80 }, w.calendar);
  }
  const j = judgeCommand(w, 'exile', T);
  assert.notEqual(j.mode, 'command');
  assert.equal(j.factors.find((f) => f.key === 'support').ok, false);
});

test('将軍家への露骨な介入は許されない', async () => {
  const w = makeShikken(reveal(advanceTo(await newWorld(), 1205, 1).world));
  assert.equal(judgeCommand(w, 'exile', 'person_minamoto_sanetomo').mode, 'impossible');
});

test('追放：役職を失い、派閥から外れ、動けなくなる。一族は義時を恨み、周囲は警戒する', async () => {
  let w = makeShikken(reveal(advanceTo(await newWorld(), 1205, 1).world));
  const T = 'person_wada_yoshimori';
  const ap = appointer(w);
  setRelation(w, ap, Y, { affection: 90, trust: 90 }, w.calendar);
  setRelation(w, ap, T, { affection: 10, trust: 5 }, w.calendar);
  w.offices.office_samurai_betto.holderId = T;
  const kinBefore = getRelation(w, 'person_miura_yoshimura', Y).wariness;
  const out = executeCommand(w, 'exile', T, w.calendar);
  assert.ok(out.some((o) => /追放/.test(o.text)), out.map((o) => o.text).join());
  assert.ok(w.persons[T].exiled);
  assert.equal(officesHeld(w, T).length, 0);
  assert.ok(getRelation(w, T, Y).grudge >= 50);
  assert.ok(getRelation(w, 'person_miura_yoshimura', Y).wariness > kinBefore);
  w = step(w).world;
  assert.equal(w.npcState[T]?.last?.date?.year === w.calendar.year && w.npcState[T].last.date.month === w.calendar.month, false, '追放された者は動かない');
  assert.deepEqual(validateWorld(w).errors, []);
});

test('粛清が続くほど、周囲の警戒と恐怖は大きくなる（不信の蓄積）', async () => {
  const w = makeShikken(reveal(advanceTo(await newWorld(), 1205, 1).world));
  const W = 'person_chiba_tsunetane' in w.persons && w.persons.person_chiba_tsunetane.status === 'alive' ? 'person_chiba_tsunetane' : 'person_miura_yoshimura';
  const r0 = getRelation(w, 'person_oe_hiromoto', Y);
  recordPurge(w, Y, 'person_hojo_tokifusa', 'exile', w.calendar);
  const r1 = getRelation(w, 'person_oe_hiromoto', Y);
  recordPurge(w, Y, W, 'exile', w.calendar);
  const r2 = getRelation(w, 'person_oe_hiromoto', Y);
  assert.ok(r1.wariness - r0.wariness < r2.wariness - r1.wariness, '2回目の粛清の方が警戒の上がり幅が大きい');
  assert.ok(r2.fear > r0.fear);
  const sum = distrustSummary(w);
  assert.ok(sum.houses.find((h) => h.id === 'house_hojo_main').distrust >= 15, '粛清された者の一族は不信を強める');
});

test('提案は裁可者が判断する：裁可者の意向が相手寄りなら退けられ、進言は相手に漏れる', async () => {
  const w = reveal(advanceTo(await newWorld(), 1190, 1).world);
  w.houses.house_hojo_main.headId = Y;
  w.player.wealth = 100;
  for (const id of ['person_miura_yoshizumi', 'person_wada_yoshimori', 'person_chiba_tsunetane', 'person_adachi_morinaga']) setRelation(w, id, Y, { affection: 80, trust: 70 }, w.calendar);
  const T = 'person_kajiwara_kagetoki';
  const ap = appointer(w);
  setRelation(w, ap, Y, { affection: 20, trust: 15 }, w.calendar);
  setRelation(w, ap, T, { affection: 90, trust: 90 }, w.calendar);
  assert.equal(decideProposal(w, 'exile', Y, T).approved, false);
  const out = executeCommand(w, 'exile', T, w.calendar);
  assert.ok(out.some((o) => /退けられた/.test(o.text)));
  assert.ok(!w.persons[T].exiled);
  assert.ok(getRelation(w, T, Y).grudge >= 20);
});

test('暗殺は非公式工作。忠実な被官がいなければ不可能、発覚すれば裁可者の信任を失う', async () => {
  const w = reveal(advanceTo(await newWorld(77), 1190, 1).world);
  w.player.wealth = 100;
  const T = 'person_kajiwara_kagetoki';
  assert.equal(judgeCommand(w, 'assassinate', T).mode, 'impossible');
  const v = createRetainer(w, w.persons[Y], w.calendar);
  setRelation(w, v.id, Y, { loyalty: 90 }, w.calendar);
  assert.equal(judgeCommand(w, 'assassinate', T).mode, 'covert');
  // 発覚した場合の影響を確かめるため、複数の乱数で試す
  let sawDiscovery = false;
  for (let s = 0; s < 12 && !sawDiscovery; s++) {
    const x = structuredClone(w);
    x.random.state = (x.random.state + s * 7919) >>> 0;
    const ap = appointer(x);
    const before = getRelation(x, ap, Y).trust;
    const out = executeCommand(x, 'assassinate', T, x.calendar);
    if (out.some((o) => /露見/.test(o.text))) {
      sawDiscovery = true;
      assert.ok(getRelation(x, ap, Y).trust < before);
    }
  }
  assert.ok(sawDiscovery);
});

test('影響力が高まった義時に強い恨みを持つ者は、暗殺を企てる（噂・露見・身辺警護）', async () => {
  let w = makeShikken(reveal(advanceTo(await newWorld(5), 1205, 1).world));
  const P = 'person_miura_yoshimura';
  setRelation(w, P, Y, { grudge: 90, affection: 0, fear: 0 }, w.calendar);
  w.persons[P].personality.riskTolerance = 80;
  assert.ok(influence(w).level >= 3);
  updateGoals(w, P);
  assert.ok(candidateActions(w, P, w.calendar).some((c) => c.type === 'plot'));
  const notes = [];
  w.player.guardUntil = 99999; // 警護を固めている
  for (let i = 0; i < 3; i++) executeNpcAction(w, P, { type: 'plot', targetId: Y, why: 'テスト' }, w.calendar, (t) => notes.push(t));
  const killed = (w.pendingKills ?? []).some((k) => k.personId === Y);
  assert.ok(killed || w.npcState[P].plot.discovered, '3度目で実行に移る');
});

test('出仕で功績を積み、恩賞を願い出られる。功績が足りなければ不興を買う', async () => {
  let w = reveal(advanceTo(await newWorld(3), 1186, 1).world);
  const ap = appointer(w);
  reserveAction(w, 'request_reward');
  w = step(w).world;
  assert.ok(w.log.some((l) => /恩賞を与えなかった/.test(l.text)));
  for (let i = 0; i < 4; i++) {
    reserveAction(w, 'serve');
    w = step(w).world;
  }
  reserveAction(w, 'serve');
  w = step(w).world;
  reserveAction(w, 'request_reward');
  w = step(w).world;
  // 平家没官領から地頭職が与えられる
  assert.ok(w.landRights.some((r) => !r.end && r.kind === 'jitou' && r.holderType === 'person' && r.holderId === Y));
  assert.ok(getRelation(w, ap, Y).trust > 30);
});

test('推挙した人物が空席の役職に任じられやすくなり、推挙された者は恩義を感じる', async () => {
  let w = reveal(advanceTo(await newWorld(), 1184, 9).world);
  w.houses.house_hojo_main.headId = Y; // 推挙には第2段階以上
  setRelation(w, appointer(w), Y, { trust: 90, affection: 80 }, w.calendar);
  for (const id of ['person_miura_yoshizumi', 'person_chiba_tsunetane', 'person_adachi_morinaga']) setRelation(w, id, Y, { affection: 80, trust: 70 }, w.calendar);
  assert.ok(influence(w).level >= 2);
  // 問注所執事（1184年10月設置）に安達盛長を推挙する
  w.recommendations.push({ by: Y, personId: 'person_adachi_morinaga', officeId: 'office_monchujo_shitsuji', date: w.calendar, done: false });
  w.recommendations.push({ by: Y, personId: 'person_adachi_morinaga', officeId: 'office_monchujo_shitsuji', date: w.calendar, done: false });
  w.persons.person_adachi_morinaga.stats.administration = 90;
  w = step(w).world;
  const holder = w.offices.office_monchujo_shitsuji.holderId;
  assert.equal(holder, 'person_adachi_morinaga');
  assert.ok(w.persons.person_adachi_morinaga.memory.some((m) => m.kind === 'favor' && m.aboutId === Y));
});

test('人事は史実を基準に行われる（侍所別当＝和田義盛、公文所別当＝大江広元、執権＝北条時政）', async () => {
  const w = reveal(advanceTo(await newWorld(), 1203, 10).world);
  const first = (o) => w.offices[o].history[0]?.personId;
  assert.equal(first('office_samurai_betto'), 'person_wada_yoshimori');
  assert.equal(first('office_kumonjo_betto'), 'person_oe_hiromoto');
  assert.equal(first('office_shikken'), 'person_hojo_tokimasa');
  assert.equal(w.offices.office_mandokoro_betto.active, true);
  assert.equal(w.offices.office_kumonjo_betto.active, false);
});

test('支持を約束した者は政治的支持に数えられる', async () => {
  let w = reveal(advanceTo(await newWorld(), 1181, 1).world);
  const T = 'person_chiba_tsunetane';
  setRelation(w, T, Y, { affection: 70, trust: 60 }, w.calendar);
  reserveAction(w, 'request_support', { targetId: T });
  w = step(w).world;
  modifyRelation(w, T, Y, { affection: -25, trust: -20 }, w.calendar);
  assert.ok(politicalSupport(w, Y).supporters.includes(T));
});
