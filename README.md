# Campfire Recipe Notebook / 焚き火レシピ帖

日々の料理とキャンプ料理を手軽に見返すための、スマートフォン対応レシピ閲覧PWAです。GitHub Pagesのデモでは実際に調理したオリジナルレシピ6品と写真を閲覧できます。自分用のレシピ管理はローカルSQLiteで行えます。

## Features / 主な機能

- 新しい調理記録から表示（日付の降順、日付なしは末尾）
- 料理名・材料から検索（ひらがな・カタカナを区別しない）
- 材料、分量、手順、調理メモ、画像ギャラリー
- 検索履歴・最近見たレシピ（端末内のみに保存）
- 手動オフライン保存。データ、画面、画像を一括保存し、失敗時は以前の正常な保存を維持
- レスポンシブデザイン、iPhoneのホーム画面への追加
- SQLiteにレシピ・手順・写真を保存し、ブラウザで新規登録・編集・削除
- JSON形式でデータを配信。GitHub Pagesでサーバーレスの閲覧デモを公開可能
- オプション：自分のAirtableからローカルだけに読み取り専用インポート

## 使い方とデータの流れ

初めて使う方は、まずGitHub Pagesでレシピの閲覧をお試しください。Pagesは静的サイトであり、PythonやSQLiteを実行するサーバーはありません。管理画面やデータベースへの書き込みはできません。

自分用のレシピ帖として使いたい場合は、このリポジトリをダウンロードしてPCでSQLite版を起動します。公開デモのレシピ・写真は自分のDBへ任意に取り込めますが、編集結果が公開デモや他の利用者の端末に反映されることはありません。

| 機能 | SQLite | Airtable | GitHub Pages |
|---|---|---|---|
| 閲覧・検索・写真・オフライン保存 | ○ | ○ | ○ |
| レシピの追加・編集・削除 | ○（PCのみ） | Airtable側で編集 | × |
| 写真のアップロード | ○（自分のDB） | Airtable側で登録 | × |
| 外部サービスのアカウント | 不要 | 必要 | 閲覧は不要 |
| データ保存先 | 自分のPC | 自分のAirtableとPCの取得済みデータ | 公開用JSON・写真 |

```text
SQLite : 管理画面 → 自分のSQLite → JSON配信 → 閲覧画面
Airtable: 自分のAirtable → 読み取り専用インポート → JSON・写真 → 閲覧画面
Pages  : 公開用JSON・写真 → 閲覧画面（読み取り専用）
```

前二者の個人データはGitHubにアップロードしないように設計しています。Pagesのレシピを変更するには、公開する内容を選んだうえでリポジトリの公開用JSON・写真を更新してください。SQLite版の管理画面から自動公開する機能はありません。

## Run locally / 動かし方

Python 3.9+があれば追加パッケージ・外部サービスのアカウントは不要です。リポジトリのルートで次を実行します。

```sh
python3 server.py
```

- レシピ閲覧： http://127.0.0.1:8000/
- レシピの追加・編集・削除：画面下の鉛筆アイコン、または http://127.0.0.1:8000/manage
- 初回は空のレシピ帳です。公開レシピを取り込んで始める場合は初回だけ `python3 server.py --demo` を実行します。
- SQLiteファイル（写真を含む）は `.local/recipes.sqlite3`。サーバー停止中にファイルをコピーすればバックアップできます。Git管理対象外。
- ローカル管理画面はPC内だけで動作し、外部サーバーには送信しません。公開デモやiPhoneなど別の端末からは編集できません。

公開デモだけを確認する場合：

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

オフライン保存はHTTPSまたはlocalhostで利用できます。ホーム画面へ追加してから「オフラインに保存」ボタンを押すと、端末内の保存内容をネット接続なしで閲覧できます。ブラウザの保存領域を消すと履歴・オフラインデータも消えます。

## Modes / 動作モードの切り替え

`config.example.json` を `config.json` にコピーし、好みの設定へ変更します。
設定ファイルがなくても、SQLiteモードが標準です。

```json
{
  "mode": "sqlite",
  "show_management": true
}
```

| mode | データの読み込み元 | 管理画面 | 既定ポート |
|---|---|---|---|
| sqlite | 自分のSQLiteファイル | 追加・編集（アイコンは任意） | 8000 |
| airtable | 自分のAirtableから取得したローカルスナップショット | なし | 8001 |
| pages | 公開用JSON・写真（GitHub Pagesと同じ閲覧デモ） | なし | 8002 |

`show_management` を `false` にすると、SQLiteモードでもボトムメニューの鉛筆アイコンを非表示にできます。管理画面自体は `/manage` から利用可能です。閲覧専用モードでは管理画面もアイコンもありません。
設定変更後はサーバーを再起動してください。

