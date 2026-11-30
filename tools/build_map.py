"""地図データ（data/scenario_1180/map.json）を生成する。

- 下絵 assets/basemap.png（2550×2350px）はメルカトル図法。海岸の目印6か所（潮岬・犬吠埼・室戸岬・野島崎・石廊崎・能登半島北端）
  から投影の係数を求めた：x = A*経度 + B、y = C*ln(tan(π/4+緯度/2)) + D
- 旧国（令制国）の中心は国府などをもとにしたおおよその位置（確度 C）。国の中の地域・拠点は既存の regions.json に経緯度を加える
- 道は、律令の七道（東海道・東山道・北陸道・山陰道・山陽道・南海道・西海道）と主な峠・渡河・海路を簡略化したもの（確度 C/D）

使い方：python3 tools/build_map.py
"""
import json
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data', 'scenario_1180')

A, B, C, D = 171.13, -21936.93, -9882.96, 7934.96
W, H = 2550, 2350


def proj(lon, lat):
    y = C * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) + D
    return round(A * lon + B, 1), round(y, 1)


def km(a, b):
    R = 6371
    p1, p2 = math.radians(a[1]), math.radians(b[1])
    dp = p2 - p1
    dl = math.radians(b[0] - a[0])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


# 旧国：id, 名, 道, 経度, 緯度, 地形, 雪国か, 初期の勢力の時系列
WEST_HEIKE = [{"from": {"year": 1180, "month": 1}, "stance": "heike"}, {"from": {"year": 1185, "month": 4}, "stance": "court", "flag": "heike_fallen"}]
COURT = [{"from": {"year": 1180, "month": 1}, "stance": "court"}]
NEUTRAL = [{"from": {"year": 1180, "month": 1}, "stance": "neutral"}]
OSHU = [{"from": {"year": 1180, "month": 1}, "stance": "neutral"}, {"from": {"year": 1189, "month": 10}, "stance": "genji", "flag": "oshu_conquered"}]
BANDO_HEIKE = [{"from": {"year": 1180, "month": 1}, "stance": "heike"}, {"from": {"year": 1180, "month": 10}, "stance": "genji", "notFlag": "no_kyohei"}]

