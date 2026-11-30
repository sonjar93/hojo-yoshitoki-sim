// 制度の画面部品（仕様書 v1.1 8章）：任命の履歴・幕府機構・推挙・使者と命令・荘園詳細・政子
import { formatDate, fromIndex, toIndex } from '../engine/calendar.js';
import { displayName } from '../engine/persons.js';
import { ACTIONS, MANOR_KINDS, actionBlocker, canAct } from '../engine/actions.js';
import { AUTHORITY_LABELS, OFFICE_TYPES, STATUS_LABELS, DOC_LABELS, appointmentsOf, documentOf, practicalControl, workloadOf } from '../engine/appointments.js';
import { REQUEST_KINDS, candidatesForPlayer, pendingAppointments, recommendersFor, requestTargets, assessRequest } from '../engine/recommend.js';
import { ORDER_TYPES, RESPONSE_LABELS, TARGET_STATUS, openOrders, refusalChance } from '../engine/orders.js';
import { HONJO_KIND_LABELS, JITO_MODE_LABELS, LAND_TYPE_LABELS, holderName, rightsOf } from '../engine/economy.js';
import { honjoRelation, manorBlocker } from '../engine/manors.js';
import { MASAKO, MASAKO_ACTIONS, masakoAuthority, masakoBlocker, masakoView } from '../engine/masako.js';
import { getRelation, kinshipLabel } from '../engine/relations.js';
import { isRestrained, politicalSupport } from '../engine/politics.js';

const AUTH_KEYS = { honor: '名誉', admin: '実務', personnel: '人事', military: '軍事', finance: '財政', judicial: '裁判', documents: '文書' };

