# Songsterr Watch 詳細設計

最終更新: 2026-08-22  
対象バージョン: 1.1.5

## 1. 目的

Songsterrの楽曲およびアーティストをブラウザ内のお気に入りとして保存し、公開情報に変化があった場合に通知する。外部サーバーやユーザーアカウントは用意せず、Manifest V3拡張としてChromeおよびBraveで動作させる。

## 2. 対象範囲

### 対象

- Songsterrの楽曲ページからの楽曲登録
- Songsterrのアーティストページからのアーティスト登録
- お気に入りのブラウザ内保存・一覧表示・削除
- 楽曲データ、楽曲の公開日、アーティストの楽曲一覧の定期確認
- 更新時のブラウザ通知
- 確認間隔および通知ON/OFFの設定

### 対象外

- Songsterrアカウントのお気に入りとの同期
- 複数端末間の同期
- メール、Slack、Pushサービスへの通知
- 拡張を閉じているブラウザや終了中のブラウザでの実行
- Songsterrの利用者認証が必要な情報の取得

## 3. 実行環境

- Chrome/BraveなどManifest V3対応のChromium系ブラウザ
- 対象ホスト: `https://www.songsterr.com/*`
- 保存先: `chrome.storage.local`
- 定期実行: `chrome.alarms`
- 通知: `chrome.notifications`

## 4. ファイル構成

| ファイル | 責務 |
| --- | --- |
| `manifest.json` | 権限、Service Worker、Content Script、ポップアップの定義 |
| `background.js` | 保存、定期確認、差分判定、通知、メッセージ処理 |
| `content.js` | Songsterrページの識別、表示情報取得、お気に入りボタンの注入 |
| `popup.html` | お気に入り管理UIの構造 |
| `popup.css` | ポップアップの外観 |
| `popup.js` | 一覧描画、設定変更、手動更新、画面遷移 |
| `icon.svg` | 編集元のベクターアイコン |
| `icon.png` | Manifestと通知で使用する8-bit PNGアイコン |
| `README.md` | 利用者向けの導入・操作説明 |
| `DESIGN.md` | 本詳細設計 |
| `AGENTS.md` | 開発・保守時のリポジトリ固有ルール |

## 5. 権限設計

| 権限 | 用途 |
| --- | --- |
| `storage` | お気に入り、設定、最終確認時刻の保存 |
| `alarms` | 30分〜24時間間隔のバックグラウンド確認 |
| `notifications` | 更新通知の表示 |
| `host_permissions` | Songsterrの公開ページおよび公開JSON取得 |

`tabs`権限は要求しない。`chrome.tabs.create`による通常のタブ作成には追加権限が不要なためである。

## 6. コンポーネント設計

### 6.1 Content Script

`content.js`はSongsterrページ上で次を行う。

1. URLから楽曲ページまたはアーティストページを判定する。
2. タイトル、アーティスト名、Songsterr ID、URLを抽出する。
3. 楽曲の場合は公開日候補を抽出する。
4. Shadow DOM内にお気に入りボタンを表示する。
5. Service Workerへ登録・解除・メタデータ修復を依頼する。

ページ判定で想定する主なURL形式:

- 楽曲: `*-tab-s<songId>` または `/song/<songId>`
- アーティスト: `*-tabs-a<artistId>` または `/artist/<artistId>`

SongsterrはSPAとして後からDOMを更新するため、初回読込だけでは公開日を取得できない場合がある。次のタイミングで再確認する。

- 初回の `document_idle`
- 読み込み後約1.2秒、3.5秒、7.5秒
- URL変更時
- 公開日未取得中のDOM・日時属性変更時

### 6.2 Service Worker

`background.js`は拡張の状態管理の中心である。

- インストール・起動時にAlarmを設定
- Popup/Content Scriptからのメッセージを処理
- `chrome.storage.local`への読み書き
- 楽曲・アーティストの現在状態を取得
- 前回状態との比較
- 未読状態と更新時刻の保存
- ブラウザ通知の作成