PROVINCES = [
    # 畿内
    ("yamashiro", "山城", "畿内", 135.76, 35.02, "plain", False, COURT),
    ("yamato", "大和", "畿内", 135.83, 34.50, "plain", False, WEST_HEIKE),
    ("kawachi", "河内", "畿内", 135.62, 34.60, "plain", False, WEST_HEIKE),
    ("izumi", "和泉", "畿内", 135.42, 34.45, "coast", False, WEST_HEIKE),
    ("settsu", "摂津", "畿内", 135.40, 34.78, "coast", False, WEST_HEIKE),
    # 東海道
    ("iga", "伊賀", "東海道", 136.15, 34.75, "mountain", False, WEST_HEIKE),
    ("ise", "伊勢", "東海道", 136.50, 34.70, "coast", False, WEST_HEIKE),
    ("shima", "志摩", "東海道", 136.83, 34.38, "coast", False, WEST_HEIKE),
    ("owari", "尾張", "東海道", 136.88, 35.22, "plain", False, WEST_HEIKE),
    ("mikawa", "三河", "東海道", 137.30, 34.90, "plain", False, WEST_HEIKE),
    ("totomi", "遠江", "東海道", 137.85, 34.80, "coast", False, WEST_HEIKE),
    ("suruga", "駿河", "東海道", 138.38, 34.98, "coast", False, [{"from": {"year": 1180, "month": 1}, "stance": "heike"}, {"from": {"year": 1180, "month": 11}, "stance": "genji"}]),
    ("izu", "伊豆", "東海道", 138.92, 35.12, "mountain", False, BANDO_HEIKE),
    ("kai", "甲斐", "東海道", 138.58, 35.66, "mountain", False, NEUTRAL),
    ("sagami", "相模", "東海道", 139.32, 35.43, "plain", False, BANDO_HEIKE),
    ("musashi", "武蔵", "東海道", 139.50, 35.95, "plain", False, BANDO_HEIKE),
    ("awa_boso", "安房", "東海道", 139.95, 35.05, "coast", False, BANDO_HEIKE),
    ("kazusa", "上総", "東海道", 140.15, 35.33, "plain", False, BANDO_HEIKE),
    ("shimousa", "下総", "東海道", 140.20, 35.85, "plain", False, BANDO_HEIKE),
    ("hitachi", "常陸", "東海道", 140.30, 36.35, "plain", False, [{"from": {"year": 1180, "month": 1}, "stance": "heike"}, {"from": {"year": 1180, "month": 12}, "stance": "genji"}]),
    # 東山道
    ("omi", "近江", "東山道", 136.10, 35.20, "plain", False, WEST_HEIKE),
    ("mino", "美濃", "東山道", 136.85, 35.55, "plain", False, WEST_HEIKE),
    ("hida", "飛騨", "東山道", 137.25, 36.15, "mountain", True, NEUTRAL),
    ("shinano", "信濃", "東山道", 138.15, 36.20, "mountain", True, NEUTRAL),
    ("kozuke", "上野", "東山道", 139.05, 36.40, "plain", True, NEUTRAL),
    ("shimotsuke", "下野", "東山道", 139.80, 36.55, "plain", False, NEUTRAL),
    ("mutsu", "陸奥", "東山道", 140.90, 38.30, "plain", True, OSHU),
    ("dewa", "出羽", "東山道", 140.15, 38.95, "mountain", True, OSHU),
    # 北陸道
    ("wakasa", "若狭", "北陸道", 135.85, 35.47, "coast", True, WEST_HEIKE),
    ("echizen", "越前", "北陸道", 136.25, 35.95, "plain", True, WEST_HEIKE),
    ("kaga", "加賀", "北陸道", 136.55, 36.40, "plain", True, WEST_HEIKE),
    ("noto", "能登", "北陸道", 136.85, 37.05, "coast", True, WEST_HEIKE),
    ("etchu", "越中", "北陸道", 137.20, 36.65, "plain", True, WEST_HEIKE),
    ("echigo", "越後", "北陸道", 138.75, 37.55, "plain", True, [{"from": {"year": 1180, "month": 1}, "stance": "heike"}, {"from": {"year": 1181, "month": 7}, "stance": "neutral"}]),
    ("sado", "佐渡", "北陸道", 138.40, 38.00, "coast", True, NEUTRAL),
    # 山陰道
    ("tanba", "丹波", "山陰道", 135.30, 35.15, "mountain", False, WEST_HEIKE),
    ("tango", "丹後", "山陰道", 135.15, 35.58, "coast", True, WEST_HEIKE),
    ("tajima", "但馬", "山陰道", 134.80, 35.40, "mountain", True, WEST_HEIKE),
    ("inaba", "因幡", "山陰道", 134.22, 35.42, "coast", True, WEST_HEIKE),
    ("hoki", "伯耆", "山陰道", 133.55, 35.38, "coast", True, WEST_HEIKE),
    ("izumo", "出雲", "山陰道", 132.85, 35.32, "coast", False, WEST_HEIKE),
    ("iwami", "石見", "山陰道", 132.15, 34.88, "mountain", False, WEST_HEIKE),
    # 山陽道
    ("harima", "播磨", "山陽道", 134.70, 34.88, "plain", False, WEST_HEIKE),
    ("mimasaka", "美作", "山陽道", 134.00, 35.08, "mountain", False, WEST_HEIKE),
    ("bizen", "備前", "山陽道", 134.05, 34.72, "coast", False, WEST_HEIKE),
    ("bitchu", "備中", "山陽道", 133.65, 34.75, "plain", False, WEST_HEIKE),
    ("bingo", "備後", "山陽道", 133.15, 34.68, "mountain", False, WEST_HEIKE),
    ("aki", "安芸", "山陽道", 132.50, 34.48, "coast", False, WEST_HEIKE),
    ("suo", "周防", "山陽道", 131.75, 34.10, "coast", False, WEST_HEIKE),
    ("nagato", "長門", "山陽道", 131.10, 34.25, "coast", False, WEST_HEIKE),
    # 南海道
    ("kii", "紀伊", "南海道", 135.45, 33.95, "mountain", False, WEST_HEIKE),
    ("awaji", "淡路", "南海道", 134.82, 34.38, "coast", False, WEST_HEIKE),
    ("awa_shikoku", "阿波", "南海道", 134.30, 33.95, "plain", False, WEST_HEIKE),
    ("sanuki", "讃岐", "南海道", 133.95, 34.23, "coast", False, WEST_HEIKE),
    ("iyo", "伊予", "南海道", 132.85, 33.75, "coast", False, WEST_HEIKE),
    ("tosa", "土佐", "南海道", 133.45, 33.55, "mountain", False, WEST_HEIKE),
    # 西海道
    ("buzen", "豊前", "西海道", 130.98, 33.65, "coast", False, WEST_HEIKE),
    ("bungo", "豊後", "西海道", 131.45, 33.15, "mountain", False, WEST_HEIKE),
    ("chikuzen", "筑前", "西海道", 130.55, 33.58, "plain", False, WEST_HEIKE),
    ("chikugo", "筑後", "西海道", 130.60, 33.25, "plain", False, WEST_HEIKE),
    ("hizen", "肥前", "西海道", 130.05, 33.25, "coast", False, WEST_HEIKE),
    ("higo", "肥後", "西海道", 130.80, 32.65, "plain", False, WEST_HEIKE),
    ("hyuga", "日向", "西海道", 131.35, 32.25, "coast", False, WEST_HEIKE),
    ("osumi", "大隅", "西海道", 130.90, 31.55, "mountain", False, WEST_HEIKE),
    ("satsuma", "薩摩", "西海道", 130.40, 31.65, "coast", False, WEST_HEIKE),
]

