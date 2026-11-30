# events.json を生成する（仕様書 13-2 の必須項目：eventId、発生可能期間、前提条件、関係人物、関係勢力、発生確率、
# プレイヤー選択肢、結果、後続イベント、史実参照、代替結果、履歴表示文）。
# 人物の生死・家の存亡・陣営で代替結果に分岐する。確度は A〜D。
import json, os
def d(y, m): return {'year': y, 'month': m}
YORITOMO='person_minamoto_yoritomo'; MUNETOKI='person_hojo_munetoki'; TOKIMASA='person_hojo_tokimasa'; MASAKO='person_hojo_masako'
YAMAKI='person_yamaki_kanetaka'; OBA='person_oba_kagechika'; YOSHIAKI='person_miura_yoshiaki'; HATA='person_hatakeyama_shigetada'
CHIBA='person_chiba_tsunetane'; KAZUSA='person_kazusa_hirotsune'; ITO='person_ito_sukechika'; YOSHITSUNE='person_minamoto_yoshitsune'
ANTOKU='person_antoku'; MUNEMORI='person_taira_munemori'; GOSHIRAKAWA='person_goshirakawa'; KANEZANE='person_kujo_kanezane'
MICHICHIKA='person_minamoto_michichika'; YORIIE='person_minamoto_yoriie'; SANETOMO='person_minamoto_sanetomo'; KUGYO='person_kugyo'
KAJIWARA='person_kajiwara_kagetoki'; HIKI='person_hiki_yoshikazu'; MAKI='person_maki_no_kata'; WADA='person_wada_yoshimori'
YOSHIMURA='person_miura_yoshimura'; GOTOBA='person_gotoba'; JUNTOKU='person_juntoku'; TSUCHI='person_tsuchimikado'; CHUKYO='person_chukyo'
YASUTOKI='person_hojo_yasutoki'; YORITSUNE='person_kujo_yoritsune'; KINTSUNE='person_saionji_kintsune'; WADA_H='house_wada'
AZ='src_azumakagami'
YASUHIRA='person_fujiwara_yasuhira'; KAGESUE='person_kajiwara_kagesue'; TSUNEMORI='person_wada_tsunemori'; TANEYOSHI='person_miura_taneyoshi'
HIROTSUNA='person_sasaki_hirotsuna'; GOTO='person_goto_motokiyo'; HIDEYASU='person_fujiwara_hideyasu'; MITSUSUE='person_iga_mitsusue'; CHIKAHIRO='person_oe_chikahiro'; KONO='person_kono_michinobu'; OUCHI='person_ouchi_korenobu'
def C(id, label, desc='', requires=None, effects=None, historical=False):
    x={'id':id,'label':label,'desc':desc}
    if requires: x['requires']=requires
    if effects: x['effects']=effects
    if historical: x['historical']=True
    return x
def O(id, weight, text, effects=None, mods=None, historical=False, when=None, label=None):
    x={'id':id,'weight':weight,'text':text,'effects':effects or []}
    if mods: x['mods']=[{'when':w,'add':a} for w,a in mods]
    if historical: x['historical']=True
    if when: x['when']=when
    if label: x['label']=label
    return x
def A(id, when, text='', effects=None): return {'id':id,'when':when,'text':text,'effects':effects or []}
def IF(cond, then, els=None):
    x={'if':cond,'then':then}
    if els: x['else']=els
    return x
ch=lambda c: [{'choice':c}]

E=[]
E.append({
 'id':'yamaki_raid','name':'山木館襲撃（頼朝の挙兵）','from':d(1180,8),'announce':1,
 'persons':[YORITOMO,YAMAKI,TOKIMASA],'houses':['house_minamoto_kawachi','house_yamaki','house_hojo_main'],
 'requires':[{'free':YORITOMO},{'alive':'hojoHead'}],
 'announceText':'以仁王の令旨を受けた頼朝が、平家打倒の兵を挙げる決意を固めつつあります。手始めは伊豆の目代・山木兼隆の館への夜襲とされます。義時はどう関わりますか。',
 'choices':[C('vanguard','先陣として山木館に討ち入る','功を立てやすいが、討死の危険がある。'),
            C('follow','父・時政に従って戦う','史実に近い。危険は小さく、功も立つ。',historical=True),
            C('guard','北条館の守りにつく','危険はほとんどないが、功は立たない。')],
 'defaultChoice':'follow',
 'alternatives':[A('no_yoritomo',[{'not':{'free':YORITOMO}}],'頼朝が兵を挙げることはありませんでした。',[{'flag':'no_kyohei'}]),
                 A('yamaki_gone',[{'dead':YAMAKI}],'山木兼隆はすでに亡く、頼朝は目代のいない伊豆で兵を挙げました。',[{'flag':'kyohei'}])],
 'outcomes':[
   O('success',85,'8月17日、頼朝方は山木館を夜襲し、目代・山木兼隆を討ち取りました。頼朝の挙兵です。',
     [{'kill':YAMAKI,'kind':'battle','cause':'頼朝方の夜襲で討たれる'},{'flag':'kyohei'},
      IF(ch('vanguard'),[{'merit':3},{'relation':[YORITOMO,'player',{'trust':8}]},{'risk':0.04,'kind':'battle','cause':'山木館の夜襲で討死'}]),
      IF(ch('follow'),[{'merit':1}])],
     mods=[(ch('vanguard'),5),(ch('guard'),-10)],historical=True),
   O('escaped',15,'夜襲は手間取り、山木兼隆は館を逃れました。それでも頼朝は挙兵に踏み切りました。',
     [{'flag':'kyohei'},IF(ch('vanguard'),[{'merit':1}])])],
 'history':{'certainty':'A','text':'治承4年8月17日、頼朝方が山木兼隆を討つ。','sources':[AZ]}})

