// 画面（UI）。ゲームロジックは js/engine/ にあり、ここでは表示と操作の受け付けのみを行う。

import { GAME_VERSION, SCHEMA_VERSION, ABILITY_LABELS, PERSONALITY_LABELS, CERTAINTY, DEATH_KIND_LABELS } from './engine/constants.js';
import { formatDate, monthKey } from './engine/calendar.js';
import { loadScenario, browserReadJson } from './engine/scenario.js';
import { createWorld, visiblePersons, player } from './engine/world.js';
import { advanceMonth } from './engine/monthly.js';
import { ACTIONS, MANOR_KINDS, reserveAction, cancelAction, canAct, actionBlocker, describeReserved, reservedCost, GIFT_COST, MAX_PERSONAL_RETAINERS, RETAINER_UPKEEP } from './engine/actions.js';
import { getRelation, kinshipLabel, REL_LABELS, MEMORY_LABELS, marriagesOf, spouseIdOf, activeSpouses, vassalsOf, lordsOf, lordOf, willingness } from './engine/relations.js';
import { currentCandidates, guardianOf, proposalBlocker } from './engine/marriage.js';
import { successionCandidates, designateHeir } from './engine/houses.js';
import { activeFactions, factionName, factionsOf, factionLedBy, activeAlliances, potentialFollowers, joinScore, campLeader } from './engine/factions.js';
import { knows, playerStanding } from './engine/npc.js';
import { setOfferChoice } from './engine/actions.js';
import { RIGHT_LABELS, ESTATE_TYPE_LABELS, CERTAINTY_STAGE, rightsOf, effectiveRight, holderName, holdingsOf, annualIncomeOf, bakufuPool, contestableEstates, inspectableEstates, judgeLawsuit } from './engine/economy.js';
import { retainerCap, setRetainerRole } from './engine/actions.js';
import { createMapView } from './ui/map.js';
import { createCourtView } from './ui/court.js';
import { createRecordsView } from './ui/records.js';
import { createInstitutionsView } from './ui/institutions.js';
import { respondOrder } from './engine/orders.js';
import { infoLevelAbout } from './engine/intel.js';
import { chooseEventOption, pendingDecisions } from './engine/events.js';
import { titleText } from './engine/court.js';
import { known, FIELD_LABELS, SOURCE_LABELS, ROLE_LABELS, describeValue, confidence, confidenceLabel, freshnessMonths } from './engine/intel.js';
import { estimatedActionSupport } from './engine/politics.js';
import { influence, judgeCommand, COMMANDS, LEVELS, officesHeld, politicalSupport, distrustSummary, appointer, kamakuraDono, isRestrained } from './engine/politics.js';
import { createSaveManager, wrapLocalStorage } from './engine/save.js';
import { formatAge, displayName, fullDisplayName, birthText, ageAt } from './engine/persons.js';

const SCENARIO_URL = 'data/scenario_1180';

const state = {
  scenario: null,
  world: null,
  saves: null,
  tab: 'home',
  busy: false,
  filters: { q: '', house: '', status: 'alive', office: '', age: '', rel: '', info: '' },
  tlView: 'log',
  bioPerson: null,
  tlFilter: 'all',
};

const $app = document.getElementById('app');
let mapView = null;
let courtView = null;
let recordsView = null;
let instView = null;
const $modal = document.getElementById('modal-root');

// ---------- 小道具 ----------
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), isError ? 6000 : 2600);
}

/** 義時が知っている情報の表示（確度と鮮度つき） */
function knowTag(k) {
  if (!k) return '<span class="tiny muted">情報なし</span>';
  if (k.label === '開発用') return '<span class="kt dev">開発用表示</span>';
  return `<span class="kt c${k.label}" title="情報源：${esc(SOURCE_LABELS[k.rec?.source?.type] ?? '')}">確度${k.label}・${k.months ? `${k.months}か月前` : '今月'}${k.rec?.contradictedBy?.length ? '・矛盾あり' : ''}</span>`;
}

function knownDisposition(w, id) {
  return known(w, id, 'disposition');
}

function cert(c) {
  return c ? `<span class="cert ${esc(c)}" title="${esc(CERTAINTY[c] ?? '')}">${esc(c)}</span>` : '';
}

const TYPE_LABEL = { order: '使者', politics: '政治', age: '時代', event: '史実', decision: '決断', court: '朝廷', war: '合戦', intel: '情報', land: '所領', birth: '誕生', death: '死去', adult: '元服', move: '動向', house: '家', marriage: '婚姻', era: '改元', action: '行動', system: '記録', npc: '人の動き', faction: '派閥', office: '人事' };

function regionName(id) {
  const r = state.world?.regions?.[id];
  return r ? `${r.province} ${r.name}` : '—';
}

function personLink(id) {
  const p = state.world.persons[id];
  if (!p || p.status === 'unborn') return '';
  return `<button class="linkish" data-person="${esc(id)}">${esc(fullDisplayName(p))}</button>`;
}

// ---------- 起動 ----------
async function boot() {
  try {
    state.scenario = await loadScenario(SCENARIO_URL, browserReadJson);
  } catch (e) {
    $app.innerHTML = `<div class="title-screen"><div class="title-card"><h2>シナリオを読み込めませんでした</h2>
      <p class="muted">${esc(e.message)}</p>
      <p class="muted">index.html を直接ダブルクリックで開くと、ブラウザの制限でデータを読み込めません。GitHub Pages で公開するか、フォルダ内で <code>python3 -m http.server</code> を実行して <code>http://localhost:8000</code> を開いてください。</p></div></div>`;
    return;
  }
  try {
    state.saves = createSaveManager(wrapLocalStorage(window.localStorage), { scenario: state.scenario });
  } catch {
    toast('ブラウザの保存領域を使えません。セーブ機能が無効です。', true);
  }
  mapView = createMapView({ state, esc, personLink, toast, render, openModal, closeModal });
  courtView = createCourtView({ state, esc, personLink, cert });
  recordsView = createRecordsView({ state, esc, personLink, cert });
  instView = createInstitutionsView({ state, esc, personLink, cert });
  renderTitle();
}

// ---------- タイトル ----------
function renderTitle() {
  state.world = null;
  const latest = state.saves?.latestPlayable();
  const rec = state.saves?.checkRecovery();
  $app.innerHTML = `
  <div class="title-screen"><div class="title-card">
    ${rec?.needed ? `<div class="banner">前回、月の進行中にゲームが終了したようです（${esc(rec.fromMonth ?? '')}）。処理前の状態から再開できます。
       <div style="margin-top:.5rem"><button class="btn btn-small" data-act="recover">処理前の状態から再開</button>
       <button class="btn btn-small btn-ghost" data-act="dismiss-recover">無視する</button></div></div>` : ''}
    <div class="seal">北条<br>義時</div>
    <div class="title-kicker">治承四年　坂東</div>
    <h1 class="title-main">北条義時<br><span style="font-size:.72em">天下掌握シミュレーション</span></h1>
    <p class="title-sub">1180年、坂東の一武士から始まる。
人を知り、縁を結び、権力を積み上げ、
鎌倉を日本の政治の中心へ。</p>
    <div class="title-actions">
      <button class="btn btn-shu" data-act="new">新しく始める</button>
      <button class="btn" data-act="continue" ${latest ? '' : 'disabled'}>続きから${latest ? `（${esc(latest.inGameDateText)}）` : ''}</button>
      <button class="btn" data-act="open-saves" ${state.saves ? '' : 'disabled'}>セーブデータを選ぶ</button>
      <label class="btn" style="cursor:pointer">ファイルから読み込む<input type="file" accept=".json,application/json" data-act="import" hidden></label>
    </div>
    <div class="title-foot">Version ${esc(GAME_VERSION)}（仕様書 v1.1：官職・幕府機構・荘園公領制）<br>
    人物の能力値・性格はゲームバランス用の仮置きで、史実の評価ではありません。</div>
  </div></div>`;
}

function startNew() {
  state.map = null;
  const seed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
  state.world = createWorld(state.scenario, { seed });
  state.tab = 'home';
  try {
    state.saves?.saveAuto(state.world);
  } catch (e) {
    toast(e.message, true);
  }
  render();
}

function loadSlot(slot) {
  try {
    const r = state.saves.load(slot);
    state.world = r.world;
    state.map = null;
    state.tab = 'home';
    closeModal();
    render();
    if (r.restoredFromBackup) toast(`セーブが破損していたため、バックアップから復元しました（${r.error}）`, true);
    else if (r.migrated) toast('旧バージョンのセーブデータを変換して読み込みました（原本は保管済み）');
    else toast('読み込みました');
  } catch (e) {
    toast(e.message, true);
  }
}

// ---------- ゲーム画面 ----------
const TABS = [
  { id: 'home', label: '本拠' },
  { id: 'map', label: '地図' },
  { id: 'family', label: '家・婚姻' },
  { id: 'politics', label: '政治・派閥' },
  { id: 'court', label: '朝廷' },
  { id: 'land', label: '所領・経済' },
  { id: 'intel', label: '情報' },
  { id: 'people', label: '人物一覧' },
  { id: 'timeline', label: '年表・記録' },
  { id: 'saves', label: 'セーブ管理' },
  { sep: true },
];

function render() {
  const w = state.world;
  if (!w) return renderTitle();
  const ap = w.player.actionPoints;
  const max = w.player.maxActionPoints;
  $app.innerHTML = `
  <div class="game">
    <header class="topbar">
      <span class="game-name">北条義時</span>
      <span class="date">${esc(formatDate(w.calendar))}</span>
      <span class="ap" title="影響力（7段階）">影響力 第${influence(w).level}段階・${esc(influence(w).label)}</span>
      <span class="ap">資金 ${w.player.wealth ?? 0}貫${reservedCost(w) ? `<small>（予定 −${reservedCost(w)}）</small>` : ''}</span>
      <span class="ap">行動可能数<span class="ap-dots">${Array.from({ length: max }, (_, i) => `<i class="${i < ap ? 'on' : ''}"></i>`).join('')}</span></span>
      <span class="spacer"></span>
      <button class="btn btn-small" data-act="to-title">タイトルへ</button>
      <button class="btn btn-small" data-act="advance-year" ${w.gameOver || state.busy ? 'disabled' : ''} title="12か月分まとめて進めます（予約行動は最初の月のみ）">1年進める</button>
      <button class="btn btn-shu" data-act="advance" ${w.gameOver || state.busy ? 'disabled' : ''}>次の月へ</button>
    </header>
    <div class="body">
      <nav class="nav">
        ${TABS.map((t) =>
          t.sep
            ? '<hr>'
            : `<button data-tab="${t.id}" class="${state.tab === t.id ? 'active' : ''}" ${t.phase ? 'disabled' : ''}>${esc(t.label)}${t.phase ? `<small>Phase ${t.phase}</small>` : ''}</button>`
        ).join('')}
      </nav>
      <main class="main">${renderTab()}</main>
    </div>
  </div>`;
  if (state.tab === 'map') mapView.attach();
  if (w.gameOver && !state.endingShown) {
    state.endingShown = true;
    showEnding();
  }
}

