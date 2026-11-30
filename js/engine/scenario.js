// シナリオの読み込み。ブラウザでは fetch、テストでは fs を使う読み込み関数を渡す。

import { setCourtData } from './court.js';
import { setEraDefs, setEventDefs } from './events.js';

export async function loadScenario(baseUrl, readJson) {
  const meta = await readJson(`${baseUrl}/scenario.json`);
  const [persons, houses, regions, sources, marriages, allegiances, offices, estates, landEvents, map, court, events, eras] = await Promise.all([
    readJson(`${baseUrl}/persons.json`),
    readJson(`${baseUrl}/houses.json`),
    readJson(`${baseUrl}/regions.json`),
    readJson(`${baseUrl}/sources.json`),
    readJson(`${baseUrl}/marriages.json`),
    readJson(`${baseUrl}/allegiances.json`),
    readJson(`${baseUrl}/offices.json`),
    readJson(`${baseUrl}/estates.json`),
    readJson(`${baseUrl}/land_events.json`),
    readJson(`${baseUrl}/map.json`),
    readJson(`${baseUrl}/court.json`),
    readJson(`${baseUrl}/events.json`),
    readJson(`${baseUrl}/eras.json`),
  ]);
  // 朝廷と史実イベントの定義は静的データ。セーブには含めず、読み込み時に登録する
  setCourtData(court);
  setEventDefs(events.events ?? []);
  setEraDefs(eras.eras ?? []);
  return { meta, persons, houses, regions: mergeMapRegions(regions, map), sources, marriages, allegiances, offices, estates, landEvents, map, court, events: events.events ?? [], eras: eras.eras ?? [] };
}

/** 地図の地点（旧国・拠点）を地域データに統合する。既存の地域には座標と地形を加える */
export function mergeMapRegions(regions, map) {
  const out = regions.map((r) => ({ ...r }));
  const byId = Object.fromEntries(out.map((r) => [r.id, r]));
  for (const n of map?.nodes ?? []) {
    const base = byId[n.id];
    const add = { x: n.x, y: n.y, lon: n.lon, lat: n.lat, level: n.level, parent: n.parent ?? null, terrain: n.terrain, snowy: n.snowy, kind: n.kind, labelDir: n.labelDir ?? null, circuit: n.circuit ?? null, stanceTimeline: n.stanceTimeline ?? null, onMap: true };
    if (base) Object.assign(base, add);
    else {
      const r = { id: n.id, province: n.province, name: n.name, district: '', certainty: n.certainty, ...add };
      out.push(r);
      byId[n.id] = r;
    }
  }
  return out;
}

export const browserReadJson = async (url) => {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url} を読み込めません（${res.status}）`);
  return res.json();
};
