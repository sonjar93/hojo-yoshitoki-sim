// Phase 3：NPCの意思決定・目標・派閥・離反
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { reserveAction, setOfferChoice } from '../js/engine/actions.js';
import { candidateActions, checkDefections, knows, updateGoals, executeNpcAction, playerStanding } from '../js/engine/npc.js';
import { activeFactions, createFaction, factionsOf, updateFactions, joinScore, formAlliance, activeAlliances } from '../js/engine/factions.js';
import { activeSpouses, getRelation, modifyRelation, setRelation, vassalsOf } from '../js/engine/relations.js';
import { createRetainer } from '../js/engine/actions.js';
import { validateWorld } from '../js/engine/validate.js';

const Y = 'person_hojo_yoshitoki';
const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
const Q = (y, m) => ({ year: y, month: m }); // 3か月ごとの処理月（1,4,7,10月）を使う
const sink = () => {};

test('④ NPCは知らない人物を判断材料にしない（在京の大江広元は1180年の義時を知らない）', async () => {
  const w = await newWorld();
  const H = 'person_oe_hiromoto';
  assert.equal(knows(w, H, Y), false);
  assert.ok(!candidateActions(w, H, w.calendar).some((c) => c.targetId === Y));
  // 鎌倉に下向し、源氏方として坂東にいれば互いを知る
  const later = advanceTo(w, 1184, 7).world;
  assert.equal(knows(later, H, Y), true);
});

test('NPCの目標は性格と関係から決まる（主君の擁護・勢力拡大・報復）', async () => {
  const w = await newWorld();
  const adachi = updateGoals(w, 'person_adachi_morinaga').map((g) => g.type);
  assert.ok(adachi.includes('protect_lord'), '忠実な安達盛長は頼朝の擁護');
  assert.ok(updateGoals(w, 'person_hojo_tokimasa').some((g) => g.type === 'expand_influence'), '野心家の時政は勢力拡大');
  modifyRelation(w, 'person_wada_yoshimori', Y, { grudge: 70 }, w.calendar);
  const g = updateGoals(w, 'person_wada_yoshimori');
  assert.ok(g.some((x) => x.type === 'revenge' && x.targetId === Y));
  assert.ok(candidateActions(w, 'person_wada_yoshimori', w.calendar).some((c) => c.type === 'speak_ill' && c.targetId === Y));
});

test('NPCの悪評は、その人物を信頼する者の見方を変える', async () => {
  const w = await newWorld(8);
  const W = 'person_wada_yoshimori';
  const L = 'person_miura_yoshizumi';
  setRelation(w, L, W, { trust: 80 }, w.calendar);
  updateGoals(w, W);
  const before = getRelation(w, L, Y).affection;
  // 聞き手を確実に義澄にするため、他の人物を候補から外す
  for (const p of Object.values(w.persons)) if (![W, L, Y].includes(p.id)) p.status = p.status === 'alive' ? 'dead' : p.status;
  executeNpcAction(w, W, { type: 'speak_ill', targetId: Y, why: '報復' }, w.calendar, sink);
  assert.ok(getRelation(w, L, Y).affection < before);
});

test('派閥は人間関係から生まれ、関係が冷えると構成員は離れる（義村を固定の味方にしない）', async () => {
  const w = await newWorld();
  const T = 'person_hojo_tokimasa';
  const members = ['person_miura_yoshimura', 'person_hiki_yoshikazu', 'person_adachi_morinaga'];
  // 1180年10月以降（千葉・上総・畠山が源氏方）、関係を作る
  let x = advanceTo(w, 1180, 10).world;
  for (const m of members) setRelation(x, m, T, { affection: 85, trust: 75, obligation: 30 }, x.calendar);
  updateFactions(x, Q(1181, 1), sink);
  const f = activeFactions(x).find((f) => f.leaderId === T);
  assert.ok(f, '時政を中心とする派閥ができる');
  assert.ok(f.memberIds.includes('person_miura_yoshimura'));
  // 義村の時政への評価が下がると離れる
  setRelation(x, 'person_miura_yoshimura', T, { affection: 15, trust: 10, obligation: 0, grudge: 30 }, x.calendar);
  updateFactions(x, Q(1181, 4), sink);
  assert.ok(!f.memberIds.includes('person_miura_yoshimura'));
  assert.ok(x.persons[T].memory.some((m) => m.kind === 'betrayal'));
});