function renderTab() {
  switch (state.tab) {
    case 'people': return renderPeople();
    case 'timeline': return renderTimeline();
    case 'saves': return renderSaves();
    case 'family': return renderFamily();
    case 'politics': return renderPolitics();
    case 'land': return renderLand();
    case 'intel': return renderIntel();
    case 'map': return mapView.render();
    case 'court': return courtView.render();
    default: return renderHome();
  }
}

function statBars(stats, labels, cls = '') {
  return `<div class="bars">${Object.entries(labels)
    .filter(([k]) => stats[k] != null)
    .map(([k, label]) => `<div class="bar ${cls}"><span>${esc(label)}</span><span class="track"><span class="fill" style="width:${Math.max(0, Math.min(100, stats[k]))}%"></span></span><span class="v">${stats[k]}</span></div>`)
    .join('')}</div>`;
}

function renderHome() {
  const w = state.world;
  const p = player(w);
  const house = w.houses[p.houseId];
  const head = house?.headId ? w.persons[house.headId] : null;
  const act = canAct(w);
  const hojo = visiblePersons(w).filter((x) => x.houseId === 'house_hojo_main' && x.status === 'alive' && x.id !== p.id);

  return `
  <div class="grid-home">
    <div class="stack">
      <section class="card">
        <div class="portrait"><div class="kamon">義</div><div>
          <div class="nm">${esc(p.name)}</div>
          <div class="muted">${esc(p.commonName ? `通称 ${p.commonName}` : '')}　${esc(formatAge(p, w.calendar))}</div></div></div>
        <dl class="kv">
          <dt>所属</dt><dd>${esc(house?.name ?? '—')}（当主：${head ? personLink(head.id) : '不在'}）</dd>
          <dt>立場</dt><dd>北条家の一族。家の命令権はない</dd>
          <dt>所在</dt><dd>${esc(regionName(p.location))}</dd>
          <dt>状態</dt><dd>${p.status === 'alive' ? '健在' : '死去'}</dd>
        </dl>
        ${statBars(p.stats, ABILITY_LABELS)}
        <div class="tiny" style="margin-top:.6rem">経験は行動で蓄積し、100に達すると能力が1上がります。</div>
      </section>
      <section class="card">
        <div class="card-head"><h3>北条家の人々</h3></div>
        <ul class="notices">${hojo.map((x) => `<li>${personLink(x.id)}　<span class="muted">${esc(formatAge(x, w.calendar))}</span></li>`).join('') || '<li class="muted">—</li>'}</ul>
      </section>
    </div>
    <div class="stack">
      ${instView.ordersCard({ compact: true })}
      ${courtView.decisionsCard()}
      <section class="card">
        <div class="card-head"><h3>今月の行動</h3><span class="muted">残り ${w.player.actionPoints} / ${w.player.maxActionPoints}</span></div>
        ${act.ok ? '' : `<div class="locked">${esc(act.reason)}</div>`}
        ${actionGroups(w, act)}
        <div class="reserved">${w.player.reservedActions.map((r, i) => `<span class="chip">${esc(describeReserved(w, r))}<button data-cancel="${i}" title="取り消す">×</button></span>`).join('') || '<span class="muted">予定された行動はありません。「次の月へ」で実行されます。</span>'}</div>
        <p class="tiny" style="margin-top:.8rem">縁談の打診は「家・婚姻」、派閥への参加は「政治・派閥」、軍勢の移動は「地図」、官位と朝廷工作は「朝廷」から行えます。</p>
      </section>
      <section class="card">
        <div class="card-head"><h3>知らせ</h3><span class="muted">${esc(formatDate(w.calendar))}</span></div>
        ${noticeList(w.notifications)}
      </section>
    </div>
  </div>`;
}

const GROUPS = [
  ['self', '自己研鑽'],
  ['social', '人との交わり'],
  ['house', '家中'],
  ['marriage', '縁談'],
  ['politics', '政治'],
  ['land', '所領'],
  ['intel', '情報'],
  ['war', '軍事（移動・戦闘は「地図」で）'],
  ['court', '朝廷（官位・献上は「朝廷」で）'],
  ['command', '処分（実行判定つき）'],
];

function actionGroups(w, act) {
  const noAp = !act.ok || w.player.actionPoints <= 0;
  return GROUPS.map(([cat, label]) => {
    const defs = Object.values(ACTIONS).filter((a) => a.category === cat && !['candidate', 'negotiation', 'faction'].includes(a.target) && a.id !== 'found_faction');
    if (!defs.length) return '';
    return `<div class="tiny" style="margin:.6rem 0 .3rem">${esc(label)}</div><div class="actions">${defs
      .map((a) => {
        const attr = a.target === 'courtTitle' || a.target === 'courtActor' ? 'data-tab="court"' : a.target === 'mobilize' ? 'data-map-mobilize="1"' : a.target === 'estate' ? `data-tab="land"` : a.target === 'person' ? `data-pick="${a.id}"` : a.target === 'command' ? `data-cmd-pick="${a.id}"` : a.target === 'office' ? 'data-recommend-open="1"' : `data-action="${a.id}"`;
        const err = !a.target && !noAp ? actionBlocker(w, { actionId: a.id }) : null;
        return `<button class="action" ${attr} ${noAp || err ? 'disabled' : ''} title="${esc(err ?? '')}"><b>${esc(a.name)}${a.target ? ' …' : ''}</b><span>${esc(err ?? a.description)}</span></button>`;
      })
      .join('')}</div>`;
  }).join('');
}

function relSummary(w, from, to) {
  if (from === w.player.personId) {
    const r = getRelation(w, from, to);
    return `好意${r.affection}・信頼${r.trust}`;
  }
  const k = knownDisposition(w, from);
  if (!k) return '本心は不明';
  const r = k.value;
  return `好意${r.affection}・信頼${r.trust}${r.grudge ? `・怨恨${r.grudge}` : ''}（確度${k.label}）`;
}

/** 面会・贈答の相手を選ぶ */
function showPicker(actionId, q = '') {
  const w = state.world;
  const pid = w.player.personId;
  const def = ACTIONS[actionId];
  const list = visiblePersons(w)
    .filter((p) => p.status === 'alive' && p.id !== pid && p.adult)
    .filter((p) => !q || [p.name, p.reading, p.commonName].some((s) => s && s.includes(q)))
    .map((p) => ({ p, err: actionBlocker(w, { actionId, targetId: p.id }) }))
    .sort((a, b) => (a.err ? 1 : 0) - (b.err ? 1 : 0) || (a.p.houseId < b.p.houseId ? -1 : 1));
  openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
    <h2>${esc(def.name)}の相手を選ぶ</h2>
    <p class="muted">${esc(def.description)}</p>
    <div class="filters"><input type="search" placeholder="名前で絞り込み" value="${esc(q)}" data-picker-q="${actionId}"></div>
    <table class="list"><thead><tr><th>人物</th><th>家・続柄</th><th>義時への感情</th><th></th></tr></thead><tbody>
    ${list.map(({ p, err }) => `<tr>
      <td class="name-cell">${esc(fullDisplayName(p))}${p.fictional ? '<span class="tag">架空</span>' : ''}<div class="tiny">${esc(regionName(p.location))}</div></td>
      <td>${esc(w.houses[p.houseId]?.name ?? '—')}<div class="tiny">${esc(kinshipLabel(w, pid, p.id) ?? '')}</div></td>
      <td class="tiny">${esc(relSummary(w, p.id, pid))}</td>
      <td>${err ? `<span class="tiny">${esc(err)}</span>` : `<button class="btn btn-small" data-reserve="${actionId}" data-target="${p.id}">選ぶ</button>`}</td>
    </tr>`).join('')}
    </tbody></table>`);
}

function showProposal(brideId) {
  const w = state.world;
  const pid = w.player.personId;
  const bride = w.persons[brideId];
  const g = guardianOf(w, brideId);
  const inters = visiblePersons(w).filter((p) => p.status === 'alive' && p.adult && p.id !== pid && p.id !== brideId && !p.fictionalRetainer);
  inters.sort((a, b) => (knownDisposition(w, b.id)?.value.affection ?? 0) - (knownDisposition(w, a.id)?.value.affection ?? 0));
  const wealth = (w.player.wealth ?? 0) - reservedCost(w);
  openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
    <h2>縁談を打診する</h2>
    <dl class="kv">
      <dt>相手</dt><dd>${esc(fullDisplayName(bride))}（${esc(formatAge(bride, w.calendar))}・${esc(w.houses[bride.houseId]?.name ?? '')}）${bride.fictional ? '<span class="tag">架空</span>' : ''}</dd>
      <dt>後見人</dt><dd>${g ? `${personLink(g)}　<span class="tiny">${esc(relSummary(w, g, pid))}</span>` : '<span class="muted">なし（本人が判断）</span>'}</dd>
      ${bride.historicalHint ? `<dt>史実</dt><dd class="tiny">${esc(bride.historicalHint)}</dd>` : ''}
    </dl>
    <div class="section" style="margin-top:1rem"><h4>仲介者</h4>
      <select data-proposal="intermediary" style="width:100%;padding:.4rem">
        <option value="">立てない</option>
        ${inters.slice(0, 40).map((p) => `<option value="${p.id}">${esc(displayName(p))}（${esc(relSummary(w, p.id, pid))}）</option>`).join('')}
      </select>
      <p class="tiny">義時に好意的で、相手方から信頼されている人物ほど効果的です。</p></div>
    <div class="section"><h4>贈答</h4>
      <select data-proposal="gift" style="padding:.4rem">${[0, 10, 20, 30].map((v) => `<option value="${v}" ${v > wealth ? 'disabled' : ''}>${v}貫</option>`).join('')}</select>
      <span class="tiny">使える資金 ${wealth}貫</span></div>
    <p class="tiny">家長の同意、家格の釣り合い、陣営、相手方の義時への感情、仲介者、贈答で判定されます。</p>
    <div style="text-align:right"><button class="btn btn-primary" data-propose="${brideId}">今月の行動として予定する</button></div>`, 'narrow');
}

function familyTree(w, rootId, depth = 0) {
  const p = w.persons[rootId];
  if (!p || p.status === 'unborn' || depth > 4) return '';
  const kids = Object.values(w.persons).filter((c) => c.fatherId === rootId && c.status !== 'unborn');
  const sp = marriagesOf(w, rootId).map((m) => w.persons[spouseIdOf(m, rootId)]).filter((x) => x && x.status !== 'unborn');
  return `<li><span class="${p.status === 'dead' ? 'muted' : ''}">${personLink(p.id) || esc(p.name)}${p.status === 'dead' ? '（故）' : ''}</span>
    ${sp.length ? `<span class="tiny">　妻：${sp.map((x) => personLink(x.id)).join('、')}</span>` : ''}
    ${kids.length ? `<ul class="tree">${kids.map((k) => familyTree(w, k.id, depth + 1)).join('')}</ul>` : ''}</li>`;
}