E.append({
 'id':'ishibashiyama','name':'石橋山の戦い','from':d(1180,8),'announce':1,
 'persons':[YORITOMO,MUNETOKI,TOKIMASA,OBA],'houses':['house_minamoto_kawachi','house_hojo_main','house_oba'],
 'announceWhen':[{'free':YORITOMO}],
 'requires':[{'free':YORITOMO},{'flag':'kyohei'}],
 'announceText':'挙兵の後、頼朝勢は相模へ向かう構えです。大庭景親が平家方の大軍を集めており、劣勢の戦いが予想されます。敗れた場合、義時はどう動きますか。',
 'choices':[C('retreat','父・時政とともに甲斐へ逃れる','史実の道。兄・宗時は別の道をとり、討たれるおそれが高い。',historical=True),
            C('munetoki','兄・宗時とともに退路を守る','宗時を救える見込みが高まるが、義時自身も討たれるおそれがある。'),
            C('yoritomo','頼朝のそばに残り、守り抜く','頼朝の信頼を得やすい。宗時の運命は史実に近い。')],
 'defaultChoice':'retreat',
 'alternatives':[A('no_kyohei',[{'flag':'no_kyohei'}]),
                 A('no_oba',[{'any':[{'dead':OBA},{'notStance':['house_oba','heike']}]}],'大庭景親は兵を出さず、頼朝勢は石橋山で戦うことなく相模へ進みました。',[{'flag':'no_ishibashi'}])],
 'outcomes':[
   O('defeat',90,'8月23日、石橋山で頼朝勢は大庭景親らの大軍に敗れ、箱根の山中へ逃れました。頼朝は真鶴から海を渡り安房へ向かいました。',
     [{'flag':'ishibashi_defeat'},
      IF(ch('munetoki'),[{'kill':MUNETOKI,'chance':0.35,'kind':'battle'},{'risk':0.10,'kind':'battle','cause':'石橋山の戦いの後、討死'},{'merit':2},{'relation':[MUNETOKI,'player',{'affection':15,'trust':10}]}],
         [{'kill':MUNETOKI,'chance':0.8,'kind':'battle'}]),
      IF(ch('yoritomo'),[{'risk':0.06,'kind':'battle','cause':'石橋山の戦いの後、討死'},{'merit':2},{'relation':[YORITOMO,'player',{'trust':15,'affection':8}]},{'move':['player','region_awa_ryoshima']},
                         {'kill':YORITOMO,'chance':0.005,'kind':'battle','cause':'石橋山の戦いで討死'}],
         [{'kill':YORITOMO,'chance':0.02,'kind':'battle','cause':'石橋山の戦いで討死'}]),
      {'move':[YORITOMO,'region_awa_ryoshima']}],historical=True),
   O('hold',10,'頼朝勢は石橋山で大庭勢の攻めを持ちこたえ、夜陰に紛れて整然と退きました。',
     [{'flag':'ishibashi_hold'},{'prestige':['house_minamoto_kawachi',5]},IF(ch('yoritomo'),[{'relation':[YORITOMO,'player',{'trust':10}]}]),{'move':[YORITOMO,'region_awa_ryoshima']}],
     mods=[(ch('yoritomo'),5)])],
 'history':{'certainty':'A','text':'治承4年8月23日、頼朝は石橋山で敗れる。北条宗時は退く途中で討たれる。','sources':[AZ]}})

E.append({
 'id':'kinugasa','name':'衣笠城合戦','from':d(1180,8),
 'persons':[YOSHIAKI,HATA],'houses':['house_miura_main','house_hatakeyama'],
 'requires':[{'alive':YOSHIAKI}],
 'alternatives':[A('no_hatakeyama',[{'any':[{'dead':HATA},{'notStance':['house_hatakeyama','heike']}]}],'畠山勢は三浦を攻めず、衣笠城は戦火を免れました。')],
 'outcomes':[
   O('fall',85,'8月26日、畠山重忠らが三浦氏の衣笠城を攻め、三浦義明は城に残って討死しました。三浦一族は海路で安房へ逃れ、頼朝に合流しました。',
     [{'kill':YOSHIAKI,'kind':'battle'},{'flag':'kinugasa_fallen'}],historical=True),
   O('hold',15,'三浦勢は衣笠城を守り抜き、畠山勢は兵を退きました。',[{'prestige':['house_miura_main',5]}])],
 'history':{'certainty':'A','text':'治承4年8月26日、衣笠城落城。三浦義明討死。','sources':[AZ,'src_kanagawa_miura_chronology']}})

E.append({
 'id':'boso_muster','name':'房総武士団の参陣','from':d(1180,9),'announce':1,
 'persons':[YORITOMO,CHIBA,KAZUSA],'houses':['house_chiba','house_kazusa'],
 'announceWhen':[{'free':YORITOMO}],
 'requires':[{'free':YORITOMO},{'flag':'kyohei'}],
 'announceText':'安房に逃れた頼朝は、房総の武士団に参陣を呼びかけようとしています。義時は使者に立ちますか。',
 'choices':[C('chiba','千葉常胤のもとへ使者に立つ','交渉の才が問われる。千葉氏の信頼を得られる。'),
            C('kazusa','上総広常を説きに行く','大軍を持つ広常は気位が高い。説得できれば頼朝の覚えがよい。'),
            C('none','頼朝のそばに控える','史実では安達盛長らが使者に立った。',historical=True)],
 'defaultChoice':'none',
 'alternatives':[A('no_kyohei',[{'flag':'no_kyohei'}])],
 'outcomes':[
   O('muster',88,'千葉常胤・上総広常ら房総の武士団が頼朝のもとに参じ、頼朝勢は大軍に膨れ上がったと伝えられます。上総広常は遅れて参じ、頼朝にその遅参を咎められたといいます。',
     [IF(ch('chiba'),[{'relation':[CHIBA,'player',{'trust':10,'affection':8}]},{'merit':1}]),
      IF(ch('kazusa'),[{'relation':[KAZUSA,'player',{'trust':10,'affection':6}]},{'merit':2},{'flag':'kazusa_persuaded'}],[{'relation':[YORITOMO,KAZUSA,{'trust':-8}]}])],
     mods=[(ch('chiba'),4),(ch('kazusa'),6)],historical=True),
   O('kazusa_refuses',12,'上総広常は去就を決めかね、参陣を見送りました。',[{'stance':['house_kazusa','neutral'],'lock':True},IF(ch('chiba'),[{'relation':[CHIBA,'player',{'trust':10}]}])],
     mods=[(ch('kazusa'),-9)])],
 'history':{'certainty':'A','text':'治承4年9月、千葉常胤が参陣。上総広常は遅れて参陣し、頼朝に咎められたと伝えられる。','sources':[AZ]}})

E.append({
 'id':'oba_fate','name':'大庭景親の最期','from':d(1180,10),'announce':1,
 'persons':[OBA,YORITOMO],'houses':['house_oba'],
 'announceWhen':[{'alive':OBA},{'free':YORITOMO},{'flag':'kyohei'}],
 'requires':[{'alive':OBA},{'free':YORITOMO},{'flag':'kyohei'}],
 'announceText':'富士川で平家の大軍が退いた後、大庭景親は降伏を申し出るとみられます。頼朝は景親を許さない構えです。',
 'choices':[C('plead','景親の助命を願い出る','頼朝の不興を買うおそれがあるが、大庭一族の恩を得る。'),
            C('silent','何も言わない','',historical=True)],
 'defaultChoice':'silent',
 'outcomes':[
   O('executed',85,'大庭景親は降伏したものの許されず、10月26日、固瀬川のほとりで斬られました。',
     [{'kill':OBA,'kind':'execution'},IF(ch('plead'),[{'relation':[YORITOMO,'player',{'trust':-5}]}])],mods=[(ch('plead'),-40)],historical=True),
   O('spared',15,'大庭景親は助命され、身柄を預けられました。',
     [{'confine':OBA,'months':24},{'stance':['house_oba','genji']},IF(ch('plead'),[{'memory':[OBA,'player','favor','助命を願ってくれた',{'obligation':30,'affection':15}]}])])],
 'history':{'certainty':'A','text':'治承4年10月26日、大庭景親斬首。','sources':[AZ]}})

