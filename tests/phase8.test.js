// Phase 8：朝廷・院政・官位・イベント分岐
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo, scenario } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { deepClone } from '../js/engine/world.js';
import { SCHEMA_VERSION } from '../js/engine/constants.js';
import { validateWorld } from '../js/engine/validate.js';
import { buildEnvelope, openEnvelope } from '../js/engine/save.js';
import { migrateWorld } from '../js/engine/migration.js';
import { setRelation } from '../js/engine/relations.js';
import { judgeCommand } from '../js/engine/politics.js';
import { effectiveRight } from '../js/engine/economy.js';
import {
  chitenId, courtAllowsSupremacy, courtGift, courtHeads, emperorId, hasTitle, kokushiIncome, requestTitle, subordination,
} from '../js/engine/court.js';
import { chooseEventOption, eventDefs, pendingDecisions } from '../js/engine/events.js';

const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
const Y = 'person_hojo_yoshitoki';

let cache1200 = null;
async function world1200() {
  if (!cache1200) cache1200 = advanceTo(await newWorld(4), 1200, 1).world;
  return deepClone(cache1200);
}

test('イベント定義は仕様書13-2の必須項目を持つ', async () => {
  await scenario();
  const defs = eventDefs();
  assert.ok(defs.length >= 25);
  for (const d of defs) {
    assert.ok(d.id && d.name, d.id);
    assert.ok(d.from || d.afterEvent, `${d.id}：発生可能期間`);
    assert.ok(Array.isArray(d.requires), `${d.id}：前提条件`);
    assert.ok(Array.isArray(d.persons), `${d.id}：関係人物`);
    assert.ok(Array.isArray(d.houses), `${d.id}：関係勢力`);
    assert.ok(d.outcomes?.length, `${d.id}：結果`);
    assert.ok(d.outcomes.some((o) => o.historical), `${d.id}：史実の結果`);
    assert.ok(d.history?.certainty && d.history?.text, `${d.id}：史実参照`);
    for (const c of d.choices ?? []) assert.ok(c.id && c.label);
    if (d.choices?.length) assert.ok(d.choices.some((c) => c.id === d.defaultChoice), `${d.id}：既定の選択`);
  }
});

test('義時が関わる出来事は前の月に予告され、選んだ態度が結果に記録される', async () => {
  let w = await newWorld(1);
  w = advanceTo(w, 1180, 7).world;
  const pend = pendingDecisions(w);
  const ishi = pend.find((d) => d.eventId === 'ishibashiyama');
  assert.ok(ishi, '石橋山の戦いが予告される');
  assert.ok(ishi.choices.length >= 3);
  chooseEventOption(w, 'ishibashiyama', 'yoritomo');
  assert.throws(() => chooseEventOption(w, 'ishibashiyama', 'nope'));
  w = step(w).world;
  const st = w.eventState.events.ishibashiyama;
  assert.equal(st.status, 'resolved');
  assert.equal(st.choice, 'yoritomo');
  assert.ok(w.log.some((l) => l.type === 'event' && l.text.includes('石橋山') && l.text.includes('義時の選択')));
});

test('選択が分岐の確率を変える：兄・宗時を守れば宗時が生き延びやすい', async () => {
  const survive = async (choice) => {
    let n = 0;
    for (let seed = 1; seed <= 30; seed++) {
      let w = advanceTo(await newWorld(seed), 1180, 7).world;
      chooseEventOption(w, 'ishibashiyama', choice);
      w = step(w).world;
      if (w.persons.person_hojo_munetoki.status === 'alive') n++;
    }
    return n;
  };
  const hist = await survive('retreat');
  const save = await survive('munetoki');
  assert.ok(save > hist + 5, `宗時の生存：史実の道 ${hist}/30・兄を守る ${save}/30`);
});

test('⑪ 前提の人物が死亡・失脚していれば、史実の事件は起きず代替の歴史になる', async () => {
  const base = await world1200();
  // 比企能員が先に亡くなっていれば比企能員の変は起きず、頼家は幽閉されない
  const w = deepClone(base);
  w.persons.person_hiki_yoshikazu.status = 'dead';
  w.persons.person_hiki_yoshikazu.death = { year: 1200, month: 1, kind: 'natural', historical: false };
  const r = advanceTo(w, 1205, 1).world;
  assert.equal(r.eventState.events.hiki_incident.outcome, 'lapsed');
  assert.ok(['alt:free'].includes(r.eventState.events.yoriie_end.outcome));
  const yoriie = r.persons.person_minamoto_yoriie;
  assert.ok(yoriie.status === 'alive' || yoriie.death.kind === 'natural', '頼家は修禅寺で殺されない');
  assert.ok(!yoriie.confined);
  assert.equal(validateWorld(r).errors.length, 0);
});

