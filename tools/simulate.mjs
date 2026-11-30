// バランス確認用のシミュレーション（Phase 9）。
// 何もしない義時（passive）と、筋の良い方針で動く義時（active）を、1180年から義時の死まで遊ばせて評価を比べる。
// 使い方： node tools/simulate.mjs [seeds=8] [strategy=both|passive|active]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScenario } from '../js/engine/scenario.js';
import { createWorld } from '../js/engine/world.js';
import { advanceMonth } from '../js/engine/monthly.js';
import { monthKey } from '../js/engine/calendar.js';
import { reserveAction, actionBlocker } from '../js/engine/actions.js';
import { pendingDecisions, chooseEventOption } from '../js/engine/events.js';
import { designateHeir } from '../js/engine/houses.js';
import { influence, kamakuraDono, appointer } from '../js/engine/politics.js';
import { majorGokenin, evaluate } from '../js/engine/evaluation.js';
import { willingness } from '../js/engine/relations.js';
import { requestableTitles } from '../js/engine/court.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sc = await loadScenario(path.join(root, 'data/scenario_1180'), async (p) => JSON.parse(await readFile(p, 'utf8')));

// active の方針：史実で義時がとった態度か、より慎重な態度
const PREF = {
  yamaki_raid: 'follow', ishibashiyama: 'retreat', boso_muster: 'chiba', oba_fate: 'silent', ito_end: 'silent',
  hirotsune_purge: 'obey', dannoura: 'join', yoshitsune_rift: 'support', oshu_campaign: 'join', yoritomo_jouraku: 'accompany',
  kenkyu_seihen: 'support', kagetoki_fall: 'sign', hiki_incident: 'strike', yoriie_end: 'silent', hatakeyama_revolt: 'obey',
  maki_incident: 'masako', wada_battle: 'miura', sanetomo_assassination: 'illness', jokyu_battle: 'march',
};

function tryReserve(w, id, params = {}) {
  if (w.player.actionPoints <= 0) return false;
  if (actionBlocker(w, { actionId: id, ...params })) return false;
  try {
    reserveAction(w, id, params);
    return true;
  } catch {
    return false;
  }
}

function activeTurn(w) {
  for (const d of pendingDecisions(w)) {
    const c = PREF[d.eventId];
    if (c && d.choices.some((x) => x.id === c && x.available)) chooseEventOption(w, d.eventId, c);
  }
  const pid = w.player.personId;
  const me = w.persons[pid];
  if (me.status !== 'alive' || !me.adult) return;
  const h = w.houses.house_hojo_main;
  if (h.headId === pid && !h.heirId && w.persons.person_hojo_yasutoki?.status === 'alive' && w.persons.person_hojo_yasutoki.adult) designateHeir(w, h.id, 'person_hojo_yasutoki');
  const lv = influence(w).level;
  const wealth = w.player.wealth ?? 0;
  const m = w.court?.metrics;
  // 朝廷：反幕府派が強まれば院に献上し、様子を探る
  if (m && lv >= 3 && wealth > 80) {
    const t = ['chiten', 'regent', 'courtiers', 'emperor'].sort((a, b) => m[{ chiten: 'cloistered', regent: 'regent', courtiers: 'courtiers', emperor: 'emperor' }[a]] - m[{ chiten: 'cloistered', regent: 'regent', courtiers: 'courtiers', emperor: 'emperor' }[b]])[0];
    tryReserve(w, 'court_gift', { target: t });
  }
  if (m && lv >= 5 && m.antiBakufu < 35 && w.calendar.month === 6) tryReserve(w, 'court_pressure');
  if (lv >= 2 && wealth > 60 && w.calendar.month === 3) {
    const t = requestableTitles(w)[0];
    if (t) tryReserve(w, 'court_title', { titleId: t.id });
  }
  if (lv >= 2 && w.calendar.month === 9) tryReserve(w, 'court_envoy');
  // 有力御家人のうち、義時に冷たい者を訪ね、贈る
  const cold = majorGokenin(w).filter((p) => p.location === me.location || true).sort((a, b) => willingness(w, a.id, pid) - willingness(w, b.id, pid));
  if (cold.length && wealth > 40) tryReserve(w, 'gift', { targetId: cold[0].id });
  if (cold.length) tryReserve(w, 'visit', { targetId: cold[Math.min(1, cold.length - 1)].id });
  if (w.calendar.month === 12) tryReserve(w, 'request_reward');
  if (wealth > 100) tryReserve(w, 'recruit');
  tryReserve(w, 'serve');
  tryReserve(w, 'household_duty');
}

async function play(seed, strategy) {
  let w = createWorld(sc, { seed, now: '2026-11-30T00:00:00.000Z' });
  const lv = {};
  while (!w.gameOver && w.calendar.year < 1240) {
    if (strategy === 'active') activeTurn(w);
    w = advanceMonth(w, { expectedMonthKey: monthKey(w.calendar) }).world;
    const l = influence(w).level;
    lv[l] ??= w.calendar.year;
  }
  const g = w.gameOver;
  if (process.env.DEBUG) {
    const r = w.persons[w.player.personId].status === 'alive' ? w.player.personId : null;
    const pre = w.persons[w.player.personId];
    console.log('   死因', pre.death?.cause, '／御家人', majorGokenin(w).length, '／家督', w.houses.house_hojo_main.headId, '後継', w.houses.house_hojo_main.heirId);
    const ev = evaluate(w);
    for (const [k, v] of Object.entries(ev.items)) console.log('    ', k, v.value, v.notes.join('／'));
  }
  return { seed, strategy, end: g?.date?.year, reason: g?.reason, cleared: !!g?.cleared, ev: g?.evaluation ?? evaluate(w).items, lv, wealth: Math.round(w.player.wealth) };
}

const n = Number(process.argv[2] ?? 8);
const which = process.argv[3] ?? 'both';
for (const strategy of which === 'both' ? ['passive', 'active'] : [which]) {
  const rows = [];
  for (let s = 1; s <= n; s++) rows.push(await play(s, strategy));
  const avg = {};
  for (const k of ['court', 'stability', 'control', 'base', 'hojo']) avg[k] = Math.round(rows.reduce((a, r) => a + (r.ev?.[k] ?? 0), 0) / rows.length);
  console.log(`== ${strategy}：クリア ${rows.filter((r) => r.cleared).length}/${n}・天寿 ${rows.filter((r) => r.reason === 'natural_death').length}/${n}・平均`, JSON.stringify(avg));
  for (const r of rows) console.log(`  seed ${r.seed} ${r.end} ${r.reason} ${r.cleared ? 'CLEAR' : ''} ${JSON.stringify(r.ev)} 段階到達年 ${JSON.stringify(r.lv)} 資金 ${r.wealth}`);
}