E.append({
 'id':'ito_capture','name':'伊東祐親の捕縛','from':d(1180,10),
 'persons':[ITO],'houses':['house_ito'],
 'requires':[{'free':ITO},{'stance':['house_ito','heike']},{'free':YORITOMO},{'flag':'kyohei'}],
 'outcomes':[
   O('captured',80,'伊東祐親は海路で平家のもとへ逃れようとして捕らえられ、三浦義澄に預けられました。',[{'confine':ITO,'months':18},{'stance':['house_ito','genji']}],historical=True),
   O('escaped',20,'伊東祐親は追手を逃れ、伊東に籠もりました。',[])],
 'history':{'certainty':'A','text':'治承4年10月、伊東祐親捕らえられる。','sources':[AZ]}})

E.append({
 'id':'ito_end','name':'伊東祐親の最期','from':d(1182,2),'announce':1,
 'persons':[ITO,YORITOMO,MASAKO],'houses':['house_ito'],
 'requires':[{'restrained':ITO}],
 'announceText':'政子の懐妊を機に、頼朝は捕らわれの伊東祐親を赦すつもりのようです。',
 'choices':[C('plead','祐親の赦免を後押しし、身の振り方を説く','祐親が生き延びる見込みが高まる。'),
            C('silent','見守る','',historical=True)],
 'defaultChoice':'silent',
 'alternatives':[A('ito_free',[{'free':ITO}],'伊東祐親はなお頼朝に従わず、伊豆の伊東に籠もっています。')],
 'outcomes':[
   O('suicide',75,'頼朝は伊東祐親を赦しましたが、祐親はそれを恥じて自ら命を絶ちました。',[{'kill':ITO,'kind':'suicide','cause':'赦免を恥じて自害'}],mods=[(ch('plead'),-35)],historical=True),
   O('lives',25,'伊東祐親は赦免を受け入れ、頼朝に従いました。',[{'release':ITO},IF(ch('plead'),[{'memory':[ITO,'player','favor','身の振り方を説いてくれた',{'obligation':20,'affection':10}]}])])],
 'history':{'certainty':'A','text':'寿永元年2月、伊東祐親自害。','sources':[AZ]}})

E.append({
 'id':'hirotsune_purge','name':'上総広常の誅殺','from':d(1183,12),'announce':1,
 'persons':[KAZUSA,YORITOMO,KAJIWARA],'houses':['house_kazusa'],
 'requires':[{'free':KAZUSA},{'kamakura':YORITOMO},{'stance':['house_kazusa','genji']}],
 'announceText':'頼朝が上総広常の謀反を疑い、ひそかに討つことを考えているとの噂があります。',
 'choices':[C('obey','頼朝の決断に従う','',historical=True),
            C('defend','広常を弁護する','頼朝の信頼を損なうが、広常を救えるかもしれない。'),
            C('warn','広常にひそかに知らせる','広常は逃れられるかもしれない。露見すれば頼朝の怒りを買う。')],
 'defaultChoice':'obey',
 'outcomes':[
   O('killed',80,'12月、上総広常は鎌倉で梶原景時に斬られました。頼朝が広常の謀反を疑ったためと伝えられます。のちに広常に謀反の心がなかったことが分かったといいます。',
     [{'kill':KAZUSA,'kind':'execution'},IF(ch('defend'),[{'relation':[YORITOMO,'player',{'trust':-8}]}])],
     mods=[(ch('defend'),-35),(ch('warn'),-60),([{'flag':'kazusa_persuaded'}],-10)],historical=True),
   O('spared',20,'頼朝は広常を討つことを思いとどまりました。',
     [IF(ch('defend'),[{'memory':[KAZUSA,'player','favor','頼朝に弁護してくれた',{'obligation':25,'affection':10}]},{'relation':[YORITOMO,'player',{'trust':-5}]}])],
     when=[{'not':{'choice':'warn'}}]),
   O('fled',0,'上総広常は討手が来る前に鎌倉を逃れ、上総へ帰りました。',
     [{'stance':['house_kazusa','neutral'],'lock':True},{'move':[KAZUSA,'region_kazusa']},{'flag':'hirotsune_fled'},
      {'relation':[YORITOMO,'player',{'grudge':30,'trust':-25}],'chance':0.3}],
     mods=[(ch('warn'),45)])],
 'history':{'certainty':'A','text':'寿永2年12月、上総広常誅殺。','sources':[AZ]}})

E.append({
 'id':'dannoura','name':'壇ノ浦の戦い（平家滅亡）','from':d(1185,3),'to':d(1186,12),'announce':2,
 'persons':[ANTOKU,MUNEMORI,YOSHITSUNE],'houses':['house_taira_main'],
 'announceWhen':[{'stance':['house_taira_main','heike']}],
 'requires':[{'stance':['house_taira_main','heike']},{'any':[{'alive':MUNEMORI},{'alive':ANTOKU}]},{'alive':'kamakura'}],
 'probabilityMods':[{'when':[{'dead':YOSHITSUNE}],'add':-0.65}],
 'announceText':'源範頼・義経の軍が西国で平家を追い詰めつつあります。義時はどうしますか。',
 'choices':[C('join','範頼の軍に加わり西国で戦う','史実では義時は範頼の軍に従った。長い遠征だが功を立てられる。',historical=True),
            C('stay','鎌倉に留まる','')],
 'defaultChoice':'stay',
 'outcomes':[
   O('destroyed',90,'3月24日、長門国壇ノ浦で平家は源氏の軍に敗れて滅びました。安徳天皇は入水し、宝剣は海に沈みました。平宗盛は捕らえられました。',
     [{'kill':ANTOKU,'kind':'battle'},{'confine':MUNEMORI},{'fallHouse':'house_taira_main'},{'flag':'heike_fallen'},{'court':{'military':10,'autonomy':-5,'appointments':5}},
      IF(ch('join'),[{'merit':3},{'risk':0.02,'kind':'battle','cause':'西国の陣中で討死'}])],historical=True),
   O('rescued',10,'壇ノ浦で平家は滅びましたが、安徳天皇は救い上げられ、京へ送られました。平宗盛は捕らえられました。',
     [{'confine':ANTOKU},{'move':[ANTOKU,'region_kyoto']},{'confine':MUNEMORI},{'fallHouse':'house_taira_main'},{'flag':'heike_fallen'},{'court':{'military':10,'autonomy':-5,'appointments':5}},
      IF(ch('join'),[{'merit':3},{'risk':0.02,'kind':'battle','cause':'西国の陣中で討死'}])])],
 'onLapse':{'text':'平家との戦いは決着がつかないまま長引いています。','effects':[]},
 'history':{'certainty':'A','text':'元暦2年3月24日、壇ノ浦の戦い。安徳天皇入水。','sources':[AZ]}})