function offersSection(w) {
  const offers = (w.player.offers ?? []).slice().reverse().slice(0, 6);
  if (!offers.length) return '';
  const label = { pending: '返答待ち', accepted: '受けた', declined: '断った', failed: '不成立', void: '立ち消え' };
  return `<div class="section" style="margin-top:.8rem"><h4>縁談の申し入れ</h4><ul class="notices">${offers.map((o) => `<li>${esc(formatDate(o.date))}　${personLink(o.fromId)}から：${personLink(o.brideId)}　<b>${esc(label[o.status] ?? o.status)}</b>
    ${o.status === 'pending' ? `<div style="margin-top:.3rem">${o.choice ? `<span class="tiny">返答：${o.choice === 'accept' ? '受ける' : '断る'}（来月はじめに伝わります）</span> <button class="btn btn-small btn-ghost" data-offer="${o.id}" data-choice="">取り消す</button>` : `<button class="btn btn-small" data-offer="${o.id}" data-choice="accept">受ける</button> <button class="btn btn-small" data-offer="${o.id}" data-choice="decline">断る</button> <span class="tiny">返事をしないまま2か月たつと断ったことになります</span>`}</div>` : ''}</li>`).join('')}</ul></div>`;
}

const POWER_LABEL = { discipline: '御家人統制', confine: '幽閉', exile: '追放', administration: '政務', recommend: '推挙', lawsuit: '訴訟', all_bakufu: '幕政主導', supreme: '最終裁可' };
const MODE_LABEL = { command: '命令できる', proposal: '提案に留まる', covert: '非公式工作', impossible: '行えない' };

function showCommandPicker(actionId, q = '') {
  const w = state.world;
  const pid = w.player.personId;
  const list = visiblePersons(w)
    .filter((p) => p.status === 'alive' && p.adult && p.id !== pid && !p.fictional && !isRestrained(p))
    .filter((p) => !q || [p.name, p.reading].some((s) => s && s.includes(q)))
    .map((p) => ({ p, j: judgeCommand(w, actionId, p.id) }))
    .sort((a, b) => ['command', 'proposal', 'covert', 'impossible'].indexOf(a.j.mode) - ['command', 'proposal', 'covert', 'impossible'].indexOf(b.j.mode));
  openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
    <h2>${esc(ACTIONS[actionId].name)}の相手を選ぶ</h2><p class="muted">${esc(ACTIONS[actionId].description)}</p>
    <div class="filters"><input type="search" placeholder="名前で絞り込み" value="${esc(q)}" data-cmd-q="${actionId}"></div>
    <table class="list"><thead><tr><th>人物</th><th>判定</th><th></th></tr></thead><tbody>
    ${list.map(({ p, j }) => `<tr><td class="name-cell">${esc(fullDisplayName(p))}<div class="tiny">${esc(w.houses[p.houseId]?.name ?? '')}</div></td>
      <td><span class="mode ${j.mode}">${esc(MODE_LABEL[j.mode])}</span><div class="tiny">${esc(j.reason)}</div></td>
      <td><button class="btn btn-small" data-judge="${actionId}" data-target="${p.id}">判定を見る</button></td></tr>`).join('')}
    </tbody></table>`);
}

function showJudgment(actionId, targetId) {
  const w = state.world;
  const j = judgeCommand(w, actionId, targetId);
  const t = w.persons[targetId];
  openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
    <h2>${esc(ACTIONS[actionId].name)}：${esc(fullDisplayName(t))}</h2>
    <p><span class="mode ${j.mode}">${esc(MODE_LABEL[j.mode])}</span>　${esc(j.reason)}</p>
    <table class="list"><tbody>${j.factors.map((f) => `<tr><td>${f.ok ? '<span class="ok">○</span>' : '<span class="ng">×</span>'} ${esc(f.label)}</td><td class="tiny">${esc(f.text)}</td></tr>`).join('')}</tbody></table>
    <p class="tiny" style="margin-top:.6rem">命令：義時の職権で実行。提案：裁可者が判断し、退けられると進言が相手に漏れる。非公式工作：発覚すれば激しい反発を招く。処分は一族・派閥の恨みと、周囲の警戒・恐怖を生みます。</p>
    <div style="text-align:right">${j.mode === 'impossible' ? '' : `<button class="btn btn-primary" data-reserve-cmd="${actionId}" data-target="${targetId}">今月の行動として予定する</button>`}</div>`, 'narrow');
}