設定の優先順位は **起動コマンド > config.json > デフォルト**。コマンドで指定した項目だけ一時的に上書きし、設定ファイルは書き換えません。起動コマンドでも設定を一時的に上書きできます。

```sh
python3 server.py --mode sqlite --no-show-management
python3 server.py --mode airtable
python3 server.py --mode pages
```

`--show-management` で表示へ戻せます。`--port` でポート変更も可能です。
オフラインキャッシュを混同しないよう各モードの既定ポートは分離しています。モード間で同一ポートを使い回さないでください。
GitHub Pages本番はサーバーを実行せず `docs/` をそのまま配信するため、設定に関係なく常にPagesモードです。

## 管理画面のスクリーンショット

SQLiteモードの管理画面（サンプルの「サバと生姜の炊き込みご飯」の編集例）。公開デモではこの画面を表示しません。

![SQLite版のレシピ管理画面：既存レシピの選択、名前・日付・材料・写真・調理手順の編集](assets/recipe-editor.jpg)

## GitHub Pages

リポジトリの Settings → Pages → Deploy from a branch → `main` / `/docs` を選択します。サブパス下でも動き、URLに `#recent` や `#recipe-id` を付けて直接表示できます。アカウント名やリポジトリ名に依存しません。

## Data / レシピJSON

`docs/recipes.json` は公開デモのみです。ローカル版は同じ形式のJSONをSQLiteから生成するため、画面はDBに依存しません。`synced` と `recipes` 配列を持ち、各レシピには `id` (英数字・ハイフン・アンダースコア、`recent` は予約語)、`title`、`date`、`materials`（1行に1材料）、`method`、`note`、`photos`（`docs/photos/` 内のファイル名配列）、`steps`（番号、手順文、画像名）があります。写真が無い場合は空配列 `[]` を指定します。

公開用データを置き換える場合は、必ず公開してよいデータか確認してください。非公開の個人写真やプライベートなレシピ帳は `docs/` に置かないでください。

## Optional private Airtable import / 自分のAirtableからローカルに取り込む

公開デモの `docs/` は変更しません。Airtable APIをGETで読み取り、変換されたローカルコピーを `.local/site/` に作ります。SQLiteへ取り込むこともできます。接続トークンや添付URL・元のIDは公開データに含めません。

```sh
mkdir -p .local
cp tools/airtable-config.example.json .local/airtable.json
# .local/airtable.json を自分のBase ID、テーブル・フィールド名に変更
python3 tools/import_airtable.py --config .local/airtable.json
python3 server.py --mode airtable
```

AirtableのPersonal Access Tokenは、自分が許可したBaseにのみ `data.records:read` 権限を与えてください。トークンは端末上の非表示入力、または `AIRTABLE_TOKEN` 環境変数で渡します。ブラウザ側のJavaScriptには置かず、Gitへコミットしないでください。連携にはテーブル構成に合わせた設定が必要です。フィールドIDで指定する場合は設定に `"use_field_ids": true` を追加します。

Airtableを読み取り専用のデータソースとして使い続ける場合は、インポートを再実行してから、ページの更新アイコンを押します。SQLiteへ移行する場合は `python3 server.py --import-site .local/site` で取り込めます。既存のSQLiteデータを上書きしない追加インポートです。同じ内容の重複登録には注意してください。`.local/` は `.gitignore` 対象です。ローカルサーバーはloopbackに限定してください。

## Project structure

- `docs/`: 静的PWAと公開向けサンプル
- `server.py`: ローカルSQLiteサーバー・標準のレシピ管理
- `tools/`: ローカル編集画面と任意のAirtableインポートツール
- `tests/`: データ変換や公開ファイルの簡易チェック

## Privacy & license

公開版に含めるのは公開用に選んだレシピと、位置情報等のメタデータを除いた写真のみです。個人用のレシピ帳全体、AirtableのBase/テーブル/フィールドID、トークン、端末名、家庭内ネットワーク設定は含めません。公開レシピ・写真のライセンスはソースコードと別途確認してください。外部フォント・CDN・アクセス解析は使用しません。

## License / ライセンス

- **ソースコード：MIT**（[LICENSE](LICENSE)）。
- **レシピ文章・料理写真：© 2026 narumiem**（MITの対象外、[CONTENT-LICENSE.md](CONTENT-LICENSE.md)）。

公開者：**narumiem**。企画・仕様設計、レシピ開発・撮影、実機でのテストと改善を担当し、ChatGPTをコーディング支援に使用しました。キャンプ先の電波がない環境でも使えることを重視し、レシピと写真を端末にまとめて保存する機能を実装しました。