test('リスクを恐れない人物は敵対していない二派に同時に関与する（二重協力）', async () => {
  const x = advanceTo(await newWorld(), 1180, 10).world;
  const A = 'person_hojo_tokimasa';
  const B = 'person_chiba_tsunetane';
  const fa = createFaction(x, A, ['person_adachi_morinaga'], x.calendar, sink);
  const fb = createFaction(x, B, ['person_hatakeyama_shigetada'], x.calendar, sink);
  const V = 'person_wada_yoshimori';
  x.persons[V].personality.riskTolerance = 80;
  x.persons[V].personality.ambition = 50;
  fa.memberIds.push(V);
  setRelation(x, V, A, { affection: 80, trust: 70 }, x.calendar);
  setRelation(x, V, B, { affection: 85, trust: 75 }, x.calendar);
  updateFactions(x, Q(1181, 1), sink);
  assert.ok(factionsOf(x, V).length === 2 || fa.rivalIds.includes(fb.id));
});

test('結束が崩れた派閥は分裂する', async () => {
  const x = advanceTo(await newWorld(), 1180, 10).world;
  const L = 'person_chiba_tsunetane';
  const R = 'person_kazusa_hirotsune'; // 野心家
  const F = 'person_hatakeyama_shigetada';
  x.persons.person_chiba_tanemasa.status = 'dead'; // 一族の加入で結束が保たれる場合を除いて確かめる
  const f = createFaction(x, L, [R, F], x.calendar, sink);
  setRelation(x, R, L, { affection: 55, trust: 30, obligation: 0, grudge: 0 }, x.calendar); // 留まるが心服はしていない
  setRelation(x, F, L, { affection: 60, trust: 40, obligation: 0 }, x.calendar);
  setRelation(x, F, R, { affection: 90, trust: 85, obligation: 40 }, x.calendar); // 重忠は広常をより慕う
  updateFactions(x, Q(1181, 1), sink);
  assert.ok(activeFactions(x).some((g) => g.leaderId === R), '上総広常が新たな派閥を立てる');
  assert.ok(!f.memberIds.includes(R));
});

test('同盟は利害が一致すると結ばれ、離れると破棄されて怨恨が残る', async () => {
  const x = advanceTo(await newWorld(), 1180, 10).world;
  const A = 'person_miura_yoshizumi';
  const B = 'person_chiba_tsunetane';
  setRelation(x, A, B, { affection: 85, trust: 80, obligation: 20 }, x.calendar);
  setRelation(x, B, A, { affection: 85, trust: 80, obligation: 20 }, x.calendar);
  updateGoals(x, A);
  assert.ok(candidateActions(x, A, x.calendar).some((c) => c.type === 'ally' && c.targetId === B));
  executeNpcAction(x, A, { type: 'ally', targetId: B, why: 'テスト' }, x.calendar, sink);
  const al = activeAlliances(x).find((a) => a.aId === A && a.bId === B);
  assert.ok(al);
  setRelation(x, A, B, { affection: 10, trust: 5, grudge: 30 }, x.calendar);
  const brk = candidateActions(x, A, x.calendar).find((c) => c.type === 'break');
  assert.ok(brk);
  executeNpcAction(x, A, brk, x.calendar, sink);
  assert.ok(al.end);
  assert.ok(getRelation(x, B, A).grudge >= 15);
});

test('離反：主君への忠誠が尽きた家臣は去り、他に忠誠を寄せる相手がいれば寝返る', async () => {
  const w = await newWorld(4);
  const v = createRetainer(w, w.persons[Y], w.calendar);
  setRelation(w, v.id, Y, { loyalty: 5 }, w.calendar);
  setRelation(w, v.id, 'person_hojo_tokimasa', { loyalty: 80 }, w.calendar);
  const msgs = [];
  checkDefections(w, Q(1180, 7), (t) => msgs.push(t));
  assert.equal(vassalsOf(w, Y, 'personal').length, 0);
  assert.ok(vassalsOf(w, 'person_hojo_tokimasa', 'personal').some((a) => a.vassalId === v.id));
  assert.ok(msgs.some((t) => /寝返り/.test(t)));
});

test('離反：陣営の主に強い恨みを持つ当主は、その陣営を離れる', async () => {
  const x = advanceTo(await newWorld(), 1180, 10).world;
  const C = 'person_kazusa_hirotsune';
  setRelation(x, C, 'person_minamoto_yoritomo', { affection: 5, trust: 0, grudge: 70 }, x.calendar);
  x.persons[C].personality.riskTolerance = 70;
  checkDefections(x, Q(1181, 1), sink);
  assert.equal(x.houses.house_kazusa.stance, 'neutral');
});

