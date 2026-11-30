// 仕様書 v1.1 追加拡張の受入テスト 01〜17（官職・幕府機構・荘園公領制・朝廷との任免関係）
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo, scenario } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey, toIndex } from '../js/engine/calendar.js';
import { deepClone } from '../js/engine/world.js';
import { validateWorld } from '../js/engine/validate.js';
import { migrateWorld } from '../js/engine/migration.js';
import { SCHEMA_VERSION } from '../js/engine/constants.js';
import { setRelation, getRelation } from '../js/engine/relations.js';
import { setHolder } from '../js/engine/politics.js';
import { grantTitle, hasTitle } from '../js/engine/court.js';
import { addRight, estateIncome, grantJitou, rightsOf, effectiveRight } from '../js/engine/economy.js';
import { appointmentsOf, workloadOf } from '../js/engine/appointments.js';
import { requestRecommendation, pendingAppointments, processAppointments, opposeAppointment, submitNpcRequest } from '../js/engine/recommend.js';
import { createOrder, respondOrder, refusalChance, stepOrders, targetablePosts } from '../js/engine/orders.js';
import { contractUkesho, partitionChubun, settleWayo, withholdTribute } from '../js/engine/manors.js';
import { MASAKO, askMasako, masakoAuthority, stepMasako } from '../js/engine/masako.js';

const Y = 'person_hojo_yoshitoki';
const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) }).world;
const noop = () => {};

let base1200 = null;
async function w1200() {
  if (!base1200) base1200 = advanceTo(await newWorld(6), 1200, 1).world;
  return deepClone(base1200);
}
/** 義時に国司・守護・地頭職を持たせた世界 */
async function withPosts() {
  const w = await w1200();
  const d = w.calendar;
  grantTitle(w, Y, 'sagami_kami', d);
  setHolder(w, w.offices.office_shugo_hitachi, Y, d, 'appointed');
  const est = Object.values(w.estates).find((e) => rightsOf(w, e.id).some((r) => r.kind === 'honjo'));
  grantJitou(w, est.id, 'person', Y, d, 'テスト');
  return { w, est };
}

test('01 1180年の開始時に、後世の守護・地頭・執権・六波羅探題が完成形で置かれていない', async () => {
  const w = await newWorld(1);
  for (const id of ['office_shikken', 'office_rokuhara', 'office_mandokoro_betto', 'office_monchujo_shitsuji', 'office_kumonjo_betto', 'office_rensho', 'office_hyojoshu']) assert.equal(w.offices[id].active, false, id);
  assert.ok(Object.values(w.offices).filter((o) => o.institution === '守護').every((o) => !o.active), '守護は1185年の勅許まで置かれない');
  assert.ok(!(w.landRights ?? []).some((r) => r.kind === 'jitou' && !r.end), '地頭職はまだ補任されていない');
});

test('02 1185年の制度化の後、守護は国単位・地頭は所領単位で個別に補任できる', async () => {
  const w = advanceTo(await newWorld(2), 1186, 1).world;
  const shugo = Object.values(w.offices).filter((o) => o.institution === '守護' && o.active);
  assert.ok(shugo.length >= 8, `守護 ${shugo.length}か国`);
  assert.ok(shugo.every((o) => o.province?.endsWith('国')));
  const a = w.offices.office_shugo_kazusa;
  const before = shugo.filter((o) => o !== a).map((o) => o.holderId);
  setHolder(w, a, Y, w.calendar, 'appointed');
  assert.deepEqual(shugo.filter((o) => o !== a).map((o) => o.holderId), before, '他国の守護は変わらない');
  const est = Object.values(w.estates).find((e) => !rightsOf(w, e.id).some((r) => r.kind === 'jitou'));
  grantJitou(w, est.id, 'person', Y, w.calendar);
  const ap = appointmentsOf(w, Y, { active: true });
  assert.ok(ap.some((r) => r.officeType === 'shugo' && r.jurisdictionId === '上総国'));
  assert.ok(ap.some((r) => r.officeType === 'jito' && r.jurisdictionId === est.id));
});

