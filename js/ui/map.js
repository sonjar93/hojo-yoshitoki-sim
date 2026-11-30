// 地図画面（仕様書 11-1, 15章）
// - 旧国を基本単位に表示し、拡大すると国の中の地域・拠点（館・城・峠・国府など）、さらに所領名まで段階的に見える
// - ホイール・ドラッグ・ピンチ・ボタンで拡大縮小と移動ができる
// - 部隊を選んで地図上の地点をタップすると、その地点（regionId）を目的地にして経路・日数・危険を示す

import { displayName } from '../engine/persons.js';
import {
  POLICY_LABELS,
  OWNER_LABELS,
  EDGE_LABELS,
  activeUnits,
  findPath,
  nodeStance,
  setDestination,
  setPolicy,
  disbandUnit,
  personalTroops,
  houseTroops,
  playerStance,
  hostileUnits,
  supplyLineOk,
  isWinter,
} from '../engine/military.js';
import { effectiveRight, holderName, rightsOf, ESTATE_TYPE_LABELS, HONJO_KIND_LABELS, LAND_TYPE_LABELS } from '../engine/economy.js';
import { known } from '../engine/intel.js';
import { isHostileStance } from '../engine/relations.js';

const STANCE = {
  genji: { label: '源氏方', color: '#b23a26' },
  heike: { label: '平家方', color: '#24415c' },
  court: { label: '朝廷', color: '#a7843a' },
  neutral: { label: '中立・不明', color: '#7a6f60' },
};

const ZOOM_PRESETS = {
  all: { lon: 136.3, lat: 35.6, k: 1 },
  bando: { lon: 139.5, lat: 35.6, k: 3.6 },
  izu: { lon: 139.15, lat: 35.18, k: 7 },
  kyoto: { lon: 135.6, lat: 34.9, k: 4.5 },
};

