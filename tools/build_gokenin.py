# 年代別の御家人・勢力を persons.json / houses.json / eras.json に加える（何度実行しても同じ結果になる）。
# 出典：利用者提供資料「鎌倉時代ゲーム資料｜勢力・御家人 年代別／当主別（1180–1221）」（src_gokenin_chronology）と、
# 既存の参考資料。生没年・時期に確証がないものは unknown・確度C、または登録しない（仕様書17-2：事実を創作しない）。
import json, os
D = os.path.join(os.path.dirname(__file__), '..', 'data', 'scenario_1180')
SRC = 'src_gokenin_chronology'

def by(y, c='A', note=None, month=None):
    b = {'kind': 'year', 'year': y, 'scenarioMonth': month or 1, 'certainty': c}
    if note: b['note'] = note
    return b
UNK = {'kind': 'unknown', 'certainty': 'C', 'note': '生年不詳'}
def death(y, m, kind, cause, c='A', ev=None, note=None, day=None):
    d = {'year': y, 'month': m, 'kind': kind, 'cause': cause, 'certainty': c}
    if day: d['day'] = day
    if ev: d['eventId'] = ev
    if note: d['note'] = note
    return d
def st(po, mi, ad, ne, it, ig, le, cu, he=60):
    return dict(politics=po, military=mi, administration=ad, negotiation=ne, intellect=it, intelligence=ig, leadership=le, culture=cu, health=he)
def pe(am, lo, ca, su, ho, co, te, me, ri):
    return dict(ambition=am, loyalty=lo, caution=ca, suspicion=su, honor=ho, cooperation=co, temper=te, mercy=me, riskTolerance=ri)
WARRIOR = st(40, 60, 35, 35, 40, 35, 55, 30)
CIVIL = st(55, 15, 70, 55, 65, 45, 25, 70)
P_STEADY = pe(50, 60, 55, 45, 60, 55, 40, 50, 45)
P_BOLD = pe(65, 45, 40, 50, 65, 45, 55, 40, 65)
P_INDEP = pe(75, 35, 50, 60, 70, 35, 50, 40, 60)

def person(id, name, reading, house, res, birth, hd=None, era=None, appear=None, rank='武士', father=None, note='', stats=WARRIOR, pers=P_STEADY, aliases=None, behavior='', extra=None, origin=None):
    p = dict(id=id, name=name, reading=reading, commonName='', aliases=aliases or [], sex='male', rank=rank, houseId=house,
             origin=origin or '', residence=res, birth=birth, historicalDeath=hd, fatherId=father, motherId=None, familyNote=note,
             stats=stats, statsSource='ゲーム仮説', personality=pers, goals={'long': [], 'short': []}, behaviorNote=behavior, sources=[SRC])
    if era:
        y, m, text, c = appear
        p['appearance'] = {'year': y, 'month': m, 'certainty': c, 'text': text, 'era': era}
    if extra: p.update(extra)
    return p

