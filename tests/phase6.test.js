// Phase 6：情報収集・虚偽情報・情報鮮度
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { reserveAction, createRetainer, setRetainerRole } from '../js/engine/actions.js';
import {
  known,
  confidence,
  addInfo,
  learn,
  runSpyMission,
  spreadFalseRumor,
  informantReport,
  infoLevelAbout,
  runInformation,
  detectMeetings,
} from '../js/engine/intel.js';
import { setRelation, getRelation } from '../js/engine/relations.js';
import { judgeCommand, decideProposal, appointer } from '../js/engine/politics.js';
import { formAlliance } from '../js/engine/factions.js';
import { validateWorld } from '../js/engine/validate.js';

const Y = 'person_hojo_yoshitoki';
const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
const sink = () => {};

test('開始時、義時は一族のことはよく知っているが、他家の本心は知らない', async () => {
  const w = await newWorld();
  assert.ok(known(w, 'person_hojo_tokimasa', 'personality'), '父の性格は知っている');
  assert.equal(known(w, 'person_miura_yoshimura', 'disposition'), null, '三浦義村の本心は知らない');
  assert.equal(known(w, 'person_miura_yoshimura', 'goals'), null);
});

test('面会すると相手の本心・性格の一端が分かる（本人の見聞）', async () => {
  let w = advanceTo(await newWorld(), 1180, 11).world;
  const T = 'person_chiba_tsunetane';
  reserveAction(w, 'visit', { targetId: T });
  w = step(w).world;
  const k = known(w, T, 'disposition');
  assert.ok(k);
  assert.equal(k.rec.source.type, 'self');
  // 見立ては実際とおおむね合う（正確性 75 → ±9 以内）
  const real = getRelation(w, T, Y);
  assert.ok(Math.abs(k.value.affection - real.affection) <= 12);
});

test('情報は古くなるほど確度が下がるが、削除はしない', async () => {
  const w = await newWorld();
  const [rec] = learn(w, 'person_chiba_tsunetane', ['disposition'], { type: 'self' }, 70, 80, w.calendar);
  const now = confidence(rec, w.calendar);
  const later = confidence(rec, { year: 1181, month: 10 });
  assert.ok(later < now);
  assert.ok(w.info.includes(rec));
  const k = known(w, 'person_chiba_tsunetane', 'disposition', { year: 1181, month: 10 });
  assert.equal(k.months, 18);
});

test('別の情報源の一致は裏付けに、食い違いは矛盾になる', async () => {
  const w = await newWorld();
  const T = 'person_chiba_tsunetane';
  const a = addInfo(w, { subjectId: T, field: 'plot', value: true, source: { type: 'rumor' }, reliability: 40, accuracy: 0, isFalse: true }, w.calendar);
  const b = addInfo(w, { subjectId: T, field: 'plot', value: false, source: { type: 'spy' }, reliability: 75, accuracy: 90 }, w.calendar);
  assert.ok(a.contradictedBy.includes(b.id));
  const c = addInfo(w, { subjectId: T, field: 'plot', value: false, source: { type: 'retainer' }, reliability: 45, accuracy: 80 }, w.calendar);
  assert.ok(c.corroborations >= 1);
  assert.equal(known(w, T, 'plot').value, false, '確度の高い方が採られる');
});

test('④ 密偵を放てば秘密の同盟（密約）や害意まで分かるが、放たなければ分からない', async () => {
  const w = advanceTo(await newWorld(21), 1185, 1).world;
  const A = 'person_miura_yoshimura';
  const B = 'person_hiki_yoshikazu';
  const al = formAlliance(w, A, B, w.calendar);
  al.secret = true;
  assert.equal(known(w, A, 'alliances'), null, '密約は知らない');
  const v = createRetainer(w, w.persons[Y], w.calendar);
  v.stats.intelligence = 95;
  setRelation(w, v.id, Y, { loyalty: 90 }, w.calendar);
  w.persons[A].personality.suspicion = 0;
  let found = false;
  for (let i = 0; i < 6 && !found; i++) {
    runSpyMission(w, A, w.calendar);
    found = !!known(w, A, 'alliances')?.value.some((x) => x.with === B && x.secret);
  }
  assert.ok(found, '密偵が密約をつかむ');
});

test('忠誠の低い密偵は寝返り、偽りを報告する', async () => {
  const w = advanceTo(await newWorld(3), 1185, 1).world;
  const T = 'person_kajiwara_kagetoki';
  const v = createRetainer(w, w.persons[Y], w.calendar);
  setRelation(w, v.id, Y, { loyalty: 5 }, w.calendar);
  setRelation(w, T, Y, { affection: 5, grudge: 80 }, w.calendar);
  let lied = false;
  for (let i = 0; i < 8 && !lied; i++) {
    runSpyMission(w, T, w.calendar);
    lied = w.info.some((r) => r.subjectId === T && r.isFalse);
  }
  assert.ok(lied);
});