export function createMapView(ctx) {
  // ctx: { state, esc, personLink, toast, render, openModal, closeModal, reserveMobilize }
  const { state, esc } = ctx;
  const ensure = () => {
    state.map ??= { s: null, tx: 0, ty: 0, selNode: null, selUnit: null, mode: 'select', layers: { roads: true, stance: true, labels: true, shugo: false, jito: false } };
  };
  ensure();

  const IMG = () => state.world.mapImage ?? { width: 2550, height: 2350, src: 'assets/basemap.png' };

  function nodes() {
    return Object.values(state.world.regions).filter((r) => r.onMap);
  }

  function base() {
    const vp = document.querySelector('.map-viewport');
    const cw = vp?.clientWidth || 900;
    const ch = vp?.clientHeight || 640;
    const s0 = Math.min(cw / IMG().width, ch / IMG().height);
    return { cw, ch, s0 };
  }

  function k() {
    const { s0 } = base();
    return (state.map.s ?? s0) / s0;
  }

  function fit(preset = 'all') {
    const { cw, ch, s0 } = base();
    const p = ZOOM_PRESETS[preset] ?? ZOOM_PRESETS.all;
    const coef = state.world.mapImage?.coef ?? { A: 171.13, B: -21936.93, C: -9882.96, D: 7934.96 };
    const x = coef.A * p.lon + coef.B;
    const y = coef.C * Math.log(Math.tan(Math.PI / 4 + (p.lat * Math.PI) / 360)) + coef.D;
    const s = s0 * p.k;
    state.map.s = s;
    state.map.tx = cw / 2 - x * s;
    state.map.ty = ch / 2 - y * s;
    clamp();
  }

  function clamp() {
    const { cw, ch, s0 } = base();
    const m = state.map;
    m.s = Math.max(s0 * 0.9, Math.min(s0 * 16, m.s));
    const w = IMG().width * m.s;
    const h = IMG().height * m.s;
    m.tx = Math.min(cw * 0.5, Math.max(cw * 0.5 - w, m.tx));
    m.ty = Math.min(ch * 0.5, Math.max(ch * 0.5 - h, m.ty));
  }

  function applyTransform() {
    const g = document.getElementById('map-world');
    if (g) g.setAttribute('transform', `translate(${state.map.tx},${state.map.ty}) scale(${state.map.s})`);
    const z = document.querySelector('.zoom-level');
    if (z) z.textContent = `×${k().toFixed(1)}`;
  }

  // ---------- 描画 ----------

  function overlay() {
    const w = state.world;
    const s = state.map.s;
    const kk = k();
    const inv = 1 / s;
    const lod = kk < 1.8 ? 1 : kk < 5 ? 2 : kk < 10 ? 3 : 4;
    const layers = state.map.layers;
    const pid = w.player.personId;
    const units = activeUnits(w);
    const out = [];
    const R = w.regions;
    // 道
    if (layers.roads) {
      for (const e of w.mapEdges ?? []) {
        const a = R[e.a];
        const b = R[e.b];
        if (!a || !b) continue;
        const regionEdge = a.level === 'region' || b.level === 'region';
        if (lod === 1 && regionEdge && !(a.level === 'province' || b.level === 'province')) continue;
        out.push(`<line class="edge ${e.kind}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke-width="${(e.kind === 'sea' ? 1.6 : 2) * inv}" ${e.kind === 'sea' || e.kind === 'pass' ? `stroke-dasharray="${6 * inv},${4 * inv}"` : ''}><title>${esc(e.name || EDGE_LABELS[e.kind])}（${EDGE_LABELS[e.kind]}・${e.days}日）</title></line>`);
      }
    }
    // 選んだ部隊の経路
    const sel = units.find((u) => u.id === state.map.selUnit);
    for (const u of units.filter((x) => x.path?.length)) {
      const pts = [u.location, ...u.path].map((id) => R[id]).filter(Boolean);
      out.push(`<polyline class="route ${u.side === 'player' ? 'mine' : 'other'} ${u === sel ? 'sel' : ''}" points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}" stroke-width="${(u === sel ? 4 : 2.5) * inv}" stroke-dasharray="${8 * inv},${5 * inv}" />`);
    }
    // 地点
    for (const n of nodes()) {
      const isProv = n.level === 'province';
      if (!isProv && lod === 1) {
        out.push(`<circle class="dot" cx="${n.x}" cy="${n.y}" r="${2.2 * inv}" />`);
        continue;
      }
      const st = layers.stance ? nodeStance(w, n.id) : 'neutral';
      const col = STANCE[st]?.color ?? '#777';
      const r = (isProv ? 6 : 4.5) * inv;
      const selected = state.map.selNode === n.id;
      const foe = isHostileStance(playerStance(w), st);
      const kindShape = !isProv && ['城', '館'].includes(n.kind)
        ? `<rect x="${n.x - r}" y="${n.y - r}" width="${2 * r}" height="${2 * r}" class="node ${selected ? 'sel' : ''}" fill="#fbf7ee" stroke="${col}" stroke-width="${2.2 * inv}"/>`
        : `<circle cx="${n.x}" cy="${n.y}" r="${r}" class="node ${selected ? 'sel' : ''}" fill="${isProv ? col : '#fbf7ee'}" fill-opacity="${isProv ? 0.85 : 1}" stroke="${col}" stroke-width="${2 * inv}"/>`;
      out.push(`<g class="pt" data-node="${n.id}">${kindShape}${foe ? `<circle cx="${n.x}" cy="${n.y}" r="${r + 3 * inv}" fill="none" stroke="${col}" stroke-width="${1 * inv}" stroke-dasharray="${2 * inv},${2 * inv}"/>` : ''}`);
      if (layers.labels && (isProv || lod >= 2)) {
        const fs = (isProv ? (lod >= 3 ? 12 : 11) : 11) * inv;
        const left = n.labelDir === 'left';
        const lx = left ? n.x - r - 3 * inv : n.x + r + 3 * inv;
        const anchor = left ? 'end' : 'start';
        const sw = `stroke-width="${3 * inv}"`;
        const dy = n.labelDir === 'up' ? -fs * 0.9 : n.labelDir === 'down' ? fs * 1.2 : 0;
        out.push(`<text x="${lx}" y="${n.y + fs * 0.35 + dy}" font-size="${fs}" text-anchor="${anchor}" ${sw} class="lbl ${isProv ? 'prov' : ''}">${esc(isProv ? n.name.replace(/国$/, '') : n.name)}</text>`);
        if (!isProv && lod >= 3) {
          out.push(`<text x="${lx}" y="${n.y + fs * 1.45 + dy}" font-size="${9 * inv}" text-anchor="${anchor}" ${sw} class="lbl sub">${esc(n.kind ?? '')}・${esc(n.province ?? '')}</text>`);
        }
        if (!isProv && lod >= 4) {
          const es = Object.values(w.estates ?? {}).filter((e) => e.regionId === n.id);
          es.forEach((e, i) => out.push(`<text x="${lx}" y="${n.y + fs * 1.45 + dy + (i + 1) * 11 * inv}" font-size="${9 * inv}" text-anchor="${anchor}" ${sw} class="lbl estate">▪ ${esc(e.name)}（${esc(ESTATE_TYPE_LABELS[e.type] ?? '')}）</text>`));
        }
      }
      out.push('</g>');
    }
    // 守護の管轄（国単位）と、荘園・公領・地頭（所領単位）は別のレイヤー（仕様書 v1.1 8.1）
    if (layers.shugo) {
      for (const o of Object.values(w.offices ?? {}).filter((x) => x.institution === '守護' && x.active)) {
        const n = nodes().find((x) => x.level === 'province' && x.name === o.province);
        if (!n) continue;
        const holder = o.holderId ? w.persons[o.holderId] : null;
        out.push(`<g class="shugo-mark"><circle cx="${n.x}" cy="${n.y}" r="${11 * inv}" fill="none" stroke="#a7843a" stroke-width="${2.4 * inv}"/><text x="${n.x}" y="${n.y - 14 * inv}" font-size="${10 * inv}" text-anchor="middle" stroke-width="${3 * inv}" class="lbl shugo">守護：${esc(holder ? displayName(holder) : '空席')}</text></g>`);
      }
    }
    if (layers.jito) {
      const byPlace = {};
      for (const e of Object.values(w.estates ?? {})) {
        const n = e.regionId ? R[e.regionId] : nodes().find((x) => x.level === 'province' && x.name === e.province);
        if (n) (byPlace[n.id] ??= []).push(e);
      }
      for (const [nid, es] of Object.entries(byPlace)) {
        const n = R[nid];
        es.forEach((e, i) => {
          const rs = rightsOf(w, e.id);
          const jito = rs.find((r) => r.kind === 'jitou');
          const lord = rs.some((r) => r.kind === 'honjo' || r.kind === 'ryoke');
          const strong = ['temple', 'shrine', 'imperial', 'regent'].includes(e.honjoKind);
          const fill = jito ? (e.jitoMode === 'oryo' || e.arrears > 0 ? '#b23a26' : '#3f5a3a') : strong ? '#6b4e8a' : '#bdb3a1';
          const x = n.x + (8 + i * 8) * inv;
          const y = n.y + 8 * inv;
          out.push(`<g class="manor-mark">${lord && jito ? `<rect x="${x - 4.4 * inv}" y="${y - 4.4 * inv}" width="${8.8 * inv}" height="${8.8 * inv}" fill="none" stroke="#6b4e8a" stroke-width="${1.2 * inv}"/>` : ''}<rect x="${x - 3 * inv}" y="${y - 3 * inv}" width="${6 * inv}" height="${6 * inv}" fill="${fill}"><title>${esc(e.name)}：${esc(LAND_TYPE_LABELS[e.landType] ?? '')}${jito ? `・地頭 ${esc(holderName(w, jito))}` : '・地頭なし（未補任）'}${lord ? `・本所 ${esc(HONJO_KIND_LABELS[e.honjoKind ?? 'unknown'])}` : ''}${e.arrears > 0 ? '・年貢未納あり' : ''}</title></rect></g>`);
        });
      }
    }
    // 部隊
    const byNode = {};
    for (const u of units.filter((x) => x.status === 'active')) (byNode[u.location] ??= []).push(u);
    for (const [nid, us] of Object.entries(byNode)) {
      const n = R[nid];
      if (!n) continue;
      const fight = us.some((a) => us.some((b) => a !== b && hostileUnits(w, a, b)));
      us.forEach((u, i) => {
        const mine = u.side === 'player';
        const col = mine ? '#3f5a3a' : STANCE[u.side === 'bakufu' ? 'genji' : w.houses[u.houseId]?.stance]?.color ?? '#555';
        const bx = n.x - 14 * inv;
        const by = n.y - (22 + i * 16) * inv;
        out.push(`<g class="unit ${u.id === state.map.selUnit ? 'sel' : ''}" data-unit="${u.id}">
          <line x1="${n.x}" y1="${n.y}" x2="${n.x}" y2="${by + 12 * inv}" stroke="${col}" stroke-width="${1.5 * inv}"/>
          <rect x="${bx}" y="${by}" width="${28 * inv}" height="${13 * inv}" rx="${2 * inv}" fill="${col}" stroke="${u.id === state.map.selUnit ? '#f3d36b' : '#fff'}" stroke-width="${(u.id === state.map.selUnit ? 2.5 : 1) * inv}"/>
          <text x="${n.x}" y="${by + 9.5 * inv}" font-size="${9 * inv}" text-anchor="middle" fill="#fff">${u.troops}</text>
          <title>${esc(u.name)}・兵力${u.troops}・士気${Math.round(u.morale)}</title></g>`);
      });
      if (fight) out.push(`<circle class="battle" cx="${n.x}" cy="${n.y}" r="${14 * inv}" stroke-width="${2 * inv}"/>`);
    }
    return out.join('');
  }

  function stanceOfTarget(id) {
    return STANCE[nodeStance(state.world, id)] ?? STANCE.neutral;
  }

  function nodePanel() {
    const w = state.world;
    const id = state.map.selNode;
    if (!id) return '<p class="muted">地図上の地点をタップすると、その地点のようすが表示されます。</p>';
    const n = w.regions[id];
    const st = stanceOfTarget(id);
    const people = Object.values(w.persons).filter((p) => p.status === 'alive' && p.location === id && !p.fictional);
    const es = Object.values(w.estates ?? {}).filter((e) => e.regionId === id);
    const us = activeUnits(w).filter((u) => u.location === id);
    const children = Object.values(w.regions).filter((r) => r.parent === id && r.onMap);
    const sel = activeUnits(w).find((u) => u.id === state.map.selUnit);
    let route = '';
    if (sel && sel.side === 'player' && sel.location !== id) {
      const p = findPath(w, sel.location, id);
      route = p ? `<div class="route-box"><b>${esc(sel.name)}をここへ</b>：${p.days}日・危険${p.danger}・経由 ${p.path.length - 1}か所<div class="tiny">${p.edges.map((e) => `${EDGE_LABELS[e.kind]}${e.name ? `（${esc(e.name)}）` : ''}`).join(' → ')}${isWinter(w.calendar) ? '・冬は峠と雪国で遅れる' : ''}${p.hostile.length ? `・敵地 ${p.hostile.map((h) => esc(w.regions[h].name)).join('・')}` : ''}</div>
        <button class="btn btn-small btn-primary" data-map-go="${id}">ここを目的地にする</button></div>` : '<p class="tiny">ここへ通じる道がありません。</p>';
    }
    return `<h3 style="margin:.2rem 0">${esc(n.name)} <span class="tiny">${esc(n.level === 'province' ? (n.circuit ?? '') : `${n.province}・${n.kind ?? ''}`)}</span></h3>
      <p style="margin:.2rem 0"><span class="sw" style="background:${st.color}"></span>${esc(st.label)}　<span class="tiny">地形：${esc({ plain: '平地', mountain: '山地', coast: '海辺', castle: '城' }[n.terrain] ?? '')}${n.snowy ? '・雪国' : ''}・確度${esc(n.certainty ?? '')}</span></p>
      ${route}
      ${children.length ? `<div class="tiny">国内の地点：${children.map((c) => `<button class="linkish" data-map-node="${c.id}">${esc(c.name)}</button>`).join('・')}</div>` : ''}
      ${us.length ? `<div class="section"><h4>軍勢</h4><ul class="notices">${us.map((u) => `<li>${u.side === 'player' ? `<button class="linkish" data-map-unit="${u.id}">${esc(u.name)}</button>` : esc(u.name)}　<span class="tiny">兵力${u.troops}・${esc(u.side === 'player' ? '味方' : u.side === 'bakufu' ? '幕府軍' : (w.houses[u.houseId]?.name ?? ''))}</span></li>`).join('')}</ul></div>` : ''}
      ${people.length ? `<div class="section"><h4>ここにいる人物</h4><div class="tiny">${people.map((p) => ctx.personLink(p.id)).join('・')}</div></div>` : ''}
      ${es.length ? `<div class="section"><h4>所領</h4><ul class="tiny" style="padding-left:1rem;margin:0">${es.map((e) => {
        const eff = effectiveRight(w, e.id);
        return `<li>${esc(e.name)}：${eff ? esc(holderName(w, eff)) : '—'}${eff?.kind === 'occupation' ? '（一時占拠）' : ''}・治安${e.security}</li>`;
      }).join('')}</ul></div>` : ''}`;
  }

  function unitsPanel() {
    const w = state.world;
    const mine = activeUnits(w).filter((u) => u.side === 'player');
    const pending = (w.units ?? []).filter((u) => u.status === 'pending' && u.side === 'player');
    return `${mine.map((u) => {
      const c = w.persons[u.commanderId];
      const sel = state.map.selUnit === u.id;
      const line = supplyLineOk(w, u);
      return `<div class="unit-card ${sel ? 'sel' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:baseline"><button class="linkish" data-map-unit="${u.id}"><b>${esc(u.name)}</b></button><span class="tiny">${esc(OWNER_LABELS[u.ownerType] ?? '')}</span></div>
        <div class="tiny">大将 ${c ? esc(displayName(c)) : '—'}・兵力 ${u.troops}・士気 ${Math.round(u.morale)}・練度 ${u.training}・疲労 ${Math.round(u.fatigue)}・兵糧 ${u.supplies}か月${line ? '' : '・<b style="color:var(--shu)">補給線なし</b>'}</div>
        <div class="tiny">所在 ${esc(w.regions[u.location]?.name ?? '')}${u.destination ? ` → ${esc(w.regions[u.destination]?.name ?? '')}（残り${u.path.length}か所）` : ''}${u.campaignTarget ? `・追討：${esc(displayName(w.persons[u.campaignTarget]))}` : ''}</div>
        <div style="display:flex;gap:.3rem;flex-wrap:wrap;margin-top:.3rem;align-items:center">
          <select data-map-policy="${u.id}" title="戦いの方針">${Object.entries(POLICY_LABELS).map(([k2, l]) => `<option value="${k2}" ${u.policy === k2 ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <button class="btn btn-small ${sel && state.map.mode === 'dest' ? 'btn-primary' : ''}" data-map-dest="${u.id}">${sel && state.map.mode === 'dest' ? '目的地をタップ…' : '移動先を選ぶ'}</button>
          ${u.destination ? `<button class="btn btn-small btn-ghost" data-map-stop="${u.id}">止まる</button>` : ''}
          ${u.ownerType !== 'bakufu' ? `<button class="btn btn-small btn-ghost" data-map-disband="${u.id}">解散</button>` : ''}
        </div></div>`;
    }).join('') || '<p class="muted tiny">義時の指揮する軍勢はありません。</p>'}
    ${pending.length ? `<p class="tiny">遅れて参じる軍勢：${pending.map((u) => esc(u.name)).join('・')}</p>` : ''}`;
  }

  function render() {
    ensure();
    const w = state.world;
    const img = IMG();
    const pT = personalTroops(w);
    const hT = houseTroops(w, w.persons[w.player.personId].houseId);
    return `<div class="map-wrap">
      <div class="map-viewport" data-mode="${state.map.mode}">
        <svg class="map-svg" xmlns="http://www.w3.org/2000/svg">
          <g id="map-world" transform="translate(${state.map.tx},${state.map.ty}) scale(${state.map.s ?? 0.3})">
            <image href="${esc(img.src)}" width="${img.width}" height="${img.height}" />
            <g id="map-overlay">${state.map.s ? overlay() : ''}</g>
          </g>
        </svg>
        <div class="map-tools">
          <button class="btn btn-small" data-map-zoom="in" title="拡大">＋</button>
          <button class="btn btn-small" data-map-zoom="out" title="縮小">－</button>
          <span class="zoom-level tiny"></span>
          <button class="btn btn-small" data-map-preset="all">全国</button>
          <button class="btn btn-small" data-map-preset="bando">坂東</button>
          <button class="btn btn-small" data-map-preset="izu">伊豆・相模</button>
          <button class="btn btn-small" data-map-preset="kyoto">京・畿内</button>
        </div>
        <div class="map-layers tiny">
          <label><input type="checkbox" data-map-layer="roads" ${state.map.layers.roads ? 'checked' : ''}>道</label>
          <label><input type="checkbox" data-map-layer="stance" ${state.map.layers.stance ? 'checked' : ''}>勢力</label>
          <label><input type="checkbox" data-map-layer="labels" ${state.map.layers.labels ? 'checked' : ''}>地名</label>
          <label><input type="checkbox" data-map-layer="shugo" ${state.map.layers.shugo ? 'checked' : ''}>守護</label>
          <label><input type="checkbox" data-map-layer="jito" ${state.map.layers.jito ? 'checked' : ''}>荘園・地頭</label>
        </div>
        <div class="map-legend tiny">${Object.values(STANCE).map((s) => `<span><span class="sw" style="background:${s.color}"></span>${s.label}</span>`).join('')}
          <span>━ 街道 ┅ 峠道・海路</span><span>■ 館・城 ● 国・拠点</span>${w.weather?.rain ? '<span>☂ 雨</span>' : ''}${isWinter(w.calendar) ? '<span>❄ 冬</span>' : ''}
          ${state.map.layers.shugo ? '<span>◯ 守護の管轄（国単位）</span>' : ''}${state.map.layers.jito ? '<span><span class="sw" style="background:#3f5a3a"></span>地頭あり</span><span><span class="sw" style="background:#b23a26"></span>未納・押領</span><span><span class="sw" style="background:#6b4e8a"></span>寺社・皇室・摂関家領（地頭なし）</span><span><span class="sw" style="background:#bdb3a1"></span>地頭なし</span><span>□ 本所の権利と地頭が重なる</span>' : ''}</div>
      </div>
      <aside class="map-side">
        <section class="card"><div class="card-head"><h3>地点</h3></div>${nodePanel()}</section>
        <section class="card"><div class="card-head"><h3>義時の軍勢</h3><button class="btn btn-small" data-map-mobilize="1">兵を集める…</button></div>
          <p class="tiny" style="margin-top:0">動員できる兵力の目安：義時直属 ${pT}・北条家 ${hT}（抽象値）</p>
          ${unitsPanel()}
          <p class="tiny">移動・方針・解散は行動可能数を使いません。月を進めると、移動・補給・戦闘が行われます（1か月＝30日）。</p></section>
      </aside>
    </div>`;
  }

  // ---------- 操作 ----------

  let drag = null;
  const pointers = new Map();
  let pinch = null;
  let redrawTimer = null;

  function redrawOverlay() {
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(() => {
      const ov = document.getElementById('map-overlay');
      if (ov) ov.innerHTML = overlay();
    }, 60);
  }

  function zoomAt(factor, cx, cy) {
    const m = state.map;
    const s1 = m.s;
    m.s = s1 * factor;
    clamp();
    const f = m.s / s1;
    m.tx = cx - (cx - m.tx) * f;
    m.ty = cy - (cy - m.ty) * f;
    clamp();
    applyTransform();
    redrawOverlay();
  }

  function toWorld(cx, cy) {
    return { x: (cx - state.map.tx) / state.map.s, y: (cy - state.map.ty) / state.map.s };
  }

  function pick(cx, cy) {
    const p = toWorld(cx, cy);
    const kk = k();
    let best = null;
    for (const n of nodes()) {
      if (kk < 1.8 && n.level !== 'province') continue;
      const d = Math.hypot(n.x - p.x, n.y - p.y) * state.map.s;
      if (d < 22 && (!best || d < best.d)) best = { n, d };
    }
    return best?.n ?? null;
  }

  function onTap(cx, cy, target) {
    const unitEl = state.map.mode === 'dest' ? null : target.closest?.('[data-unit]');
    if (unitEl) {
      const u = activeUnits(state.world).find((x) => x.id === unitEl.dataset.unit);
      if (u?.side === 'player') {
        state.map.selUnit = u.id;
        state.map.selNode = u.location;
        ctx.render();
        return;
      }
    }
    const n = pick(cx, cy);
    if (!n) return;
    if (state.map.mode === 'dest' && state.map.selUnit) {
      try {
        const p = setDestination(state.world, state.map.selUnit, n.id);
        ctx.toast(p ? `目的地：${n.name}（${p.days}日・危険${p.danger}）` : '止まって守りを固めます');
      } catch (e) {
        ctx.toast(e.message, true);
      }
      state.map.mode = 'select';
    }
    state.map.selNode = n.id;
    ctx.render();
  }

  function attach() {
    ensure();
    const vp = document.querySelector('.map-viewport');
    if (!vp) return;
    if (!state.map.s) {
      fit(state.map.preset ?? 'bando');
      const g = document.getElementById('map-world');
      g?.setAttribute('transform', `translate(${state.map.tx},${state.map.ty}) scale(${state.map.s})`);
      document.getElementById('map-overlay').innerHTML = overlay();
    }
    applyTransform();
    const rect = () => vp.getBoundingClientRect();
    vp.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const r = rect();
      zoomAt(ev.deltaY < 0 ? 1.18 : 1 / 1.18, ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    vp.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('.map-tools, .map-layers, .map-legend')) return;
      vp.setPointerCapture?.(ev.pointerId);
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pointers.size === 1) drag = { x: ev.clientX, y: ev.clientY, tx: state.map.tx, ty: state.map.ty, moved: false, target: ev.target };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: state.map.s };
        drag = null;
      }
    });
    vp.addEventListener('pointermove', (ev) => {
      if (!pointers.has(ev.pointerId)) return;
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const r = rect();
        const target = (pinch.s * d) / pinch.d;
        zoomAt(target / state.map.s, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        return;
      }
      if (!drag) return;
      const dx = ev.clientX - drag.x;
      const dy = ev.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      state.map.tx = drag.tx + dx;
      state.map.ty = drag.ty + dy;
      clamp();
      applyTransform();
    });
    const end = (ev) => {
      if (!pointers.has(ev.pointerId)) return;
      pointers.delete(ev.pointerId);
      if (pointers.size < 2) pinch = null;
      if (drag && !drag.moved && ev.type === 'pointerup') {
        const r = rect();
        onTap(ev.clientX - r.left, ev.clientY - r.top, drag.target);
      }
      if (pointers.size === 0) drag = null;
    };
    vp.addEventListener('pointerup', end);
    vp.addEventListener('pointercancel', end);
  }

  /** document の click で呼ばれる。処理したら true */
  function handleClick(d) {
    ensure();
    const w = state.world;
    if (d.mapZoom) {
      const { cw, ch } = base();
      zoomAt(d.mapZoom === 'in' ? 1.5 : 1 / 1.5, cw / 2, ch / 2);
      return true;
    }
    if (d.mapPreset) {
      state.map.preset = d.mapPreset;
      fit(d.mapPreset);
      applyTransform();
      redrawOverlay();
      return true;
    }
    if (d.mapNode) {
      state.map.selNode = d.mapNode;
      ctx.render();
      return true;
    }
    if (d.mapUnit) {
      state.map.selUnit = d.mapUnit;
      const u = activeUnits(w).find((x) => x.id === d.mapUnit);
      if (u) state.map.selNode = u.location;
      ctx.render();
      return true;
    }
    if (d.mapDest) {
      state.map.selUnit = d.mapDest;
      state.map.mode = state.map.mode === 'dest' ? 'select' : 'dest';
      ctx.render();
      return true;
    }
    if (d.mapGo) {
      try {
        const p = setDestination(w, state.map.selUnit, d.mapGo);
        ctx.toast(p ? `目的地：${w.regions[d.mapGo].name}（${p.days}日）` : '止まります');
      } catch (e) {
        ctx.toast(e.message, true);
      }
      state.map.mode = 'select';
      ctx.render();
      return true;
    }
    if (d.mapStop) {
      try {
        const u = activeUnits(w).find((x) => x.id === d.mapStop);
        setDestination(w, d.mapStop, u.location);
      } catch (e) {
        ctx.toast(e.message, true);
      }
      ctx.render();
      return true;
    }
    if (d.mapDisband) {
      if (!window.confirm('この軍勢を解散します。よろしいですか？')) return true;
      try {
        disbandUnit(w, d.mapDisband);
        w.units = w.units.filter((u) => u.status === 'active' || u.status === 'pending');
        state.map.selUnit = null;
      } catch (e) {
        ctx.toast(e.message, true);
      }
      ctx.render();
      return true;
    }
    if (d.mapMobilize) {
      showMobilize();
      return true;
    }
    return false;
  }

  function handleChange(el) {
    ensure();
    if (el.dataset.mapPolicy) {
      try {
        setPolicy(state.world, el.dataset.mapPolicy, el.value);
        ctx.toast(`方針：${POLICY_LABELS[el.value]}`);
      } catch (e) {
        ctx.toast(e.message, true);
      }
      return true;
    }
    if (el.dataset.mapLayer) {
      state.map.layers[el.dataset.mapLayer] = el.checked;
      redrawOverlay();
      return true;
    }
    return false;
  }

  function showMobilize() {
    const w = state.world;
    const pid = w.player.personId;
    const me = w.persons[pid];
    const houses = Object.values(w.houses).filter((h) => h.id !== me.houseId && h.headId && w.persons[h.headId]?.status === 'alive' && !isHostileStance(h.stance, playerStance(w)) && h.baseRegionId && w.regions[h.baseRegionId]?.onMap);
    ctx.openModal(`<button class="btn btn-small btn-ghost close" data-close>閉じる</button>
      <h2>兵を集める</h2>
      <p class="tiny">兵力は抽象的な値です。集めた軍勢は毎月、兵力に応じた兵糧（貫）を持ち主の蔵から使います。</p>
      <div class="actions">
        <button class="action" data-mobilize="personal"><b>義時直属の兵</b><span>被官と義時個人の所領から（兵力 ${personalTroops(w)}）</span></button>
        <button class="action" data-mobilize="house"><b>北条家の兵</b><span>${w.houses[me.houseId].headId === pid ? '当主として動かす' : '当主の許しを得て半数まで'}（兵力 ${houseTroops(w, me.houseId)}）</span></button>
      </div>
      <div class="section" style="margin-top:1rem"><h4>協力する御家人に出兵を求める</h4>
        <table class="list"><tbody>${houses.map((h) => {
          const k2 = known(w, h.headId, 'disposition');
          return `<tr><td>${esc(h.name)}<div class="tiny">${esc(displayName(w.persons[h.headId]))}・${esc(w.regions[h.baseRegionId]?.name ?? '')}</div></td><td class="tiny">兵力の目安 ${Math.round(houseTroops(w, h.id) * 0.5)}<br>${k2 ? `本心：好意${k2.value.affection}・信頼${k2.value.trust}` : '本心は不明'}</td><td><button class="btn btn-small" data-mobilize="ally" data-house="${h.id}">求める</button></td></tr>`;
        }).join('')}</tbody></table>
        <p class="tiny">意向が低いと断られ（命令拒否）、ほどほどなら遅れて参じます（遅参）。</p></div>`);
  }

  return { render, attach, handleClick, handleChange, fit, overlay };
}

export { STANCE };