PERSONS = [
 # ---- 1180年（開始時から存在） ----
 person('person_dohi_sanehira', '土肥実平', 'どひ さねひら', 'house_dohi', 'prov_sagami', UNK, note='相模国土肥郷の武士。石橋山の敗戦後、頼朝の逃避を助けた（A）。没年は不詳。', behavior='頼朝の古くからの協力者。'),
 person('person_anzai_kagemasu', '安西景益', 'あんざい かげます', 'house_anzai', 'prov_awa_boso', UNK, note='安房国の武士。頼朝の安房上陸後に協力した（A）。'),
 person('person_takeda_nobuyoshi', '武田信義', 'たけだ のぶよし', 'house_takeda', 'prov_kai', by(1128, 'B', '大治3年生まれとされる'), death(1186, 3, 'natural', '病死', 'B'), pers=P_INDEP, note='甲斐源氏の棟梁。1180年に独自に挙兵し、頼朝と連携した（A）。頼朝方と同一には扱わない。', behavior='甲斐源氏の独立性を保とうとする。'),
 person('person_ichijo_tadayori', '一条忠頼', 'いちじょう ただより', 'house_takeda', 'prov_kai', UNK, death(1184, 6, 'execution', '鎌倉で頼朝の命により誅殺', 'A'), father='person_takeda_nobuyoshi', pers=P_BOLD, note='武田信義の子（A）。'),
 person('person_yasuda_yoshisada', '安田義定', 'やすだ よしさだ', 'house_yasuda', 'prov_kai', by(1134, 'B'), death(1194, 8, 'execution', '謀反の疑いで誅殺', 'B', note='1186年とする資料もある'), pers=P_INDEP, note='甲斐源氏の一門。1180年に駿河・遠江で活動（A）。のち頼朝と対立して滅ぶ。'),
 person('person_kiso_yoshinaka', '木曾義仲', 'きそ よしなか', 'house_kiso', 'prov_shinano', by(1154, 'A'), death(1184, 1, 'battle', '近江国粟津で討死', 'A', day=20), stats=st(35, 85, 25, 30, 35, 35, 80, 20), pers=P_BOLD, aliases=['源義仲'], note='信濃国木曾谷で育った源氏。1183年に北陸道を進んで入京した（A）。頼朝方とは別陣営。', behavior='独自の源氏勢力として京を目指す。'),
 person('person_satake_hideyoshi', '佐竹秀義', 'さたけ ひでよし', 'house_satake', 'region_hitachi_kanasa', by(1151, 'A'), death(1226, 12, 'natural', '病死', 'A'), pers=P_INDEP, note='常陸源氏。1180年代は平氏方に近く、頼朝と対立した（A）。1189年の奥州合戦では頼朝に従う。'),
 person('person_nitta_yoshishige', '新田義重', 'にった よししげ', 'house_nitta', 'prov_kozuke', by(1135, 'C'), death(1202, 1, 'natural', '病死', 'A'), pers=P_INDEP, note='上野国新田荘。頼朝と距離を置いた時期がある（A）。1180年から頼朝直属としては扱わない。'),
 person('person_ashikaga_yoshikane', '足利義兼', 'あしかが よしかね', 'house_ashikaga', 'prov_shimotsuke', by(1154, 'C'), death(1199, 3, 'natural', '病死', 'A'), note='下野国足利荘。頼朝方（A）。北条時政の娘を妻とした（A）。後世の足利将軍家の権勢は遡及しない。'),
 person('person_oyama_tomomasa', '小山朝政', 'おやま ともまさ', 'house_oyama', 'prov_shimotsuke', by(1158, 'C'), death(1238, 3, 'natural', '病死', 'A'), note='下野国小山荘。小山政光の子で頼朝方の有力御家人（A）。'),
 person('person_utsunomiya_tomotsuna', '宇都宮朝綱', 'うつのみや ともつな', 'house_utsunomiya', 'prov_shimotsuke', by(1122, 'C'), None, note='下野国宇都宮。頼朝方（A）。没年は確定扱いしない。', extra={'knownAliveUntil': {'year': 1200, 'certainty': 'C'}}),
 person('person_hatta_tomoie', '八田知家', 'はった ともいえ', 'house_hatta', 'prov_hitachi', by(1142, 'B'), death(1218, 3, 'natural', '病死', 'B'), note='常陸国八田。頼朝方。13人の合議制の一人（A）。'),
 person('person_adachi_tomomoto', '足立遠元', 'あだち とおもと', 'house_adachi_musashi', 'prov_musashi', UNK, None, stats=st(50, 45, 55, 45, 50, 35, 40, 55), note='武蔵国足立郡。頼朝方。13人の合議制の一人（A）。安達氏とは別の家。没年・後継は不詳。', extra={'knownAliveUntil': {'year': 1207, 'certainty': 'C'}}),
 person('person_kasai_kiyoshige', '葛西清重', 'かさい きよしげ', 'house_kasai', 'prov_shimousa', by(1161, 'C'), None, note='下総葛西。頼朝方（A）。奥州合戦の後、奥州に所領を得た（A）。', extra={'knownAliveUntil': {'year': 1221, 'certainty': 'B'}}),
 person('person_edo_shigenaga', '江戸重長', 'えど しげなが', 'house_edo', 'prov_musashi', UNK, None, note='武蔵の秩父平氏系。初め平氏方として三浦攻めに加わり、のち頼朝に従った（A）。'),
 person('person_kawagoe_shigeyori', '河越重頼', 'かわごえ しげより', 'house_kawagoe', 'prov_musashi', UNK, death(1185, 11, 'execution', '娘が源義経の妻であったため所領を奪われ、のち誅殺', 'B'), note='武蔵の秩父平氏系（A）。'),
 person('person_sasaki_sadatsuna', '佐々木定綱', 'ささき さだつな', 'house_sasaki', 'prov_omi', by(1142, 'A'), death(1205, 4, 'natural', '病死', 'A'), note='近江源氏の佐々木氏。頼朝の挙兵に兄弟で加わった（A）。'),
 person('person_fujiwara_hidehira', '藤原秀衡', 'ふじわらの ひでひら', 'house_oshu', 'prov_mutsu', by(1122, 'A'), death(1187, 10, 'natural', '病死', 'A'), rank='奥州の主', stats=st(70, 60, 70, 65, 70, 60, 70, 70), pers=P_INDEP, note='奥州藤原氏三代。御家人ではない独立政権（A）。義経をかくまった。'),
 person('person_fujiwara_yasuhira', '藤原泰衡', 'ふじわらの やすひら', 'house_oshu', 'prov_mutsu', by(1155, 'A'), death(1189, 9, 'assassination', '奥州合戦で敗れ、郎従の河田次郎に討たれる', 'A', ev='oshu_campaign'), rank='奥州の主', father='person_fujiwara_hidehira', pers=P_STEADY, note='秀衡の子（A）。'),
 person('person_chiba_tanemasa', '千葉胤正', 'ちば たねまさ', 'house_chiba', 'region_shimousa_chiba', by(1141, 'A'), death(1203, 7, 'natural', '病死', 'A'), father='person_chiba_tsunetane', note='千葉常胤の嫡男（A）。常胤の死後、一族は分割相続へ進む（千葉六党）。'),
 person('person_chiba_narutane', '千葉成胤', 'ちば なりたね', 'house_chiba', 'region_shimousa_chiba', by(1155, 'C'), death(1218, 4, 'natural', '病死', 'B'), father='person_chiba_tanemasa', note='胤正の子（A）。'),
 person('person_kajiwara_kagesue', '梶原景季', 'かじわら かげすえ', 'house_kajiwara', 'region_sagami_kamakura', by(1162, 'A'), death(1200, 1, 'battle', '父景時とともに駿河国で討たれる', 'A', ev='kagetoki_end'), father='person_kajiwara_kagetoki', note='梶原景時の嫡男（A）。'),
 person('person_wada_tsunemori', '和田常盛', 'わだ つねもり', 'house_wada', 'region_sagami_wada', by(1172, 'A'), death(1213, 5, 'battle', '和田合戦で敗れ自害', 'A', ev='wada_battle'), father='person_wada_yoshimori', note='和田義盛の嫡男（A）。'),
 # ---- 1183年〜：義仲の入京 ----
 person('person_nakahara_chikayoshi', '中原親能', 'なかはら ちかよし', 'house_nakahara', 'region_sagami_kamakura', by(1143, 'A'), death(1208, 12, 'natural', '病死', 'B'), era='era_1183', appear=(1183, 7, '中原親能が頼朝の使者として京との交渉にあたっています。', 'B'), rank='文士', stats=CIVIL, note='京の下級官人出身で頼朝の側近（A）。13人の合議制の一人。大江広元の兄とされる（B）。'),
 # ---- 1185年〜：平氏滅亡 ----
 person('person_nikaido_yukimasa', '二階堂行政', 'にかいどう ゆきまさ', 'house_nikaido', 'region_sagami_kamakura', UNK, None, era='era_1185', appear=(1185, 4, '二階堂行政が鎌倉の政務・財政の実務を担っています。', 'B'), rank='文士', stats=CIVIL, note='文士御家人。政所の実務を担い、13人の合議制の一人（A）。生没年不詳。', extra={'knownAliveUntil': {'year': 1201, 'certainty': 'C'}}),
 person('person_kono_michinobu', '河野通信', 'こうの みちのぶ', 'house_kono', 'prov_iyo', by(1156, 'A'), death(1223, 5, 'natural', '配流先の奥州で死去', 'A'), era='era_1185', appear=(1185, 4, '伊予の河野通信が源氏方として瀬戸内で活動しています。', 'A'), pers=P_INDEP, note='伊予の反平氏勢力（A）。承久の乱では上皇方に加わり、奥州に流された（A）。'),
 person('person_shimazu_tadahisa', '島津忠久', 'しまづ ただひさ', 'house_shimazu', 'prov_satsuma', UNK, death(1227, 6, 'natural', '病死', 'A'), era='era_1185', appear=(1185, 8, '惟宗（島津）忠久が島津荘の下司職を得て、南九州に足場を築き始めました。', 'A'), note='頼朝期に島津荘の地頭職を得て勢力を形成（A）。後世の薩摩・大隅支配は遡及しない。'),
 person('person_otomo_yoshinao', '大友能直', 'おおとも よしなお', 'house_otomo', 'prov_sagami', by(1172, 'A'), death(1223, 11, 'natural', '病死', 'A'), era='era_1185', appear=(1185, 4, '相模国大友郷の大友能直が頼朝に仕えています。', 'B'), note='のちに豊後国の守護となる（B）。1180年の確立した大名ではない。', origin='相模国大友郷'),
 # ---- 1189年〜：奥州合戦後 ----
 person('person_yuki_tomomitsu', '結城朝光', 'ゆうき ともみつ', 'house_yuki', 'prov_shimousa', by(1168, 'A'), death(1254, 2, 'natural', '病死', 'A'), era='era_1189', appear=(1189, 10, '奥州合戦で功を挙げた結城朝光が、下総国結城を拠点に一家を構えています。', 'B'), note='小山政光の子。下総国結城を本拠とする（A）。梶原景時の弾劾のきっかけとなった人物（A）。'),
 # ---- 1199年〜：頼朝の死後 ----
 person('person_adachi_kagemori', '安達景盛', 'あだち かげもり', 'house_adachi', 'region_sagami_kamakura', UNK, death(1248, 5, 'natural', '病死', 'A'), era='era_1199', appear=(1199, 2, '安達盛長の子・景盛が頼家のもとで頭角を現しています。', 'B'), father='person_adachi_morinaga', note='盛長の子（A）。承久の乱では幕府方（A）。'),
 # ---- 1203年〜：実朝の時代 ----
 person('person_sasaki_hirotsuna', '佐々木広綱', 'ささき ひろつな', 'house_sasaki', 'prov_omi', UNK, death(1221, 7, 'execution', '承久の乱で上皇方につき、乱後に処刑', 'A', ev='jokyu_battle'), era='era_1203', appear=(1203, 10, '佐々木定綱の子・広綱が在京の御家人として仕えています。', 'B'), father='person_sasaki_sadatsuna', note='承久の乱では上皇方（A）。'),
 person('person_goto_motokiyo', '後藤基清', 'ごとう もときよ', 'house_goto', 'region_kyoto', UNK, death(1221, 7, 'execution', '承久の乱で上皇方につき、乱後に処刑', 'A', ev='jokyu_battle'), era='era_1203', appear=(1203, 10, '在京の御家人・後藤基清が京の警固にあたっています。', 'B'), note='京都周辺の御家人（A）。'),
 # ---- 1213年〜：和田合戦後 ----
 person('person_miura_taneyoshi', '三浦胤義', 'みうら たねよし', 'house_miura_main', 'region_sagami_kamakura', UNK, death(1221, 6, 'suicide', '承久の乱で上皇方として敗れ自害', 'A', ev='jokyu_battle'), era='era_1213', appear=(1213, 6, '三浦義村の弟・胤義が一族の中で存在感を増しています。', 'B'), father='person_miura_yoshizumi', pers=P_BOLD, note='義村の弟（A）。のち在京して検非違使となり、承久の乱では兄と袂を分かち上皇方についた（A）。同じ家でも陣営は個人ごとに異なる。', extra={'scheduledMoves': [{'year': 1219, 'month': 6, 'location': 'region_kyoto', 'certainty': 'B', 'text': '三浦胤義が京に上り、在京の武士として仕えるようになりました。'}]}),
 # ---- 1219年〜：実朝の死後 ----
 person('person_iga_mitsusue', '伊賀光季', 'いが みつすえ', 'house_iga', 'region_kyoto', UNK, death(1221, 5, 'battle', '京都守護として上皇方に攻められ討死', 'A', ev='jokyu_war'), era='era_1219', appear=(1219, 2, '伊賀光季が京都守護として京に上りました。', 'A'), note='伊賀の方の兄弟とされる（B）。承久の乱では幕府方を貫いた（A）。'),
 person('person_oe_chikahiro', '大江親広', 'おおえ ちかひろ', 'house_oe', 'region_kyoto', UNK, None, era='era_1219', appear=(1219, 2, '大江広元の子・親広が京都守護として京に上りました。', 'A'), rank='文士', stats=CIVIL, father='person_oe_hiromoto', note='承久の乱では上皇方についた（A）。乱後は出家して籠居した（A）。没年は確定扱いしない。'),
 person('person_fujiwara_hideyasu', '藤原秀康', 'ふじわらの ひでやす', 'house_hideyasu', 'region_kyoto', UNK, death(1221, 6, 'execution', '承久の乱後に捕らえられ斬首', 'B', ev='jokyu_battle', note='斬首は同年10月とされる'), era='era_1219', appear=(1219, 2, '後鳥羽院の近臣・藤原秀康が、院の武力の要として重用されています。', 'B'), rank='院近臣', pers=P_BOLD, note='院近臣の武士。承久の乱で上皇方の軍事を指揮した（A）。'),
 person('person_ouchi_korenobu', '大内惟信', 'おおうち これのぶ', 'house_ouchi', 'prov_mino', UNK, None, era='era_1219', appear=(1219, 2, '美濃の大内惟信が在京して院に近づいています。', 'C'), note='承久の乱で上皇方の東山道方面に関与した（A）。生没年不詳。'),
 # ---- 1221年〜：承久の乱 ----
 person('person_miyazaki_sadanori', '宮崎定範', 'みやざき さだのり', 'house_miyazaki', 'prov_etchu', UNK, None, era='era_1221', appear=(1221, 5, '越中の宮崎定範が上皇方の北陸方面軍に加わる構えです。', 'B'), note='越中の宮崎党。承久の乱で上皇方の北陸方面軍に関与した（A）。1180年代の宮崎党の人物とは区別する。'),
]

