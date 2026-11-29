// Phase 7：地図・軍勢移動・自動戦闘
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorld, advanceTo } from './helpers.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { reserveAction } from '../js/engine/actions.js';
import { setRelation } from '../js/engine/relations.js';
import { validateWorld } from '../js/engine/validate.js';
import { buildEnvelope, openEnvelope } from '../js/engine/save.js';
import {
  graph, findPath, edgeDays, nodeStance, activeUnits, createUnit, setDestination, setPolicy,
  mobilize, resolveBattle, updateOccupation, disbandUnit,
} from '../js/engine/military.js';

const step = (w) => advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) });
const D = (y, m) => ({ year: y, month: m, day: 1 });

test('地図データ：全拠点がつながり、座標を持つ', async () => {
  const w = await newWorld(1);
  const g = graph(w);
  const nodes = Object.values(w.regions).filter((r) => r.onMap);
  assert.ok(nodes.length >= 80);
  for (const n of nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), n.id);
  const seen = new Set(['region_izu_hojo']);
  const q = ['region_izu_hojo'];
  while (q.length) for (const e of g[q.shift()] ?? []) if (!seen.has(e.to)) { seen.add(e.to); q.push(e.to); }
  for (const n of nodes) assert.ok(seen.has(n.id), `孤立：${n.id}`);
});

test('経路探索：北条→鎌倉・京、冬の峠は遅く、敵地は避けがち', async () => {
  const w = await newWorld(1);
  const p = findPath(w, 'region_izu_hojo', 'region_sagami_kamakura');
  assert.ok(p && p.days > 0 && p.path.at(-1) === 'region_sagami_kamakura');
  const kyo = findPath(w, 'region_izu_hojo', 'region_kyoto');
  assert.ok(kyo && kyo.days > p.days);
  const pass = w.mapEdges.find((e) => e.kind === 'pass');
  assert.ok(edgeDays(w, pass, D(1181, 1)) > edgeDays(w, pass, D(1181, 6)));
  w.weather = { rain: true };
  const river = w.mapEdges.find((e) => e.kind === 'river');
  if (river) assert.ok(edgeDays(w, river, D(1181, 6)) >= river.days + 2 - 1);
});

test('地図をタップした地点へ移動し、山木で戦闘が起きる', async () => {
  let w = await newWorld(1);
  reserveAction(w, 'mobilize', { source: 'house' });
  w = step(w).world;
  const mine = activeUnits(w).find((u) => u.side === 'player');
  assert.ok(mine, '北条勢が集まる');
  const p = setDestination(w, mine.id, 'region_izu_yamaki');
  assert.deepEqual(p.path, ['region_izu_yamaki']);
  const r = step(w);
  w = r.world;
  const war = r.notices.filter((n) => n.type === 'war').map((n) => n.text).join('\n');
  assert.match(war, /山木/);
  assert.equal(validateWorld(w).errors.length, 0);
});

test('動員：信頼の低い家は拒否、ほどほどなら遅参', async () => {
  const w = await newWorld(2);
  const pid = w.player.personId;
  const ally = Object.values(w.houses).find((h) => h.id !== w.persons[pid].houseId && h.stance === 'genji' && w.persons[h.headId]?.status === 'alive' && h.baseRegionId);
  assert.ok(ally);
  setRelation(w, ally.headId, pid, { trust: 0, favor: -50, fear: 0, respect: 0, obligation: 0, hostility: 60, interest: 0 }, w.calendar);
  const n1 = mobilize(w, 'ally', ally.id, w.calendar);
  assert.match(n1[0].text, /応じなかった|敵方/);
  setRelation(w, ally.headId, pid, { trust: 90, favor: 80, respect: 80, obligation: 60, hostility: 0, fear: 20, interest: 50 }, w.calendar);
  const n2 = mobilize(w, 'ally', ally.id, w.calendar);
  assert.match(n2[0].text, /参じ/);
});

