// 朝廷画面・迫る出来事・歴史の分岐（Phase 8）。表示のみ。操作は main.js のクリック処理から行う

import { formatDate } from '../engine/calendar.js';
import { formatAge } from '../engine/persons.js';
import { ACTIONS, actionBlocker, canAct } from '../engine/actions.js';
import {
  COURT_METRICS,
  COURT_TARGETS,
  INVERSE_METRICS,
  courtHeads,
  courtView,
  rankOf,
  requestableTitles,
  subordinationLabel,
  titleText,
  titlesOf,
} from '../engine/court.js';
import { eventHistory, pendingDecisions } from '../engine/events.js';

export function createCourtView({ state, esc, personLink, cert }) {
  const QUALITY = { high: '確度高', mid: '確度中', low: '確度低（古い）', dev: '開発用表示', none: '' };

  function headLine(label, h, w) {
    if (!h) return `<dt>${esc(label)}</dt><dd class="muted">不在</dd>`;
    const p = h.id ? w.persons[h.id] : null;
    return `<dt>${esc(label)}</dt><dd>${p ? `${personLink(p.id)} <span class="tiny muted">${esc(formatAge(p, w.calendar))}</span>` : `${esc(h.name)} <span class="tiny muted">（未登録の人物）</span>`}</dd>`;
  }

  function metricBars(view) {
    if (!view.values) return '<p class="muted">朝廷の様子はまだ分かりません。「京へ使者を送る」か、京都守護などの役職を通じて知ることができます。</p>';
    return `<div class="bars court-bars">${Object.entries(COURT_METRICS)
      .map(([k, label]) => {
        const v = view.values[k];
        const bad = INVERSE_METRICS.has(k);
        return `<div class="bar ${bad ? 'inv' : ''}"><span>${esc(label)}</span><span class="track"><span class="fill" style="width:${v}%"></span></span><span class="v">${v}</span></div>`;
      })
      .join('')}</div>
      <p class="tiny">「朝廷の自立性」「反幕府派の結束」は高いほど鎌倉に不利です。</p>`;
  }

  function render() {
    const w = state.world;
    const pid = w.player.personId;
    const me = w.persons[pid];
    const act = canAct(w);
    const noAp = !act.ok || w.player.actionPoints <= 0;
    const heads = courtHeads(w);
    const view = courtView(w);
    const titles = requestableTitles(w);
    const blk = (r) => (noAp ? '行動できません' : actionBlocker(w, r));
    const titleBtn = (t) => {
      const err = blk({ actionId: 'court_title', titleId: t.id });
      return `<button class="action" data-court-title="${esc(t.id)}" ${err ? 'disabled' : ''} title="${esc(err ?? '')}"><b>${esc(t.name)}</b><span>${esc(err ?? (t.kind === 'kami' ? `${t.province}の国司。得分 月${t.income}貫（仮置き）` : t.kind === 'capital' ? '京職の官' : '武官'))}</span></button>`;
    };
    const giftBtn = (k) => {
      const err = blk({ actionId: 'court_gift', target: k });
      return `<button class="action" data-court-gift="${esc(k)}" ${err ? 'disabled' : ''} title="${esc(err ?? '')}"><b>${esc(COURT_TARGETS[k].label)}へ献上</b><span>${esc(err ?? `${COURT_METRICS[COURT_TARGETS[k].metric]}を深める（30貫）`)}</span></button>`;
    };
    const simple = (id) => {
      const err = blk({ actionId: id });
      return `<button class="action" data-action="${id}" ${err ? 'disabled' : ''} title="${esc(err ?? '')}"><b>${esc(ACTIONS[id].name)}</b><span>${esc(err ?? ACTIONS[id].description)}</span></button>`;
    };
    // 官位を持つ人物（義時が知る者：坂東の武士と朝廷の主な人物）
    const holders = Object.values(w.persons)
      .filter((p) => p.status === 'alive' && (rankOf(p).tier > 0 || titlesOf(p).length))
      .sort((a, b) => rankOf(b).tier - rankOf(a).tier);
    const log = w.log.filter((l) => l.type === 'court').slice(-10).reverse();
    return `<h2>朝廷</h2>
    <div class="grid-home">
      <div class="stack">
        <section class="card"><div class="card-head"><h3>朝廷の主</h3><span class="muted">${esc(formatDate(w.calendar))}</span></div>
          <dl class="kv">
            ${headLine('天皇', heads.emperor, w)}
            ${headLine('治天の君', heads.chiten && heads.chiten.id !== heads.emperor?.id ? heads.chiten : null, w)}
            ${headLine('摂政・関白', heads.regent, w)}
          </dl>
          <p class="tiny">治天の君は院政を行う院（上皇・法皇）。院政がなければ天皇が自ら政を行います。朝廷は一つの意思ではなく、院・天皇・摂関家・院近臣がそれぞれの思惑で動きます。</p>
        </section>
        <section class="card"><div class="card-head"><h3>朝廷との関係</h3><span class="muted">${view.values ? `${esc(QUALITY[view.quality] ?? '')}${view.age ? `・${view.age}か月前` : ''}` : ''}</span></div>
          ${view.subordination != null ? `<p style="margin:.2rem 0 .6rem"><b>朝廷従属度 ${view.subordination}</b>　<span class="tiny">${esc(subordinationLabel(view.subordination))}</span></p>` : ''}
          ${metricBars(view)}
          ${view.source ? `<p class="tiny">情報源：${esc(view.source)}</p>` : ''}
        </section>
        <section class="card"><div class="card-head"><h3>朝廷の動き</h3></div>
          <ul class="notices">${log.map((l) => `<li><span class="muted">${esc(formatDate(l.date))}</span>　${esc(l.text)}${cert(l.certainty)}</li>`).join('') || '<li class="muted">記録はまだありません。</li>'}</ul>
        </section>
      </div>
      <div class="stack">
        <section class="card"><div class="card-head"><h3>義時の官位</h3><span class="muted">${esc(titleText(me) || '無位無官')}</span></div>
          <p class="tiny">官位は鎌倉殿の推挙を得て朝廷に願い出ます。推挙があっても任官するとは限らず、朝廷側の院近臣・反幕府派の動きで決まります。国司に任じられても、その国の所領を支配することにはなりません（仕様書12-2）。</p>
          <div class="actions">${titles.map(titleBtn).join('') || '<p class="muted">いま望める官職はありません。</p>'}</div>
        </section>
        <section class="card"><div class="card-head"><h3>朝廷工作</h3><span class="muted">行動可能数を使います</span></div>
          <div class="actions">${Object.keys(COURT_TARGETS).map(giftBtn).join('')}${simple('court_envoy')}${simple('court_pressure')}</div>
        </section>
        <section class="card"><div class="card-head"><h3>官位を持つ人々</h3></div>
          <table class="list"><thead><tr><th>人物</th><th>位階・官職</th></tr></thead><tbody>
          ${holders.map((p) => `<tr><td>${personLink(p.id)}</td><td class="tiny">${esc(titleText(p))}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">—</td></tr>'}
          </tbody></table>
        </section>
      </div>
    </div>`;
  }

  /** 本拠に出す「迫る出来事」 */
  function decisionsCard() {
    const w = state.world;
    const list = pendingDecisions(w);
    if (!list.length) return '';
    return `<section class="card decision"><div class="card-head"><h3>迫る出来事</h3><span class="muted">選ばなければ既定の態度になります</span></div>
      ${list
        .map(
          (d) => `<div class="decision-item"><b>${esc(d.name)}</b>${d.resolveAt ? `<span class="tiny muted">（${esc(formatDate(d.resolveAt))}ごろ）</span>` : ''}
          <p class="tiny">${esc(d.text)}</p>
          <div class="actions">${d.choices
            .map((c) => {
              const on = (d.chosen ?? d.defaultChoice) === c.id;
              return `<button class="action ${on ? 'chosen' : ''}" data-event-choose="${esc(d.eventId)}" data-choice="${esc(c.id)}" ${c.available ? '' : 'disabled'}><b>${on ? '● ' : ''}${esc(c.label)}${c.historical ? '<span class="tag">史実</span>' : ''}</b><span>${esc(c.desc || (c.available ? '' : '条件を満たしていません'))}</span></button>`;
            })
            .join('')}</div></div>`
        )
        .join('')}
    </section>`;
  }

  /** 年表に出す「歴史の分岐」 */
  function branchesCard() {
    const w = state.world;
    const list = eventHistory(w);
    if (!list.length) return '';
    return `<section class="card"><div class="card-head"><h3>史実の出来事と、この歴史</h3><span class="muted">${list.filter((x) => !x.st.historical).length}件が史実と異なる展開</span></div>
      <table class="list"><thead><tr><th>年月</th><th>出来事</th><th>この歴史では</th></tr></thead><tbody>
      ${list
        .map((x) => {
          const o = (x.def.outcomes ?? []).find((y) => y.id === x.st.outcome);
          const label = x.st.legacy ? '史実どおり（旧セーブから移行）' : x.st.outcome === 'lapsed' ? '起きなかった' : x.st.outcome?.startsWith('alt:') ? '前提が崩れ、起きなかった' : x.st.historical ? '史実どおり' : `史実と異なる（${o?.id ?? ''}）`;
          return `<tr><td class="tiny">${esc(formatDate(x.st.resolvedAt))}</td><td>${esc(x.def.name)} ${cert(x.def.history?.certainty)}<div class="tiny muted">史実：${esc(x.def.history?.text ?? '')}</div></td><td class="${x.st.historical ? '' : 'diverged'}">${esc(label)}</td></tr>`;
        })
        .join('')}
      </tbody></table></section>`;
  }

  return { render, decisionsCard, branchesCard };
}