def house(id, name, head, base, prestige, stance, note, surname='', changes=None, baseline=None, cert='B'):
    h = dict(id=id, name=name, headId=head, branchOf=None, baseRegionId=base, baseCertainty=cert, initialStance=note,
             successionBaseline=baseline or ([head] if head else []), prestige=prestige, prestigeCertainty='D', stance=stance, surname=surname, heirId=None)
    if changes: h['stanceChanges'] = changes
    return h
def ch(y, m, s, text, c='B'): return {'year': y, 'month': m, 'stance': s, 'text': text, 'certainty': c}

HOUSES = [
 house('house_dohi', '土肥氏', 'person_dohi_sanehira', 'prov_sagami', 40, 'genji', '相模国土肥郷。頼朝方。', '土肥'),
 house('house_anzai', '安西氏', 'person_anzai_kagemasu', 'prov_awa_boso', 35, 'neutral', '安房国。頼朝の安房上陸後に協力。', '安西', [ch(1180, 9, 'genji', '安房の安西景益が頼朝に協力しました（史実準拠）。', 'A')]),
 house('house_takeda', '甲斐源氏（武田氏）', 'person_takeda_nobuyoshi', 'prov_kai', 60, 'neutral', '独自に挙兵した源氏勢力。頼朝と連携するが別陣営。', '武田', [ch(1184, 7, 'genji', '一条忠頼の誅殺の後、甲斐源氏の武田氏は頼朝に従う姿勢を強めました（史実準拠）。')], ['person_takeda_nobuyoshi', 'person_ichijo_tadayori']),
 house('house_yasuda', '安田氏（甲斐源氏）', 'person_yasuda_yoshisada', 'prov_kai', 45, 'neutral', '甲斐源氏の一門。独立した方面軍。', '安田', [ch(1184, 1, 'genji', '安田義定が頼朝方として行動するようになりました（史実準拠）。')]),
 house('house_kiso', '木曾氏（義仲）', 'person_kiso_yoshinaka', 'prov_shinano', 60, 'neutral', '信濃の独自の源氏勢力。頼朝方と同一にしない。', '源'),
 house('house_satake', '佐竹氏', 'person_satake_hideyoshi', 'region_hitachi_kanasa', 50, 'heike', '常陸源氏。1180年代は平氏方に近い。', '佐竹', [ch(1189, 7, 'genji', '佐竹秀義が奥州合戦で頼朝に従いました（史実準拠）。')]),
 house('house_nitta', '新田氏', 'person_nitta_yoshishige', 'prov_kozuke', 45, 'neutral', '上野国新田荘。頼朝と距離を置く。', '新田', [ch(1180, 12, 'genji', '新田義重が鎌倉に参じ、頼朝に従いました（史実準拠）。')]),
 house('house_ashikaga', '足利氏', 'person_ashikaga_yoshikane', 'prov_shimotsuke', 55, 'genji', '下野国足利荘。頼朝方。', '足利'),
 house('house_oyama', '小山氏', 'person_oyama_tomomasa', 'prov_shimotsuke', 55, 'genji', '下野国小山荘。頼朝方の有力家。', '小山'),
 house('house_utsunomiya', '宇都宮氏', 'person_utsunomiya_tomotsuna', 'prov_shimotsuke', 45, 'genji', '下野国宇都宮。頼朝方。', '宇都宮'),
 house('house_hatta', '八田氏', 'person_hatta_tomoie', 'prov_hitachi', 40, 'genji', '常陸国八田。頼朝方。後世の小田氏の勢力は遡及しない。', '八田'),
 house('house_adachi_musashi', '足立氏（武蔵）', 'person_adachi_tomomoto', 'prov_musashi', 35, 'genji', '武蔵国足立郡。安達氏とは別の家。', '足立'),
 house('house_kasai', '葛西氏', 'person_kasai_kiyoshige', 'prov_shimousa', 40, 'genji', '下総葛西。のち奥州にも所領。', '葛西'),
 house('house_edo', '江戸氏', 'person_edo_shigenaga', 'prov_musashi', 40, 'heike', '武蔵の秩父平氏系。', '江戸', [ch(1180, 10, 'genji', '江戸重長が頼朝に従いました（史実準拠）。', 'A')]),
 house('house_kawagoe', '河越氏', 'person_kawagoe_shigeyori', 'prov_musashi', 45, 'heike', '武蔵の秩父平氏系。', '河越', [ch(1180, 10, 'genji', '河越重頼が頼朝に従いました（史実準拠）。', 'A')]),
 house('house_sasaki', '佐々木氏', 'person_sasaki_sadatsuna', 'prov_omi', 50, 'genji', '近江源氏。頼朝の挙兵に加わる。', '佐々木', baseline=['person_sasaki_sadatsuna', 'person_sasaki_hirotsuna']),
 house('house_oshu', '奥州藤原氏', 'person_fujiwara_hidehira', 'prov_mutsu', 85, 'neutral', '平泉を拠点とする独立政権。御家人ではない。', '藤原', baseline=['person_fujiwara_hidehira', 'person_fujiwara_yasuhira'], cert='A'),
 house('house_nakahara', '中原氏（文士）', 'person_nakahara_chikayoshi', 'region_sagami_kamakura', 35, 'genji', '京の下級官人出身の文士御家人。', '中原'),
 house('house_nikaido', '二階堂氏（文士）', 'person_nikaido_yukimasa', 'region_sagami_kamakura', 30, 'genji', '政所の実務を担う文士御家人。', '二階堂'),
 house('house_kono', '河野氏', 'person_kono_michinobu', 'prov_iyo', 45, 'neutral', '伊予の在地勢力。瀬戸内の水軍。', '河野', [ch(1185, 2, 'genji', '伊予の河野通信が源氏方に加わりました（史実準拠）。')]),
 house('house_shimazu', '島津氏', 'person_shimazu_tadahisa', 'prov_satsuma', 30, 'genji', '島津荘の地頭職から勢力を形成。', '島津'),
 house('house_otomo', '大友氏', 'person_otomo_yoshinao', 'prov_sagami', 30, 'genji', '相模国大友郷。のち豊後へ。', '大友'),
 house('house_yuki', '結城氏', 'person_yuki_tomomitsu', 'prov_shimousa', 35, 'genji', '小山氏から分かれた下総国結城の家。', '結城'),
 house('house_goto', '後藤氏', 'person_goto_motokiyo', 'region_kyoto', 30, 'genji', '在京の御家人。', '後藤'),
 house('house_hideyasu', '藤原秀康の一党', 'person_fujiwara_hideyasu', 'region_kyoto', 30, 'court', '後鳥羽院の近臣・西面の武士。', '藤原'),
 house('house_ouchi', '大内氏（美濃）', 'person_ouchi_korenobu', 'prov_mino', 35, 'genji', '美濃の在京武士。', '大内', cert='C'),
 house('house_miyazaki', '宮崎党', 'person_miyazaki_sadanori', 'prov_etchu', 25, 'neutral', '越中国新川郡の武士団。単一の家ではない地域の連合。', '宮崎'),
]

