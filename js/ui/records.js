// 記録と評価の画面部品（Phase 9）：天下掌握の見通し・終幕・人物伝・所領変遷・勢力変遷・人物の履歴

import { formatDate, toIndex } from '../engine/calendar.js';
import { fullDisplayName } from '../engine/persons.js';
import { EVAL_ITEMS, evaluate, evaluationSummary } from '../engine/evaluation.js';
import { RIGHT_LABELS, holderName, holdingsOf } from '../engine/economy.js';
import { rankName, titleDef } from '../engine/court.js';

const STANCE_LABEL = { genji: '源氏方', heike: '平家方', court: '朝廷', neutral: '中立・不明' };

export function createRecordsView({ state, esc, personLink, cert }) {
  function evalBars(values, thresholds) {
    return `<div class="bars court-bars">${EVAL_ITEMS.map((it) => {
      const v = values[it.key];
      const ok = v >= thresholds[it.key];
      return `<div class="bar ${ok ? 'ok' : 'ng'}" title="${esc(it.desc)}"><span>${esc(it.label)}</span><span class="track"><span class="fill" style="width:${v}%"></span><i class="goal" style="left:${thresholds[it.key]}%"></i></span><span class="v">${v}</span></div>`;
    }).join('')}</div>`;
  }

  /** 政治画面に出す「天下掌握の見通し」 */
  function outlookCard() {
    const w = state.world;
    const ev = evaluate(w);
    const values = Object.fromEntries(Object.entries(ev.items).map(([k, v]) => [k, v.value]));
    const notes = EVAL_ITEMS.flatMap((it) => ev.items[it.key].notes.map((n) => `${it.label}：${n}`));
    return `<section class="card"><div class="card-head"><h3>天下掌握の見通し</h3><span class="muted">縦線は目安</span></div>
      ${evalBars(values, ev.thresholds)}
      <p class="tiny" style="margin-top:.5rem">${esc(evaluationSummary(ev))}</p>
      ${notes.length ? `<ul class="tiny" style="margin:.3rem 0 0;padding-left:1.1rem">${notes.slice(0, 8).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      <p class="tiny">クリアには、5つの項目すべてが目安に届いた状態で、義時が暗殺・処刑・戦死ではなく天寿を全うすることが必要です（仕様書14章）。執権になる・承久の乱に勝つだけでは足りません。目安の値はテストプレイで調整した仮置きです。</p>
    </section>`;
  }

  /** 終幕 */
  function endingHtml() {
    const w = state.world;
    const g = w.gameOver;
    const title = g.cleared ? '天下掌握' : g.lifespanCompleted ? '生涯を終えたが、天下掌握は未達' : 'ゲームオーバー';
    return `<div class="ending">
      <div class="big">${esc(title)}</div>
      <p>${esc(formatDate(g.date))}</p>
      <p>${esc(g.text)}</p>
      ${g.evaluation ? `<div style="text-align:left;max-width:520px;margin:0 auto">${evalBars(g.evaluation, g.thresholds)}</div>` : ''}
      ${g.epilogue?.length ? `<div class="epilogue">${g.epilogue.map((l) => `<p>${esc(l)}</p>`).join('')}</div>` : ''}
      <p class="tiny">操作人物は後継者に引き継ぎません。「記録を見る」で、この歴史の年表・人物伝・所領と勢力の移り変わりを振り返れます。</p>
      <div style="display:flex;gap:.6rem;justify-content:center;margin-top:1rem">
        <button class="btn" data-close data-tab="timeline">記録を見る</button>
        <button class="btn btn-primary" data-act="to-title">タイトルへ</button>
      </div>
    </div>`;
  }

  /** 人物の履歴（人物詳細） */
  function personHistory(p) {
    const w = state.world;
    const items = [];
    for (const l of w.log) if ((l.personIds ?? []).includes(p.id) && l.type !== 'decision' && !(l.type === 'npc' && /訪ねて|贈り物|使者を送って/.test(l.text))) items.push({ date: l.date, text: l.text });
    for (const o of Object.values(w.offices ?? {})) {
      for (const h of o.history ?? []) {
        if (h.personId !== p.id) continue;
        items.push({ date: h.from, text: `${o.name}に就く` });
        if (h.to) items.push({ date: h.to, text: `${o.name}を離れる` });
      }
    }
    for (const c of p.courtHistory ?? []) items.push({ date: c.date, text: c.kind === 'rank' ? `${rankName(c.id)}に叙される` : `${titleDef(c.id)?.name ?? c.id}に任じられる` });
    const seen = new Set();
    const list = items
      .sort((a, b) => toIndex(a.date) - toIndex(b.date))
      .filter((x) => {
        const k = `${toIndex(x.date)}|${x.text}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    const holdings = [...holdingsOf(w, 'person', p.id), ...(w.houses[p.houseId]?.headId === p.id ? holdingsOf(w, 'house', p.houseId) : [])];
    return `${holdings.length ? `<div class="section"><h4>所領${w.houses[p.houseId]?.headId === p.id ? '（家の所領を含む）' : ''}</h4><ul class="tiny" style="margin:0;padding-left:1.1rem">${holdings.map((r) => `<li>${esc(w.estates[r.estateId]?.name ?? '')}：${esc(RIGHT_LABELS[r.kind] ?? r.kind)}${cert(r.certainty)}</li>`).join('')}</ul></div>` : ''}
      ${list.length ? `<div class="section"><h4>履歴（この歴史で起きたこと）</h4><ul class="tiny history" style="margin:0;padding-left:1.1rem">${list.slice(-25).map((x) => `<li><span class="muted">${esc(formatDate(x.date))}</span>　${esc(x.text)}</li>`).join('')}</ul></div>` : ''}`;
  }

  /** 年表の切り替え：人物伝・所領変遷・勢力変遷 */
  function biography() {
    const w = state.world;
    const counts = {};
    for (const l of w.log) for (const id of l.personIds ?? []) counts[id] = (counts[id] ?? 0) + 1;
    const people = Object.values(w.persons).filter((p) => p.status !== 'unborn' && counts[p.id] && !p.fictional).sort((a, b) => counts[b.id] - counts[a.id]);
    const sel = state.bioPerson && w.persons[state.bioPerson] ? state.bioPerson : w.player.personId;
    const p = w.persons[sel];
    const routine = (l) => l.type === 'decision' || (l.type === 'npc' && /訪ねて|贈り物|使者を送って/.test(l.text));
    const life = w.log.filter((l) => (l.personIds ?? []).includes(sel) && !routine(l));
    return `<div class="filters"><select data-bio>${people.map((x) => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(fullDisplayName(x))}（${counts[x.id]}件）</option>`).join('')}</select>
      <span class="muted">${personLink(sel)}の、この歴史での歩み</span></div>
      <section class="card">
        <dl class="kv"><dt>家</dt><dd>${esc(w.houses[p.houseId]?.name ?? '')}</dd><dt>状態</dt><dd>${p.status === 'alive' ? '存命' : `故人（${esc(formatDate(p.death))}・${esc(p.death?.cause ?? '')}）`}</dd>
        ${p.historyDiverged ? '<dt>史実との違い</dt><dd>史実とは異なる生涯を歩んでいる</dd>' : ''}</dl>
        <div class="timeline">${life.map((l) => `<div class="tl-item ${esc(l.type)}"><span class="muted">${esc(formatDate(l.date))}</span>　${esc(l.text)}${cert(l.certainty)}</div>`).join('') || '<p class="muted">記録はありません。</p>'}</div>
      </section>`;
  }

  function landHistory() {
    const w = state.world;
    const rows = (w.landRights ?? [])
      .filter((r) => r.since)
      .slice()
      .sort((a, b) => toIndex(b.end ?? b.since) - toIndex(a.end ?? a.since))
      .slice(0, 120);
    return `<section class="card"><div class="card-head"><h3>所領の移り変わり</h3><span class="muted">新しい順・最大120件</span></div>
      <table class="list"><thead><tr><th>所領</th><th>権利</th><th>持ち主</th><th>期間</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(w.estates[r.estateId]?.name ?? '')}<div class="tiny">${esc(w.estates[r.estateId]?.province ?? '')}</div></td><td>${esc(RIGHT_LABELS[r.kind] ?? r.kind)}${cert(r.certainty)}</td><td>${esc(holderName(w, r))}${r.note ? `<div class="tiny">${esc(r.note)}</div>` : ''}</td><td class="tiny">${esc(formatDate(r.since))}〜${r.end ? `${esc(formatDate(r.end))}${r.end.reason ? `（${esc(END_REASON[r.end.reason] ?? r.end.reason)}）` : ''}` : '現在'}</td></tr>`).join('')}
      </tbody></table></section>`;
  }

  function powerHistory() {
    const w = state.world;
    const houses = Object.values(w.houses).filter((h) => h.id !== 'house_imperial');
    const log = w.log.filter((l) => ['faction', 'move', 'war', 'event'].includes(l.type) && /陣営|参じ|従い|寝返|派閥|滅|離反|降伏|挙兵|追討|合戦|戦い|乱|変/.test(l.text)).slice(-60).reverse();
    return `<section class="card"><div class="card-head"><h3>家々の現在</h3></div>
      <table class="list"><thead><tr><th>家</th><th>立場</th><th>当主</th><th>家格</th></tr></thead><tbody>
      ${houses.map((h) => `<tr><td>${esc(h.name)}</td><td>${h.fallen ? `<b>滅亡</b><span class="tiny">（${esc(formatDate(h.fallen))}）</span>` : esc(STANCE_LABEL[h.stance] ?? h.stance)}</td><td>${h.fallen ? '—' : h.headId && w.persons[h.headId] ? personLink(h.headId) : '<span class="muted tiny">不在（後継者は未登録）</span>'}</td><td>${h.prestige ?? ''}</td></tr>`).join('')}
      </tbody></table></section>
      <section class="card"><div class="card-head"><h3>勢力の移り変わり</h3><span class="muted">陣営・派閥・合戦・事件</span></div>
      <div class="timeline">${log.map((l) => `<div class="tl-item ${esc(l.type)}"><span class="muted">${esc(formatDate(l.date))}</span>　${esc(l.text)}</div>`).join('') || '<p class="muted">記録はありません。</p>'}</div></section>`;
  }

  return { outlookCard, endingHtml, personHistory, biography, landHistory, powerHistory };
}

const END_REASON = { confiscated: '没収', withdrawn: '撤退', death: '死去', lawsuit: '訴訟', reward: '恩賞', transfer: '移転', abolished: '廃止' };