function showRecommend() {
  const w = state.world;
  const offices = Object.values(w.offices ?? {}).filter((o) => o.active);
  const people = visiblePersons(w).filter((p) => p.status === 'alive' && p.adult && !p.fictional && !isRestrained(p));
  openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
    <h2>推挙する</h2>
    <div class="section"><h4>役職</h4><select data-rec="office" style="width:100%;padding:.4rem">${offices.map((o) => `<option value="${o.id}">${esc(o.name)}（現任：${o.holderId ? esc(displayName(w.persons[o.holderId])) : '空席'}）</option>`).join('')}</select></div>
    <div class="section"><h4>人物</h4><select data-rec="person" style="width:100%;padding:.4rem">${people.map((p) => `<option value="${p.id}" ${p.id === w.player.personId ? 'selected' : ''}>${esc(displayName(p))}（${esc(w.houses[p.houseId]?.name ?? '')}）</option>`).join('')}</select></div>
    <p class="tiny">推挙は、その役職に空席が出たときの人事で考慮されます。裁可者が推挙者を信頼しているほど効果があります。</p>
    <div style="text-align:right"><button class="btn btn-primary" data-rec-submit="1">今月の行動として予定する</button></div>`, 'narrow');
}

function renderLand() {
  const w = state.world;
  const pid = w.player.personId;
  const me = w.persons[pid];
  const house = w.houses[me.houseId];
  const act = canAct(w);
  const noAp = !act.ok || w.player.actionPoints <= 0;
  const mine = holdingsOf(w, 'person', pid);
  const houseRights = holdingsOf(w, 'house', house.id);
  const contest = contestableEstates(w);
  const inspect = new Set(inspectableEstates(w).map((e) => e.id));
  const judge = w.offices?.office_monchujo_shitsuji?.holderId ?? appointer(w);
  const ledger = (w.player.ledger ?? []).slice(-6).reverse();
  const provs = [...new Set(Object.values(w.estates).map((e) => e.province))];
  const f = state.landFilter ?? '';
  const estates = Object.values(w.estates).filter((e) => !f || e.province === f);
  const rightRow = (r) => {
    const e = w.estates[r.estateId];
    const eff = effectiveRight(w, e.id);
    return `<tr><td><button class="linklike" data-manor-open="${e.id}">${esc(e.name)}</button><div class="tiny">${esc(e.province)}・${esc(ESTATE_TYPE_LABELS[e.type] ?? '')}</div></td><td>${(r.kindsText ?? [r]).map((x) => `${esc(RIGHT_LABELS[x.kind])}${cert(x.certainty)}<span class="tiny">${esc(CERTAINTY_STAGE[x.certainty])}</span>`).join('<br>')}</td>
      <td>${e.annualYield}貫<span class="tiny">（仮置き）</span></td><td>${e.security}</td><td class="tiny">${eff ? esc(holderName(w, eff)) : '—'}${e.dispute ? '<br><b style="color:var(--shu)">押領・紛争あり</b>' : ''}</td>
      <td>${inspect.has(e.id) ? `<button class="btn btn-small" data-land-act="inspect" data-target="${e.id}" ${noAp ? 'disabled' : ''}>見回る</button>` : ''}</td></tr>`;
  };
  return `<h2>所領・経済</h2>
  <div class="grid-home">
    <div class="stack">
      <section class="card"><div class="card-head"><h3>資金</h3></div>
        <dl class="kv"><dt>義時の個人資産</dt><dd>${w.player.wealth}貫</dd>
        <dt>${esc(house.name)}の蔵（家計）</dt><dd>${house.treasury ?? 0}貫${house.headId === pid ? '' : '　<span class="tiny">当主が管理。義時は手当を受ける</span>'}</dd>
        <dt>幕府の蔵</dt><dd>${w.bakufu?.treasury ?? 0}貫　<span class="tiny">恩賞の原資。与えられる所領 ${bakufuPool(w).length}か所</span></dd></dl>
        <div class="section" style="margin-top:.8rem"><h4>最近の収支（義時個人）</h4>
          ${ledger.length ? `<table class="list"><tbody>${ledger.map((l) => `<tr><td>${esc(formatDate(l.date))}</td><td class="tiny">${l.items.map((i) => `${esc(i.label)} ${i.amount > 0 ? '+' : ''}${i.amount}`).join('、') || '—'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">まだ記録がありません。</p>'}
          <p class="tiny">贈答・屋敷・処分などの出費は行動のたびに差し引かれます。</p></div>
      </section>
      <section class="card"><div class="card-head"><h3>屋敷</h3></div>
        ${w.player.residence ? `<p>鎌倉に屋敷を構えています（${esc(formatDate(w.player.residence.since))}〜）。</p><ul class="tiny"><li>被官を2人多く置ける（上限 ${retainerCap(w)}人）</li><li>警護が厚くなり、刺客に襲われにくい</li><li>密談の場になる（情報収集は Phase 6）</li><li>軍勢の駐屯地になる（Phase 7）</li></ul>`
          : `<p class="muted">屋敷はまだありません。</p><button class="btn btn-small" data-action="build_residence" ${noAp || actionBlocker(w, { actionId: 'build_residence' }) ? 'disabled' : ''}>鎌倉に屋敷を構える（50貫）</button> <span class="tiny">${esc(actionBlocker(w, { actionId: 'build_residence' }) ?? '')}</span>`}
      </section>
      <section class="card"><div class="card-head"><h3>所領の争い</h3></div>
        ${contest.length ? `<ul class="notices">${contest.map((c) => {
          const j = judgeLawsuit(w, c.estate.id, judge);
          return `<li>${esc(c.estate.name)}：義時側の${esc(RIGHT_LABELS[c.claim.kind])}${cert(c.claim.certainty)}を${esc(holderName(w, c.eff))}が押さえている
            <div class="tiny">裁く者：${judge ? esc(displayName(w.persons[judge])) : '—'}・見込み ${j ? (j.score >= 30 ? '有利' : j.score >= 10 ? '五分' : '不利') : '—'}</div>
            <button class="btn btn-small" data-land-act="lawsuit" data-target="${c.estate.id}" ${noAp ? 'disabled' : ''}>訴える</button></li>`;
        }).join('')}</ul>` : '<p class="muted">義時側が権利を持ちながら他者に押さえられている所領はありません。</p>'}
      </section>
    </div>
    <div class="stack">
      <section class="card"><div class="card-head"><h3>義時の所領</h3><span class="muted">年貢高の見込み ${annualIncomeOf(w, 'person', pid)}貫/年</span></div>
        ${mine.length ? `<table class="list"><thead><tr><th>所領</th><th>権利</th><th>年貢高</th><th>治安</th><th>現地の支配</th><th></th></tr></thead><tbody>${mine.filter((r) => r.kind !== 'effective').map(rightRow).join('') || mine.map(rightRow).join('')}</tbody></table>`
          : '<p class="muted">義時個人の所領はまだありません。鎌倉殿に出仕して功を積み、恩賞として地頭職を得られます。</p>'}
      </section>
      <section class="card"><div class="card-head"><h3>${esc(house.name)}の所領</h3><span class="muted">${annualIncomeOf(w, 'house', house.id)}貫/年</span></div>
        <table class="list"><thead><tr><th>所領</th><th>権利</th><th>年貢高</th><th>治安</th><th>現地の支配</th><th></th></tr></thead><tbody>${houseRights.filter((r, i, arr) => arr.findIndex((x) => x.estateId === r.estateId) === i).map((r) => rightRow({ ...r, kindsText: houseRights.filter((x) => x.estateId === r.estateId) })).join('')}</tbody></table>
      </section>
      <section class="card"><div class="card-head"><h3>諸国の所領と権利</h3>
          <select data-land-filter><option value="">すべての国</option>${provs.map((p) => `<option ${p === f ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
        <table class="list"><thead><tr><th>所領</th><th>権利（確度）</th></tr></thead><tbody>
        ${estates.map((e) => `<tr><td><button class="linklike" data-manor-open="${e.id}">${esc(e.name)}</button><div class="tiny">${esc(e.province)}・${esc(ESTATE_TYPE_LABELS[e.type] ?? '')}・治安 ${e.security}${w.famine?.[e.province] === w.calendar.year ? '・<b>不作</b>' : ''}</div></td>
          <td class="tiny">${rightsOf(w, e.id).map((r) => `${esc(RIGHT_LABELS[r.kind])}：${esc(holderName(w, r))}${cert(r.certainty)}`).join('<br>')}</td></tr>`).join('')}
        </tbody></table>
        <p class="tiny">国全域を一つの家が持つ形にはしていません。A・B＝確認済み、C＝推定、D＝仮配置。年貢高と取り分の比率はゲーム上の仮置きです。</p>
      </section>
    </div>
  </div>`;
}

/** 義時の見立てによる支持・反発（集めた情報にもとづく） */
function estimatedSupport(w) {
  const pid = w.player.personId;
  const res = { supporters: [], opponents: [], fearful: [], unknown: 0 };
  for (const n of Object.values(w.persons)) {
    if (n.status !== 'alive' || !n.adult || n.id === pid || n.fictional || isRestrained(n)) continue;
    if (!knows(w, n.id, pid)) continue;
    const k = known(w, n.id, 'disposition');
    if (!k || k.confidence < 15) {
      res.unknown++;
      continue;
    }
    const v = k.value;
    const will = v.affection * 0.45 + v.trust * 0.3 - v.wariness * 0.25 - v.grudge * 0.6 + 10;
    if (will >= 50) res.supporters.push(n.id);
    else if (will <= 25 || v.grudge >= 40) res.opponents.push(n.id);
  }
  return res;
}

function renderIntel() {
  const w = state.world;
  const pid = w.player.personId;
  const act = canAct(w);
  const noAp = !act.ok || w.player.actionPoints <= 0;
  const f = state.intelFilter ?? '';
  const recs = (w.info ?? []).filter((r) => (f ? r.subjectId === f : r.source.type !== 'family')).slice().sort((a, b) => (b.acquired.year * 12 + b.acquired.month) - (a.acquired.year * 12 + a.acquired.month)).slice(0, 40);
  const subjects = [...new Set((w.info ?? []).map((r) => r.subjectId))].filter((id) => w.persons[id]);
  const vassals = vassalsOf(w, pid, 'personal').filter((a) => w.persons[a.vassalId]?.status === 'alive');
  const rumors = w.log.filter((l) => l.type === 'intel' || (l.type === 'npc' && /噂|告げ/.test(l.text))).slice(-8).reverse();
  return `<h2>情報</h2>
  <div class="grid-home">
    <div class="stack">
      <section class="card"><div class="card-head"><h3>情報を集める・操る</h3></div>
        <div class="actions">
          <button class="action" data-pick="spy" ${noAp ? 'disabled' : ''}><b>密偵を放つ …</b><span>${esc(ACTIONS.spy.description)}</span></button>
          <button class="action" data-action="gather_rumors" ${noAp ? 'disabled' : ''}><b>噂を集める</b><span>${esc(ACTIONS.gather_rumors.description)}</span></button>
          <button class="action" data-action="detect_meetings" ${noAp || actionBlocker(w, { actionId: 'detect_meetings' }) ? 'disabled' : ''}><b>密談を探る</b><span>${esc(actionBlocker(w, { actionId: 'detect_meetings' }) ?? ACTIONS.detect_meetings.description)}</span></button>
          <button class="action" data-pick="spread_rumor" ${noAp ? 'disabled' : ''}><b>偽情報を流す …</b><span>${esc(ACTIONS.spread_rumor.description)}</span></button>
        </div>
        <p class="tiny">面会すると相手の本心や性格の一端が分かります。役目「報告」の被官は、毎月周辺の人物の動静を伝えます。京に親しい者がいれば、京の動きも届きます。</p>
      </section>
      <section class="card"><div class="card-head"><h3>被官の役目</h3></div>
        ${vassals.length ? `<table class="list"><thead><tr><th>被官</th><th>諜報</th><th>忠誠</th><th>役目</th></tr></thead><tbody>${vassals.map((a) => {
          const v = w.persons[a.vassalId];
          return `<tr><td>${personLink(v.id)}</td><td>${v.stats.intelligence}</td><td>${getRelation(w, v.id, pid).loyalty}</td><td><select data-role="${v.id}">${Object.entries(ROLE_LABELS).map(([k, l]) => `<option value="${k}" ${(a.role ?? 'report') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td></tr>`;
        }).join('')}</tbody></table>` : '<p class="muted">被官がいません。「本拠」の「被官を召し抱える」から。</p>'}
        <p class="tiny">報告：周辺の動静を毎月伝える／密偵：密偵・密談探りに優先して使う／使者：遠方の人物にも面会（使者を送る）できる／護衛：刺客から身を守る／家政：義時の所領の取り立てをよくする。忠誠の低い被官は、いい加減な報告や偽りを伝えることがあります。</p>
      </section>
      <section class="card"><div class="card-head"><h3>最近の噂・報告</h3></div>${noticeList(rumors)}</section>
    </div>
    <div class="stack">
      <section class="card"><div class="card-head"><h3>集めた情報</h3>
        <select data-intel-filter><option value="">すべての人物</option>${subjects.map((id) => `<option value="${id}" ${id === f ? 'selected' : ''}>${esc(displayName(w.persons[id]))}</option>`).join('')}</select></div>
        <table class="list"><thead><tr><th>人物・項目</th><th>内容</th><th>情報源・確度</th></tr></thead><tbody>
        ${recs.map((r) => {
          const c = confidence(r, w.calendar);
          const src = r.source.id ? w.persons[r.source.id] : null;
          return `<tr class="${r.exposed ? 'dead' : ''}"><td>${personLink(r.subjectId)}<div class="tiny">${esc(FIELD_LABELS[r.field])}</div></td>
            <td class="tiny">${r.exposed ? '<b>偽りと判明</b>：' : ''}${esc(describeValue(w, r.field, r.value))}</td>
            <td class="tiny">${esc(SOURCE_LABELS[r.source.type])}${src ? `（${esc(displayName(src))}）` : ''}<br><span class="kt c${confidenceLabel(c)}">確度${confidenceLabel(c)}</span> ${esc(formatDate(r.acquired))}・${freshnessMonths(r, w.calendar)}か月前${r.corroborations ? `・裏付け${r.corroborations}` : ''}${r.contradictedBy.length ? '・<b style="color:var(--shu)">矛盾あり</b>' : ''}</td></tr>`;
        }).join('') || '<tr><td colspan="3" class="muted">まだ情報がありません。</td></tr>'}
        </tbody></table>
        <p class="tiny">${f ? '' : '一族としての付き合いで知っていることは、人物を選ぶと表示されます。新しい順に40件まで。'}確度は情報源の信頼度・鮮度・裏付け・矛盾から算出する目安です。実際の真偽とは限りません。古い情報は消さずに残し、「○か月前」と表示します。</p>
      </section>
    </div>
  </div>`;
}

function renderPolitics() {
  const w = state.world;
  const pid = w.player.personId;
  const act = canAct(w);
  const noAp = !act.ok || w.player.actionPoints <= 0;
  const facs = activeFactions(w).filter((f) => knows(w, pid, f.leaderId));
  const mine = factionsOf(w, pid);
  const led = factionLedBy(w, pid);
  const followers = potentialFollowers(w, pid);
  const secretKnown = new Set();
  for (const p of Object.values(w.persons)) {
    const k = known(w, p.id, 'alliances');
    for (const x of k?.value ?? []) if (x.secret) secretKnown.add([p.id, x.with].sort().join('|'));
  }
  const allies = activeAlliances(w).filter((a) => (w.devReveal || !a.secret || secretKnown.has([a.aId, a.bId].sort().join('|'))) && (knows(w, pid, a.aId) || knows(w, pid, a.bId)));
  const lord = campLeader(w, w.houses[w.persons[pid].houseId]?.stance);
  const recent = w.log.filter((l) => ['faction', 'npc'].includes(l.type)).slice(-12).reverse();
  const keyNpcs = visiblePersons(w).filter((p) => p.status === 'alive' && p.adult && !p.fictional && p.id !== pid && known(w, p.id, 'goals'));
  const lastLabel = { visit: '面会', gift: '贈答', ally: '同盟', break: '同盟破棄', speak_ill: '悪評', offer_marriage: '縁談の申し入れ', wait: '静観' };

  const inf = influence(w);
  const sup = w.devReveal ? politicalSupport(w, pid) : estimatedSupport(w);
  const dist = distrustSummary(w);
  const ap = appointer(w);
  const kd = kamakuraDono(w);
  const offices = Object.values(w.offices ?? {}).filter((o) => o.active);
  return `<h2>政治・派閥</h2>
  <div class="grid-home">
    <div class="stack">
      ${recordsView.outlookCard()}
      <section class="card"><div class="card-head"><h3>影響力</h3><span class="muted">第${inf.level}段階</span></div>
        <div class="levels">${LEVELS.map((l) => `<span class="lv ${l.level === inf.level ? 'now' : l.level < inf.level ? 'past' : ''}" title="${esc(l.scope)}">${l.level}</span>`).join('')}</div>
        <p style="margin:.5rem 0 .2rem"><b>${esc(inf.label)}</b>　<span class="tiny">${esc(inf.scope)}</span></p>
        <p class="tiny">評価 ${inf.score}：${inf.breakdown.map((b) => `${esc(b.text)} ${b.v > 0 ? '+' : ''}${b.v}`).join('、')}</p>
        ${inf.capNote ? `<p class="tiny">${esc(inf.capNote)}</p>` : ''}
        <p class="tiny">段階には評価のほか条件があります：第2段階は北条家当主か当主の信任、第4段階は役職か派閥の長、第5段階は執権・政所別当、第6段階は執権で鎌倉殿が幼少・不在か義時に深く依存していること。</p>
      </section>
      <section class="card"><div class="card-head"><h3>支持と反発</h3></div>
        <dl class="kv">
          <dt>支持</dt><dd>${sup.supporters.length}人 <span class="tiny">${sup.supporters.slice(0, 8).map((id) => esc(displayName(w.persons[id]))).join('・')}</span></dd>
          <dt>反発</dt><dd>${sup.opponents.length}人 <span class="tiny">${sup.opponents.slice(0, 8).map((id) => esc(displayName(w.persons[id]))).join('・')}</span></dd>
          ${sup.unknown != null ? `<dt>本心不明</dt><dd>${sup.unknown}人 <span class="tiny">（情報を集めると見立てが立ちます）</span></dd>` : ''}
          <dt>恐れて従う</dt><dd>${sup.fearful.length}人 <span class="tiny">（恐怖による服従は、恨みと重なると離反・暗殺の危険になります）</span></dd>
        </dl>
        ${dist.houses.filter((h) => h.distrust >= 25 || h.fear >= 30).length ? `<div class="tiny" style="margin-top:.6rem">義時への不信が強い家</div><ul class="notices">${dist.houses.filter((h) => h.distrust >= 25 || h.fear >= 30).sort((a, b) => b.distrust - a.distrust).slice(0, 6).map((h) => `<li>${esc(h.name)}　<span class="tiny">不信 ${h.distrust}・恐怖 ${h.fear}</span></li>`).join('')}</ul>` : '<p class="tiny">目立った不信を抱く家はありません。</p>'}
        ${dist.factions.length ? `<div class="tiny" style="margin-top:.4rem">派閥ごと：${dist.factions.map((f) => `${esc(displayName(w.persons[f.leaderId]))}派 不信${f.distrust}`).join('・')}</div>` : ''}
      </section>
      <section class="card"><div class="card-head"><h3>鎌倉殿と人事</h3><span class="muted">鎌倉殿 ${kd ? personLink(kd) : '不在'}${ap && ap !== kd ? `・政務を裁く者 ${personLink(ap)}` : ''}</span></div>
        ${offices.length ? '' : '<p class="muted">幕府の機関はまだ置かれていません（侍所は1180年11月）。</p>'}
        <div><button class="btn btn-small" data-recommend-open="1" ${noAp || inf.level < 2 ? 'disabled' : ''}>空席の人事に人を推す…</button> <span class="tiny">${inf.level < 2 ? '第2段階から' : '空席が出たときの人事に影響します'}</span></div>
      </section>
      ${instView.appointCard()}
      ${instView.bakufuCard()}
      ${instView.masakoCard()}
      <section class="card"><div class="card-head"><h3>義時の立場</h3></div>
        <dl class="kv"><dt>陣営</dt><dd>${esc({ genji: '源氏方', heike: '平家方', court: '朝廷', neutral: '中立' }[w.houses[w.persons[pid].houseId]?.stance] ?? '—')}${lord ? `（主：${personLink(lord)}）` : ''}</dd>
        <dt>影響力の評価</dt><dd>${playerStanding(w)} <span class="tiny">（高いほど人が近づき、野心家・猜疑心の強い者は警戒する）</span></dd>
        <dt>所属派閥</dt><dd>${mine.length ? mine.map((f) => esc(factionName(w, f))).join('、') : 'なし'}</dd></dl>
        <div style="margin-top:.8rem;display:flex;gap:.5rem;flex-wrap:wrap">
          <button class="btn btn-small" data-action="found_faction" ${noAp || led || followers.length < 2 ? 'disabled' : ''}>派閥を結成する</button>
          <span class="tiny">義時のもとに加わってよいと考える他家の者：${followers.length}人${followers.length ? `（${followers.slice(0, 5).map((x) => esc(displayName(w.persons[x.id]))).join('・')}）` : ''}。2人以上で結成できます。</span>
        </div>
      </section>
      <section class="card"><div class="card-head"><h3>派閥</h3><span class="muted">${facs.length}</span></div>
        ${facs.length ? facs.map((f) => {
          const isMember = f.memberIds.includes(pid);
          const isLeader = f.leaderId === pid;
          return `<div class="section"><h4>${esc(factionName(w, f))}${isLeader ? '（義時が率いる）' : isMember ? '（所属）' : ''}</h4>
            <dl class="kv"><dt>中心</dt><dd>${personLink(f.leaderId)}</dd>
            <dt>構成員</dt><dd>${f.memberIds.map(personLink).join('、') || '—'}</dd>
            <dt>共通の利益</dt><dd>${esc(f.commonInterest)}</dd>
            <dt>結束</dt><dd>${f.cohesion}</dd>
            ${f.rivalIds.length ? `<dt>対立</dt><dd>${f.rivalIds.map((id) => esc(factionName(w, w.factions.find((x) => x.id === id)))).join('、')}</dd>` : ''}
            ${isMember || isLeader ? `<dt>秘密の合意</dt><dd>${f.secretAgreements.length}件</dd>` : ''}
            ${!isLeader ? `<dt>中心人物の本心</dt><dd class="tiny">${esc(relSummary(w, f.leaderId, pid))}　（好意的なら加入を受け入れる）</dd>` : ''}</dl>
            <div style="margin-top:.4rem">${isLeader ? '' : isMember
              ? `<button class="btn btn-small" data-reserve-f="leave_faction" data-target="${f.id}" ${noAp ? 'disabled' : ''}>派閥を離れる</button>`
              : `<button class="btn btn-small" data-reserve-f="join_faction" data-target="${f.id}" ${noAp ? 'disabled' : ''}>加わる</button>`}</div></div>`;
        }).join('') : '<p class="muted">義時が知る限り、まだ派閥はありません。人間関係が深まると、有力者のもとに人が集まり始めます。</p>'}
      </section>
    </div>
    <div class="stack">
      <section class="card"><div class="card-head"><h3>知られている同盟</h3></div>
        ${allies.length ? `<ul class="notices">${allies.map((a) => `<li>${personLink(a.aId)} ― ${personLink(a.bId)}　<span class="tiny">${esc(formatDate(a.since))}〜・${esc(a.terms)}</span></li>`).join('')}</ul>` : '<p class="muted">義時の知る同盟はありません。ひそかな同盟は表に出ません。</p>'}
      </section>
      <section class="card"><div class="card-head"><h3>つかんでいる思惑</h3></div>
        <table class="list"><thead><tr><th>人物</th><th>目標</th><th>直近の動き</th></tr></thead><tbody>
        ${keyNpcs.map((p) => {
          const kg = known(w, p.id, 'goals');
          const last = w.devReveal ? w.npcState?.[p.id]?.last : null;
          return `<tr><td>${personLink(p.id)}</td><td class="tiny">${esc(describeValue(w, 'goals', kg.value))}<br>${knowTag(kg)}</td><td class="tiny">${last ? `${esc(lastLabel[last.type] ?? last.type)}${last.targetId ? `：${esc(displayName(w.persons[last.targetId]))}` : ''}` : '—'}</td></tr>`;
        }).join('') || '<tr><td colspan="3" class="muted">まだ誰の思惑もつかめていません。面会・密偵・噂で探れます。</td></tr>'}</tbody></table>
        <p class="tiny">義時がつかんだ範囲の思惑です（直近の動きは開発用表示のときのみ）。</p>
      </section>
      <section class="card"><div class="card-head"><h3>最近の人の動き</h3></div>${noticeList(recent)}</section>
    </div>
  </div>`;
}

function renderFamily() {
  const w = state.world;
  const pid = w.player.personId;
  const me = w.persons[pid];
  const house = w.houses[me.houseId];
  const head = w.persons[house.headId];
  const isHead = house.headId === pid;
  const roots = Object.values(w.persons).filter((p) => p.houseId === house.id && p.status !== 'unborn' && !p.fatherId && !p.fictionalRetainer && p.sex !== 'female');
  const myMarriages = marriagesOf(w, pid);
  const cands = currentCandidates(w, w.calendar);
  const negs = (w.player.negotiations ?? []).slice().reverse();
  const vassals = vassalsOf(w, pid, 'personal');
  const succ = successionCandidates(w, house, house.headId).slice(0, 4);
  const act = canAct(w);
  const noAp = !act.ok || w.player.actionPoints <= 0;
  const statusLabel = { accepted: '成立', married: '成立', conditional: '条件付き', rejected: '断られた', vetoed: '家長が反対' };

  return `<h2>家・婚姻</h2>
  <div class="grid-home">
    <div class="stack">
      <section class="card"><div class="card-head"><h3>${esc(house.name)}</h3><span class="muted">家格 ${house.prestige ?? '—'}${cert('D')}</span></div>
        <dl class="kv"><dt>当主</dt><dd>${head ? personLink(head.id) : '不在'}</dd>
        <dt>指名された後継</dt><dd>${house.heirId ? personLink(house.heirId) : '<span class="muted">なし</span>'}</dd></dl>
        <div class="section" style="margin-top:.8rem"><h4>当主が亡くなった場合の家督の見込み</h4>
          <ul class="notices">${succ.map((c) => `<li>${personLink(c.personId)}　<span class="tiny">評価 ${c.score}（${esc(c.why.join('・') || '—')}）</span>
            ${isHead && c.personId !== pid ? `<button class="btn btn-small" data-heir="${c.personId}">後継に指名</button>` : ''}</li>`).join('')}</ul>
          <p class="tiny">血縁順位だけでなく、当主の指名・成人か否か・一族の支持・器量で決まります。${isHead ? '' : '後継の指名は当主になると行えます。'}</p></div>
        <div class="section"><h4>家系</h4><ul class="tree">${roots.map((r) => familyTree(w, r.id)).join('')}</ul></div>
      </section>
    </div>
    <div class="stack">
      <section class="card"><div class="card-head"><h3>義時の婚姻</h3></div>
        ${myMarriages.length ? `<ul class="notices">${myMarriages.map((m) => `<li>${personLink(spouseIdOf(m, pid))}　<span class="tiny">${m.start ? esc(formatDate(m.start)) : ''}〜${m.end ? `${esc(formatDate(m.end))}（${m.end.reason === 'death' ? '死別' : '離別'}）` : ''}</span></li>`).join('')}</ul>` : '<p class="muted">正室はいません。</p>'}
        ${offersSection(w)}
        <div class="section" style="margin-top:.8rem"><h4>縁談の候補</h4>
          ${cands.length ? `<ul class="notices">${cands.map((c) => {
            const b = w.persons[c.personId];
            const g = guardianOf(w, b.id);
            return `<li>${personLink(b.id)}${b.fictional ? '<span class="tag">架空</span>' : ''}　<span class="tiny">${esc(formatAge(b, w.calendar))}・${esc(w.houses[b.houseId]?.name ?? '')}${g ? `・後見 ${esc(displayName(w.persons[g]))}` : ''}</span>
              <button class="btn btn-small" data-proposal-open="${b.id}" ${noAp ? 'disabled' : ''} style="float:right">打診…</button>
              ${b.historicalHint ? `<div class="tiny">${esc(b.historicalHint)}</div>` : ''}</li>`;
          }).join('')}</ul>` : '<p class="muted">候補はまだいません。「本拠」の「縁談を探す」で調べられます。</p>'}
        </div>
        ${negs.length ? `<div class="section"><h4>縁談の経過</h4><ul class="notices">${negs.slice(0, 8).map((n) => `<li>${esc(formatDate(n.date))}　${personLink(n.brideId)}：<b>${esc(statusLabel[n.status] ?? n.status)}</b>
          ${n.status === 'conditional' ? `（${n.requiredGift}貫の贈答を要求）<button class="btn btn-small" data-accept-terms="${n.id}" ${noAp ? 'disabled' : ''}>条件をのむ</button>` : ''}
          <div class="tiny">${esc((n.reasons ?? []).join('／'))}</div></li>`).join('')}</ul></div>` : ''}
      </section>
      <section class="card"><div class="card-head"><h3>義時の被官</h3><span class="muted">${vassals.length} / ${retainerCap(w)}人・扶持 毎月${vassals.length * RETAINER_UPKEEP}貫</span></div>
        ${vassals.length ? `<table class="list"><thead><tr><th>名前</th><th>義時への忠誠</th><th>当主への忠誠</th><th>役目</th></tr></thead><tbody>
          ${vassals.map((a) => `<tr><td>${personLink(a.vassalId)}</td><td>${getRelation(w, a.vassalId, pid).loyalty}</td><td>${head && head.id !== pid ? getRelation(w, a.vassalId, head.id).loyalty : '—'}</td><td class="tiny">未配置（Phase 6〜）</td></tr>`).join('')}
        </tbody></table>` : '<p class="muted">義時個人に仕える被官はいません。</p>'}
        <p class="tiny">北条家の家臣とは別に、義時個人に仕える郎党です。忠誠は義時個人と北条家当主に対して別々に持ちます。</p>
      </section>
    </div>
  </div>`;
}

function noticeList(list) {
  if (!list?.length) return '<p class="muted">今月は特に知らせはありません。</p>';
  return `<ul class="notices">${list
    .map((n) => `<li class="${esc(n.type)}"><span class="tag ${esc(n.type)}">${esc(TYPE_LABEL[n.type] ?? '')}</span>${esc(n.text)}${cert(n.certainty)}</li>`)
    .join('')}</ul>`;
}

function renderPeople() {
  const w = state.world;
  const f = state.filters;
  const q = f.q.trim();
  let list = visiblePersons(w);
  if (f.status !== 'all') list = list.filter((p) => p.status === f.status);
  if (f.house) list = list.filter((p) => p.houseId === f.house);
  if (q) list = list.filter((p) => [p.name, p.reading, p.childName, p.commonName, ...(p.aliases ?? [])].some((s) => s && s.includes(q)));
  if (f.office === 'any') list = list.filter((p) => officesHeld(w, p.id).length || titleText(p));
  else if (f.office === 'bakufu') list = list.filter((p) => officesHeld(w, p.id).length);
  else if (f.office === 'court') list = list.filter((p) => titleText(p));
  const AGE = { child: [0, 14], young: [15, 29], prime: [30, 49], old: [50, 200] };
  if (f.age && AGE[f.age]) list = list.filter((p) => { const a = ageAt(p, w.calendar)?.value; return a != null && a >= AGE[f.age][0] && a <= AGE[f.age][1]; });
  const pid = w.player.personId;
  const disp = (p) => { const k = knownDisposition(w, p.id); if (!k) return null; const v = k.value; return (v.affection ?? 40) + (v.trust ?? 30) - (v.grudge ?? 0) * 1.5 - (v.wariness ?? 0) * 0.5; };
  if (f.rel === 'friendly') list = list.filter((p) => p.id !== pid && (disp(p) ?? 0) >= 90);
  else if (f.rel === 'hostile') list = list.filter((p) => p.id !== pid && disp(p) != null && disp(p) < 45);
  else if (f.rel === 'unknown') list = list.filter((p) => p.id !== pid && disp(p) == null);
  else if (f.rel === 'kin') list = list.filter((p) => p.id !== pid && kinshipLabel(w, pid, p.id));
  if (f.info) list = list.filter((p) => p.id !== pid && infoLevelAbout(w, p.id).level === f.info);
  list.sort((a, b) => (a.houseId === b.houseId ? 0 : a.houseId < b.houseId ? -1 : 1) || (ageAt(b, w.calendar)?.value ?? 0) - (ageAt(a, w.calendar)?.value ?? 0));

  const houses = Object.values(w.houses);
  return `
  <h2>人物一覧</h2>
  <div class="filters">
    <input type="search" placeholder="名前・読み・通称で検索" value="${esc(f.q)}" data-filter="q">
    <select data-filter="house"><option value="">すべての家</option>${houses.map((h) => `<option value="${h.id}" ${f.house === h.id ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select>
    <select data-filter="status">
      <option value="alive" ${f.status === 'alive' ? 'selected' : ''}>存命</option>
      <option value="dead" ${f.status === 'dead' ? 'selected' : ''}>故人</option>
      <option value="all" ${f.status === 'all' ? 'selected' : ''}>すべて</option>
    </select>
    <select data-filter="office">${[['', '役職・官位を問わない'], ['any', '役職か官位あり'], ['bakufu', '幕府の役職あり'], ['court', '官位あり']].map(([v, t]) => `<option value="${v}" ${f.office === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select data-filter="age">${[['', '年齢を問わない'], ['child', '14歳以下'], ['young', '15〜29歳'], ['prime', '30〜49歳'], ['old', '50歳以上']].map(([v, t]) => `<option value="${v}" ${f.age === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select data-filter="rel">${[['', '関係を問わない'], ['kin', '義時の親族'], ['friendly', '好意的（見立て）'], ['hostile', '冷淡・敵意（見立て）'], ['unknown', '本心が分からない']].map(([v, t]) => `<option value="${v}" ${f.rel === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select data-filter="info">${[['', '情報の確度を問わない'], ['高', '情報：確度高'], ['中', '情報：確度中'], ['低', '情報：確度低'], ['なし', '情報なし']].map(([v, t]) => `<option value="${v}" ${f.info === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <span class="muted">${list.length}人</span>
  </div>
  <table class="list">
    <thead><tr><th>名前</th><th>家</th><th>年齢</th><th>身分</th><th>所在</th><th>状態</th></tr></thead>
    <tbody>${list.map((p) => `
      <tr class="row ${p.status}" data-person="${p.id}">
        <td class="name-cell">${esc(fullDisplayName(p))}${p.fictional ? '<span class="tag">架空</span>' : ''}<div class="tiny">${esc(p.reading ?? '')}</div></td>
        <td>${esc(w.houses[p.houseId]?.name ?? '—')}</td>
        <td>${esc(formatAge(p, w.calendar))}</td>
        <td>${esc(p.rank ?? '')}</td>
        <td>${p.status === 'alive' ? esc(regionName(p.location)) : '—'}</td>
        <td>${p.status === 'alive' ? (p.adult ? '健在' : '幼少') : '故人'}</td>
      </tr>`).join('')}
    </tbody>
  </table>
  <p class="tiny" style="margin-top:.8rem">未出生の人物は表示されません。生年不詳の人物は年齢を「不詳」と表示します。</p>`;
}

function renderTimeline() {
  const w = state.world;
  const items = w.log.filter((l) => state.tlFilter === 'all' || l.type === state.tlFilter).slice().reverse();
  let lastYear = null;
  const rows = items.map((l) => {
    let head = '';
    if (l.date.year !== lastYear) {
      lastYear = l.date.year;
      head = `<div class="tl-year">${esc(formatDate(l.date, { withMonth: false }))}</div>`;
    }
    return `${head}<div class="tl-item ${esc(l.type)}"><span class="muted">${l.date.month}月</span>　<span class="tag ${esc(l.type)}">${esc(TYPE_LABEL[l.type] ?? '')}</span>${esc(l.text)}${cert(l.certainty)}</div>`;
  });
  const opts = [['all', 'すべて'], ['age', '時代'], ['event', '史実の出来事'], ['court', '朝廷'], ['decision', '決断'], ['birth', '誕生'], ['death', '死去'], ['adult', '元服'], ['marriage', '婚姻'], ['faction', '派閥'], ['office', '人事'], ['land', '所領'], ['intel', '情報'], ['war', '合戦'], ['npc', '人の動き'], ['move', '動向'], ['house', '家'], ['era', '改元'], ['action', '行動']];
  const views = [['log', '年表'], ['bio', '人物伝'], ['land', '所領の移り変わり'], ['power', '勢力の移り変わり']];
  const tabsHtml = `<div class="seg">${views.map(([v, t]) => `<button class="btn btn-small ${state.tlView === v ? 'btn-primary' : ''}" data-tlview="${v}">${t}</button>`).join('')}</div>`;
  if (state.tlView === 'bio') return `<h2>年表・記録</h2>${tabsHtml}${recordsView.biography()}`;
  if (state.tlView === 'land') return `<h2>年表・記録</h2>${tabsHtml}${recordsView.landHistory()}`;
  if (state.tlView === 'power') return `<h2>年表・記録</h2>${tabsHtml}${recordsView.powerHistory()}`;
  return `
  <h2>年表・記録</h2>${tabsHtml}
  <div class="filters"><select data-tl>${opts.map(([v, t]) => `<option value="${v}" ${state.tlFilter === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
  <span class="muted">このゲーム内で実際に起きた出来事のみを記録しています。</span></div>
  ${state.tlFilter === 'all' || state.tlFilter === 'event' ? courtView.branchesCard() : ''}
  <div class="timeline">${rows.join('') || '<p class="muted">記録はまだありません。</p>'}</div>`;
}

function renderSaves() {
  if (!state.saves) return '<div class="placeholder">この環境ではセーブを使えません。</div>';
  const slots = state.saves.listSlots();
  const bySlot = Object.fromEntries(slots.map((s) => [s.slot, s]));
  const manual = Array.from({ length: state.saves.manualSlots }, (_, i) => i + 1);
  const autos = slots.filter((s) => s.kind === 'auto').sort((a, b) => (a.slot < b.slot ? 1 : -1));
  const pre = bySlot['pre-advance'];
  const inGame = !!state.world;

  const slotRow = (label, meta, ops) => `
    <div class="slot ${meta && !meta.intact ? 'broken' : ''}">
      <span class="lbl">${esc(label)}</span>
      <span>${meta ? `${esc(meta.inGameDateText ?? '')}　<span class="tiny">${esc(new Date(meta.saveDate).toLocaleString('ja-JP'))}・schema ${esc(meta.schemaVersion)}${meta.intact ? '' : '・<b style="color:var(--shu)">破損（バックアップから復元を試みます）</b>'}${meta.gameOver ? '・終了済み' : ''}</span>` : '<span class="muted">空き</span>'}</span>
      <span class="ops">${ops}</span>
    </div>`;

  return `
  <h2>セーブ管理</h2>
  <div class="stack">
    <section class="card"><h3>手動セーブ</h3><div class="slots">
      ${manual.map((i) => {
        const m = bySlot[`manual:${i}`];
        return slotRow(`枠 ${i}`, m,
          `${inGame ? `<button class="btn btn-small" data-save="${i}">ここに保存</button>` : ''}
           <button class="btn btn-small" data-load="manual:${i}" ${m ? '' : 'disabled'}>読み込む</button>
           <button class="btn btn-small btn-ghost" data-delete="manual:${i}" ${m ? '' : 'disabled'}>削除</button>`);
      }).join('')}
    </div></section>
    <section class="card"><h3>自動セーブ（毎月初・直近${state.saves.autosaveKeep}か月）</h3><div class="slots">
      ${autos.map((m) => slotRow('月初', m, `<button class="btn btn-small" data-load="${esc(m.slot)}">この月に戻る</button>`)).join('') || '<p class="muted">まだありません。</p>'}
      ${pre ? slotRow('進行前', pre, `<button class="btn btn-small" data-load="pre-advance">読み込む</button>`) : ''}
    </div></section>
    <section class="card"><h3>ファイルへの書き出し・読み込み</h3>
      <p class="muted">ブラウザのデータを消すとセーブも消えます。大事な進行はファイルに書き出しておくと安全です。</p>
      <div style="display:flex;gap:.6rem;flex-wrap:wrap">
        <button class="btn" data-act="export" ${inGame ? '' : 'disabled'}>現在の状態を書き出す</button>
        <label class="btn" style="cursor:pointer">ファイルから読み込む<input type="file" accept=".json,application/json" data-act="import" hidden></label>
      </div>
    </section>
    ${state.world ? `<section class="card"><h3>開発用の設定</h3>
      <label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" data-dev-reveal ${state.world.devReveal ? 'checked' : ''}> すべての情報を表示する（NPC の本心・目標・密約などを、集めた情報によらず表示。確認用）</label>
      <p class="tiny">オンにしている間は、命令の判定も実際の値で行われます。この設定はセーブに保存されます。</p></section>` : ''}
    <section class="card"><h3>バージョン情報</h3>
      <dl class="kv"><dt>ゲーム</dt><dd>${esc(GAME_VERSION)}</dd><dt>セーブ形式</dt><dd>schema ${SCHEMA_VERSION}</dd>
      <dt>シナリオ</dt><dd>${esc(state.scenario.meta.title)}（${esc(state.scenario.meta.version)}）</dd>
      ${state.world ? `<dt>乱数シード</dt><dd>${state.world.random.seed}</dd>` : ''}</dl>
    </section>
  </div>`;
}

// ---------- 人物詳細 ----------
function showPerson(id) {
  const w = state.world;
  const p = w.persons[id];
  if (!p || p.status === 'unborn') return;
  const kids = Object.values(w.persons).filter((c) => (c.fatherId === id || c.motherId === id) && c.status !== 'unborn');
  const sibs = p.fatherId
    ? Object.values(w.persons).filter((c) => c.id !== id && c.fatherId === p.fatherId && c.status !== 'unborn')
    : [];
  const src = (p.sources ?? []).map((sid) => w.sources.find((s) => s.id === sid)).filter(Boolean);
  const house = w.houses[p.houseId];
  const deathRow = p.status === 'dead'
    ? `<dt>没年</dt><dd>${esc(formatDate(p.death, { day: p.death.day, leap: p.death.leap }))}（${esc(p.death.cause ?? DEATH_KIND_LABELS[p.death.kind] ?? '')}）${p.death.historical ? cert(p.historicalDeath?.certainty) : '<span class="tiny">（史実から分岐）</span>'}</dd>`
    : '';

  openModal(`
    <button class="btn btn-small btn-ghost close" data-close>閉じる</button>
    <h2>${esc(fullDisplayName(p))} <span class="muted" style="font-size:.9rem">${esc(p.reading ?? '')}</span></h2>
    <div class="detail-grid">
      <div>
        <div class="section"><h4>基本</h4><dl class="kv">
          ${p.commonName ? `<dt>通称</dt><dd>${esc(p.commonName)}</dd>` : ''}
          ${p.aliases?.length ? `<dt>別名</dt><dd>${esc(p.aliases.join('、'))}</dd>` : ''}
          <dt>家</dt><dd>${esc(house?.name ?? '—')}${house?.headId === id ? '（当主）' : ''}</dd>
          <dt>身分</dt><dd>${esc(p.rank ?? '')}${p.role ? `／${esc(p.role)}` : ''}</dd>
          ${titleText(p) ? `<dt>官位</dt><dd>${esc(titleText(p))}</dd>` : ''}
          <dt>所在</dt><dd>${p.status === 'alive' ? esc(regionName(p.location)) : '—'}</dd>
        </dl></div>
        <div class="section"><h4>生涯</h4><dl class="kv">
          <dt>生年</dt><dd>${esc(birthText(p))}${cert(p.birth?.certainty)}</dd>
          <dt>年齢</dt><dd>${esc(formatAge(p, w.calendar))}${p.status === 'dead' ? '（没時）' : ''}</dd>
          ${deathRow}
          ${p.birth?.note ? `<dt>注記</dt><dd class="tiny">${esc(p.birth.note)}</dd>` : ''}
        </dl></div>
        <div class="section"><h4>家族</h4><dl class="kv">
          <dt>父</dt><dd>${p.fatherId ? personLink(p.fatherId) : '<span class="muted">未登録</span>'}</dd>
          <dt>母</dt><dd>${p.motherId ? personLink(p.motherId) : '<span class="muted">未登録</span>'}</dd>
          ${marriagesOf(w, id).length ? `<dt>配偶者</dt><dd>${marriagesOf(w, id).map((m) => `${personLink(spouseIdOf(m, id))}${m.end ? `<span class="tiny">（${m.end.reason === 'death' ? '死別' : '離別'}）</span>` : ''}${cert(m.certainty)}`).join('、')}</dd>` : ''}
          ${sibs.length ? `<dt>兄弟姉妹</dt><dd>${sibs.map((s) => personLink(s.id)).join('、')}</dd>` : ''}
          ${kids.length ? `<dt>子</dt><dd>${kids.map((s) => personLink(s.id)).join('、')}</dd>` : ''}
        </dl>${p.familyNote ? `<p class="tiny">${esc(p.familyNote)}</p>` : ''}</div>
        ${relationSection(w, p)}
      </div>
      <div>
        ${(() => {
          const me = id === w.player.personId;
          const ks = me ? { value: p.stats, label: '自分', months: 0 } : known(w, id, 'stats');
          const kp = me ? { value: p.personality, label: '自分', months: 0 } : known(w, id, 'personality');
          return `<div class="section"><h4>能力 ${cert('D')} ${me ? '' : knowTag(ks)}</h4>${ks ? statBars(ks.value, ABILITY_LABELS) : '<p class="muted">よく知らない人物です。面会や密偵で分かることがあります。</p>'}<p class="tiny">${esc(p.statsSource ?? '')}</p></div>
          <div class="section"><h4>性格 ${cert('D')} ${me ? '' : knowTag(kp)}</h4>${kp ? statBars(kp.value, PERSONALITY_LABELS, 'personality') : '<p class="muted">情報なし</p>'}
          <p class="tiny">義時が見聞き・報告で得た範囲の見立てです（実際とずれていることがあります）。</p></div>`;
        })()}
        ${p.behaviorNote ? `<div class="section"><h4>行動原理（ゲーム上の仮説）</h4><p style="margin:0">${esc(p.behaviorNote)}</p></div>` : ''}
        ${instView.appointmentsSection(p)}
        ${recordsView.personHistory(p)}
        ${src.length ? `<div class="section"><h4>参考資料</h4><ul class="tiny" style="margin:0;padding-left:1.1rem">${src.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>` : esc(s.title)}</li>`).join('')}</ul></div>` : ''}
      </div>
    </div>`);
}

function relationSection(w, p) {
  const pid = w.player.personId;
  const lords = lordsOf(w, p.id).map((a) => lordOf(w, a)).filter(Boolean);
  const vass = vassalsOf(w, p.id).map((a) => a.vassalId);
  const allegiance = `${lords.length ? `<dt>主君</dt><dd>${lords.map(personLink).join('、')}</dd>` : ''}${vass.length ? `<dt>家臣・被官</dt><dd>${vass.map(personLink).join('、')}</dd>` : ''}`;
  if (p.id === pid) return allegiance ? `<div class="section"><h4>主従</h4><dl class="kv">${allegiance}</dl></div>` : '';
  const kd = knownDisposition(w, p.id);
  const toMe = kd ? { ...kd.value, fear: '?', obligation: '?' } : null;
  const fromMe = getRelation(w, pid, p.id);
  const mems = [...(w.devReveal ? (p.memory ?? []).filter((m) => m.aboutId === pid) : []), ...(w.persons[pid].memory ?? []).filter((m) => m.aboutId === p.id).map((m) => ({ ...m, mine: true }))]
    .sort((a, b) => (a.date.year * 12 + a.date.month) - (b.date.year * 12 + b.date.month)).slice(-8).reverse();
  const bars = (r) => `<div class="bars">${Object.entries(REL_LABELS).filter(([k]) => r[k] !== '?' && r[k] != null).map(([k, l]) => `<div class="bar rel"><span>${l}</span><span class="track"><span class="fill" style="width:${r[k]}%"></span></span><span class="v">${r[k]}</span></div>`).join('')}</div>`;
  const kin = kinshipLabel(w, pid, p.id);
  const st = w.npcState?.[p.id];
  const pf = factionsOf(w, p.id);
  const offs = officesHeld(w, p.id);
  const extra = `${offs.length ? `<dt>役職</dt><dd>${offs.map((o) => esc(o.name)).join('・')}</dd>` : ''}${p.exiled ? '<dt>状態</dt><dd>追放中</dd>' : ''}${p.confined ? '<dt>状態</dt><dd>幽閉中</dd>' : ''}${pf.length ? `<dt>派閥</dt><dd>${pf.map((f) => esc(factionName(w, f))).join('、')}</dd>` : ''}${(() => { const kg = known(w, p.id, 'goals'); return kg ? `<dt>目標</dt><dd class="tiny">${esc(describeValue(w, 'goals', kg.value))} ${knowTag(kg)}</dd>` : ''; })()}${(() => { const ka = known(w, p.id, 'alliances'); return ka && ka.value.length ? `<dt>同盟・密約</dt><dd class="tiny">${esc(describeValue(w, 'alliances', ka.value))} ${knowTag(ka)}</dd>` : ''; })()}${(() => { const kp = known(w, p.id, 'plot'); return kp?.value ? `<dt>害意</dt><dd class="tiny"><b style="color:var(--shu)">義時への害意あり</b> ${knowTag(kp)}</dd>` : ''; })()}`;
  return `<div class="section"><h4>義時との関係</h4>
    <dl class="kv">${kin ? `<dt>続柄</dt><dd>義時の${esc(kin)}</dd>` : ''}${allegiance}${extra}</dl>
    <div class="detail-grid" style="gap:.8rem;margin-top:.5rem">
      <div><div class="tiny">${esc(displayName(p))} → 義時（見立て） ${knowTag(kd)}</div>${toMe ? bars(toMe) : '<p class="muted tiny">本心は分かりません。</p>'}</div>
      <div><div class="tiny">義時 → ${esc(displayName(p))}${fromMe.stored ? '' : '（基準値）'}</div>${bars(fromMe)}</div>
    </div>
    ${mems.length ? `<div class="tiny" style="margin-top:.6rem">記憶</div><ul class="tiny" style="margin:.2rem 0 0;padding-left:1.1rem">${mems.map((m) => `<li>${esc(formatDate(m.date))}　[${esc(MEMORY_LABELS[m.kind] ?? m.kind)}] ${esc(m.text)}${m.mine ? '（義時の記憶）' : ''}</li>`).join('')}</ul>` : ''}
    <p class="tiny">相手の本心は、面会・家臣の報告・密偵・噂などで得た見立てです。情報は時がたつほど当てにならなくなります。</p>
  </div>`;
}

function showEnding() {
  openModal(recordsView.endingHtml(), 'narrow');
}

function showNoticesModal(notices, title) {
  const important = notices.filter((n) => ['order', 'politics', 'age', 'event', 'decision', 'court', 'war', 'intel', 'land', 'birth', 'death', 'adult', 'move', 'era', 'house', 'marriage', 'action', 'faction', 'office'].includes(n.type) || (n.type === 'npc' && /噂：|刺客/.test(n.text)));
  if (!important.length) return;
  openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
    <h2>${esc(title)}</h2>${noticeList(important)}
    <div style="text-align:right;margin-top:1rem"><button class="btn btn-primary" data-close>確認した</button></div>`, 'narrow');
}

function openModal(html, cls = '') {
  $modal.innerHTML = `<div class="modal-back" data-back><div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div></div>`;
}
function closeModal() {
  $modal.innerHTML = '';
}

// ---------- 月の進行 ----------
function advance(months = 1) {
  if (state.busy || !state.world || state.world.gameOver) return;
  state.busy = true;
  const collected = [];
  let w = state.world;
  try {
    for (let i = 0; i < months && !w.gameOver; i++) {
      state.saves?.beginProcessing(w);
      const r = advanceMonth(w, {
        expectedMonthKey: monthKey(w.calendar),
        onSnapshot: (x) => state.saves?.savePreAdvance(x),
      });
      w = r.world;
      state.world = w; // 確定
      try {
        state.saves?.saveAuto(w);
      } finally {
        state.saves?.endProcessing();
      }
      collected.push(...r.notices);
      // まとめて進めている途中でも、義時が態度を選ぶべき出来事が迫ったら止める
      if (months > 1 && i < months - 1 && r.notices.some((n) => n.type === 'decision') && pendingDecisions(w).length) {
        toast('迫る出来事があるため、ここで止めました（本拠で態度を選べます）');
        break;
      }
    }
  } catch (e) {
    state.saves?.endProcessing();
    toast(e.message, true);
  } finally {
    state.busy = false;
  }
  render();
  if (!state.world.gameOver) {
    showNoticesModal(collected, months > 1 ? 'この一年の出来事' : `${formatDate(state.world.calendar)}の知らせ`);
  }
}

// ---------- イベント処理 ----------
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('button, tr[data-person], [data-back]');
  if (!t) return;
  if (t.matches('[data-back]') && ev.target !== t) return;
  if (t.matches('[data-close][data-tab]')) {
    closeModal();
    state.tab = t.dataset.tab;
    return render();
  }
  if (t.matches('[data-back], [data-close]')) return closeModal();

  const d = t.dataset;
  if (mapView && Object.keys(d).some((k) => k.startsWith('map')) && mapView.handleClick(d)) return;
  if (d.mobilize) {
    try {
      reserveAction(state.world, 'mobilize', { source: d.mobilize, houseId: d.house ?? null });
      closeModal();
      toast('動員を今月の行動として予定しました（月を進めると集まります）');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.tab) {
    state.tab = d.tab;
    return render();
  }
  if (d.tlview) {
    state.tlView = d.tlview;
    return render();
  }
  if (d.appointOpen) {
    openModal(instView.appointModal(), 'narrow');
    return;
  }
  if (d.appointSubmit) {
    try {
      const f = state.appoint;
      reserveAction(state.world, 'request_recommendation', { candidateId: f.candidateId, kind: f.kind, targetId: f.targetId, recommenderId: f.recommenderId, donation: Number(f.donation) || 0 });
      toast('推挙の依頼を予定しました');
      closeModal();
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.oppose) {
    try {
      reserveAction(state.world, 'oppose_appointment', { apptId: d.oppose });
      toast('反対運動を予定しました');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.orderRespond) {
    try {
      const rep = document.querySelector(`[data-order-rep="${d.orderRespond}"]`)?.value;
      const out = respondOrder(state.world, d.orderRespond, d.response, state.world.calendar, { replacementId: rep });
      toast(out[0]?.text ?? '応じました');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.manor) {
    try {
      reserveAction(state.world, 'manor', { targetId: d.target, manorKind: d.manor });
      toast(`${MANOR_KINDS[d.manor]}を予定しました`);
      closeModal();
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.manorOpen) {
    openModal(instView.manorModal(d.manorOpen), 'narrow');
    return;
  }
  if (d.masako) {
    try {
      reserveAction(state.world, 'ask_masako', { kind: d.masako, targetId: d.masako === 'mediate' ? state.masakoTarget : undefined });
      toast('政子への働きかけを予定しました');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.eventChoose) {
    try {
      chooseEventOption(state.world, d.eventChoose, d.choice);
      toast('態度を決めました（その月の処理で反映されます）');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.courtTitle || d.courtGift) {
    try {
      if (d.courtTitle) reserveAction(state.world, 'court_title', { titleId: d.courtTitle });
      else reserveAction(state.world, 'court_gift', { target: d.courtGift });
      toast(`${ACTIONS[d.courtTitle ? 'court_title' : 'court_gift'].name}を予定しました`);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.person) return showPerson(d.person);
  if (d.pick) return showPicker(d.pick);
  if (d.reserve) {
    try {
      reserveAction(state.world, d.reserve, { targetId: d.target });
      closeModal();
      toast(`${ACTIONS[d.reserve].name}を予定しました`);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.proposalOpen) return showProposal(d.proposalOpen);
  if (d.cmdPick) return showCommandPicker(d.cmdPick);
  if (d.judge) return showJudgment(d.judge, d.target);
  if (d.recommendOpen) return showRecommend();
  if (d.recSubmit) {
    const officeId = document.querySelector('[data-rec="office"]')?.value;
    const targetId = document.querySelector('[data-rec="person"]')?.value;
    try {
      reserveAction(state.world, 'recommend', { officeId, targetId });
      closeModal();
      toast('推挙を予定しました');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.reserveCmd) {
    try {
      reserveAction(state.world, d.reserveCmd, { targetId: d.target });
      closeModal();
      toast(`${ACTIONS[d.reserveCmd].name}を予定しました`);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.landAct) {
    try {
      reserveAction(state.world, d.landAct, { targetId: d.target });
      toast(`${ACTIONS[d.landAct].name}を予定しました`);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.reserveF) {
    try {
      reserveAction(state.world, d.reserveF, { targetId: d.target });
      toast(`${ACTIONS[d.reserveF].name}を予定しました`);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.offer) {
    try {
      setOfferChoice(state.world, d.offer, d.choice || null);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.propose) {
    const inter = document.querySelector('[data-proposal="intermediary"]')?.value || null;
    const gift = Number(document.querySelector('[data-proposal="gift"]')?.value || 0);
    try {
      reserveAction(state.world, 'propose', { targetId: d.propose, intermediaryId: inter, gift });
      closeModal();
      toast('縁談の打診を予定しました');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.acceptTerms) {
    try {
      reserveAction(state.world, 'accept_terms', { targetId: d.acceptTerms });
      toast('条件をのむことを予定しました');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.heir) {
    try {
      designateHeir(state.world, state.world.persons[state.world.player.personId].houseId, d.heir);
      toast('後継者を指名しました');
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.action) {
    try {
      reserveAction(state.world, d.action);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.cancel != null) {
    cancelAction(state.world, Number(d.cancel));
    return render();
  }
  if (d.save) {
    try {
      state.saves.saveManual(state.world, Number(d.save));
      toast(`枠 ${d.save} に保存しました`);
    } catch (e) {
      toast(e.message, true);
    }
    return render();
  }
  if (d.load) {
    if (state.world && !confirmLeave()) return;
    return loadSlot(d.load);
  }
  if (d.delete) {
    if (!window.confirm('このセーブを削除します。元に戻せません。よろしいですか？')) return;
    state.saves.remove(d.delete);
    return state.world ? render() : openSavesModal();
  }

  switch (d.act) {
    case 'new':
      return startNew();
    case 'continue': {
      const l = state.saves?.latestPlayable();
      if (l) loadSlot(l.slot);
      return;
    }
    case 'open-saves':
      return openSavesModal();
    case 'recover':
      state.saves.endProcessing();
      return loadSlot('pre-advance');
    case 'dismiss-recover':
      state.saves.endProcessing();
      return renderTitle();
    case 'advance':
      return advance(1);
    case 'advance-year':
      return advance(12);
    case 'to-title':
      closeModal();
      state.endingShown = false;
      return renderTitle();
    case 'export':
      return exportSave();
  }
});

function confirmLeave() {
  return window.confirm('現在の進行から別のセーブに切り替えます。保存していない今月の予定行動は失われます。よろしいですか？');
}

function openSavesModal() {
  openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>${renderSaves()}`);
}

document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.dataset.cmdQ) {
    const pos = el.selectionStart;
    showCommandPicker(el.dataset.cmdQ, el.value);
    const again = document.querySelector('[data-cmd-q]');
    again?.focus();
    try { again?.setSelectionRange(pos, pos); } catch { /* noop */ }
    return;
  }
  if (el.dataset.pickerQ) {
    const pos = el.selectionStart;
    showPicker(el.dataset.pickerQ, el.value);
    const again = document.querySelector('[data-picker-q]');
    again?.focus();
    try { again?.setSelectionRange(pos, pos); } catch { /* noop */ }
    return;
  }
  if (el.dataset.filter) {
    state.filters[el.dataset.filter] = el.value;
    const pos = el.selectionStart;
    render();
    const again = document.querySelector(`[data-filter="${el.dataset.filter}"]`);
    if (again && el.tagName === 'INPUT') {
      again.focus();
      try { again.setSelectionRange(pos, pos); } catch { /* noop */ }
    }
  }
});

document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (mapView && mapView.handleChange(el)) return;
  if (el.matches('[data-appoint][type=number]')) {
    state.appoint.donation = el.value;
    openModal(instView.appointModal(), 'narrow');
    return;
  }
  if (el.matches('[data-intel-filter]')) {
    state.intelFilter = el.value;
    render();
  } else if (el.matches('[data-role]')) {
    try {
      setRetainerRole(state.world, el.dataset.role, el.value);
      toast('役目を改めました');
    } catch (e) {
      toast(e.message, true);
    }
    render();
  } else if (el.matches('[data-dev-reveal]')) {
    state.world.devReveal = el.checked;
    render();
  } else if (el.matches('[data-land-filter]')) {
    state.landFilter = el.value;
    render();
  } else if (el.matches('[data-appoint]')) {
    state.appoint[el.dataset.appoint] = el.value;
    if (el.dataset.appoint === 'kind') state.appoint.targetId = '';
    if (el.type !== 'number') openModal(instView.appointModal(), 'narrow');
  } else if (el.matches('[data-masako-target]')) {
    state.masakoTarget = el.value;
    render();
  } else if (el.matches('[data-bio]')) {
    state.bioPerson = el.value;
    render();
  } else if (el.matches('[data-tl]')) {
    state.tlFilter = el.value;
    render();
  } else if (el.matches('[data-act="import"]') && el.files?.[0]) {
    el.files[0].text().then((text) => {
      try {
        const r = state.saves.importText(text);
        state.world = r.world;
        state.tab = 'home';
        closeModal();
        render();
        toast(r.migrated ? '旧形式のデータを変換して読み込みました' : 'ファイルから読み込みました');
      } catch (e) {
        toast(e.message, true);
      }
    });
  }
});

function exportSave() {
  const text = state.saves.exportText(state.world);
  const blob = new Blob([text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `hojo-yoshitoki_${monthKey(state.world.calendar)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closeModal();
});

boot();

// 開発・デバッグ用
window.__game = { state, displayName };