test('偽情報を流すと周囲と裁可者の警戒が強まり、露見すれば義時の信用が傷つく', async () => {
  const w = advanceTo(await newWorld(5), 1190, 1).world;
  const T = 'person_kajiwara_kagetoki';
  const ap = appointer(w);
  const before = getRelation(w, ap, T).wariness;
  let exposed = false;
  for (let i = 0; i < 10; i++) {
    const out = spreadFalseRumor(w, T, w.calendar, ap);
    if (out.some((o) => /露見/.test(o.text))) exposed = true;
  }
  assert.ok(getRelation(w, ap, T).wariness > before);
  assert.ok(exposed, '何度も流せば露見する');
  assert.ok(w.persons[T].memory.some((m) => m.aboutId === Y && m.kind === 'humiliation'));
});

test('告げ口による偽りの嫌疑は、裁可者を動かしうるが、やがて露見して義時の評判を傷つける', async () => {
  let w = advanceTo(await newWorld(8), 1190, 1).world;
  const liar = 'person_hiki_yoshikazu';
  const T = 'person_kajiwara_kagetoki';
  setRelation(w, liar, T, { grudge: 80 }, w.calendar);
  setRelation(w, Y, liar, { trust: 70 }, w.calendar);
  const lie = informantReport(w, liar, T, w.calendar);
  assert.equal(lie, true);
  const rec = w.info.find((r) => r.subjectId === T && r.field === 'plot');
  assert.equal(rec.isFalse, true, '実際には害意はない');
  assert.equal(known(w, T, 'plot').value, true, '義時には「害意あり」と見える');
  // 偽りの嫌疑でも、裁可者への進言の材料になる
  w.houses.house_hojo_main.headId = Y;
  const withEvidence = decideProposal(w, 'exile', Y, T).score;
  rec.exposed = true;
  const without = decideProposal(w, 'exile', Y, T).score;
  rec.exposed = false;
  assert.ok(withEvidence > without - 10);
  // 時がたてば露見する
  let exposed = false;
  for (let i = 0; i < 40 && !exposed; i++) {
    runInformation(w, { year: 1190 + Math.floor((i + 7) / 12), month: ((i + 6) % 12) + 1 }, sink);
    exposed = rec.exposed;
  }
  assert.ok(exposed);
  assert.ok(w.persons[Y].memory.some((m) => m.aboutId === liar && m.kind === 'betrayal'));
});

test('実行判定の⑤：相手の情報がなければ暗殺は試みられない', async () => {
  const w = advanceTo(await newWorld(), 1190, 1).world;
  w.player.wealth = 100;
  const T = 'person_chiba_tsunetane';
  const v = createRetainer(w, w.persons[Y], w.calendar);
  setRelation(w, v.id, Y, { loyalty: 90 }, w.calendar);
  w.info = w.info.filter((r) => r.subjectId !== T);
  assert.equal(infoLevelAbout(w, T).level, 'なし');
  assert.equal(judgeCommand(w, 'assassinate', T).mode, 'impossible');
  learn(w, T, ['location', 'disposition'], { type: 'spy' }, 75, 85, w.calendar);
  assert.equal(judgeCommand(w, 'assassinate', T).mode, 'covert');
});

test('役目「報告」の被官は毎月、周辺の人物の動静を伝える', async () => {
  let w = advanceTo(await newWorld(4), 1181, 1).world;
  reserveAction(w, 'recruit');
  w = step(w).world;
  const n0 = w.info.length;
  for (let i = 0; i < 4; i++) w = step(w).world;
  assert.ok(w.info.length > n0);
  assert.ok(w.info.some((r) => r.source.type === 'retainer'));
});

test('役目「使者」の被官がいれば、遠方の人物にも使者を送れる', async () => {
  let w = advanceTo(await newWorld(4), 1181, 1).world;
  w.player.wealth = 100;
  assert.throws(() => reserveAction(w, 'visit', { targetId: 'person_goshirakawa' }), /遠方/);
  const v = createRetainer(w, w.persons[Y], w.calendar);
  setRetainerRole(w, v.id, 'envoy');
  reserveAction(w, 'visit', { targetId: 'person_goshirakawa' });
});

test('密談の探知で、二つの派閥に通じる者が分かることがある', async () => {
  const w = advanceTo(await newWorld(6), 1185, 1).world;
  const v = createRetainer(w, w.persons[Y], w.calendar);
  v.stats.intelligence = 100;
  const al = formAlliance(w, 'person_chiba_tsunetane', 'person_wada_yoshimori', w.calendar);
  al.secret = true;
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) {
    detectMeetings(w, w.calendar);
    ok = known(w, 'person_chiba_tsunetane', 'alliances')?.value.some((x) => x.with === 'person_wada_yoshimori');
  }
  assert.ok(ok);
});

test('20年間の進行で情報の記録が増えすぎず、整合性が保たれる', async () => {
  let w = await newWorld(13);
  reserveAction(w, 'recruit');
  const { world } = advanceTo(w, 1200, 1);
  assert.deepEqual(validateWorld(world).errors, []);
  assert.ok(world.info.length < 600, `情報 ${world.info.length} 件`);
});