# 国の中の地域・拠点（既存の region_* に位置を与え、新しい拠点を加える）
# id, 名, 国id, 経度, 緯度, 種類, 地形, 確度
SUBREGIONS = [
    ("region_izu_hojo", None, "izu", 138.950, 35.045, "館", "plain", "A"),
    ("region_izu_hirugakojima", None, "izu", 138.935, 35.060, "配所", "plain", "B"),
    ("region_izu_yamaki", None, "izu", 138.965, 35.075, "館", "plain", "A"),
    ("region_izu_ito", None, "izu", 139.100, 34.965, "館", "coast", "A"),
    ("region_sagami_ishibashi", "石橋山", "sagami", 139.130, 35.225, "戦場", "mountain", "A"),
    ("region_sagami_oba", None, "sagami", 139.460, 35.370, "御厨", "plain", "A"),
    ("region_sagami_kamakura", None, "sagami", 139.550, 35.320, "都市", "coast", "A"),
    ("region_sagami_kinugasa", None, "sagami", 139.660, 35.255, "城", "castle", "A"),
    ("region_sagami_wada", None, "sagami", 139.625, 35.185, "郷", "coast", "B"),
    ("region_ashigara", "足柄峠", "sagami", 138.980, 35.335, "峠", "mountain", "A"),
    ("region_suruga_kisegawa", "黄瀬川", "suruga", 138.875, 35.140, "宿", "plain", "A"),
    ("region_suruga_fujikawa", "富士川", "suruga", 138.620, 35.140, "渡河点", "plain", "A"),
    ("region_musashi_fuchu", "武蔵国府", "musashi", 139.478, 35.670, "国府", "plain", "A"),
    ("region_musashi_hiki", None, "musashi", 139.390, 36.030, "郡", "plain", "B"),
    ("region_musashi_hatakeyama", None, "musashi", 139.230, 36.115, "館", "plain", "B"),
    ("region_shimousa_kokufu", "下総国府", "shimousa", 139.920, 35.740, "国府", "plain", "A"),
    ("region_shimousa_chiba", None, "shimousa", 140.120, 35.610, "館", "plain", "A"),
    ("region_kazusa", None, "kazusa", 140.230, 35.470, "郡", "plain", "C"),
    ("region_awa_ryoshima", "猟島（安房）", "awa_boso", 139.835, 35.065, "港", "coast", "A"),
    ("region_hitachi_kanasa", "金砂城", "hitachi", 140.430, 36.625, "城", "castle", "A"),
    ("region_usui", "碓氷峠", "kozuke", 138.640, 36.350, "峠", "mountain", "A"),
    ("region_shirakawa", "白河関", "mutsu", 140.215, 37.175, "関", "mountain", "A"),
    ("region_mutsu_hiraizumi", None, "mutsu", 141.130, 38.990, "都市", "plain", "A"),
    ("region_kyoto", None, "yamashiro", 135.760, 35.010, "都", "plain", "A"),
    ("region_settsu_fukuhara", None, "settsu", 135.170, 34.680, "都市", "coast", "A"),
]