通知の画像は`icon.png`を使用する。SVGを通知に渡すとBrave/Chrome環境で `Unable to download all specified images.` になる場合があるため、通知には使用しない。

### 6.3 Popup

`popup.js`は保存済みデータだけを表示し、Songsterrページを直接解析しない。

- 「すべて」「楽曲」「アーティスト」のフィルター
- 楽曲名、アーティスト名、公開日、確認状態の表示
- 手動更新
- お気に入り削除
- 登録先ページを開く
- 確認間隔と通知ON/OFFの変更

## 7. 保存データ設計

`chrome.storage.local`には次のキーを保存する。

### 7.1 `favorites`

お気に入りオブジェクトの配列。新規登録を先頭に追加する。

| フィールド | 型 | 内容 |
| --- | --- | --- |
| `id` | string | 拡張内ID。例: `song:4521390`、`artist:39` |
| `remoteId` | string/null | SongsterrのID |
| `type` | `song`/`artist` | 登録種別 |
| `title` | string | 楽曲名またはアーティスト名 |
| `artist` | string | アーティスト名 |
| `url` | string | SongsterrページURL |
| `publishedAt` | string/null | 正規化した公開日。ISO日時または`YYYY-MM-DD` |
| `previousPublishedAt` | string/null | 公開日変更前の値 |
| `signature` | string/null | 前回取得内容のSHA-256署名 |
| `addedAt` | ISO string | 登録日時 |
| `lastCheckedAt` | ISO string/null | 最終確認日時 |
| `lastUpdatedAt` | ISO string/null | 最後に差分を検出した日時 |
| `lastChangeType` | `publishedAt`/`content`/null | 最後に検出した変更種別 |
| `unread` | boolean | 未読更新の有無 |
| `error` | string/null | データ確認自体のエラー |
| `notificationError` | string/null | 通知表示だけのエラー |

`notificationError`は確認処理の失敗とは分離する。通知に失敗しても取得済み署名・公開日・確認時刻は保存する。

### 7.2 `settings`

| フィールド | 型 | 初期値 | 内容 |
| --- | --- | --- | --- |
| `intervalMinutes` | number | `60` | 確認間隔。30〜1440分に制限 |
| `notificationsEnabled` | boolean | `true` | 通知ON/OFF |

### 7.3 `lastRun`

全お気に入りの確認処理を最後に完了したISO日時。

## 8. メッセージ設計

PopupまたはContent ScriptからService Workerへ次のメッセージを送る。

| `type` | 主な引数 | 処理 |
| --- | --- | --- |
| `getState` | なし | お気に入り、設定、最終確認日時を返す |
| `toggleFavorite` | `item` | 登録済みなら削除、未登録なら追加 |
| `repairFavoriteMetadata` | `item` | 不正・未取得の公開日だけをページ取得値で補完 |
| `removeFavorite` | `id` | お気に入り削除 |
| `checkNow` | なし | 全お気に入りを直ちに確認 |
| `updateSettings` | `settings` | 設定保存とAlarm再設定 |
| `markSeen` | `id` | 未読状態を解除 |

## 9. 公開日取得設計

### 9.1 ページ上での取得優先順位

楽曲ページを実際に開いている場合、`content.js`は次の順で公開日を探す。

1. JSON-LDの`datePublished`、`publishedAt`、`publicationDate`
2. `itemprop="datePublished"`、`article:published_time`などの意味付き要素
3. 「Published」「公開日」「投稿日」の近くにある`time`要素
4. `datetime`、`data-published-at`、`data-date`属性
5. 画面テキスト内の英語月表記、ISO形式、日本語年月日

抽出値は`normalizePublishedAt`で正規化する。JSON断片、真偽値、1990年より前、現在年の翌年より後など、公開日として不合理な値は破棄する。

### 9.2 バックグラウンドでの取得優先順位

`background.js`は次の順で取得する。

1. 楽曲ページHTML内の明示的な公開日フィールド
2. プレイヤーJSON内の`datePublished`、`publishedAt`、`publicationDate`、`publishDate`
3. プレイヤーJSON内のリビジョン作成日時候補

### 9.3 既知の制約