E.append({
 'id':'munemori_end','name':'平宗盛の最期','from':d(1185,6),'to':d(1186,12),
 'persons':[MUNEMORI],'houses':['house_taira_main'],
 'requires':[{'restrained':MUNEMORI},{'resolved':'dannoura'}],
 'outcomes':[O('executed',95,'6月21日、平宗盛は鎌倉から京へ送られる途中、近江国篠原で斬られました。',[{'kill':MUNEMORI,'kind':'execution'}],historical=True),
             O('spared',5,'平宗盛は助命され、出家しました。',[])],
 'history':{'certainty':'A','text':'元暦2年6月21日、平宗盛斬首。','sources':[AZ]}})

E.append({
 'id':'yoshitsune_rift','name':'頼朝と義経の対立・文治の勅許','from':d(1185,10),'announce':1,
 'persons':[YORITOMO,YOSHITSUNE,GOSHIRAKAWA,TOKIMASA],'houses':['house_minamoto_kawachi'],
 'requires':[{'free':YOSHITSUNE},{'kamakura':YORITOMO}],
 'announceText':'平家を滅ぼした義経と頼朝の仲が険悪になっています。後白河法皇が義経に近づいているとの噂もあります。',
 'choices':[C('mediate','兄弟の和解を説く','頼朝の怒りを和らげられるかもしれないが、頼朝の信頼を損なうおそれがある。'),
            C('support','頼朝の方針を支える','',historical=True)],
 'defaultChoice':'support',
 'outcomes':[
   O('rift',85,'頼朝と義経の対立は決定的となりました。後白河法皇は義経に頼朝追討の院宣を与えましたが、義経は兵を集められず都を落ちました。北条時政は大軍を率いて上洛し、朝廷に守護・地頭の設置を認めさせました（文治の勅許）。',
     [{'move':[YOSHITSUNE,'prov_mutsu']},{'flag':'yoshitsune_outlaw'},{'flag':'shugo_jito_chokkyo'},{'court':{'antiBakufu':6,'appointments':15,'autonomy':-10,'cloistered':-5}},IF(ch('support'),[{'merit':1}])],
     mods=[(ch('mediate'),-30)],historical=True),
   O('reconciled',15,'頼朝と義経は和解し、義経は鎌倉に留まりました。院の思惑は外れ、朝廷は鎌倉との関係を改めて重んじています。',
     [{'flag':'yoshitsune_reconciled'},{'relation':[YORITOMO,YOSHITSUNE,{'trust':20,'grudge':-20}]},{'court':{'appointments':5,'cloistered':5}},
      IF(ch('mediate'),[{'relation':[YOSHITSUNE,'player',{'affection':20,'trust':10}]},{'relation':[YORITOMO,'player',{'trust':-5}]}])])],
 'history':{'certainty':'A','text':'文治元年10月、義経に頼朝追討の院宣。11月、守護・地頭の設置が勅許される。','sources':[AZ]}})

E.append({
 'id':'yoshitsune_end','name':'衣川の戦い（義経の最期）','from':d(1189,4),
 'persons':[YOSHITSUNE],'houses':['house_minamoto_kawachi'],
 'requires':[{'free':YOSHITSUNE},{'flag':'yoshitsune_outlaw'}],
 'alternatives':[A('reconciled',[{'flag':'yoshitsune_reconciled'}])],
 'outcomes':[O('death',90,'閏4月30日、奥州藤原氏の藤原泰衡に攻められた源義経は、陸奥国衣川の館で自害しました。',[{'kill':YOSHITSUNE,'kind':'suicide'}],historical=True),
             O('flee',10,'義経は衣川を逃れ、行方知れずとなりました。',[{'exile':YOSHITSUNE,'place':'行方知れず'}])],
 'history':{'certainty':'A','text':'文治5年閏4月30日、源義経自害。','sources':[AZ]}})

E.append({
 'id':'oshu_campaign','name':'奥州合戦','from':d(1189,7),'to':d(1189,12),'announce':1,
 'persons':['kamakura'],'houses':['house_minamoto_kawachi'],
 'requires':[{'adult':'kamakura'},{'free':'kamakura'}],
 'announceText':'{kamakura}は奥州藤原氏を討つ構えです。',
 'choices':[C('join','奥州へ従軍する','史実では義時も従軍した。',historical=True),C('stay','鎌倉に留まる','')],
 'defaultChoice':'stay',
 'outcomes':[O('conquered',95,'{kamakura}は大軍を率いて奥州へ攻め入り、9月に奥州藤原氏を滅ぼしました。',
               [{'flag':'oshu_conquered'},{'kill':YASUHIRA,'kind':'assassination'},{'fallHouse':'house_oshu'},{'court':{'military':5}},IF(ch('join'),[{'merit':2},{'risk':0.02,'kind':'battle','cause':'奥州合戦で討死'}])],historical=True),
             O('stalled',5,'奥州攻めは長引き、鎌倉勢は兵を退きました。',[{'court':{'antiBakufu':3}}])],
 'history':{'certainty':'A','text':'文治5年7月〜9月、奥州合戦。','sources':[AZ]}})

E.append({
 'id':'yoritomo_jouraku','name':'頼朝の上洛','from':d(1190,11),'announce':2,
 'persons':[YORITOMO,GOSHIRAKAWA],'houses':['house_minamoto_kawachi','house_imperial'],
 'requires':[{'kamakura':YORITOMO},{'free':YORITOMO},{'free':GOSHIRAKAWA}],
 'announceText':'頼朝が大軍を率いて上洛し、後白河法皇と対面する予定です。',
 'choices':[C('accompany','上洛に供奉する（20貫）','京の院近臣・公卿と縁ができる。',requires=[{'wealth':20}],effects=[{'wealth':-20},{'court':{'courtiers':8}}],historical=True),
            C('stay','鎌倉に留まる','')],
 'defaultChoice':'stay',
 'outcomes':[O('audience',100,'11月、頼朝は大軍を率いて上洛し、後白河法皇と対面しました。権大納言・右近衛大将に任じられましたが、まもなく辞して鎌倉に戻りました。',
               [{'title':[YORITOMO,'gon_dainagon']},{'title':[YORITOMO,'ukon_taisho']},{'flag':'jouraku_1190'},{'court':{'cloistered':15,'emperor':5,'regent':8,'autonomy':-5}}],historical=True)],
 'history':{'certainty':'A','text':'建久元年11月、頼朝上洛。','sources':[AZ]}})