# 道：(始点, 終点, 種類, 名)  種類：road（街道）/ pass（峠道）/ river（渡河をともなう道）/ sea（海路）
P = lambda x: f"prov_{x}"
EDGES = [
    # 伊豆・相模の拠点
    ("region_izu_hojo", "region_izu_hirugakojima", "road", ""),
    ("region_izu_hojo", "region_izu_yamaki", "road", ""),
    ("region_izu_hojo", P("izu"), "road", ""),
    ("region_izu_ito", P("izu"), "pass", "伊豆の山道"),
    (P("izu"), "region_suruga_kisegawa", "road", "東海道"),
    (P("izu"), "region_sagami_ishibashi", "pass", "箱根路"),
    ("region_sagami_ishibashi", P("sagami"), "road", "東海道"),
    (P("sagami"), "region_sagami_oba", "road", ""),
    ("region_sagami_oba", "region_sagami_kamakura", "road", ""),
    ("region_sagami_kamakura", "region_sagami_kinugasa", "road", ""),
    ("region_sagami_kinugasa", "region_sagami_wada", "road", ""),
    ("region_sagami_kinugasa", "region_awa_ryoshima", "sea", "浦賀水道"),
    ("region_izu_ito", "region_awa_ryoshima", "sea", "相模湾"),
    ("region_awa_ryoshima", P("awa_boso"), "road", ""),
    (P("sagami"), "region_ashigara", "pass", "足柄路"),
    ("region_ashigara", "region_suruga_kisegawa", "pass", "足柄路"),
    ("region_suruga_kisegawa", "region_suruga_fujikawa", "road", "東海道"),
    ("region_suruga_fujikawa", P("suruga"), "river", "富士川"),
    # 南関東
    ("region_sagami_kamakura", "region_musashi_fuchu", "road", "鎌倉道"),
    ("region_musashi_fuchu", P("musashi"), "road", ""),
    (P("musashi"), "region_musashi_hiki", "road", ""),
    (P("musashi"), "region_musashi_hatakeyama", "road", ""),
    ("region_musashi_fuchu", "region_shimousa_kokufu", "river", "隅田川"),
    ("region_shimousa_kokufu", "region_shimousa_chiba", "road", ""),
    ("region_shimousa_kokufu", P("shimousa"), "road", ""),
    ("region_shimousa_chiba", "region_kazusa", "road", ""),
    ("region_kazusa", P("kazusa"), "road", ""),
    (P("kazusa"), P("awa_boso"), "road", ""),
    (P("shimousa"), P("hitachi"), "river", "常陸川"),
    (P("hitachi"), "region_hitachi_kanasa", "road", ""),
    (P("hitachi"), P("shimotsuke"), "road", ""),
    (P("musashi"), P("kozuke"), "road", "東山道"),
    (P("musashi"), P("shimotsuke"), "river", "利根川"),
    (P("kozuke"), P("shimotsuke"), "road", "東山道"),
    (P("kozuke"), "region_usui", "pass", "碓氷峠"),
    ("region_usui", P("shinano"), "pass", "東山道"),
    (P("shimotsuke"), "region_shirakawa", "pass", "東山道"),
    ("region_shirakawa", P("mutsu"), "road", "東山道"),
    (P("mutsu"), "region_mutsu_hiraizumi", "road", "奥大道"),
    (P("mutsu"), P("dewa"), "pass", ""),
    (P("kai"), P("musashi"), "pass", "甲斐路"),
    (P("kai"), P("suruga"), "pass", "中道往還"),
    (P("kai"), P("shinano"), "road", ""),
    # 東海道（西へ）
    (P("suruga"), P("totomi"), "river", "大井川"),
    (P("totomi"), P("mikawa"), "road", "東海道"),
    (P("mikawa"), P("owari"), "road", "東海道"),
    (P("owari"), P("mino"), "river", "木曽川"),
    (P("owari"), P("ise"), "sea", "伊勢湾"),
    (P("ise"), P("shima"), "road", ""),
    (P("ise"), P("iga"), "pass", ""),
    (P("ise"), P("omi"), "pass", "鈴鹿峠"),
    (P("iga"), P("yamato"), "pass", ""),
    (P("mino"), P("omi"), "pass", "不破関"),
    (P("mino"), P("shinano"), "pass", "神坂峠"),
    (P("mino"), P("hida"), "pass", ""),
    (P("omi"), P("yamashiro"), "road", "逢坂関"),
    ("region_kyoto", P("yamashiro"), "road", ""),
    # 北陸道
    (P("omi"), P("wakasa"), "pass", ""),
    (P("omi"), P("echizen"), "pass", "愛発関"),
    (P("wakasa"), P("echizen"), "road", ""),
    (P("echizen"), P("kaga"), "road", "北陸道"),
    (P("kaga"), P("noto"), "road", ""),
    (P("kaga"), P("etchu"), "pass", "倶利伽羅峠"),
    (P("etchu"), P("echigo"), "road", "北陸道"),
    (P("etchu"), P("hida"), "pass", ""),
    (P("echigo"), P("shinano"), "pass", ""),
    (P("echigo"), P("kozuke"), "pass", "三国峠"),
    (P("echigo"), P("dewa"), "road", ""),
    (P("echigo"), P("sado"), "sea", ""),
    # 畿内・山陰・山陽
    (P("yamashiro"), P("yamato"), "road", ""),
    (P("yamashiro"), P("settsu"), "road", ""),
    (P("yamashiro"), P("tanba"), "pass", ""),
    (P("settsu"), "region_settsu_fukuhara", "road", ""),
    (P("settsu"), P("kawachi"), "road", ""),
    (P("kawachi"), P("izumi"), "road", ""),
    (P("kawachi"), P("yamato"), "pass", ""),
    (P("izumi"), P("kii"), "pass", ""),
    (P("yamato"), P("kii"), "pass", ""),
    (P("ise"), P("kii"), "pass", "熊野道"),
    ("region_settsu_fukuhara", P("harima"), "road", "山陽道"),
    ("region_settsu_fukuhara", P("awaji"), "sea", ""),
    (P("tanba"), P("tango"), "road", ""),
    (P("tanba"), P("tajima"), "pass", ""),
    (P("tango"), P("tajima"), "road", ""),
    (P("tajima"), P("inaba"), "pass", "山陰道"),
    (P("tajima"), P("harima"), "pass", ""),
    (P("inaba"), P("hoki"), "road", "山陰道"),
    (P("hoki"), P("izumo"), "road", "山陰道"),
    (P("izumo"), P("iwami"), "road", "山陰道"),
    (P("iwami"), P("nagato"), "road", "山陰道"),
    (P("harima"), P("mimasaka"), "pass", ""),
    (P("harima"), P("bizen"), "road", "山陽道"),
    (P("mimasaka"), P("inaba"), "pass", ""),
    (P("bizen"), P("bitchu"), "road", "山陽道"),
    (P("bitchu"), P("bingo"), "road", "山陽道"),
    (P("bitchu"), P("hoki"), "pass", ""),
    (P("bingo"), P("aki"), "road", "山陽道"),
    (P("aki"), P("suo"), "road", "山陽道"),
    (P("suo"), P("nagato"), "road", "山陽道"),
    # 南海道
    (P("awaji"), P("awa_shikoku"), "sea", "鳴門"),
    (P("izumi"), P("awaji"), "sea", ""),
    (P("awa_shikoku"), P("sanuki"), "road", "南海道"),
    (P("awa_shikoku"), P("tosa"), "pass", ""),
    (P("sanuki"), P("iyo"), "road", "南海道"),
    (P("iyo"), P("tosa"), "pass", ""),
    (P("bizen"), P("sanuki"), "sea", "備讃瀬戸"),
    # 西海道
    (P("nagato"), P("buzen"), "sea", "関門"),
    (P("buzen"), P("chikuzen"), "road", ""),
    (P("buzen"), P("bungo"), "road", ""),
    (P("chikuzen"), P("chikugo"), "road", ""),
    (P("chikuzen"), P("hizen"), "road", ""),
    (P("chikugo"), P("hizen"), "river", "筑後川"),
    (P("chikugo"), P("higo"), "road", ""),
    (P("higo"), P("satsuma"), "pass", ""),
    (P("higo"), P("hyuga"), "pass", ""),
    (P("bungo"), P("hyuga"), "pass", ""),
    (P("hyuga"), P("osumi"), "road", ""),
    (P("osumi"), P("satsuma"), "road", ""),
    (P("iyo"), P("bungo"), "sea", "豊予海峡"),
]