test('朝廷と幕府の関係は義時の行動とは独立に変化し、院・天皇・摂関も交代する', async () => {
  const w = await newWorld(4);
  const start = deepClone(w.court.metrics);
  assert.equal(emperorId(w), 'person_antoku');
  assert.equal(chitenId(w), 'person_takakura');
  const w1200 = await world1200();
  const m = w1200.court.metrics;
  // 何もしなくても、平家滅亡・文治の勅許などで軍事的優位と人事への介入が上がり、朝廷の自立性は下がる
  assert.ok(m.military > start.military + 30);
  assert.ok(m.appointments > start.appointments + 20);
  assert.ok(m.autonomy < start.autonomy - 30);
  assert.equal(emperorId(w1200), 'person_tsuchimikado');
  assert.equal(chitenId(w1200), 'person_gotoba'); // 1198年から後鳥羽院政
  assert.ok(w1200.log.some((l) => l.type === 'court' && l.text.includes('院政')));
  // 野心ある後鳥羽院のもとで、鎌倉殿が幼い・不在なら反幕府派は結束を強める
  const a = deepClone(w1200);
  const b = deepClone(w1200);
  b.kamakuraLordId = null;
  b.houses.house_minamoto_kawachi.headId = null;
  const ra = advanceTo(a, 1202, 1).world;
  const rb = advanceTo(b, 1202, 1).world;
  assert.ok(rb.court.metrics.antiBakufu > ra.court.metrics.antiBakufu, `鎌倉殿不在 ${rb.court.metrics.antiBakufu} > 在 ${ra.court.metrics.antiBakufu}`);
});

test('朝廷への献上は対象の項目だけを動かし、繰り返すと効果が薄れる', async () => {
  const w = await world1200();
  const before = deepClone(w.court.metrics);
  courtGift(w, 'regent', w.calendar);
  assert.ok(w.court.metrics.regent > before.regent);
  assert.equal(w.court.metrics.military, before.military);
  const g1 = w.court.metrics.regent - before.regent;
  const mid = w.court.metrics.regent;
  courtGift(w, 'regent', w.calendar);
  assert.ok(w.court.metrics.regent - mid < g1);
});

test('官位：鎌倉殿の推挙が要り、国司に任じられても所領の支配は変わらない', async () => {
  const w = await world1200();
  const kd = 'person_minamoto_yoriie';
  // 推挙を得られない
  setRelation(w, kd, Y, { trust: 0, affection: 0, loyalty: 0, fear: 0, wariness: 80, obligation: 0, grudge: 60 }, w.calendar);
  const n1 = requestTitle(w, 'musashi_kami', w.calendar);
  assert.match(n1[0].text, /推挙しなかった/);
  assert.ok(!hasTitle(w.persons[Y], 'musashi_kami'));
  // 推挙があり、朝廷も応じる状況
  setRelation(w, kd, Y, { trust: 95, affection: 90, loyalty: 60, fear: 10, wariness: 0, obligation: 60, grudge: 0 }, w.calendar);
  const rightsBefore = Object.keys(w.estates).filter((id) => w.estates[id].province === '武蔵国').map((id) => JSON.stringify(effectiveRight(w, id)));
  Object.assign(w.court.metrics, { appointments: 100, courtiers: 100, cloistered: 100, antiBakufu: 0 });
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) ok = /任じられた/.test(requestTitle(w, 'musashi_kami', w.calendar)[0].text);
  assert.ok(ok, '任官できる');
  assert.ok(hasTitle(w.persons[Y], 'musashi_kami'));
  assert.ok(kokushiIncome(w, Y) > 0, '国司の得分');
  const rightsAfter = Object.keys(w.estates).filter((id) => w.estates[id].province === '武蔵国').map((id) => JSON.stringify(effectiveRight(w, id)));
  assert.deepEqual(rightsAfter, rightsBefore, '武蔵国の所領の実効支配は変わらない');
});

test('天皇・院は処分の対象にできない', async () => {
  const w = await world1200();
  const j = judgeCommand(w, 'tsuitou', 'person_gotoba');
  assert.equal(j.mode, 'impossible');
});

test('影響力の第7段階には朝廷の従属が要る', async () => {
  const w = await world1200();
  Object.assign(w.court.metrics, { emperor: 20, cloistered: 20, courtiers: 20, regent: 20, appointments: 40, military: 60, autonomy: 50, antiBakufu: 50 });
  assert.equal(courtAllowsSupremacy(w), false);
  Object.assign(w.court.metrics, { emperor: 80, cloistered: 80, courtiers: 80, regent: 80, appointments: 90, military: 95, autonomy: 10, antiBakufu: 10 });
  assert.ok(subordination(w) >= 70);
  assert.equal(courtAllowsSupremacy(w), true);
});