Songsterrは曲によって公開日を返す場所が異なる。一部の曲では、公開日はブラウザで楽曲ページを描画した後にしか取得できない。

このため現行仕様では:

- ポップアップの「更新」だけでは公開日が初回取得できない曲がある。
- その場合は対象楽曲ページを開き、Content Scriptに取得させる必要がある。
- 楽曲ページで取得した公開日は`repairFavoriteMetadata`により再登録なしで補完する。
- 公開日がページ描画後にしか得られない曲は、ページを開かない限り将来の公開日変更も検知できない場合がある。

完全自動化する場合は、確認時に非アクティブタブで各楽曲ページを描画して閉じる方式などを別途設計する必要がある。アクセス数、タブのちらつき、Songsterrへの負荷を考慮し、現時点では採用していない。

## 10. 更新判定

### 楽曲

次のいずれかを満たす場合に更新と判定する。

- 保存済み`signature`と新しい`signature`が異なる。
- 保存済み公開日と新しい公開日がともに有効で、値が異なる。

初回の署名保存、未取得公開日の補完、不正値から正常値への修復は更新通知の対象外とする。

### アーティスト

Songsterrの公開楽曲検索JSONから、アーティスト名が正規化後に完全一致する楽曲を抽出する。`songId:title:artist`を並べ替えてSHA-256署名を作成し、前回署名と比較する。

## 11. 通知設計

- 楽曲の内容変更: アーティスト名と楽曲名を表示
- 楽曲の公開日変更: アーティスト名、楽曲名、新しい公開日を表示
- アーティスト変更: アーティストの楽曲一覧が更新された旨を表示
- 通知クリック: 対象Songsterrページを開く
- 通知OFFの場合も更新状態と未読状態は保存する

## 12. エラー処理

- SongsterrのHTTP応答が失敗した場合は`error`へ保存する。
- 次回正常確認時に`error`を消去する。
- 通知画像やOS通知だけが失敗した場合は`notificationError`へ保存し、確認結果は維持する。
- 不正な公開日候補は例外にせず`null`として扱う。
- 既存の不正な公開日は、正常値がページから得られた時だけ修復する。

## 13. テスト・確認項目

変更時は最低限、次を確認する。

### 静的確認

```sh
node --check background.js
node --check content.js
node --check popup.js
python3 -m json.tool manifest.json >/dev/null
```

### 機能確認

- ChromeまたはBraveで拡張を再読み込みできる。
- 楽曲ページでお気に入りボタンが表示される。
- アーティストページでお気に入りボタンが表示される。
- 楽曲とアーティストを登録・解除できる。
- SPA内でページを移動しても対象が切り替わる。
- 公開日あり・なしの両方を一覧表示できる。
- 公開日未取得時は「公開日 取得待ち」と表示される。
- 不正な`isPublished:true`周辺のJSONを公開日として保存しない。
- 初回確認では更新通知を出さない。
- 公開日変更時だけ`lastChangeType`が`publishedAt`になる。
- 通知失敗時にも確認結果が保存される。
- 通知クリックと一覧クリックで正しいURLが開く。

### 既知の確認用楽曲

- Antonio Baka Guy / Shonen Knife: `song:4521390`
- Get Me Away from Here, I'm Dying / Belle and Sebastian: `song:4958045`

公開日データの提供方法はSongsterr側で変わる可能性があるため、特定曲だけでなく取得できる曲・取得待ちになる曲の両方を確認する。

## 14. 保守ルール

- 保存データ、取得優先順位、更新判定、権限、メッセージ、画面表示を変更した場合は、この設計書の対応箇所を同じ変更内で更新する。
- 利用者の操作手順や既知の制約が変わる場合は`README.md`も更新する。
- リリース相当の機能変更・不具合修正では`manifest.json`のバージョンを更新し、本書の対象バージョンも合わせる。
- 権限は必要最小限とし、追加時は目的と代替案を本書へ記録する。
- Songsterrページの非公開APIやDOM構造は変更される前提で、単一セレクターだけに依存しない。
- 通知失敗をデータ取得失敗として扱わない。