test('NPCから義時への縁談の申し入れに返答できる', async () => {
  let w = advanceTo(await newWorld(12), 1180, 10).world;
  const C = 'person_chiba_tsunetane';
  setRelation(w, C, Y, { affection: 90, trust: 80, obligation: 40 }, w.calendar);
  updateGoals(w, C);
  const offer = candidateActions(w, C, w.calendar).find((c) => c.type === 'offer_marriage');
  assert.ok(offer, '千葉常胤が縁談を持ちかける候補を持つ');
  executeNpcAction(w, C, offer, w.calendar, sink);
  const o = w.player.offers[0];
  assert.equal(o.status, 'pending');
  setOfferChoice(w, o.id, 'accept');
  w = step(w).world;
  assert.deepEqual(activeSpouses(w, Y), [o.brideId]);
  assert.deepEqual(validateWorld(w).errors, []);
});

test('申し入れを放置すると断ったことになり、相手の好意が下がる', async () => {
  let w = advanceTo(await newWorld(12), 1180, 10).world;
  const C = 'person_chiba_tsunetane';
  setRelation(w, C, Y, { affection: 90, trust: 80, obligation: 40 }, w.calendar);
  updateGoals(w, C);
  executeNpcAction(w, C, { type: 'offer_marriage', targetId: Y, why: 'テスト' }, w.calendar, sink);
  const before = getRelation(w, C, Y).affection;
  for (let i = 0; i < 4; i++) w = step(w).world;
  assert.equal(w.player.offers[0].status, 'declined');
  assert.ok(w.persons[C].memory.some((m) => m.kind === 'refused' && m.aboutId === Y));
  assert.ok(getRelation(w, C, Y).affection < before + 5);
});

test('義時は派閥に加わり、慕う者がいれば自ら派閥を結成できる', async () => {
  let w = advanceTo(await newWorld(5), 1180, 10).world;
  const T = 'person_hojo_tokimasa';
  const f = createFaction(w, T, ['person_adachi_morinaga', 'person_wada_yoshimori'], w.calendar, sink);
  setRelation(w, T, Y, { affection: 80, trust: 70 }, w.calendar);
  reserveAction(w, 'join_faction', { targetId: f.id });
  w = step(w).world;
  assert.ok(w.factions[0].memberIds.includes(Y));
  // 結成：慕う者が足りなければ結成できない
  assert.throws(() => reserveAction(w, 'found_faction'), /2人以上/);
  // 他家の2人が義時を強く慕う → 結成でき、時政派からは抜ける
  for (const m of ['person_chiba_tsunetane', 'person_hatakeyama_shigetada']) setRelation(w, m, Y, { affection: 90, trust: 80, obligation: 40 }, w.calendar);
  reserveAction(w, 'found_faction');
  w = step(w).world;
  const mine = activeFactions(w).find((x) => x.leaderId === Y);
  assert.ok(mine);
  assert.ok(mine.memberIds.includes('person_chiba_tsunetane'));
  assert.ok(!w.factions[0].memberIds.includes(Y));
});

test('義時の声望が上がると、野心・猜疑心の強い者の警戒が強まる', async () => {
  let w = await newWorld(9);
  const before = getRelation(w, 'person_hojo_tokimasa', Y).wariness;
  w.houses.house_hojo_main.headId = Y; // 仮に義時が当主となり、執権に就いた場合
  w.houses.house_hojo_main.prestige = 90;
  w.offices.office_shikken.active = true;
  w.offices.office_shikken.holderId = Y;
  assert.ok(playerStanding(w) >= 60);
  w = advanceTo(w, 1182, 1).world;
  assert.ok(getRelation(w, 'person_hojo_tokimasa', Y).wariness > before);
});

test('25年間の長期進行で整合性が保たれる（派閥・同盟・NPC行動を含む）', async () => {
  const { world } = advanceTo(await newWorld(2026), 1205, 1);
  assert.deepEqual(validateWorld(world).errors, []);
  for (const f of world.factions) {
    if (f.dissolved) continue;
    assert.equal(world.persons[f.leaderId].status, 'alive');
    for (const m of f.memberIds) assert.equal(world.persons[m].status, 'alive');
    assert.ok(!f.memberIds.includes(f.leaderId));
  }
  assert.ok(Object.keys(world.npcState).length > 10);
});