E.append({
 'id':'shogun_appointment','name':'征夷大将軍の宣下','from':d(1192,7),'to':d(1199,12),
 'persons':['kamakura'],'houses':['house_minamoto_kawachi'],
 'requires':[{'adult':'kamakura'},{'notTitle':['kamakura','seii_taishogun']},{'any':[{'not':{'alive':GOSHIRAKAWA}},{'court':['cloistered',75]}]}],
 'outcomes':[O('appointed',100,'{kamakura}は征夷大将軍に任じられました。',
               [{'title':['kamakura','seii_taishogun']},{'court':{'appointments':8,'autonomy':-5}},{'prestige':['house_minamoto_kawachi',10]},{'flag':'shogun_appointed'}],historical=True)],
 'history':{'certainty':'A','text':'建久3年7月、頼朝が征夷大将軍に任じられる（後白河法皇の死後）。','sources':[AZ]}})

E.append({
 'id':'kenkyu_seihen','name':'建久七年の政変','from':d(1196,11),'announce':1,
 'persons':[KANEZANE,MICHICHIKA],'houses':['house_kujo','house_koga'],
 'requires':[{'free':KANEZANE},{'free':MICHICHIKA}],
 'announceWhen':[{'free':KANEZANE},{'free':MICHICHIKA},{'influence':3}],
 'announceText':'院近臣の源通親が、関白九条兼実を退けようと画策しているとの噂が京から届きました。',
 'choices':[C('support','兼実を支えるよう鎌倉に働きかける（30貫）','',requires=[{'influence':3},{'wealth':30}],effects=[{'wealth':-30},{'court':{'regent':5}}]),
            C('none','京のことには関わらない','',historical=True)],
 'defaultChoice':'none',
 'outcomes':[
   O('fall',80,'11月、源通親らの画策により、関白九条兼実が罷免されました。朝廷における鎌倉の後ろ盾が弱まりました。',
     [{'flag':'kanezane_fallen'},{'dropTitle':[KANEZANE,'kanpaku']},{'court':{'regent':-20,'autonomy':8,'antiBakufu':5,'courtiers':-5}}],
     mods=[(ch('support'),-40),([{'court':['regent',60]}],-10)],historical=True),
   O('kept',20,'九条兼実は失脚を免れ、関白にとどまりました。',[{'flag':'kanezane_kept'},{'court':{'regent':5}}])],
 'history':{'certainty':'A','text':'建久7年11月、九条兼実罷免（建久七年の政変）。','sources':[]}})

E.append({
 'id':'jusannin','name':'十三人の合議制','from':d(1199,4),
 'persons':[YORIIE,TOKIMASA],'houses':['house_minamoto_kawachi'],
 'requires':[{'not':{'alive':YORITOMO}},{'kamakura':YORIIE}],
 'outcomes':[O('council',100,'4月、頼家が直接に訴訟を裁くことが止められ、北条時政ら有力な御家人13人の合議で政務を行うことになりました。',
               [{'flag':'council13'},IF([{'influence':2},{'free':'player'}],[{'flag':'player_council'},{'notice':'{player}も13人の一人に加わりました。'}],[{'notice':'{player}は合議の列に加えられませんでした。'}])],historical=True)],
 'history':{'certainty':'A','text':'正治元年4月、十三人の合議制。北条義時もその一人。','sources':[AZ]}})

E.append({
 'id':'kagetoki_fall','name':'梶原景時の弾劾','from':d(1199,10),'to':d(1200,3),'announce':1,
 'persons':[KAJIWARA,'kamakura'],'houses':['house_kajiwara'],
 'requires':[{'free':KAJIWARA},{'alive':'kamakura'},{'stance':['house_kajiwara','genji']}],
 'announceText':'梶原景時が結城朝光を讒言したとして、御家人たちが景時の弾劾に動き出しています。連署を求める声が義時にも届きました。',
 'choices':[C('sign','弾劾の連署に加わる','景時の恨みを買うが、御家人たちとの結束が強まる。'),
            C('abstain','加わらない','義時が連署に加わったかは史料上はっきりしない（C）。',historical=True),
            C('defend','景時を庇う','景時の恩を得るが、多くの御家人の反感を買う。')],
 'defaultChoice':'abstain',
 'outcomes':[
   O('ousted',70,'10月、御家人66人が連署して梶原景時を弾劾しました。景時は鎌倉を追われ、相模国一宮に退きました。',
     [{'exile':KAJIWARA,'place':'相模国一宮'},{'flag':'kagetoki_ousted'},
      IF(ch('sign'),[{'relation':[KAJIWARA,'player',{'grudge':30}]},{'relation':[YOSHIMURA,'player',{'trust':5}]},{'relation':[WADA,'player',{'trust':5}]}]),
      IF(ch('defend'),[{'relation':[WADA,'player',{'trust':-10}]},{'relation':[YOSHIMURA,'player',{'trust':-8}]}])],
     mods=[(ch('sign'),15),(ch('defend'),-40),([{'opponents':[KAJIWARA,8]}],10)],historical=True),
   O('survives',20,'鎌倉殿は景時を庇い、弾劾は退けられました。御家人たちの不満がくすぶっています。',
     [IF(ch('defend'),[{'memory':[KAJIWARA,'player','favor','弾劾から庇ってくれた',{'obligation':30,'trust':10}]}])])],
 'history':{'certainty':'A','text':'正治元年10月、御家人66人が梶原景時を弾劾。','sources':[AZ]}})

E.append({
 'id':'kagetoki_end','name':'梶原景時の変','from':d(1200,1),'to':d(1200,6),
 'persons':[KAJIWARA],'houses':['house_kajiwara'],
 'requires':[{'alive':KAJIWARA},{'outcome':['kagetoki_fall','ousted']}],
 'alternatives':[A('not_ousted',[{'outcome':['kagetoki_fall','survives']}])],
 'outcomes':[O('killed',85,'正月、京へ上ろうとした梶原景時は、駿河国清見関の近くで在地の武士に討たれ、一族は滅びました。',[{'kill':KAJIWARA,'kind':'battle'},{'kill':KAGESUE,'kind':'battle'},{'fallHouse':'house_kajiwara'}],historical=True),
             O('reached',15,'梶原景時は京にたどり着き、身を寄せる先を得ました。',[{'flag':'kagetoki_in_kyoto'}])],
 'history':{'certainty':'A','text':'正治2年正月、梶原景時討たれる。','sources':[AZ]}})

