# 幕府中央機構・守護（仕様書 v1.1 3.1・5章）のデータを offices.json に加える（何度実行しても同じ結果）。
# 役職を能力ボーナスにせず、名誉・実務・人事・軍事・財政・裁判・文書発給を別々に持たせる（authority 0〜5）。
# 1180年に後世の完成した機構を置かない：設置年月（established）以降に順次設けられる。
import json, os
D = os.path.join(os.path.dirname(__file__), '..', 'data', 'scenario_1180')
p = os.path.join(D, 'offices.json')
offs = json.load(open(p))
def prof(honor, admin, personnel, military, finance, judicial, documents):
    return dict(honor=honor, admin=admin, personnel=personnel, military=military, finance=finance, judicial=judicial, documents=documents)
PROFILES = {
 'office_samurai_betto': prof(3, 2, 2, 5, 0, 1, 1),
 'office_kumonjo_betto': prof(3, 5, 2, 0, 4, 1, 5),
 'office_monchujo_shitsuji': prof(2, 3, 0, 0, 0, 5, 3),
 'office_mandokoro_betto': prof(4, 5, 3, 0, 5, 2, 5),
 'office_shikken': prof(5, 4, 5, 3, 3, 4, 4),
 'office_kyoto_shugo': prof(3, 2, 1, 3, 0, 2, 2),
 'office_rokuhara': prof(4, 3, 3, 4, 1, 4, 3),
}
SHUGO_PROFILE = prof(2, 0, 0, 4, 0, 1, 0)
for o in offs:
    if o['id'] in PROFILES: o['authority'] = PROFILES[o['id']]
    if o.get('institution') == '守護':
        o['authority'] = SHUGO_PROFILE
        o['powers'] = sorted(set(o.get('powers', [])) | {'taibon_sankajo'})
        o.setdefault('province', o['name'].replace('守護', ''))
        o['note'] = (o.get('note') or '') if 'taibon' in (o.get('note') or '') else '一国単位の軍事・警察の職。大犯三箇条（大番催促・謀反人の追捕・殺害人の追捕）が中心で、国司の行政権や荘園領主・地頭の権利は奪わない（仕様書 v1.1 3.1）。'
    o.setdefault('eligibility', 'gokenin')
ids = {o['id'] for o in offs}
def shugo(key, prov, holders, cert, note=''):
    return {'id': f'office_shugo_{key}', 'name': f'{prov}守護', 'institution': '守護', 'province': prov, 'established': {'year': 1185, 'month': 11}, 'establishedCertainty': 'A',
            'historicalHolders': holders, 'holderCertainty': cert, 'weight': 10, 'stat': 'leadership', 'powers': ['province_discipline', 'taibon_sankajo'], 'authority': SHUGO_PROFILE,
            'eligibility': 'gokenin', 'note': '一国単位の軍事・警察の職。大犯三箇条が中心で、国司の行政権や荘園領主・地頭の権利は奪わない。' + note}
NEW = [
 shugo('hitachi', '常陸国', ['person_hatta_tomoie'], 'B'),
 shugo('shimotsuke', '下野国', ['person_oyama_tomomasa'], 'B'),
 shugo('suruga', '駿河国', ['person_hojo_tokimasa'], 'C', '北条氏が守護を務めたとされる（推定）。'),
 shugo('totomi', '遠江国', ['person_yasuda_yoshisada'], 'B'),
 shugo('shinano', '信濃国', ['person_hiki_yoshikazu'], 'B'),
 shugo('kozuke', '上野国', ['person_hiki_yoshikazu'], 'C'),
 shugo('omi', '近江国', ['person_sasaki_sadatsuna', 'person_sasaki_hirotsuna'], 'A'),
 shugo('kai', '甲斐国', ['person_takeda_nobuyoshi'], 'C'),
 shugo('kazusa', '上総国', [], 'C', '在任者は確定しない。'),
 shugo('awa', '安房国', [], 'C', '在任者は確定しない。'),
 {'id': 'office_rensho', 'name': '連署', 'institution': '連署', 'established': {'year': 1225, 'month': 7}, 'establishedCertainty': 'C',
  'historicalHolders': ['person_hojo_tokifusa'], 'weight': 35, 'stat': 'politics', 'powers': ['recommend'], 'authority': prof(4, 3, 3, 1, 2, 3, 5), 'eligibility': 'hojo',
  'note': '執権を補佐し、幕府の文書に執権と並んで署判する。北条時房の就任を1224年とする説もある（C）。執権の独走を抑える役も持つ。'},
 {'id': 'office_hyojoshu', 'name': '評定衆', 'institution': '評定衆', 'established': {'year': 1225, 'month': 12}, 'establishedCertainty': 'A',
  'historicalHolders': [], 'weight': 20, 'stat': 'administration', 'powers': ['lawsuit'], 'authority': prof(3, 3, 1, 0, 1, 4, 2), 'eligibility': 'gokenin',
  'note': '重要な政務・訴訟を合議する（1225年設置・A）。'},
 {'id': 'office_hikitsuke', 'name': '引付衆', 'institution': '引付', 'established': {'year': 1249, 'month': 12}, 'establishedCertainty': 'A',
  'historicalHolders': [], 'weight': 10, 'stat': 'administration', 'powers': ['lawsuit'], 'authority': prof(2, 2, 0, 0, 0, 4, 2), 'eligibility': 'gokenin',
  'note': '訴訟の審理を分担し、裁判を速める（1249年設置・A）。'},
]
offs = [o for o in offs if o['id'] not in {n['id'] for n in NEW}] + NEW
json.dump(offs, open(p, 'w'), ensure_ascii=False, indent=2); open(p, 'a').write('\n')
print(len(offs), 'offices')