test('承久の乱：朝廷の反幕府派が強ければ起き、弱ければ起きない', async () => {
  const base = advanceTo(await world1200(), 1221, 4).world;
  if (base.gameOver || base.persons.person_gotoba.status !== 'alive') return; // この歴史では前提が崩れている
  // 院と鎌倉の緊張が高い歴史
  const hot = deepClone(base);
  Object.assign(hot.court.metrics, { antiBakufu: 90, autonomy: 90, cloistered: 0, emperor: 0, regent: 0, courtiers: 0 });
  let w = step(hot).world; // 1221-5：院宣
  assert.equal(w.eventState.events.jokyu_war?.outcome, 'decree');
  assert.ok(pendingDecisions(w).some((d) => d.eventId === 'jokyu_battle'));
  chooseEventOption(w, 'jokyu_battle', 'march');
  w = step(w).world; // 1221-6：決戦
  const out = w.eventState.events.jokyu_battle.outcome;
  assert.ok(['bakufu_victory', 'court_victory', 'truce'].includes(out));
  if (out === 'bakufu_victory') {
    w = advanceTo(w, 1221, 8).world;
    assert.ok(w.persons.person_gotoba.exiled);
    assert.equal(emperorId(w), 'person_go_horikawa');
    assert.ok(w.offices.office_rokuhara.active);
    assert.ok(subordination(w) >= 60);
  }
  // 院と鎌倉の関係が良い歴史
  const calm = deepClone(base);
  Object.assign(calm.court.metrics, { antiBakufu: 5, autonomy: 10, cloistered: 90 });
  const c = advanceTo(calm, 1224, 1).world;
  assert.notEqual(c.eventState.events.jokyu_war?.outcome, 'decree');
  if (!c.gameOver) assert.equal(c.eventState.events.jokyu_war?.outcome, 'lapsed');
});

test('旧セーブ（schema 7）の移行：過ぎた史実イベントと官位を引き継ぐ', async () => {
  const sc = await scenario();
  let w = advanceTo(await newWorld(4), 1191, 1).world;
  // Phase 8 以前のセーブを再現
  const old = deepClone(w);
  delete old.court;
  delete old.kamakuraLordId;
  old.eventState = { fired: old.eventState.fired };
  for (const p of Object.values(old.persons)) {
    delete p.courtRank;
    delete p.courtTitles;
    delete p.courtHistory;
    if (p.historicalDeath) delete p.historicalDeath.eventId;
  }
  for (const id of ['person_kujo_yoritsune', 'person_saionji_kintsune', 'person_go_horikawa']) delete old.persons[id];
  old.meta.schemaVersion = 7;
  const { world: m } = migrateWorld(old, { scenario: sc });
  assert.equal(m.meta.schemaVersion, SCHEMA_VERSION);
  assert.ok(m.court?.metrics);
  assert.ok(m.persons.person_kujo_yoritsune);
  assert.equal(m.eventState.events.dannoura.status, 'resolved');
  assert.ok(m.eventState.flags.heike_fallen);
  assert.equal(m.persons.person_minamoto_yoritomo.courtRank, 'sho2');
  assert.equal(m.persons.person_minamoto_sanetomo.historicalDeath.eventId, 'sanetomo_assassination');
  assert.deepEqual(validateWorld(m).errors, []);
  const r = advanceTo(m, 1193, 1).world;
  assert.deepEqual(validateWorld(r).errors, []);
});

test('長期進行：1180年から義時の死まで、朝廷とイベント込みで整合しセーブ往復できる', async () => {
  const w = advanceTo(await newWorld(8), 1225, 1).world;
  assert.ok(w.gameOver, '義時の生涯が終わる');
  assert.deepEqual(validateWorld(w).errors, []);
  const resolved = Object.values(w.eventState.events).filter((e) => e.status === 'resolved').length;
  assert.ok(resolved >= 15);
  const env = buildEnvelope(w, { kind: 'manual', label: 't', now: '2026-11-30T00:00:00Z', compress: true });
  const back = openEnvelope(typeof env === 'string' ? env : JSON.stringify(env));
  const bw = back.world ?? back;
  assert.deepEqual(bw.court.metrics, w.court.metrics);
  assert.deepEqual(bw.eventState.events, w.eventState.events);
  assert.ok(courtHeads(bw).emperor);
});