E.append({
 'id':'hiki_incident','name':'比企能員の変','from':d(1203,9),'announce':1,
 'persons':[HIKI,YORIIE,TOKIMASA,SANETOMO],'houses':['house_hiki','house_hojo_main','house_minamoto_kawachi'],
 'requires':[{'free':HIKI},{'alive':YORIIE},{'alive':'hojoHead'},{'notStance':['house_hiki','neutral']}],
 'announceText':'将軍頼家が重い病に伏し、その後継をめぐって比企能員と北条時政の対立が抜き差しならなくなっています。',
 'choices':[C('strike','時政に従い、比企能員を討つ','比企一族を滅ぼし北条家の地位を固めるが、恨みと恐れを残す。',historical=True),
            C('reconcile','比企との和解を図る','流血を避けられるかもしれない。時政の不興を買う。'),
            C('abstain','関わらない','')],
 'defaultChoice':'abstain',
 'outcomes':[
   O('hiki_destroyed',70,'9月2日、北条時政は比企能員を自邸に招いて謀殺し、比企一族は滅ぼされました。病から回復した頼家は伊豆国修禅寺に移され、弟の実朝が鎌倉殿となりました。',
     [{'kill':HIKI,'kind':'assassination'},{'fallHouse':'house_hiki'},{'confine':YORIIE,'place':'伊豆国修禅寺'},{'move':[YORIIE,'prov_izu']},
      {'setHead':['house_minamoto_kawachi',SANETOMO]},{'flag':'hiki_fallen'},{'court':{'antiBakufu':3}},
      IF(ch('strike'),[{'merit':2},{'relation':['hojoHead','player',{'trust':10}]},{'risk':0.03,'kind':'battle','cause':'比企館攻めで討死'}])],
     mods=[(ch('strike'),20),(ch('reconcile'),-40)],historical=True),
   O('averted',20,'北条と比企の衝突は避けられました。将軍頼家のもとで比企氏の力はなお強いままです。',
     [{'flag':'hiki_averted'},{'relation':[HIKI,'hojoHead',{'grudge':-10}]},
      IF(ch('reconcile'),[{'relation':['hojoHead','player',{'trust':-10}]},{'relation':[HIKI,'player',{'trust':15,'affection':10}]}])])],
 'history':{'certainty':'A','text':'建仁3年9月2日、比企能員謀殺。頼家は修禅寺に幽閉、実朝が鎌倉殿に。','sources':[AZ]}})

E.append({
 'id':'yoriie_end','name':'源頼家の最期','from':d(1204,7),'announce':1,
 'persons':[YORIIE],'houses':['house_minamoto_kawachi'],
 'requires':[{'restrained':YORIIE}],
 'announceText':'修禅寺に幽閉されている頼家の身に、危険が迫っているとの噂があります。',
 'choices':[C('plead','頼家の助命を願う','時政と牧の方の不興を買う。'),C('silent','何もしない','',historical=True)],
 'defaultChoice':'silent',
 'alternatives':[A('free',[{'free':YORIIE}])],
 'outcomes':[O('killed',80,'7月18日、伊豆国修禅寺に幽閉されていた源頼家が殺害されました。',[{'kill':YORIIE,'kind':'assassination'}],mods=[(ch('plead'),-35)],historical=True),
             O('spared',12,'頼家は修禅寺で出家した身として生き永らえました。',[IF(ch('plead'),[{'relation':[TOKIMASA,'player',{'trust':-8}]},{'relation':[MAKI,'player',{'grudge':10}]}])])],
 'history':{'certainty':'A','text':'元久元年7月18日、源頼家殺害。','sources':[AZ]}})

E.append({
 'id':'hatakeyama_revolt','name':'畠山重忠の乱','from':d(1205,6),'announce':1,
 'persons':[HATA,TOKIMASA,MAKI],'houses':['house_hatakeyama','house_hojo_main'],
 'requires':[{'free':HATA},{'free':TOKIMASA},{'alive':MAKI},{'head':['house_hojo_main',TOKIMASA]}],
 'announceText':'牧の方の讒言を受けた時政が、畠山重忠に謀反の疑いをかけ、討とうとしています。義時は大将を命じられそうです。',
 'choices':[C('obey','反対しつつも大将として出陣する','史実の道。重忠は討たれるが、時政への反感が広がる。',historical=True),
            C('refuse','出陣を拒む','父との溝が深まる。重忠が討たれずに済むかもしれない。'),
            C('warn','重忠にひそかに知らせる','重忠を救える見込みが高い。露見すれば時政の怒りを買う。')],
 'defaultChoice':'obey',
 'outcomes':[
   O('killed',75,'6月22日、謀反の疑いをかけられた畠山重忠は、武蔵国二俣川で北条方の大軍に討たれました。重忠に罪はなかったとして、時政への反感が御家人の間に広がりました。',
     [{'kill':HATA,'kind':'battle'},{'flag':'hatakeyama_fallen'},{'flag':'tokimasa_resented'},
      {'relation':[YOSHIMURA,TOKIMASA,{'trust':-10}]},{'relation':[WADA,TOKIMASA,{'trust':-10}]},{'relation':[MASAKO,TOKIMASA,{'trust':-15}]},
      IF(ch('obey'),[{'relation':['player',TOKIMASA,{'trust':-10}]}])],
     mods=[(ch('refuse'),-25),(ch('warn'),-45)],historical=True),
   O('spared',25,'重忠を討つ企ては頓挫し、重忠は無実を訴えて鎌倉に参じました。',
     [{'flag':'hatakeyama_spared'},IF(ch('refuse'),[{'relation':[TOKIMASA,'player',{'trust':-15}]}]),
      IF(ch('warn'),[{'memory':[HATA,'player','favor','討手のことを知らせてくれた',{'obligation':30,'trust':15}]},{'relation':[TOKIMASA,'player',{'grudge':25,'trust':-20}],'chance':0.4}])])],
 'history':{'certainty':'A','text':'元久2年6月22日、畠山重忠討死（二俣川の戦い）。','sources':[AZ]}})

E.append({
 'id':'maki_incident','name':'牧氏の変','from':d(1205,7),'announce':1,
 'persons':[TOKIMASA,MAKI,MASAKO,SANETOMO],'houses':['house_hojo_main'],
 'requires':[{'free':TOKIMASA},{'alive':MAKI},{'head':['house_hojo_main',TOKIMASA]},{'kamakura':SANETOMO}],
 'announceText':'時政と牧の方が、将軍実朝を廃して娘婿の平賀朝雅を立てようとしているとの知らせが政子のもとに届きました。',
 'choices':[C('masako','姉・政子と組み、父を退ける','北条家の家督と政務を手にする。父との決別となる。',historical=True),
            C('father','父に従い、牧の方の企てに加わる','実朝を廃する企てに加わる。失敗すれば身を滅ぼしかねない。'),
            C('neutral','静観する','')],
 'defaultChoice':'neutral',
 'outcomes':[
   O('ousted',70,'閏7月、時政と牧の方の企ては露見し、政子と義時は実朝を守りました。時政は出家して伊豆に退き、北条家の家督と政務は義時が継ぎました。',
     [{'confine':TOKIMASA,'place':'伊豆国北条'},{'move':[TOKIMASA,'region_izu_hojo']},{'confine':MAKI,'place':'伊豆国北条'},{'move':[MAKI,'region_izu_hojo']},
      {'setHead':['house_hojo_main','player']},{'flag':'maki_fallen'},
      IF(ch('father'),[{'confine':'player','months':12,'place':'謹慎'},{'relation':[MASAKO,'player',{'trust':-30}]},{'notice':'{player}が父の企てに加わっていたことは政子の知るところとなり、{player}は謹慎を命じられました。'}],
         [{'office':['office_shikken','player']},{'relation':[MASAKO,'player',{'trust':15}]}]),
      {'relation':[TOKIMASA,'player',{'grudge':20}]}],
     mods=[(ch('masako'),20),(ch('father'),-45),([{'flag':'tokimasa_resented'}],10)],historical=True),
   O('prevails',0,'時政の企ては実を結びかけています。実朝は政子のもとに匿われましたが、時政の権勢はなお強いままです。',
     [{'flag':'maki_prevails'},IF(ch('father'),[{'relation':[TOKIMASA,'player',{'trust':15}]},{'relation':[MASAKO,'player',{'trust':-20,'grudge':15}]}])],
     mods=[(ch('father'),45),(ch('neutral'),12)])],
 'history':{'certainty':'A','text':'元久2年閏7月、牧氏の変。時政は伊豆に隠退し、義時が執権となる。','sources':[AZ]}})