test('03 朝廷の任官と幕府の補任は、別の任命主体・別の在任履歴として残る', async () => {
  const { w } = await withPosts();
  const ap = appointmentsOf(w, Y, { active: true });
  const kami = ap.find((r) => r.officeType === 'kokushi');
  const shugo = ap.find((r) => r.officeType === 'shugo');
  const jito = ap.find((r) => r.officeType === 'jito');
  assert.ok(['court', 'retired_emperor'].includes(kami.authority));
  assert.ok(['shogun', 'bakufu_council'].includes(shugo.authority));
  assert.ok(['shogun', 'bakufu_council'].includes(jito.authority));
  assert.ok(kami.documentId && kami.appointedAt);
  assert.notEqual(kami.id, shugo.id);
});

test('04 推挙の依頼：成功・延期・失敗・反対運動が起き、延期は月次で決着する', async () => {
  const seen = new Set();
  for (let s = 1; s <= 30 && seen.size < 4; s++) {
    const w = await w1200();
    w.random.seed = s * 7919;
    w.random.state = s * 7919;
    const rec = 'person_oe_hiromoto';
    setRelation(w, rec, Y, { trust: 80, affection: 80, obligation: 40, grudge: 0, wariness: 0 }, w.calendar);
    // 反対しうる有力者（候補者を恨み、役職を持つ）
    if (s % 2) setRelation(w, 'person_wada_yoshimori', Y, { grudge: 70 }, w.calendar);
    const out = requestRecommendation(w, { candidateId: Y, kind: 'court', targetId: 'musashi_kami', recommenderId: rec, donation: s % 3 ? 0 : 40 }, w.calendar);
    const t = out[0].text;
    if (/任じられた/.test(t)) seen.add('success');
    else if (/延期/.test(t)) {
      seen.add('delay');
      assert.equal(pendingAppointments(w).length, 1);
      w.calendar = { year: 1200, month: 3 };
      processAppointments(w, { year: 1200, month: 4 }, noop);
      assert.equal(pendingAppointments(w).length, 0, '任命待ちは決着する');
    } else if (/反対運動/.test(t)) seen.add('opposed');
    else seen.add('fail');
  }
  assert.ok(seen.has('success') && seen.has('delay'), [...seen].join(','));
  assert.ok(seen.has('opposed') || seen.has('fail'), [...seen].join(','));
});

test('04b 任命への反対運動：他人の任命待ちに反対でき、恨みを買う', async () => {
  const w = await w1200();
  const c = 'person_miura_yoshimura';
  submitNpcRequest(w, { candidateId: c, kind: 'court', targetId: 'musashi_kami', recommenderId: 'person_oe_hiromoto' }, w.calendar);
  const made = w;
  assert.ok(made, '任命待ちが生じる');
  const before = getRelation(made, c, Y).grudge;
  opposeAppointment(made, pendingAppointments(made)[0].id, made.calendar);
  assert.ok(getRelation(made, c, Y).grudge > before);
});

test('05 国司の解任命令：対象の国司職だけを解任し、地頭職・幕府の役職は消えない', async () => {
  const { w, est } = await withPosts();
  const kami = targetablePosts(w).find((a) => a.officeType === 'kokushi');
  const o = createOrder(w, { issuerType: 'court', targetPersonId: Y, posts: [kami], reason: 'テスト', date: w.calendar });
  w.calendar = { year: 1200, month: 6 };
  stepOrders(w, w.calendar, noop);
  respondOrder(w, o.id, 'accept', w.calendar);
  assert.equal(hasTitle(w.persons[Y], 'sagami_kami'), false);
  assert.equal(w.offices.office_shugo_hitachi.holderId, Y, '守護は残る');
  assert.ok(rightsOf(w, est.id).some((r) => r.kind === 'jitou' && r.holderId === Y), '地頭職は残る');
});

test('06 朝廷は複数の職のうち一部だけの解任を求められる', async () => {
  const { w } = await withPosts();
  const posts = targetablePosts(w);
  assert.ok(posts.length >= 3);
  const pick = posts.filter((a) => a.officeType !== 'shugo');
  const o = createOrder(w, { issuerType: 'retired_emperor', targetPersonId: Y, posts: pick, reason: 'テスト', date: w.calendar });
  assert.equal(o.targets.length, pick.length);
  assert.ok(!o.targets.some((t) => t.officeType === 'shugo'));
  assert.equal(appointmentsOf(w, Y, { active: true }).find((a) => a.officeType === 'shugo').status, 'active', '対象外の職は要求を受けていない');
  assert.ok(appointmentsOf(w, Y, { active: true }).filter((a) => a.status === 'challenged').length === pick.length);
});