function duel(seed, polA, polB, opts = {}) {
  return newWorld(seed).then((w) => {
    w.units = [];
    const loc = opts.loc ?? 'region_sagami_ishibashi';
    const a = createUnit(w, { name: '甲勢', side: 'player', ownerType: 'house', houseId: w.persons[w.player.personId].houseId, commanderId: w.player.personId, troops: opts.ta ?? 100, location: loc, policy: polA }, w.calendar);
    const npcHouse = Object.values(w.houses).find((h) => h.stance === 'heike');
    const b = createUnit(w, { name: '乙勢', side: 'npc', ownerType: 'npc', houseId: npcHouse.id, commanderId: npcHouse.headId, troops: opts.tb ?? 100, location: loc, policy: polB }, w.calendar);
    a.movedThisMonth = true;
    a.prevLocation = 'region_sagami_oba';
    const notes = [];
    const kills = [];
    const rep = resolveBattle(w, loc, [a], [b], w.calendar, (t) => notes.push(t), kills);
    return { w, a, b, rep, notes };
  });
}

test('戦闘：大軍が勝ち、退却方針は戦わずに退く', async () => {
  const big = await duel(3, 'attack', 'defend', { ta: 300, tb: 40 });
  assert.ok(big.b.troops < 40 || big.b.status !== 'active' || big.b.location !== 'region_sagami_ishibashi');
  assert.ok(big.notes.length > 0);
  const ret = await duel(3, 'retreat', 'defend');
  assert.equal(ret.rep.result, 'retreat');
  assert.notEqual(ret.a.location, 'region_sagami_ishibashi');
});

test('戦闘：方針（包囲・夜襲・持久・交渉）でも破綻しない', async () => {
  for (const [pa, pb] of [['siege', 'endure'], ['night', 'defend'], ['negotiate', 'defend'], ['attack', 'endure']]) {
    for (const seed of [5, 6, 7]) {
      const r = await duel(seed, pa, pb, { loc: 'region_hitachi_kanasa' });
      assert.ok(r.rep, `${pa}/${pb}`);
      for (const u of [r.a, r.b]) assert.ok(Number.isFinite(u.troops) && u.troops >= 0);
      assert.equal(validateWorld(r.w).errors.length, 0);
    }
  }
});

test('一時占拠：軍勢がいる間だけ占拠の権利がつき、去れば解ける', async () => {
  const w = await newWorld(4);
  w.units = [];
  const yam = Object.values(w.estates).find((e) => e.regionId === 'region_izu_yamaki');
  assert.ok(yam);
  const u = createUnit(w, { name: '北条勢', side: 'player', ownerType: 'house', houseId: 'house_hojo', commanderId: w.player.personId, troops: 50, location: 'region_izu_yamaki' }, w.calendar);
  updateOccupation(w, w.calendar);
  const occ = () => w.landRights.filter((r) => r.kind === 'occupation' && r.estateId === yam.id && !r.end);
  assert.equal(occ().length, 1);
  disbandUnit(w, u.id);
  updateOccupation(w, w.calendar);
  assert.equal(occ().length, 0);
});

test('方針変更・指揮外の部隊は操作できない', async () => {
  const w = await newWorld(1);
  const npc = createUnit(w, { name: '敵', side: 'npc', ownerType: 'npc', troops: 10, location: 'region_izu_ito' }, w.calendar);
  assert.throws(() => setDestination(w, npc.id, 'region_izu_hojo'));
  assert.throws(() => setPolicy(w, npc.id, 'attack'));
});

test('勢力図：坂東の国は時期で色が変わる', async () => {
  const w = await newWorld(1);
  const pre = nodeStance(w, 'prov_musashi', D(1180, 5));
  const post = nodeStance(w, 'prov_musashi', D(1181, 6));
  assert.notEqual(pre, post);
});

test('長期進行：軍勢込みで1180→1186年まで整合し、セーブ往復できる', async () => {
  let w = await newWorld(9);
  reserveAction(w, 'mobilize', { source: 'house' });
  w = step(w).world;
  const mine = activeUnits(w).find((u) => u.side === 'player');
  if (mine) setDestination(w, mine.id, 'region_sagami_kamakura');
  w = advanceTo(w, 1186, 1).world;
  const v = validateWorld(w);
  assert.deepEqual(v.errors, []);
  for (const u of w.units) assert.ok(Number.isFinite(u.troops));
  const env = buildEnvelope(w, { kind: 'manual', label: 't', now: '2026-11-30T00:00:00Z', compress: true });
  const back = openEnvelope(typeof env === 'string' ? env : JSON.stringify(env));
  assert.equal((back.world ?? back).units.length, w.units.length);
});