E.append({
 'id':'wada_battle','name':'和田合戦','from':d(1213,5),'announce':1,
 'persons':[WADA,YOSHIMURA],'houses':[WADA_H,'house_miura_main'],
 'requires':[{'free':WADA},{'stance':[WADA_H,'genji']},{'alive':'player'}],
 'announceText':'和田一族の者が謀反の企て（泉親衡の乱）に連座したことから、和田義盛と義時の対立が深まっています。',
 'choices':[C('provoke','和田一族を追い詰める','史実に近い。挙兵に追い込み、一気に滅ぼす。三浦義村の去就が勝敗を分ける。',historical=True),
            C('reconcile','和田義盛を宥める（30貫）','衝突を避けられるかもしれない。',requires=[{'wealth':30}],effects=[{'wealth':-30}]),
            C('miura','三浦義村を固く味方につける（20貫）','義村の寝返りを防ぐ。',requires=[{'wealth':20}],effects=[{'wealth':-20},{'relation':[YOSHIMURA,'player',{'trust':10,'obligation':10}]}])],
 'defaultChoice':'provoke',
 'outcomes':[
   O('wada_destroyed',65,'5月2日、和田義盛は一族とともに挙兵して御所を襲いましたが、三浦義村が北条方についたこともあり、翌日には討たれました。義時は侍所別当を兼ねることになりました。',
     [{'kill':WADA,'kind':'battle'},{'kill':TSUNEMORI,'kind':'suicide'},{'fallHouse':WADA_H},{'office':['office_samurai_betto','player']},{'prestige':['house_hojo_main',8]},{'flag':'wada_fallen'},
      {'risk':0.04,'kind':'battle','cause':'和田合戦で討死'}],
     mods=[(ch('reconcile'),-45),(ch('miura'),10),([{'relationBelow':[YOSHIMURA,'player','trust',35]}],-10)],historical=True),
   O('yoshimura_betrays',10,'三浦義村は和田方に加わり、鎌倉は激しい市街戦となりました。',
     [{'risk':0.15,'kind':'battle','cause':'和田合戦で討死'},{'kill':WADA,'chance':0.6,'kind':'battle'},{'kill':TSUNEMORI,'chance':0.6,'kind':'suicide'},{'flag':'wada_battle_bitter'},
      {'relation':[YOSHIMURA,'player',{'wariness':20}]},{'prestige':['house_hojo_main',-5]}],
     mods=[(ch('miura'),-10),([{'relationBelow':[YOSHIMURA,'player','trust',35]}],20),(ch('reconcile'),-5)]),
   O('averted',25,'和田義盛は宥められ、挙兵を思いとどまりました。',[{'flag':'wada_averted'},{'relation':[WADA,'player',{'trust':15,'grudge':-15}]}],
     mods=[(ch('reconcile'),40),(ch('provoke'),-20)])],
 'history':{'certainty':'A','text':'建保元年5月2日〜3日、和田合戦。和田義盛討死。義時が侍所別当を兼ねる。','sources':[AZ,'src_kotobank_yoshimori']}})

E.append({
 'id':'sanetomo_assassination','name':'実朝暗殺','from':d(1219,1),'announce':1,
 'persons':[SANETOMO,KUGYO,YOSHIMURA],'houses':['house_minamoto_kawachi'],
 'requires':[{'free':SANETOMO},{'free':KUGYO},{'kamakura':SANETOMO}],
 'announceText':'実朝の右大臣拝賀の儀が鶴岡八幡宮で行われます。義時は太刀持ちの役を務める予定です。境内には、父の仇を実朝と思い込む公暁が控えているとの風聞もあります。',
 'choices':[C('illness','体調の悪さを理由に、太刀持ちの役を源仲章に譲る','伝えられる史実では、義時はこれで難を逃れた。',historical=True),
            C('accompany','太刀持ちとして拝賀に供奉する','実朝を守れるかもしれないが、自らも命を落とすおそれが大きい。'),
            C('guard','警護を固め、公暁の身辺を探らせる（30貫）','企てを未然に防げるかもしれない。',requires=[{'wealth':30}],effects=[{'wealth':-30}])],
 'defaultChoice':'illness',
 'outcomes':[
   O('assassinated',75,'1月27日、右大臣拝賀の儀を終えた源実朝は、鶴岡八幡宮の石段で甥の公暁に討たれました。公暁もその日のうちに討たれ、頼朝の血を引く鎌倉殿は絶えました。',
     [{'kill':SANETOMO,'kind':'assassination'},{'kill':KUGYO,'kind':'execution'},{'flag':'sanetomo_dead'},{'flag':'shogun_vacant'},{'court':{'antiBakufu':12,'autonomy':8}},
      IF(ch('accompany'),[{'risk':0.35,'kind':'assassination','cause':'実朝とともに公暁に討たれる'}])],
     mods=[(ch('accompany'),-25),(ch('guard'),-45)],historical=True),
   O('foiled',25,'公暁の企ては事前に阻まれ、実朝は難を逃れました。公暁は捕らえられました。',
     [{'confine':KUGYO},{'flag':'kugyo_caught'},{'relation':[SANETOMO,'player',{'trust':20}]},
      IF(ch('guard'),[{'merit':3}]),IF(ch('accompany'),[{'risk':0.08,'kind':'assassination','cause':'公暁の刃を受けて落命'}])])],
 'history':{'certainty':'A','text':'建保7年1月27日、源実朝暗殺。','sources':[AZ]}})