test('07 使者の移動日数・命令書の発給主体と種類・対象・回答期限がある', async () => {
  const { w } = await withPosts();
  const o = createOrder(w, { issuerType: 'retired_emperor', targetPersonId: Y, posts: targetablePosts(w).slice(0, 1), reason: 'テスト', date: w.calendar });
  assert.ok(o.messenger.days > 0);
  assert.ok(o.arrivalAt > toIndex(w.calendar));
  assert.ok(o.deadline > o.arrivalAt);
  assert.equal(o.docType, 'inzen');
  assert.ok(o.issuerId);
  assert.throws(() => respondOrder(w, o.id, 'accept', w.calendar), /到着/);
  const arrive = { year: 1200, month: 1 + (o.arrivalAt - toIndex(w.calendar)) };
  stepOrders(w, arrive, noop);
  assert.equal(o.responseStatus, 'pending');
});

test('08 地頭職の解任要求は、幕府の追認・拒否・交替で結果が変わる', async () => {
  const outcomes = new Set();
  for (const resp of ['accept', 'reject', 'protect', 'replace']) {
    for (let s = 0; s < 6; s++) {
      const { w, est } = await withPosts();
      w.random.state = 500 + s;
      if (resp !== 'accept') {
        // 執権で支持の厚い義時
        setHolder(w, w.offices.office_shikken, Y, w.calendar, 'appointed');
        w.houses.house_hojo_main.headId = Y;
      }
      const jito = targetablePosts(w).find((a) => a.officeType === 'jito');
      const o = createOrder(w, { issuerType: 'court', targetPersonId: Y, posts: [jito], reason: 'テスト', date: w.calendar });
      stepOrders(w, { year: 1200, month: 6 }, noop);
      respondOrder(w, o.id, resp, w.calendar, { replacementId: 'person_hojo_tokifusa' });
      const t = o.targets[0].status;
      outcomes.add(`${resp}:${t}`);
      if (resp === 'accept') assert.ok(!rightsOf(w, est.id).some((r) => r.kind === 'jitou' && r.holderId === Y));
      if (t === 'blocked') assert.ok(rightsOf(w, est.id).some((r) => r.kind === 'jitou' && r.holderId === Y), '幕府が拒めば地頭職は続く');
      if (t === 'transferred') assert.ok(rightsOf(w, est.id).some((r) => r.kind === 'jitou' && r.holderId === 'person_hojo_tokifusa'));
    }
  }
  assert.ok(outcomes.has('accept:executed'));
  assert.ok([...outcomes].some((x) => x.endsWith(':blocked')), [...outcomes].join(','));
  assert.ok(outcomes.has('replace:transferred'));
});

test('09 政治的地位・支持・軍事力に応じて、拒否の成功度が変わる', async () => {
  const { w } = await withPosts();
  const o = { targetPersonId: Y, docType: 'inzen' };
  const low = refusalChance(w, o).chance;
  setHolder(w, w.offices.office_shikken, Y, w.calendar, 'appointed');
  w.houses.house_hojo_main.headId = Y;
  const mid = refusalChance(w, o).chance;
  w.court.metrics.military = 95;
  w.eventState.flags.jokyu_bakufu_win = { year: 1221, month: 6 };
  const high = refusalChance(w, o).chance;
  assert.ok(low < mid && mid < high, `${low} < ${mid} < ${high}`);
  assert.ok(refusalChance(w, { targetPersonId: Y, docType: 'kuden' }).chance > high, '口宣は宣旨・院宣より拒みやすい');
});