export function createInstitutionsView({ state, esc, personLink, cert }) {
  const w = () => state.world;

  /** 人物詳細：官位・官職・幕府役職・守護・地頭職の在任履歴（任命主体・推挙者・状態） */
  function appointmentsSection(p) {
    const list = appointmentsOf(w(), p.id).filter((r) => r.officeType !== 'court_rank' || r.status !== 'dismissed').slice(-20).reverse();
    if (!list.length) return '';
    return `<div class="section"><h4>官職・役職の在任履歴</h4><table class="list tiny"><thead><tr><th>種類</th><th>職</th><th>任命主体</th><th>推挙者</th><th>期間</th><th>状態</th></tr></thead><tbody>
      ${list.map((r) => {
        const doc = documentOf(w(), r.documentId);
        return `<tr><td>${esc(OFFICE_TYPES[r.officeType] ?? r.officeType)}</td><td>${esc(r.label ?? r.officeId)}${cert(r.certainty)}</td><td>${esc(AUTHORITY_LABELS[r.authority] ?? '')}${doc ? `<div class="muted">${esc(DOC_LABELS[doc.type] ?? '')}</div>` : ''}</td><td>${r.recommenderId ? personLink(r.recommenderId) : '—'}</td><td>${esc(formatDate(r.appointedAt))}〜${r.dismissedAt ? esc(formatDate(r.dismissedAt)) : ''}</td><td class="${r.status === 'challenged' ? 'diverged' : ''}">${esc(STATUS_LABELS[r.status] ?? r.status)}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }

  /** 政治画面：幕府機構（役職者と実務掌握度・権限の内訳） */
  function bakufuCard() {
    const W = w();
    const offs = Object.values(W.offices ?? {}).filter((o) => o.institution !== '守護');
    const shugo = Object.values(W.offices ?? {}).filter((o) => o.institution === '守護');
    const row = (o) => {
      const st = o.active ? (o.holderId ? personLink(o.holderId) : '<span class="muted">空席</span>') : o.closed ? '<span class="muted">廃止</span>' : `<span class="muted">未導入${o.established ? `（${esc(formatDate(o.established))}〜）` : '（出来事しだい）'}</span>`;
      const auth = o.authority ? Object.entries(o.authority).filter(([, v]) => v >= 3).map(([k]) => AUTH_KEYS[k]).join('・') : '';
      return `<tr><td>${esc(o.name)}<div class="tiny muted">${esc(auth)}</div></td><td>${st}</td><td>${o.active && o.holderId ? practicalControl(W, o) : '—'}</td></tr>`;
    };
    const load = workloadOf(W, W.player.personId);
    return `<section class="card"><div class="card-head"><h3>幕府機構</h3><span class="muted">実務掌握度＝実務の才と在任の長さ</span></div>
      <table class="list"><thead><tr><th>機関・役職</th><th>役職者</th><th>実務掌握</th></tr></thead><tbody>${offs.map(row).join('')}</tbody></table>
      <details style="margin-top:.4rem"><summary class="tiny">守護（国単位・${shugo.filter((o) => o.active).length}か国）</summary>
      <table class="list"><tbody>${shugo.map(row).join('')}</tbody></table>
      <p class="tiny">守護は一国の軍事・警察（大犯三箇条）が中心で、国司の行政権や荘園領主・地頭の権利は奪いません。</p></details>
      <p class="tiny">義時の兼任：幕府の職 ${load.posts}つ${load.apPenalty ? '（政務の負担で行動回数 −1）' : ''}${load.concentration ? '・中枢の機関を複数握り、周囲が警戒している' : ''}</p>
    </section>`;
  }

  /** 政治画面：推挙の依頼と任命待ち・朝廷命令を拒める見込み */
  function appointCard() {
    const W = w();
    const pend = pendingAppointments(W);
    const act = canAct(W);
    const noAp = !act.ok || W.player.actionPoints <= 0;
    const sup = politicalSupport(W, W.player.personId);
    const test = { targetPersonId: W.player.personId, docType: 'inzen' };
    const rc = refusalChance(W, test);
    const rcp = refusalChance(W, test, { protect: true });
    const m = W.court?.metrics;
    return `<section class="card"><div class="card-head"><h3>任官・補任</h3></div>
      <dl class="kv"><dt>朝廷信用</dt><dd>${m ? Math.round((m.cloistered + m.courtiers) / 2) : '—'}<span class="tiny">（院・院近臣との関係）</span></dd>
      <dt>幕府内の支持</dt><dd>支持 ${sup.supporters.length}人・反発 ${sup.opponents.length}人</dd>
      <dt>朝廷の解任命令を拒める見込み</dt><dd>${Math.round(rc.chance * 100)}%（幕府の保護を得れば ${Math.round(rcp.chance * 100)}%）</dd></dl>
      <button class="btn btn-small" data-appoint-open="1" ${noAp ? 'disabled' : ''}>推挙を依頼する</button>
      <div class="section"><h4>任命待ち</h4>${pend.length ? `<ul class="notices">${pend.map((r) => {
        const err = actionBlocker(W, { actionId: 'oppose_appointment', apptId: r.id });
        return `<li>${personLink(r.personId)} → ${esc(r.label)}<span class="tiny">（推挙：${r.recommenderId ? esc(displayName(W.persons[r.recommenderId])) : '—'}${r.request?.opposedBy?.length ? '・反対運動あり' : ''}）</span>
          ${r.request?.byPlayer ? '<span class="tiny muted">義時の願い出</span>' : `<button class="btn btn-small" data-oppose="${r.id}" ${noAp || err ? 'disabled' : ''} title="${esc(err ?? '')}">反対する</button>`}</li>`;
      }).join('')}</ul>` : '<p class="muted tiny">いまは任命待ちの者はいません。</p>'}</div>
    </section>`;
  }

  /** 推挙依頼の画面（モーダル） */
  function appointModal() {
    const W = w();
    const f = (state.appoint ??= { kind: 'bakufu', candidateId: W.player.personId, targetId: '', recommenderId: '', donation: 0 });
    const cands = candidatesForPlayer(W).filter((p) => f.kind === 'jito' || p.sex !== 'female');
    const recs = recommendersFor(W, f.kind);
    const targets = requestTargets(W, f.kind);
    if (!targets.some((t) => t.id === f.targetId)) f.targetId = targets[0]?.id ?? '';
    if (!recs.some((p) => p.id === f.recommenderId)) f.recommenderId = recs[0]?.id ?? '';
    if (!cands.some((p) => p.id === f.candidateId)) f.candidateId = cands[0]?.id ?? '';
    const req = { actionId: 'request_recommendation', ...f, donation: Number(f.donation) || 0 };
    const err = actionBlocker(W, req);
    const a = !err ? assessRequest(W, req) : null;
    const opt = (list, cur, lab) => list.map((x) => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${esc(lab(x))}</option>`).join('');
    return `<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
      <h2>推挙を依頼する</h2>
      <div class="section"><h4>求める職</h4><select data-appoint="kind">${Object.entries(REQUEST_KINDS).map(([k, v]) => `<option value="${k}" ${k === f.kind ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select data-appoint="targetId">${opt(targets, f.targetId, (t) => `${t.label}${t.holderId ? `（現任：${displayName(W.persons[t.holderId])}）` : '（空席）'}`)}</select></div>
      <div class="section"><h4>候補者（義時・親族・家臣・同盟者）</h4><select data-appoint="candidateId">${opt(cands, f.candidateId, (p) => `${displayName(p)}${p.id === W.player.personId ? '（自分）' : `（${kinshipLabel(W, W.player.personId, p.id) ?? '家臣・同盟者'}）`}`)}</select></div>
      <div class="section"><h4>推挙を頼む相手</h4><select data-appoint="recommenderId">${opt(recs, f.recommenderId, (p) => `${displayName(p)}（${W.houses[p.houseId]?.name ?? ''}）`)}</select></div>
      <div class="section"><h4>任官運動の献金（貫）</h4><input type="number" min="0" step="10" value="${Number(f.donation) || 0}" data-appoint="donation" style="width:6rem"></div>
      ${a ? `<div class="section"><h4>見立て（評価 ${a.score}）</h4><ul class="tiny">${a.factors.map((x) => `<li>${esc(x.label)}：${x.value > 0 ? '+' : ''}${x.value}</li>`).join('')}</ul>
        <p class="tiny">評価が高いほど任命されやすい。中ほどなら延期（任命待ち）、反対する有力者がいれば反対運動が起きうる。推挙が成れば、候補者は推挙者に恩義を負う。</p></div>` : `<p class="tiny" style="color:var(--shu)">${esc(err ?? '')}</p>`}
      <div style="text-align:right"><button class="btn btn-primary" data-appoint-submit="1" ${err ? 'disabled' : ''}>今月の行動として予定する（${ACTIONS.request_recommendation.cost}貫${Number(f.donation) ? `＋献金${Number(f.donation)}貫` : ''}）</button></div>`;
  }

  /** 使者・命令（朝廷画面と本拠） */
  function ordersCard({ compact = false } = {}) {
    const W = w();
    const list = openOrders(W).filter((o) => o.targetPersonId === W.player.personId);
    const recent = (W.orders ?? []).filter((o) => o.closed).slice(-3).reverse();
    if (compact && !list.some((o) => o.responseStatus !== 'en_route')) return '';
    const now = toIndex(W.calendar);
    const kin = Object.values(W.persons).filter((p) => p.status === 'alive' && p.adult && !isRestrained(p) && p.id !== W.player.personId && (kinshipLabel(W, W.player.personId, p.id) || (W.allegiances ?? []).some((a) => !a.end && a.lordId === W.player.personId && a.retainerId === p.id)));
    const one = (o) => {
      const arrived = o.responseStatus !== 'en_route';
      const rc = refusalChance(W, o);
      const rcp = refusalChance(W, o, { protect: true });
      return `<div class="decision-item"><b>${esc(DOC_LABELS[o.docType] ?? '')}：${esc(o.targets.map((t) => t.label).join('・'))}の${esc(ORDER_TYPES[o.orderType])}</b>
        <div class="tiny">発給：${o.issuerId ? personLink(o.issuerId) : esc(o.issuerType)}（${esc(o.issuerType === 'retired_emperor' ? '院' : '朝廷')}）・${esc(formatDate(o.issuedAt))}・理由：${esc(o.reason)}</div>
        <div class="tiny">使者：${esc(o.messenger.label)}（京から約${o.messenger.days}日）・${arrived ? `到着済み・回答期限 ${esc(formatDate(fromIndex(o.deadline)))}${o.delayed ? '（猶予済み）' : ''}` : `到着見込み ${esc(formatDate(fromIndex(o.arrivalAt)))}`}</div>
        <ul class="tiny" style="margin:.3rem 0">${o.targets.map((t) => `<li>${esc(t.label)}（${esc(OFFICE_TYPES[t.officeType] ?? '')}）：${esc(TARGET_STATUS[t.status] ?? t.status)}</li>`).join('')}</ul>
        ${arrived ? `<p class="tiny">国司・官位は朝廷側で有効に解任されます。守護・地頭は幕府の補任なので、幕府が追認するか拒むかで決まります。拒める見込み：${Math.round(rc.chance * 100)}%（幕府の保護を求めれば ${Math.round(rcp.chance * 100)}%）</p>
        <div class="actions">${Object.entries(RESPONSE_LABELS).map(([k, v]) => k === 'replace'
          ? `<span class="action" style="display:flex;gap:.3rem;align-items:center"><button class="btn btn-small" data-order-respond="${o.id}" data-response="replace">${esc(v)}</button><select data-order-rep="${o.id}">${kin.map((p) => `<option value="${p.id}">${esc(displayName(p))}</option>`).join('')}</select></span>`
          : `<button class="action" data-order-respond="${o.id}" data-response="${k}" ${k === 'delay' && o.delayed ? 'disabled' : ''}><b>${esc(v)}</b></button>`).join('')}</div>` : ''}
        ${o.log.length ? `<ul class="tiny muted">${o.log.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul>` : ''}</div>`;
    };
    return `<section class="card decision"><div class="card-head"><h3>朝廷からの使者・命令</h3></div>
      ${list.length ? list.map(one).join('') : '<p class="muted tiny">いま義時に向けられた命令はありません。朝廷・院との関係が悪化すると、官職・守護・地頭職の解任を求める使者が来ることがあります。</p>'}
      ${!compact && recent.length ? `<details><summary class="tiny">過去の命令</summary><ul class="tiny">${recent.map((o) => `<li>${esc(formatDate(o.issuedAt))} ${esc(DOC_LABELS[o.docType])}：${esc(o.targets.map((t) => `${t.label}→${TARGET_STATUS[t.status]}`).join('、'))}</li>`).join('')}</ul></details>` : ''}
    </section>`;
  }

  /** 荘園詳細（モーダル） */
  function manorModal(estateId) {
    const W = w();
    const e = W.estates[estateId];
    if (!e) return '';
    const rs = rightsOf(W, e.id);
    const role = (k) => rs.filter((r) => r.kind === k).map((r) => `${esc(holderName(W, r))}${r.role ? `（${esc(r.role)}）` : ''}${cert(r.certainty)}`).join('・') || '<span class="muted">—</span>';
    const L = e.ledger;
    const act = canAct(W);
    const noAp = !act.ok || W.player.actionPoints <= 0;
    const btn = (k) => {
      const err = manorBlocker(W, k, e.id);
      return `<button class="action" data-manor="${k}" data-target="${e.id}" ${noAp || err ? 'disabled' : ''} title="${esc(err ?? '')}"><b>${esc(MANOR_KINDS[k])}</b><span>${esc(err ?? '')}</span></button>`;
    };
    return `<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
      <h2>${esc(e.name)}</h2>
      <p class="tiny">${esc(e.province)}・${esc(LAND_TYPE_LABELS[e.landType] ?? '')}${e.landType === 'shoen' ? `・本所の種別：${esc(HONJO_KIND_LABELS[e.honjoKind ?? 'unknown'])}` : ''}　${esc(e.note ?? '')}</p>
      <dl class="kv">
        <dt>本所</dt><dd>${role('honjo')}</dd><dt>領家</dt><dd>${role('ryoke')}</dd><dt>預所</dt><dd>${role('azukari')}</dd>
        <dt>荘官</dt><dd>${role('shokan')}</dd><dt>地頭</dt><dd>${role('jitou')}</dd><dt>在庁・国衙</dt><dd>${role('zaichou')}</dd>
        <dt>知行</dt><dd>${role('chigyou')}</dd><dt>現地の実効支配</dt><dd>${role('occupation') !== '<span class="muted">—</span>' ? role('occupation') : role('effective')}</dd>
      </dl>
      <div class="section"><h4>年貢と収支（${L ? `${L.year}年` : '今年'}）</h4>
        <dl class="kv"><dt>年貢高（見込み）</dt><dd>${e.annualYield}貫/年<span class="tiny">（仮置き）</span></dd>
        ${e.annualTribute != null ? `<dt>本所・領家への年貢</dt><dd>${e.annualTribute}貫/年${e.jitoMode === 'ukesho' ? `（地頭請：定額 ${e.ukeshoAmount}貫）` : ''}</dd>` : ''}
        ${L ? `<dt>地頭の徴収</dt><dd>${Math.round(L.collected)}貫</dd><dt>本所・領家へ納入</dt><dd>${Math.round(L.toLord)}貫</dd><dt>地頭の得分</dt><dd>${Math.round(L.jitoTokubun)}貫</dd>` : ''}
        <dt>未納</dt><dd>${e.arrears > 0 ? `<b style="color:var(--shu)">${Math.round(e.arrears)}貫</b>` : 'なし'}</dd>
        <dt>地頭の在り方</dt><dd>${esc(JITO_MODE_LABELS[e.jitoMode ?? 'normal'])}</dd>
        <dt>本所との関係</dt><dd>${honjoRelation(e)}${e.lawsuits ? `・訴え ${e.lawsuits}回` : ''}</dd></dl></div>
      <div class="section"><h4>地頭としての行い</h4><div class="actions">${Object.keys(MANOR_KINDS).map(btn).join('')}</div>
        <p class="tiny">地頭請は収入を安定させ現地支配を強める。押領は目先の収入を増やすが、本所の訴え・朝廷の解任要求を招く。寺社・皇室・摂関家の領では反発が大きい。下地中分は争いを終わらせるが、土地は分かたれる。</p></div>`;
  }

  /** 政子（尼将軍）の画面 */
  function masakoCard() {
    const W = w();
    const p = W.persons[MASAKO];
    if (!p || p.status === 'unborn') return '';
    const a = masakoAuthority(W);
    const v = masakoView(W);
    const act = canAct(W);
    const noAp = !act.ok || W.player.actionPoints <= 0;
    const targets = Object.values(W.persons).filter((x) => x.status === 'alive' && x.adult && !x.fictional && x.id !== W.player.personId && x.id !== MASAKO && (isRestrained(x) || getRelation(W, x.id, W.player.personId).grudge >= 20));
    state.masakoTarget ??= targets[0]?.id ?? '';
    return `<section class="card"><div class="card-head"><h3>北条政子</h3><span class="muted">尼将軍（後世の通称・正式の官職ではない）</span></div>
      ${p.status !== 'alive' ? '<p class="muted">政子はもういません。</p>' : `
      <dl class="kv"><dt>権威</dt><dd><b>${a.value}</b> <span class="tiny">${esc(a.sources.join('・'))}</span></dd>
      <dt>義時への見方</dt><dd>${v.value >= 60 ? '協力的' : v.value >= 45 ? 'ほどほど' : '冷ややか'}<span class="tiny">${v.notes.length ? `（${esc(v.notes.join('・'))}）` : ''}</span></dd></dl>
      <p class="tiny">政子は固定の味方ではなく、北条家・将軍家・御家人の安定を優先します。将軍家を軽んじたり、粛清や権力の集中が過ぎると協力しなくなります。</p>
      <div class="actions">${Object.entries(MASAKO_ACTIONS).map(([k, d]) => {
        const err = masakoBlocker(W, k, { targetId: state.masakoTarget });
        return `<button class="action" data-masako="${k}" ${noAp || err ? 'disabled' : ''} title="${esc(err ?? '')}"><b>${esc(d.label)}</b><span>${esc(err ?? d.desc)}</span></button>`;
      }).join('')}</div>
      ${targets.length ? `<p class="tiny">仲介の相手：<select data-masako-target>${targets.map((x) => `<option value="${x.id}" ${x.id === state.masakoTarget ? 'selected' : ''}>${esc(displayName(x))}${isRestrained(x) ? '（幽閉・配流中）' : '（義時と対立）'}</option>`).join('')}</select></p>` : ''}`}
    </section>`;
  }

  return { appointmentsSection, bakufuCard, appointCard, appointModal, ordersCard, manorModal, masakoCard };
}