# 既存の家：後継者の順を補う（後継者未登録で当主不在になるのを防ぐ）
BASELINE = {
 'house_chiba': ['person_chiba_tsunetane', 'person_chiba_tanemasa', 'person_chiba_narutane'],
 'house_adachi': ['person_adachi_morinaga', 'person_adachi_kagemori'],
 'house_kajiwara': ['person_kajiwara_kagetoki', 'person_kajiwara_kagesue'],
 'house_wada': ['person_wada_yoshimori', 'person_wada_tsunemori'],
 'house_oe': ['person_oe_hiromoto', 'person_oe_chikahiro'],
}

ERAS = [
 {'id': 'era_1180', 'from': {'year': 1180, 'month': 8}, 'name': '頼朝の挙兵', 'text': '頼朝が伊豆で兵を挙げ、坂東の武士が去就を迫られる時代。甲斐源氏・木曾義仲・佐竹氏など、頼朝方とは別の源氏勢力も並び立つ。'},
 {'id': 'era_1183', 'from': {'year': 1183, 'month': 7}, 'name': '義仲の入京', 'text': '北陸道から木曾義仲が京に迫り、東国の頼朝・北陸の義仲・西国の平氏が並び立つ時代。'},
 {'id': 'era_1185', 'from': {'year': 1185, 'month': 4}, 'name': '平氏滅亡の後', 'text': '鎌倉方の影響が西国・九州・瀬戸内に広がり、戦後の所領安堵をめぐって武士が動く時代。'},
 {'id': 'era_1189', 'from': {'year': 1189, 'month': 10}, 'name': '奥州合戦の後', 'text': '鎌倉方が全国の武士に対する軍事・所領裁定の力を広げ、東国御家人が奥州へ進む時代。'},
 {'id': 'era_1199', 'from': {'year': 1199, 'month': 2}, 'name': '頼朝亡き後', 'text': '頼家が鎌倉殿を継ぎ、北条・比企・梶原・三浦・和田らが主導権を競う時代。'},
 {'id': 'era_1203', 'from': {'year': 1203, 'month': 10}, 'name': '実朝の時代', 'text': '幼い鎌倉殿のもとで北条氏が実権を握り、有力御家人との抗争が続く時代。'},
 {'id': 'era_1213', 'from': {'year': 1213, 'month': 6}, 'name': '和田合戦の後', 'text': '侍所・政所の実権が北条氏に集まり、三浦氏などが北条氏と協調して伸びる時代。'},
 {'id': 'era_1219', 'from': {'year': 1219, 'month': 2}, 'name': '源氏将軍の断絶', 'text': '鎌倉と後鳥羽院の緊張が高まり、在京の武士や院近臣が院のもとに集まる時代。'},
 {'id': 'era_1221', 'from': {'year': 1221, 'month': 5}, 'name': '承久の乱', 'text': '朝廷と鎌倉が干戈を交え、御家人ひとりひとりが院方か幕府方かを選ぶ時代。'},
]