test('10 荘園の本所・領家・預所・荘官・地頭を別々の人物・勢力として持てる', async () => {
  const w = await w1200();
  const e = w.estates.estate_sagami_oba;
  addRight(w, e.id, { kind: 'ryoke', holderType: 'external', note: '領家（テスト）' }, w.calendar);
  addRight(w, e.id, { kind: 'azukari', holderType: 'person', holderId: 'person_oe_hiromoto', note: '預所（テスト）' }, w.calendar);
  addRight(w, e.id, { kind: 'shokan', role: '公文', holderType: 'house', holderId: 'house_miura_main', note: '荘官（テスト）' }, w.calendar);
  grantJitou(w, e.id, 'person', Y, w.calendar);
  const kinds = new Set(rightsOf(w, e.id).map((r) => r.kind));
  for (const k of ['honjo', 'ryoke', 'azukari', 'shokan', 'jitou']) assert.ok(kinds.has(k), k);
  const holders = new Set(rightsOf(w, e.id).filter((r) => ['azukari', 'shokan', 'jitou'].includes(r.kind)).map((r) => r.holderId));
  assert.equal(holders.size, 3, '預所・荘官・地頭はそれぞれ別の持ち主');
  const sh = (w.appointments ?? []).find((a) => a.officeType === 'shokan' && a.jurisdictionId === e.id && a.status === 'active');
  assert.equal(sh.authority, 'manor_lord', '荘官は荘園領主の任命');
  assert.equal(e.landType, 'shoen');
});

test('11 地頭が年貢を徴収し、所定分を本所へ納め、得分を得る', async () => {
  const w = await w1200();
  const e = w.estates.estate_sagami_oba;
  grantJitou(w, e.id, 'person', Y, w.calendar);
  const res = estateIncome(w, e, { year: 1200, month: 10 }, null);
  const lord = res.filter((x) => x.right.kind === 'honjo').reduce((s, x) => s + x.amount, 0);
  const jito = res.filter((x) => x.right.kind === 'jitou').reduce((s, x) => s + x.amount, 0);
  assert.ok(lord > 0 && jito > 0);
  assert.ok(e.ledger.toLord > 0 && e.ledger.jitoTokubun > 0 && e.ledger.collected > e.ledger.toLord);
});

test('12 地頭請・押領・和与・下地中分を選んで処理できる', async () => {
  const w = await w1200();
  const e = w.estates.estate_sagami_oba;
  grantJitou(w, e.id, 'person', Y, w.calendar);
  w.player.wealth = 500;
  withholdTribute(w, e.id, w.calendar);
  for (const m of [9, 10, 11]) estateIncome(w, e, { year: 1200, month: m }, null);
  assert.ok(e.arrears > 0, '押領で未納が積み上がる');
  settleWayo(w, e.id, w.calendar);
  assert.equal(e.arrears, 0);
  e.honjoRelation = 100;
  let ok = false;
  for (let i = 0; i < 10 && !ok; i++) ok = /成立/.test(contractUkesho(w, e.id, w.calendar)[0].text);
  assert.ok(ok);
  assert.equal(e.jitoMode, 'ukesho');
  assert.equal(effectiveRight(w, e.id).holderId, Y, '地頭請で現地支配が強まる');
  e.jitoMode = 'oryo';
  e.arrears = 30;
  e.honjoRelation = 0;
  let split = false;
  for (let i = 0; i < 10 && !split; i++) split = /下地中分され/.test(partitionChubun(w, e.id, w.calendar)[0].text);
  assert.ok(split);
  assert.ok(w.estates[`${e.id}_chubun`]);
  assert.ok(!rightsOf(w, `${e.id}_chubun`).some((r) => r.kind === 'honjo'), '地頭方には本所の権利がない');
});

test('13 守護は大犯三箇条が中心で、国司の行政権や所領の権利を奪わない', async () => {
  const w = advanceTo(await newWorld(2), 1186, 1).world;
  const o = w.offices.office_shugo_kazusa;
  assert.ok(o.powers.includes('taibon_sankajo'));
  assert.equal(o.authority.admin, 0);
  assert.equal(o.authority.finance, 0);
  const before = JSON.stringify((w.landRights ?? []).filter((r) => !r.end));
  grantTitle(w, 'person_chiba_tsunetane', 'shimousa_kami', w.calendar);
  setHolder(w, o, Y, w.calendar, 'appointed');
  assert.equal(JSON.stringify((w.landRights ?? []).filter((r) => !r.end)), before, '所領の権利は変わらない');
  assert.ok(hasTitle(w.persons.person_chiba_tsunetane, 'shimousa_kami'), '国司は別の人のまま');
});

