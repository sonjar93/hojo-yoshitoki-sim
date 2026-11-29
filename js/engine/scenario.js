// シナリオの読み込み。ブラウザでは fetch、テストでは fs を使う読み込み関数を渡す。

export async function loadScenario(baseUrl, readJson) {
  const meta = await readJson(`${baseUrl}/scenario.json`);
  const [persons, houses, regions, sources, marriages, allegiances, offices] = await Promise.all([
    readJson(`${baseUrl}/persons.json`),
    readJson(`${baseUrl}/houses.json`),
    readJson(`${baseUrl}/regions.json`),
    readJson(`${baseUrl}/sources.json`),
    readJson(`${baseUrl}/marriages.json`),
    readJson(`${baseUrl}/allegiances.json`),
    readJson(`${baseUrl}/offices.json`),
  ]);
  return { meta, persons, houses, regions, sources, marriages, allegiances, offices };
}

export const browserReadJson = async (url) => {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url} を読み込めません（${res.status}）`);
  return res.json();
};
