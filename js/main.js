// 画面（UI）。ゲームロジックは js/engine/ にあり、ここでは表示と操作の受け付けのみを行う。

import { GAME_VERSION, SCHEMA_VERSION, ABILITY_LABELS, PERSONALITY_LABELS, CERTAINTY, DEATH_KIND_LABELS } from './engine/constants.js';
import { formatDate, monthKey } from './engine/calendar.js';
import { loadScenario, browserReadJson } from './engine/scenario.js';
import { createWorld, visiblePersons, player } from './engine/world.js';
import { advanceMonth } from './engine/monthly.js';
import { ACTIONS, reserveAction, cancelAction, canAct } from './engine/actions.js';
import { createSaveManager, wrapLocalStorage } from './engine/save.js';
import { formatAge, displayName, fullDisplayName, birthText, ageAt } from './engine/persons.js';

const SCENARIO_URL = 'data/scenario_1180';

const state = {
  scenario: null,
  world: null,
  saves: null,
  tab: 'home',
  busy: false,
  filters: { q: '', house: '', status: 'alive' },
  tlFilter: 'all',
};

const $app = document.getElementById('app');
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

function cert(c) {
  return c ? `<span class="cert ${esc(c)}" title="${esc(CERTAINTY[c] ?? '')}">${esc(c)}</span>` : '';
}

const TYPE_LABEL = { birth: '誕生', death: '死去', adult: '元服', move: '動向', house: '家督', era: '改元', action: '行動', system: '記録' };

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
    state.saves = createSaveManager(wrapLocalStorage(window.localStorage));
  } catch {
    toast('ブラウザの保存領域を使えません。セーブ機能が無効です。', true);
  }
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
    <div class="title-foot">Version ${esc(GAME_VERSION)}（開発 Phase 1：時間・人物・誕生と死・セーブ）<br>
    人物の能力値・性格はゲームバランス用の仮置きで、史実の評価ではありません。</div>
  </div></div>`;
}

function startNew() {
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
  { id: 'people', label: '人物一覧' },
  { id: 'timeline', label: '年表・記録' },
  { id: 'saves', label: 'セーブ管理' },
  { sep: true },
  { id: 'map', label: '地図', phase: 7 },
  { id: 'politics', label: '政治', phase: 4 },
  { id: 'family', label: '家・婚姻', phase: 2 },
  { id: 'intel', label: '情報', phase: 6 },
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
      <section class="card">
        <div class="card-head"><h3>今月の行動</h3><span class="muted">残り ${w.player.actionPoints} / ${w.player.maxActionPoints}</span></div>
        ${act.ok ? '' : `<div class="locked">${esc(act.reason)}</div>`}
        <div class="actions">${Object.values(ACTIONS).map((a) => `
          <button class="action" data-action="${a.id}" ${!act.ok || w.player.actionPoints <= 0 ? 'disabled' : ''}>
            <b>${esc(a.name)}</b><span>${esc(a.description)}</span></button>`).join('')}
        </div>
        <div class="reserved">${w.player.reservedActions.map((id, i) => `<span class="chip">${esc(ACTIONS[id].name)}<button data-cancel="${i}" title="取り消す">×</button></span>`).join('') || '<span class="muted">予定された行動はありません。「次の月へ」で実行されます。</span>'}</div>
        <p class="tiny" style="margin-top:.8rem">交渉・婚姻・諜報・軍事などの行動は今後の開発段階（Phase 2〜8）で追加されます。</p>
      </section>
      <section class="card">
        <div class="card-head"><h3>知らせ</h3><span class="muted">${esc(formatDate(w.calendar))}</span></div>
        ${noticeList(w.notifications)}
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
    <span class="muted">${list.length}人</span>
  </div>
  <table class="list">
    <thead><tr><th>名前</th><th>家</th><th>年齢</th><th>身分</th><th>所在</th><th>状態</th></tr></thead>
    <tbody>${list.map((p) => `
      <tr class="row ${p.status}" data-person="${p.id}">
        <td class="name-cell">${esc(fullDisplayName(p))}<div class="tiny">${esc(p.reading ?? '')}</div></td>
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
  const opts = [['all', 'すべて'], ['birth', '誕生'], ['death', '死去'], ['adult', '元服'], ['move', '動向'], ['house', '家督'], ['era', '改元'], ['action', '行動']];
  return `
  <h2>年表・記録</h2>
  <div class="filters"><select data-tl>${opts.map(([v, t]) => `<option value="${v}" ${state.tlFilter === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
  <span class="muted">このゲーム内で実際に起きた出来事のみを記録しています。</span></div>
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
          ${p.spouseIds?.length ? `<dt>配偶者</dt><dd>${p.spouseIds.map(personLink).join('、')}</dd>` : ''}
          ${sibs.length ? `<dt>兄弟姉妹</dt><dd>${sibs.map((s) => personLink(s.id)).join('、')}</dd>` : ''}
          ${kids.length ? `<dt>子</dt><dd>${kids.map((s) => personLink(s.id)).join('、')}</dd>` : ''}
        </dl>${p.familyNote ? `<p class="tiny">${esc(p.familyNote)}</p>` : ''}</div>
      </div>
      <div>
        <div class="section"><h4>能力 ${cert('D')}</h4>${statBars(p.stats, ABILITY_LABELS)}<p class="tiny">${esc(p.statsSource ?? '')}</p></div>
        <div class="section"><h4>性格 ${cert('D')}</h4>${statBars(p.personality ?? {}, PERSONALITY_LABELS, 'personality')}
          <p class="tiny">開発用の表示です。情報収集（Phase 6）実装後は、義時が知り得た範囲だけを表示します。</p></div>
        ${p.behaviorNote ? `<div class="section"><h4>行動原理（ゲーム上の仮説）</h4><p style="margin:0">${esc(p.behaviorNote)}</p></div>` : ''}
        ${src.length ? `<div class="section"><h4>参考資料</h4><ul class="tiny" style="margin:0;padding-left:1.1rem">${src.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join('')}</ul></div>` : ''}
      </div>
    </div>`);
}

function showEnding() {
  const g = state.world.gameOver;
  openModal(`
    <div class="ending">
      <div class="big">${g.lifespanCompleted ? '生涯を終えたが、天下掌握は未達' : 'ゲームオーバー'}</div>
      <p>${esc(formatDate(g.date))}</p>
      <p>${esc(g.text)}</p>
      <p class="tiny">義時の後継者への操作の引き継ぎは行いません。</p>
      <div style="display:flex;gap:.6rem;justify-content:center;margin-top:1rem">
        <button class="btn" data-close>記録を見る</button>
        <button class="btn btn-primary" data-act="to-title">タイトルへ</button>
      </div>
    </div>`, 'narrow');
}

function showNoticesModal(notices, title) {
  const important = notices.filter((n) => ['birth', 'death', 'adult', 'move', 'era', 'house'].includes(n.type));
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
  if (t.matches('[data-back], [data-close]')) return closeModal();

  const d = t.dataset;
  if (d.tab) {
    state.tab = d.tab;
    return render();
  }
  if (d.person) return showPerson(d.person);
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
  if (el.matches('[data-tl]')) {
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