pp = os.path.join(D, 'persons.json'); persons = json.load(open(pp))
ids = {p['id'] for p in PERSONS}
persons = [p for p in persons if p['id'] not in ids] + PERSONS
json.dump(persons, open(pp, 'w'), ensure_ascii=False, indent=2); open(pp, 'a').write('\n')
hp = os.path.join(D, 'houses.json'); houses = json.load(open(hp))
hids = {h['id'] for h in HOUSES}
houses = [h for h in houses if h['id'] not in hids] + HOUSES
for h in houses:
    if h['id'] in BASELINE: h['successionBaseline'] = BASELINE[h['id']]
json.dump(houses, open(hp, 'w'), ensure_ascii=False, indent=2); open(hp, 'a').write('\n')
json.dump({'note': '史実の時代区分（利用者提供資料の年代区分による）。時代が変わると、その時代に名の見える人々を登場させる。', 'source': SRC, 'eras': ERAS},
          open(os.path.join(D, 'eras.json'), 'w'), ensure_ascii=False, indent=2)
sp = os.path.join(D, 'sources.json'); srcs = json.load(open(sp))
if not any(s['id'] == SRC for s in srcs):
    srcs.append({'id': SRC, 'title': '利用者提供資料「鎌倉時代ゲーム資料｜勢力・御家人 年代別／当主別（1180–1221）」', 'url': ''})
json.dump(srcs, open(sp, 'w'), ensure_ascii=False, indent=2); open(sp, 'a').write('\n')
regions = {r['id'] for r in json.load(open(os.path.join(D, 'regions.json')))} | {n['id'] for n in json.load(open(os.path.join(D, 'map.json')))['nodes']}
for p in PERSONS: assert p['residence'] in regions, p['residence']
for h in HOUSES: assert h['baseRegionId'] in regions, h['baseRegionId']
print(len(PERSONS), 'persons,', len(HOUSES), 'houses,', len(ERAS), 'eras')