test('14 侍所・公文所・問注所・政所・執権・連署・評定衆は成立時期に応じて置かれる', async () => {
  let w = await newWorld(3);
  w = advanceTo(w, 1184, 9).world;
  assert.ok(w.offices.office_samurai_betto.active);
  assert.ok(!w.offices.office_kumonjo_betto.active && !w.offices.office_monchujo_shitsuji.active);
  w = advanceTo(w, 1185, 1).world;
  assert.ok(w.offices.office_kumonjo_betto.active && w.offices.office_monchujo_shitsuji.active);
  w = advanceTo(w, 1191, 2).world;
  assert.ok(w.offices.office_mandokoro_betto.active && !w.offices.office_kumonjo_betto.active, '公文所は政所に改められる');
  assert.ok(!w.offices.office_shikken.active);
  w = advanceTo(w, 1204, 1).world;
  assert.ok(w.offices.office_shikken.active);
  assert.ok(!w.offices.office_rensho.active && !w.offices.office_hyojoshu.active);
});

test('15 尼将軍は正式な官職ではなく、政子の権威・人脈・後見・御家人を動かす力として働く', async () => {
  const w = await w1200();
  assert.ok(!Object.values(w.offices).some((o) => /尼将軍/.test(o.name)));
  assert.ok(!(w.appointments ?? []).some((r) => /尼将軍/.test(r.label ?? '')));
  const a = masakoAuthority(w);
  assert.ok(a.value > 30 && a.sources.some((s) => s.includes('頼朝の正室')));
  setRelation(w, MASAKO, Y, { trust: 90, affection: 90, obligation: 40, grudge: 0, wariness: 0 }, w.calendar);
  const kd = 'person_minamoto_yoriie';
  const before = getRelation(w, 'person_miura_yoshimura', kd).trust;
  askMasako(w, 'rally', w.calendar);
  assert.ok(getRelation(w, 'person_miura_yoshimura', kd).trust > before, '御家人への呼びかけ');
  // 承久の乱の院宣が下れば、政子は自ら檄を飛ばす
  w.eventState.flags.jokyu_decree = { year: 1221, month: 5 };
  const msgs = [];
  stepMasako(w, w.calendar, (t) => msgs.push(t));
  assert.ok(w.eventState.flags.masako_speech);
  assert.ok(msgs.some((t) => t.includes('檄')));
});

test('16 兼任すると政務の負担が生じ、中枢を握れば権力集中への警戒が起きる', async () => {
  let w = await w1200();
  const d = w.calendar;
  setHolder(w, w.offices.office_samurai_betto, Y, d, 'appointed');
  setHolder(w, w.offices.office_mandokoro_betto, Y, d, 'appointed');
  setHolder(w, w.offices.office_shugo_hitachi, Y, d, 'appointed');
  const load = workloadOf(w, Y);
  assert.equal(load.posts, 3);
  assert.equal(load.concentration, true);
  const r = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
  w = r.world;
  assert.equal(w.player.actionPoints, w.player.maxActionPoints - 1, '行動回数が1減る');
  assert.ok(r.notices.some((n) => /中枢の職/.test(n.text)), '警戒の知らせ');
});

test('17 v1.0〜v1.1以前（schema 9）のセーブを移行しても、人物・所領・関係が失われない', async () => {
  const sc = await scenario();
  const w = await w1200();
  const old = deepClone(w);
  delete old.appointments;
  delete old.documents;
  delete old.orders;
  for (const e of Object.values(old.estates)) {
    delete e.landType;
    delete e.honjoKind;
    delete e.annualTribute;
  }
  old.meta.schemaVersion = 9;
  const { world: m } = migrateWorld(old, { scenario: sc });
  assert.equal(m.meta.schemaVersion, SCHEMA_VERSION);
  assert.equal(Object.keys(m.persons).length, Object.keys(w.persons).length);
  assert.equal(m.landRights.length, w.landRights.length);
  assert.deepEqual(m.relations, w.relations);
  assert.ok(m.appointments.some((a) => a.officeType === 'bakufu_office' && a.status === 'active'), '在任中の役職が台帳に起こされる');
  assert.ok(Object.values(m.estates).every((e) => e.landType));
  assert.deepEqual(validateWorld(m).errors, []);
  const r = advanceTo(m, 1201, 1).world;
  assert.deepEqual(validateWorld(r).errors, []);
});