E.append({
 'id':'mitora_arrival','name':'三寅の鎌倉下向','from':d(1219,7),'to':d(1221,12),
 'persons':[YORITSUNE,MASAKO],'houses':['house_kujo'],
 'requires':[{'flag':'shogun_vacant'},{'alive':YORITSUNE}],
 'outcomes':[O('arrival',100,'7月、九条道家の子・三寅（のちの頼経）が次の鎌倉殿として鎌倉に迎えられました。政子が後見し、義時が政務を執ります。後鳥羽院は皇子を鎌倉に下すことを拒んだと伝えられます。',
               [{'kamakuraLord':YORITSUNE},{'move':[YORITSUNE,'region_sagami_kamakura']},{'flag':'mitora'},{'unflag':'shogun_vacant'},{'court':{'regent':10,'cloistered':-8,'antiBakufu':4}}],historical=True)],
 'history':{'certainty':'A','text':'承久元年7月、三寅が鎌倉に下向。','sources':[AZ]}})

E.append({
 'id':'jokyu_war','name':'承久の乱（院の挙兵）','from':d(1221,5),'to':d(1223,12),
 'persons':[GOTOBA,'player',KINTSUNE],'houses':['house_imperial'],
 'requires':[{'free':GOTOBA},{'chiten':GOTOBA},{'court':['antiBakufu',55]},{'subordinationBelow':55}],
 'alternatives':[A('no_gotoba',[{'not':{'free':GOTOBA}}],'後鳥羽院が兵を挙げることはありませんでした。',[{'flag':'jokyu_avoided'}])],
 'outcomes':[O('decree',100,'5月15日、後鳥羽院は北条義時追討の院宣を諸国に下し、京の兵を集めました。承久の乱の始まりです。京都守護の伊賀光季は院方に攻められて討たれ、幕府に院の動きを知らせた西園寺公経は幽閉されました。',
               [{'flag':'jokyu_decree'},{'court':{'antiBakufu':10,'cloistered':-20}},{'confine':KINTSUNE,'months':2},{'kill':MITSUSUE,'kind':'battle'},{'stance':['house_hideyasu','court']},{'notice':'在京の御家人のうち、大江親広・三浦胤義・後藤基清・佐々木広綱らが院方についたと伝えられます。'}],historical=True)],
 'onLapse':{'text':'後鳥羽院は兵を挙げないまま時が過ぎました。朝廷と鎌倉の緊張は、戦にならずに収まりつつあります（承久の乱は起きませんでした）。','effects':[{'flag':'jokyu_avoided'},{'court':{'antiBakufu':-10}}]},
 'history':{'certainty':'A','text':'承久3年5月15日、北条義時追討の院宣。','sources':[AZ]}})

E.append({
 'id':'jokyu_battle','name':'承久の乱（幕府の決断）','afterEvent':{'id':'jokyu_war','outcome':'decree','offset':1,'span':0},'announce':1,
 'persons':[GOTOBA,MASAKO,YASUTOKI,YOSHIMURA,'player'],'houses':['house_imperial','house_hojo_main'],
 'requires':[{'flag':'jokyu_decree'},{'alive':'player'}],
 'announceText':'院宣が下り、御家人たちは動揺しています。幕府はどう応じますか。',
 'choices':[C('march','大軍を京へ攻め上らせる','政子の言葉で御家人を奮い立たせ、東海・東山・北陸の三道から京を攻める。',historical=True),
            C('defend','足柄・箱根で迎え撃つ','守りは堅いが、御家人の動揺を招くおそれがある。'),
            C('negotiate','院と和を求める','戦を避けられるかもしれないが、幕府の威信は大きく傷つく。')],
 'defaultChoice':'march',
 'outcomes':[
   O('bakufu_victory',70,'6月、幕府の大軍は宇治・瀬田で院方を破り、京に入りました。後鳥羽院は隠岐へ、順徳院は佐渡へ流され、仲恭天皇は退位させられました。幕府は後堀河天皇を立て、後高倉院に院政を行わせました。京には六波羅探題が置かれました。',
     [{'exile':GOTOBA,'place':'隠岐'},{'exile':JUNTOKU,'place':'佐渡'},{'exile':TSUCHI,'place':'土佐（のち阿波）'},
      {'flag':'jokyu_bakufu_win'},{'court':{'autonomy':-45,'antiBakufu':-50,'military':40,'appointments':30,'cloistered':30,'emperor':30}},
      {'establishOffice':'office_rokuhara'},{'office':['office_rokuhara',YASUTOKI]},{'abolishOffice':'office_kyoto_shugo'},{'prestige':['house_hojo_main',15]},{'bakufuTreasury':300},
      {'release':KINTSUNE},
      {'kill':TANEYOSHI,'kind':'suicide'},{'kill':HIROTSUNA,'kind':'execution'},{'kill':GOTO,'kind':'execution'},{'kill':HIDEYASU,'kind':'execution'},
      {'exile':KONO,'place':'奥州'},{'exile':OUCHI,'place':'配流'},{'confine':CHIKAHIRO,'place':'出家・籠居'},{'fallHouse':'house_hideyasu'},
      {'notice':'院方についた御家人は処刑・配流され、所領は没収されて幕府方の御家人に恩賞として分け与えられました（新補地頭）。'}],
     mods=[(ch('march'),15),(ch('defend'),-15),(ch('negotiate'),-40),([{'influence':5}],10),([{'dead':MASAKO}],-10),([{'flag':'masako_speech'}],12),([{'relationBelow':[YOSHIMURA,'player','trust',30]}],-15)],historical=True),
   O('court_victory',10,'院方の勢いは強く、御家人の多くが去就に迷いました。幕府軍は敗れ、鎌倉は危機に陥りました。',
     [{'risk':0.6,'kind':'execution','cause':'承久の乱で院方に追討される'},{'flag':'jokyu_court_win'},{'court':{'autonomy':30,'antiBakufu':10,'military':-30}},{'prestige':['house_hojo_main',-20]}],
     mods=[(ch('defend'),10),([{'relationBelow':[YOSHIMURA,'player','trust',30]}],15),([{'subordinationBelow':25}],10),([{'influenceBelow':4}],10)]),
   O('truce',0,'院と幕府は和を結びました。義時追討の院宣は撤回されましたが、朝廷は幕府への強い発言力を保ちました。',
     [{'flag':'jokyu_truce'},{'court':{'autonomy':15,'antiBakufu':-15}},{'prestige':['house_hojo_main',-10]},{'release':KINTSUNE}],
     mods=[(ch('negotiate'),55),(ch('defend'),15)])],
 'history':{'certainty':'A','text':'承久3年6月、幕府軍が京を制圧。7月、三上皇配流・仲恭天皇廃位。六波羅探題設置。','sources':[AZ]}})

# 書式の確認
ids=set()
for e in E:
    assert e['id'] not in ids, e['id']; ids.add(e['id'])
    for o in e.get('outcomes',[]):
        assert o['weight']>=0
out=os.path.join(os.path.dirname(__file__),'..','data','scenario_1180','events.json')
json.dump({'note':'史実イベントの定義（仕様書13-2）。tools/build_events.py で生成。','events':E},open(out,'w'),ensure_ascii=False,indent=1)
print(len(E),'events')