SPEED = {"road": 30, "pass": 16, "river": 26, "sea": 60}  # 1日あたりの km（徒歩の軍勢の目安。D）
EXTRA = {"road": 0, "pass": 1, "river": 2, "sea": 1}


def main():
    regions = json.load(open(os.path.join(DATA, 'regions.json')))
    rmap = {r['id']: r for r in regions}
    nodes = {}
    for pid, name, circuit, lon, lat, terrain, snowy, stance in PROVINCES:
        x, y = proj(lon, lat)
        nodes[f"prov_{pid}"] = {
            "id": f"prov_{pid}", "name": f"{name}国", "province": f"{name}国", "level": "province", "circuit": circuit,
            "lon": lon, "lat": lat, "x": x, "y": y, "terrain": terrain, "snowy": snowy, "kind": "国",
            "stanceTimeline": stance, "certainty": "C",
        }
    for rid, name, prov, lon, lat, kind, terrain, cert in SUBREGIONS:
        x, y = proj(lon, lat)
        base = rmap.get(rid, {})
        label_dir = {"region_izu_hirugakojima": "left", "region_izu_yamaki": "up", "region_izu_hojo": "down", "region_sagami_wada": "left", "region_suruga_kisegawa": "up", "region_musashi_hiki": "left", "region_shimousa_kokufu": "up"}.get(rid)
        nodes[rid] = {
            "id": rid,
            "name": name or base.get('name'),
            "province": nodes[f"prov_{prov}"]["province"],
            "parent": f"prov_{prov}",
            "level": "region",
            "lon": lon, "lat": lat, "x": x, "y": y,
            "terrain": terrain, "snowy": nodes[f"prov_{prov}"]["snowy"], "kind": kind, "certainty": cert,
            **({"labelDir": label_dir} if label_dir else {}),
        }
    edges = []
    for a, b, kind, name in EDGES:
        assert a in nodes and b in nodes, (a, b)
        dist = km((nodes[a]['lon'], nodes[a]['lat']), (nodes[b]['lon'], nodes[b]['lat'])) * (1.0 if kind == 'sea' else 1.25)
        days = max(1, round(dist / SPEED[kind] + EXTRA[kind]))
        edges.append({"a": a, "b": b, "kind": kind, "name": name, "km": round(dist), "days": days})
    # 道でつながっていない国がないか確認
    adj = {n: set() for n in nodes}
    for e in edges:
        adj[e['a']].add(e['b'])
        adj[e['b']].add(e['a'])
    seen, stack = set(), ['region_sagami_kamakura']
    while stack:
        n = stack.pop()
        if n in seen:
            continue
        seen.add(n)
        stack.extend(adj[n] - seen)
    missing = set(nodes) - seen
    assert not missing, missing
    out = {
        "image": {"src": "assets/basemap.png", "width": W, "height": H, "projection": "mercator", "coef": {"A": A, "B": B, "C": C, "D": D},
                  "note": "下絵はプレイヤー提供の画像。海岸の目印から投影係数を推定（誤差はおおむね10px以内）"},
        "nodes": list(nodes.values()),
        "edges": edges,
        "speedNote": "移動日数＝距離÷速さ（街道30km/日・峠16km/日・渡河26km/日＋2日・海路60km/日＋1日）。冬の峠と雪国、雨、敵地で遅くなる（D）",
    }
    json.dump(out, open(os.path.join(DATA, 'map.json'), 'w'), ensure_ascii=False, indent=1)
    print(len(nodes), 'nodes', len(edges), 'edges')


if __name__ == '__main__':
    main()
