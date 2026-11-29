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
- natural 以外は事件に依存する死亡。Phase 8 でイベント化するまでは史実準拠で発生する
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
