# 荘園公領制（仕様書 v1.1 4章）のデータを estates.json に加える（何度実行しても同じ結果）。
# - 荘園／公領（国衙領）の区別、本所の種別（寺社・皇室・摂関家・公家）、年貢（本所への納入）
# - 平家没官領（1185年の西国）と承久の乱の没収地（幕府が勝った場合のみ）を、恩賞・地頭補任の対象として追加
# 個々の所在・年貢高はゲーム上の仮配置（確度D）。制度そのもの（没官領・新補地頭）は確度A。
import json, os
D = os.path.join(os.path.dirname(__file__), '..', 'data', 'scenario_1180')
p = os.path.join(D, 'estates.json')
est = json.load(open(p))
est = [e for e in est if not e['id'].startswith(('estate_mokkan_w', 'estate_jokyu_'))]

LAND_TYPE = {'shoen': 'shoen', 'mikuriya': 'shoen', 'go': 'kokugaryo', 'kouryou': 'kokugaryo'}
HONJO_KIND = {'estate_sagami_oba': 'shrine'}
for e in est:
    e['landType'] = LAND_TYPE.get(e['type'], 'shoen')
    if e['landType'] == 'shoen':
        e['honjoKind'] = HONJO_KIND.get(e['id'], 'unknown')
        e['annualTribute'] = round(e['annualYield'] * 0.35)
    if e['id'] == 'estate_sagami_oba':
        # 大庭御厨：本所は伊勢神宮、大庭氏は下司（荘官）。荘官職は荘園領主側の任命
        if not any(r['kind'] == 'shokan' for r in e['rights']):
            e['rights'].append({'kind': 'shokan', 'role': '下司', 'holderType': 'house', 'holderId': 'house_oba', 'certainty': 'B', 'note': '大庭氏（伊勢神宮領大庭御厨の下司）'})

def mokkan(i, prov, region=None):
    return {'id': f'estate_mokkan_w{i}', 'name': f'{prov}の平家没官領（仮）', 'province': prov, 'regionId': region, 'type': 'shoen', 'landType': 'shoen',
            'honjoKind': 'unknown', 'annualYield': 40, 'annualTribute': 14, 'yieldCertainty': 'D', 'honjoText': '不詳',
            'note': '平家滅亡後、西国の平家の所領も没官され、鎌倉殿の恩賞の元手となった（A）。個々の所在はゲーム上の仮配置。',
            'rights': [{'kind': 'honjo', 'holderType': 'external', 'certainty': 'D', 'note': '本所（仮）'},
                       {'kind': 'chigyou', 'holderType': 'bakufu', 'certainty': 'B', 'note': '関東御領（平家没官領）'}],
            'availableFrom': {'year': 1185, 'month': 5},
            'addedText': '平家が滅び、西国の平家の所領も没官されて鎌倉殿に与えられました（史実準拠。個々の所在は仮配置）。'}
def jokyu(i, prov, kind):
    return {'id': f'estate_jokyu_{i}', 'name': f'{prov}の承久没収地（仮）', 'province': prov, 'regionId': None, 'type': 'shoen', 'landType': 'shoen',
            'honjoKind': kind, 'annualYield': 50, 'annualTribute': 18, 'yieldCertainty': 'D', 'honjoText': '不詳',
            'note': '承久の乱で院方についた者から没収した所領（3000余箇所とされる・A）。幕府は新たに地頭を置いた（新補地頭）。個々の所在は仮配置。',
            'rights': [{'kind': 'honjo', 'holderType': 'external', 'certainty': 'D', 'note': '本所（仮）'},
                       {'kind': 'chigyou', 'holderType': 'bakufu', 'certainty': 'A', 'note': '承久没収地（新補地頭の補任先）'}],
            'availableFrom': {'year': 1221, 'month': 7}, 'requiresFlag': 'jokyu_bakufu_win',
            'addedText': '承久の乱で院方についた者の所領が没収され、新たな地頭の補任先として幕府の手に入りました（新補地頭・史実準拠。個々の所在は仮配置）。'}
for i, prov in enumerate(['摂津国', '備前国', '讃岐国', '長門国', '筑前国', '伊予国'], 1):
    est.append(mokkan(i, prov))
for i, (prov, kind) in enumerate([('摂津国', 'noble'), ('近江国', 'temple'), ('美濃国', 'imperial'), ('播磨国', 'noble'), ('備後国', 'temple'), ('安芸国', 'noble'), ('但馬国', 'imperial'), ('伊予国', 'noble')], 1):
    est.append(jokyu(i, prov, kind))
json.dump(est, open(p, 'w'), ensure_ascii=False, indent=2); open(p, 'a').write('\n')
print(len(est), 'estates')
