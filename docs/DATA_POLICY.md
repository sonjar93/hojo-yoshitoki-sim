# 史実データの方針

仕様書 16-2・18章に基づくデータ作成ルールです。

## 確度ラベル

| ラベル | 定義 | ゲーム処理 |
|---|---|---|
| A | 複数の信頼できる史料・公的資料で確認 | 基本シナリオの確定値として採用 |
| B | 研究・資料で有力だが異説あり | 採用説と別説を保存 |
| C | 推定（生年・所領・関係など） | 推定値として明示し、設定変更可能 |
| D | 史実の裏付けが不足する補完値 | 史実として表示せず、ゲームバランス用に使用 |

## 出生データ（persons.json の `birth`）

| kind | 使う場面 | 必須項目 |
|---|---|---|
| `exact` | 年月日（または年月）が史料で確認できる | year, month, (day) |
| `year` | 生年のみ確認できる | year, scenarioMonth（推定の誕生月） |
| `multiple` | 生年に複数説がある | theories[], adoptedTheory, scenarioMonth |
| `unknown` | 生年不詳 | なし（年齢は「不詳」と表示） |
| `fictional` | 架空人物 | year, month |

- 初登場年・活動確認年を生年として扱わないこと
- `approx: true` は「○○年頃」の意味（年齢は「前後（推定）」と表示）

## 死亡データ（`historicalDeath`）

- `kind`: natural / battle / execution / assassination / suicide
- natural 以外は事件に依存する死亡。`eventId` を持つものは、そのイベント（events.json）が死を決める。事件が起きなければ生き延び、以後は自然寿命で判定する
- `historyDiverged: true` になった人物には史実の死亡を適用しない（自然寿命の確率モデルに切り替わる）
- 閏月は `leap: true` を付け、ゲーム内では同じ番号の月として処理する

## Phase 2 で追加した項目

| ファイル・項目 | 内容 |
|---|---|
| `marriages.json` | 史実の婚姻。`start: null` は開始前から。`playerChoice: true` は義時の婚姻で、自動成立させず候補のヒントにする |
| `allegiances.json` | 史実の主従。`kind: personal`（個人に仕える）/ `house`（家に仕える） |
| `houses.json` の `prestige` | 家格（D：ゲーム仮説） |
| `houses.json` の `stance` / `stanceChanges` | 陣営（genji / heike / court / neutral）と、その史実上の変化 |
| `persons.json` の `appearance` | 生年不詳で後年に記録に現れる人物の登場時期（生年と混同しない） |
| `persons.json` の `birthCondition` | その婚姻が成立していなければ生まれない子（例：朝時は義時と姫の前の子） |
| `persons.json` の `knownAliveUntil` | 没年不詳だが、この年までは活動が確認できる（それまで自然死させない） |
| `persons.json` の `historicalHint` | 縁談画面などに出す史実の参考情報 |

## Phase 5 で追加した項目

| ファイル・項目 | 内容 |
|---|---|
| `estates.json` | 所領（荘園・公領・郷・御厨）。`province`（国）と `regionId`（地域）に紐づく。`annualYield`（年貢高）は仮置き（D） |
| `estates.json` の `rights` | 権利の一覧。`kind`：honjo（本所・領家）/ jitou（地頭職）/ zaichou（在庁・国衙）/ chigyou（知行）/ effective（実効支配）。`holderType`：house / person / bakufu / external（本所などゲームで動かない主体） |
| `estates.json` の `availableFrom` | その年月から存在する所領（平家没官領は1184年3月） |
| `land_events.json` | 史実の所領の変化（例：1180年10月、頼朝が鎌倉を押さえる） |
| `offices.json` の守護 | `province` 付きの役職。1185年11月設置 |

## ID のルール

- `person_姓_名`、`house_○○`、`region_国_地名` の形式で、英小文字・数字・アンダースコアのみ
- **一度公開したIDは変更しない**（セーブデータが参照しているため）。表示名の修正は `name` だけを変える

## 要追加調査の項目

- 1180年時点の各武士団の所領（現在は本拠地のみ。確認済み・推定・仮配置の3段階で今後整備）
- 大江広元の鎌倉下向の月（現在は1184年6月を仮設定・B）
- 泰時・公暁の誕生月（年のみ確認。シナリオ上は1月に設定し、通知は年単位）
- 泰時の元服（建久5年2月・頼時と名乗る）の確度
- 姫の前・伊賀の方の登場時期（現在は1190年・1200年を仮設定・C）
- 梶原景時の頼朝への臣従時期（1181年正月を仮設定・B）
- 家格の数値（すべてゲーム仮説）
- 各所領の年貢高・範囲（すべて仮置き）。北条・比企郡・上総の所領は推定、江間・平家没官領は仮配置
- 伊豆国守護を時政とする点（B）

## 地図データ（map.json）

- tools/build_map.py で生成する。各地点は `id`（国は `prov_○○`、地域は既存の `region_○○`）・経緯度・地図上の座標・種別（館・城・峠・渡河点・港・戦場・国府など）・地形・雪国・確度を持つ
- 国の勢力（stanceTimeline）は史実の大まかな推移（坂東の平家方→源氏方 1180年10月、奥州 1189年10月 など）をゲーム用に単純化したもの（確度C）
- 道の日数は距離と種別（街道・峠道・渡河・海路）からの推定値（確度D）。下絵は利用者提供の白地図画像

## 史実イベント（events.json）・朝廷（court.json）

- events.json は tools/build_events.py で生成する。各イベントは id・発生可能期間（from/to、または先行イベントからの afterEvent）・前提条件（requires）・関係人物（persons）・関係勢力（houses）・確率（probability）・選択肢（choices）・結果（outcomes、重みと条件つきの補正）・代替結果（alternatives）・史実参照（history：確度と出典）を持つ
- 結果のうち史実のものには historical を付ける。史実以外の結果の重みはゲーム上の仮置き（D）
- 選択肢の「史実」印は、伝えられる史実に近い態度を示す。義時の関与が史料上はっきりしないもの（梶原景時弾劾の連署など）は説明に確度を書く
- court.json は天皇（reigns）・院政（insei）・摂関（regents）・官職（titles）・叙位任官（rankEvents）を持つ。未登録の人物は名前のみで扱い、人物データを創作しない
- 朝廷の8項目の初期値と変化の式はゲーム上の仮置き（D）

## 要追加調査（Phase 8）

- 北条義時の従四位下・右京権大夫・陸奥守の任官の年月（現在は推定・C）
- 北条時政の遠江守任官の年月（B）
- 1180年時点の公卿の位階（平清盛の従一位のみ登録）
