# このリポジトリについて

Ainaのプロジェクトにあるアプリのコードです。`apps/<名前>/`の1つ1つがアプリで、ツリーの「アプリ」のノード1つに対応します。mainに`git push`すると、Ainaが自動で静的ファイルにビルドします。成功するとそのまま公開され、使っている人の画面も新しいバージョンに切り替わります。プロジェクトのオーナーが自分で公開を押す必要があるバージョンもあります。その理由は、pushの出力に書かれます。

画面は静的ファイルです。サーバー側のコードを書くのは、キーを使って別のサービスに接続するときや、別のサイトにログインするときなどだけです。「バックエンド」を見てください。データはAinaのデータベースとスプレッドシートに、ファイルはこのアプリ専用のフォルダに置き、`@aina/sdk`で読み書きします。ドキュメントは読み取りだけです。

**作業を始める前に、MCPの`read_skill`で`build-app`を読んでください。** 手順、サンプル、デバッグの方法はそこにあり、Ainaのバージョンに合わせて更新されます。このファイルと`types/`は、リポジトリを作った日のままです。Ainaの更新後は、`read_skill`の付属ファイルが正しい内容です。

## フォルダ構成

| 場所 | 用途 |
|---|---|
| `apps/<名前>/src/App.tsx` | 画面はここから書き始めます |
| `apps/<名前>/src/main.tsx` | エントリーポイント。`App`を`<div id="root">`に入れます。日本語のアプリでは、1行目に`document.documentElement.lang = 'ja'`を加えます。ほかは変更不要です |
| `apps/<名前>/aina.json` | このアプリが使うノード |
| `packages/<名前>/` | いくつかのアプリで共有するコード。package.jsonのnameでimportします。エントリーポイントは`src/index.ts`です |
| `types/aina-sdk.d.ts` | SDKの型と説明。書く前に読んでください |
| `types/aina-ui.d.ts` | 画面のコンポーネントの型、用途、例。書く前に読んでください |

`apps/<名前>/`のフォルダ名は変えないでください。Ainaはこの名前でアプリを見つけます。

## aina.json

```json
{
  "read": ["nd_読み取るだけのノード"],
  "write": ["nd_書き込むデータベースかスプレッドシート"],
  "files": false,
  "sites": [],
  "connect": {},
  "maps": {},
  "look": { "style": "tool" },
  "cover": {}
}
```

- ここに書いていないノードは、読み取りも書き込みもできません。`write`に入れられるのはデータベースとスプレッドシートだけで、書いたものは読み取りもできます。
- ノードのIDはMCPの`get_project`で、データベースにあるテーブルと列は`list_tables`で調べます。データベースを1つ宣言すると、その中のテーブルはすべて使えます。
- このアプリが自分でアップロードしたファイルに、宣言は不要です。`files`をtrueにするのは、ファイルライブラリのほかの場所を読むときだけです。その場所は読み取りしかできません。
- `sites`は、画面が接続する外部サイトです。次の章を見てください。外部に接続しないなら空にします。
- `maps`は、画面に地図を表示する範囲です。例：`{ "area": { "bbox": [135.72, 34.95, 135.79, 35.02] } }`（西、南、東、北の順で、経度が先）。Ainaが自分でダウンロードするので、`sites`に書く必要はありません。書き方はskill `app-ui`の添付ファイル`maps.md`にあります。
- `connect`は、バックエンドが接続するサービスです。「バックエンド」を見てください。バックエンドがなければ空にします。
- `look`は、画面のスタイル、余白、色です。必ず書きます。「画面」を見てください。
- `cover`はカバーと色です。省略できます。「カバー」を見てください。

## 外部サイトへの接続

アプリは、既定ではAinaにしか接続できません。地図は上の`maps`を使うので、外部サイトは不要です。外部の画像を読み込むとき、公開APIを呼び出すとき、`maps`にないタイル（衛星画像など）が必要なときは、そのサイトを`sites`に書きます。例：`["tiles.example.com", "api.example.com"]`。

本の表紙などがいつも同じ画像ホストにあるときは、そのホストを`sites`に書きます。例：`["covers.example.com"]`。書くのは画像のURLにあるホストで、サービスのトップページのホストではありません。データベースには画像のURLを保存し、画面では`<Image src={url} alt="本のタイトル" />`を使います。こうすれば、あとから追加した本にも表紙が付きます。ホストが決まっていない画像は、先にファイルライブラリに保存してから使ってください。

- 正確なホスト名を小文字で書きます。最大{{sites}}個です。`https://`、パス、ポートは含めません。`*`、IPアドレス、`localhost`、Aina自身は使えません。サブドメインは1つずつ書いてください。
- 新しく書いたサイトには、そのバージョンを公開すると接続できるようになります。人に確認する必要はなく、オーナーには何が増えたかが表示されます。公開するまでは、プレビューからも`aina-dev`からも接続できません。
- オーナーは、どれでもオフにできます。オフにしたものは、`get_app`の`reach.closed`にあります。`connect`に書き直しても、名前を変えても、新しいバージョンをpushしても、オンには戻りません。必要なら、その理由をオーナーに伝えてください。
- 使えるのはhttpsの443番ポートだけで、対象は画像、動画、音声、`fetch`だけです。コード、スタイル、フォントは、これまでどおりリポジトリに入れます。WebSocketは使えません。
- リダイレクトするURLは使えません。Chromeがブロックします。リダイレクト先のURLを使ってください。
- 相手に届くリクエストには`Referer`がなく、`Origin`は`null`です。`fetch`するには、相手が`Access-Control-Allow-Origin: *`を返す必要があります。`Referer`やドメインの許可リストで判断するサービスには拒否されます。
- 画像、動画、音声と、`credentials: 'include'`のリクエストには、開いた人がそのサイトにログインしている情報が付くことがあります。それを使ってデータを取得したり、その人として何かをしたりしないでください。
- オンになっているサイトには、あなたのブラウザからも接続できます。ただし、ログイン情報と`Authorization`は付きません。プレビューで送れるのは`GET`と`HEAD`だけです。応答は全部受け取ってから画面に渡すので、`EventSource`と16 MB以上のファイルは使えません。
- 画面には、キーを隠せる場所がありません。コードに書いたキーは、開いた人全員に見えます。キーやログインが必要なサービスには、次のバックエンドから接続してください。
- リンクで開いたゲストは、既定では外部に接続できません。リクエストが失敗したら、「地図に接続できません」のように画面で伝え、ほかの機能は使えるようにしておきます。
- アプリが読めるデータは、すべてこれらのサイトに送ることができます。本当に使うものだけを書いてください。

## 外部リンク

普通の`<a href="https://…">`がそのまま使えます。`target`も、「リンクをコピー」のようなボタンも不要です。人がリンクを押すと、AinaがURL全体を表示して確認し、「開く」を押したときだけ新しいタブで開きます。`sites`に書く必要はありません。

- `window.open`でも同じように確認しますが、使えるのは人が画面を押した直後だけで、戻り値は必ず`null`です。人が開いたかキャンセルしたかは、アプリにはわかりません。
- 使えるのは`https`と`http`だけです。ユーザー名やパスワードを含むURL、2000文字を超えるURL、Aina自身とそのコンピューターのURLでは、確認を表示しません。理由は、コンソールに「Ainaはリンクを開きませんでした」で始まる行で出ます。
- フォームと`location`では、ほかのサイトに移動できません。押されたときに自分で`preventDefault()`を呼ぶリンクには、Ainaは何もしません。
- あなたのブラウザではこの確認は表示されず、押すとコンソールにメッセージが出るだけです。pushしたあと、ユーザーにプレビューを開いて確認してもらってください。

## バックエンド

キーを使って別のサービス（例：Immich）に接続するとき、別のサイトにログインするとき、画面でするには向かない計算があるときだけ書きます。場所は`apps/<名前>/server/index.ts`です。形はCloudflare Workersと同じで、型は`types/aina-sdk.d.ts`の`Backend`です。画面からは`api('/api/…')`で呼び出し、画像と動画のURLには`apiUrl('/api/…')`を使います。

接続するサービスは`connect`に書きます。バックエンドは`env.<名前>.fetch`で接続し、パスだけを渡します。キーはAinaが付けます（ユーザー名とパスワードが必要なサイトは「サイトへのログイン」を見てください）：

```json
{
  "read": [],
  "write": [],
  "files": false,
  "sites": [],
  "connect": {
    "immich": { "url": "http://192.168.1.20:2283", "key": "each", "header": "x-api-key" }
  }
}
```

- `url`にはホストとポートまでを書き、パスは含めません。最大{{connections}}個です。
- `key`が`each`なら各自が自分のキーを貼り付け、`project`ならオーナーが登録した1つのキーを全員で使います。書かなければ、キーは使いません。`key`があるときは`header`も必要です。`Authorization`のようなヘッダーでは、`"prefix": "Bearer "`も使います。
- 既定ではGETとHEADしか送れません。ほかのメソッドを送るときだけ、`"write": true`と書きます。
- キーのいらないサービスには、`sites`と同じように、公開すると接続できます。キーが必要なサービスでは、プロジェクトのトップページで「接続」を押して、人に貼り付けてもらいます（アプリのノードの「詳細」の「接続」でもできます）。貼り付ける人は、「読み取りのみ」か「変更も可」を選びます。`url`、`header`、`prefix`、`write`のどれか1つでも変えると、貼り付け直しが必要です。最初から正しく書いてください。
- キーをあなたに送ってもらったり、アプリの画面に貼り付けてもらったり、コードに書いたりしないでください。バックエンドにもキーは見えません。応答にキーが含まれていると、`*`に置き換わります。
- `fetch`は、アドレスにまだ接続できないときは`not_agreed`、キーが貼り付けられていないか、項目が選ばれていないか、選んだ項目が使えなくなったときは`not_connected`、貼り付けた人がアプリに読み取りだけを許可しているのに書き込みを送ったときは`read_only_key`のエラーを投げます。どこで何をすればよいかを、画面で伝えてください。
- あなたのタブで、持ち主が操作を交代しているか一時停止しているあいだは、バックエンドの`fetch`はGETも含めて必ず`held`を投げます。GETのリクエストなら、Ainaのデータは普段どおり読めます。タブを閉じると、まだ終わっていないリクエストは`waitUntil`も含めて止まります。
- 内部アドレスに接続するには、先に管理者が「Ainaからの送信」に許可する必要があります。許可がないと、`fetch`は`address_not_opened`を投げます。管理者に「設定」の「内部ネットワークとDNS」で許可してもらうよう、ユーザーに伝えてください。同じホストで動くサービスには、そのホストのLANのIPアドレスと、外に公開しているポートを使います。
- `each`の接続では、あなたのリクエスト（`call_app`とあなたのタブ）は持ち主が貼り付けたキーか選んだ項目を使い、GETとHEADしか送れません。
- `env.<名前>.fetch`の応答は展開済みです。そのまま画面に`return`できます。Cookieを受け取れるのは`login`の接続だけです。
- バックエンドは、プレビューと公開に合わせて切り替わります。プレビュー版は書き込みができず、外部にはGETとHEADしか送れません。あなたのブラウザは、公開版でも外部にはGETとHEADしか送れません。`aina-dev`の画面からもバックエンドを呼び出せます。動くのはターミナルに今ある`server/`と`packages/`で、保存すると次のリクエストから新しくなります。権限はプレビューと同じです。`connect`、`read`、`write`は、最後にビルドに成功したバージョンのものが使われます。変えたら先にpushしてください。
- バックエンドは、ターミナルのサービスの中で動きます。`get_app`の`backendOff`に文字があるときは、このAinaではバックエンドを動かせず、バックエンドのあるバージョンも公開できません。

モデルや大きな辞書など、バックエンドで使うのにリポジトリに収まらないデータファイルは、ファイルライブラリに置き、`env.readFile`で読みます。

Cloudflare Workersを書いたことがあるなら、違いは次のとおりです：

| Workers | ここでは |
|---|---|
| `export default { fetch, scheduled }`、`ctx.waitUntil` | 同じ。`waitUntil`は最長30秒 |
| KV、D1 | ない。`env.database()`と`env.sql`を使う |
| R2 | ない。ファイルライブラリを使う。バックエンドは`env.listFiles`と`env.readFile`で読み、書き込みはできない |
| `env`の中のSecrets | ない。`connect`を使い、キーやパスワードマネージャーの内容はAinaが付ける |
| グローバルの`fetch` | ネットワークがない。`env.<名前>.fetch`を使う |
| `wrangler.toml`のcron | 設定ファイルには書かない。スケジュールとWebhookは、Ainaの自動化で設定する |
| `wrangler dev`、`wrangler tail` | `aina-dev`と、MCPの`call_app`、`get_app_logs` |
| WebSocket、Durable Objects | ない |

### サイトへのログイン

ユーザー名とパスワード、身分証番号などが必要なサイトは、接続に`login`を書きます。人がパスワードマネージャーに保存した項目を使います。内容はコードに渡りません。

```json
{
  "connect": {
    "bank": {
      "url": "https://www.example.com",
      "login": "project",
      "write": true,
      "fields": ["身分証番号", "username", "password"]
    }
  }
}
```

```ts
import type { Env } from '@aina/sdk'

async function fetchStatement(env: Env) {
  const { bank } = env
  const signedIn = await bank.fetch('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: bank.field('身分証番号'), user: bank.username, password: bank.password }),
  })
  // Cookieは自分で付けます
  const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  return bank.fetch('/statement', { headers: { cookie } })
}
```

- `login`が`project`ならオーナーが選んだ1件の項目を全員で使い、`each`なら各自が自分の項目を選びます。`key`と一緒には書けません。`"write": true`も必要で、ないとビルドに失敗します。
- `fields`には、プログラムが使うフィールドを1〜10個書きます。書かなければ`["username", "password"]`です。パスワードだけのサイトは`["password"]`と書きます。書いていないフィールドを本文に入れると`field_not_declared`になり、何も送られません。
- フィールドは名前で探します。項目の中の名前と完全に同じにしてください。人がどう名付けたかは`list_secrets`で確認できます。`username`と`password`は例外で、ログイン情報の種類の項目なら、フィールドの名前を変えていても見つかります。
- pushしたあと、そのサイトの項目を`list_secrets`で見つけ、`suggest_login`でこの接続におすすめしてください。人に探させないでください。おすすめするだけで、紐付けはされません。プロジェクトのトップページにカードがあり、1回押すと使えることをユーザーに伝えます。`not_connected`のときも同じです。

```json suggest_login
{ "projectId": "prj_…", "nodeId": "nd_…", "name": "bank", "secretId": "sec_…", "note": "ネット銀行にいつもログインしている項目です", "reason": "アプリが明細を読めるようにする" }
```

- `ready: false`は、項目の使えるサイトにこのアドレスがないか、`fields`のフィールドが足りないという意味で、`lacks`にどちらかが書かれます。おすすめは残るので、ユーザーにパスワードマネージャーで項目を補ってもらってください。合う項目がなければ、トップページのカードで「接続」を押して、そこで追加してもらいます。パスワードや番号をあなたに送ってもらったり、アプリの画面やデータベースに貼り付けてもらったりしないでください。`url`、`login`、`fields`の中身を変えると、選び直しが必要で、おすすめもし直します。
- `username`、`password`、`field()`は代わりの文字列です。入れられる場所は`Connection`の型の説明にあり、ほかの場所に入れると`bad_request`になります。JSONの中のJSON文字列には入れないでください。エスケープは1回だけなので、サイトには誤った内容が届きます。
- この接続はリダイレクトを自動でたどりません。3xxのときは`location`を自分で読み、そのパスをもう一度呼び出してください。サイトはリダイレクトの応答でCookieを渡すことがよくあります。
- プレビュー、`call_app`、あなたのブラウザは、外部にはGETとHEADしか送れません。ログインを試せるのは公開したあとで、人がアプリを開くか、スケジュールが実行したときだけです。書いたら、人に試してもらってください。画面には、どの手順で失敗したかとエラーの`code`を表示します。ほかの人のリクエストは、`get_app_logs`ではステータスとエラーの場所しかわからず、`console`は見えません。

### スケジュールとWebhook

Ainaの自動化を使うと、だれもアプリを開いていなくても、公開版のバックエンドを実行できます。時刻とURLは`save_trigger`（`"kind": "app"`）で設定し、`aina.json`には書きません。

- スケジュールは`scheduled(controller, env, ctx)`を呼び出します。`controller.cron`は5項目のcronです。何回分を逃しても、あとから実行するのは1回だけです。毎回実行されるとは限らないので、「前回よりあと」の分を処理してください。
- Webhookは`POST /api/hooks/<hook>`のリクエストとして届きます。パスは`fetch`の中で自分で見分けます。人がAinaで署名を必須にしていれば、届くものはすべて検証済みです。必須でなければ、URLを知っている人はだれでも送れます。ヘッダーは`content-type`と`idempotency-key`しか残らないので、ほかのヘッダーにある情報が必要なら、本文に入れてもらってください。再送でも`idempotency-key`の値は同じなので、処理済みかどうかをそれで判断します。2xxを返すと成功、それ以外は失敗として記録されます。
- 公開版の`/api/hooks/`が受け取るのは、自動化から届いたものだけです。画面からは呼び出せません。プレビュー版では`api('/api/hooks/<hook>', { method: 'POST' })`で試せますが、書き込みはできません。
- 権限は、その自動化を最後に保存した人のもので、「利用」のロールと`aina.json`の範囲を超えません。`env.me()`もその人で、データを送ってきた人ではありません。`key`か`login`が`each`の接続は必ず`not_connected`を投げるので、`project`を使ってください。
- 途中で失敗しても、自動でもう一度実行することはありません。もう一度実行しても重複しないように書いてください。結果は`list_runs`、エラーメッセージは`get_run`で見られます。

## データベースの読み書き

データベースには1つ以上のテーブルがあります。`table('テーブル名')`で指定します。

```tsx
import { database, newRowId, useRows } from '@aina/sdk'
import { List, ListItem, Loading, Notice } from '@aina/ui'

const trip = 'nd_…'

function Expenses() {
  const from = { database: trip, table: '支出' }
  const { data, error } = useRows(from, { sort: [{ column: '日付', direction: 'desc' }] })
  if (error) return <Notice tone="danger">{error.message}</Notice>
  if (!data) return <Loading />
  return (
    <List label="支出">
      {data.rows.map((r) => <ListItem key={r.rowId} title={r.cells['内容']} meta={r.cells['日付']} />)}
    </List>
  )
}

const expenses = database(trip).table('支出')
const rowId = await expenses.insert({ 内容: 'ランチ', 金額: 1200 })
await expenses.update(rowId, { 金額: 1350 })
// 新しい値が元の値で決まるときはchange：ほかの人が同時に変更していたら、読み取り直してもう一度計算する
await expenses.change(rowId, (cells) => ({ 金額: Number(cells['金額'] ?? 0) + 150 }))

// 複数のテーブルにまとめて書き込む。すべて成功するか、何も書き込まれない。明細を新しい注文につなげるので、先に注文のIDを作る
const order = newRowId()
await database(trip).writeTables([
  { table: '注文', rows: [{ rowId: order, create: true, cells: { 注文番号: 'A001' } }] },
  { table: '明細', rows: [{ cells: { 品名: '抹茶', 注文: [order] } }] },
])
```

- 列はIDではなく名前で指定します。`useRows`は、データが変わると自動で更新します。同じ内容の問い合わせは、いくつのコンポーネントで使っても1回だけなので、データを順に渡していく必要はありません。
- このページからの書き込みは、応答を待たずに`useRows`と`watch`へすぐ反映されます。`refresh()`は必要ありません。拒否されると元の値に戻り、エラーを投げるので、エラーは必ず表示してください。リレーション列とファイル列は、書き込みが終わってから変わります。
- リレーション列とファイル列は、「名前 (ID)」の配列で返ります。表示するときは`links(r.cells['場所']).map((l) => l.name)`を使い、書き込むときはIDで指定するのがいちばん確実です。
- `database(id).tables()`は、テーブルと列の一覧を返します。アプリからは、テーブルと列の追加、変更、削除はできません。変えるときは、MCPの`change_tables`と`change_schema`を使います。
- このアプリが読み取ったあとに、ほかの人が同じ行を変更していると、書き込みは`code: 'conflict'`を投げ、何も書き込みません。`useRows`や`query`で読み取り直せば、もう一度書き込めます。内容が変わったことをユーザーに伝え、黙って上書きしないでください。
- テーブルを指定しない`database(id).query()`と`useRows(id)`は、データベースと一緒に作られた最初のテーブルを使います。
- 集計と、テーブルをまたぐ検索には`sql()`を使います。テーブル名には`tables()`の`sql`を使ってください。
- リレーションの相手が別のデータベースにあるときは、そのデータベースも`read`に書きます。書かないと、その列は空になります。別のテーブルからつながっている列（`readOnly`）には書き込めません。`writeTo`に書かれた列を変更してください。
- ファイル列に見えるのは、このアプリ専用のフォルダのファイルだけです。`files: true`なら全部見えます。見えないファイルはセルに出てきませんが、書き込んでもそのまま残ります。
- 読み書きには、アプリを開いた人の権限を使います。変更履歴には、だれがこのアプリを通して変更したかが残ります。そのため、書き込みが拒否されることもあります。エラーの`message`はそのまま表示できます。
- 公開前のバージョンのプレビューでは、読み取りしかできません。書き込みとアップロードのボタンを表示するかどうかは、`me()`の`canWrite`で決めます。
- オーナーは、リンクを知っている人がログインせずにアプリを開けるようにできます。このゲストが読めるのは、オーナーが同意したデータだけです。ほかは`not_found`になり、アップロードもできません。`me()`の`id`と`name`はnullです。いつも名前があるものとして文章を書かないでください。

## 行の本文

データベースの行には、専用の文書を持たせられます（本の感想など）。かんばんはこの方法で作ります。行がカードで、押すとその文書が開きます。

```ts
import { database, openDoc, readDoc } from '@aina/sdk'

const trip = 'nd_…'
const places = database(trip)
const { rows } = await places.query()
// 本文がない行にはdocIdがありません。1行につき1つで、アプリがaina.jsonのwriteにこのデータベースを書いている場合だけ作れます
const docId = rows[0].docId ?? (await places.addDoc(rows[0].rowId, '## メモ'))
const { markdown } = await readDoc(docId) // カードに冒頭を表示します
openDoc(docId) // 開いて人が読み書きします。戻るとアプリに戻ります
```

アプリは本文を変更できません。変更するには`openDoc`を使います。文書のタイトルは、その行の最初の列の値です。公開リンクの訪問者には`docId`がありません。

## ファイル

どのアプリにも、ファイルライブラリに専用のフォルダが1つあります。最初にアップロードしたときに自動で作られます。人はファイルライブラリで中を見られ、ファイルの名前の変更、移動、削除もできます。

| やりたいこと | 書き方 |
|---|---|
| アップロード | `await files.upload(file, { folder: '写真', onProgress })`。返ってきた`id`をファイル列に書き込む |
| 一覧の表示と自動更新 | `useFiles({ folder: '写真' })` |
| 名前の変更、削除 | `files.rename(id, name)`、`files.remove(id)` |
| 1枚の表示 | `<Image src={fileUrl(photo)} alt={photo.name} />`。`@aina/ui`からimportする。たくさんあるときは`Gallery` |
| 自分で書いた`<img>`の写真 | `fileUrl(photo, { size: 'small' })`。大きく見るときは`large`。`Image`と`Gallery`は自分で選ぶ |
| ダウンロード | `<ButtonLink href={fileUrl(photo, { download: true })}>ダウンロード</ButtonLink>` |

写真を選んでアップロードし、行に書き込んで一覧に表示する例：

```tsx
import { database, fileUrl, files, links, type Me, me, useRows } from '@aina/sdk'
import { FileDrop, Gallery, Loading, Notice, Page, Progress, Stack } from '@aina/ui'
import { useEffect, useState } from 'react'

// aina.jsonのwriteに書く。「写真」はファイル列。
const trips = 'nd_…'

export function App() {
  const { data, error } = useRows(trips)
  const [person, setPerson] = useState<Me | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    void me().then(setPerson)
  }, [])

  const add = async ([photo]: File[]) => {
    if (!photo) return
    setProblem('')
    setProgress(0)
    try {
      const saved = await files.upload(photo, {
        folder: '写真',
        onProgress: (sent, total) => setProgress(total ? (sent / total) * 100 : 100),
      })
      await database(trips).insert({ 名前: photo.name, 写真: [saved.id] })
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
    setProgress(null)
  }

  const photos = data?.rows.flatMap((row) =>
    links(row.cells['写真']).map((photo) => ({ src: fileUrl(photo), alt: String(row.cells['名前'] ?? photo.name) })),
  )
  return (
    <Page title="旅行の写真">
      <Stack>
        {person?.canWrite ? (
          <FileDrop accept="image/*" disabled={progress !== null} onFiles={add}>
            ここに写真をドラッグ
          </FileDrop>
        ) : null}
        {progress === null ? null : <Progress label="アップロードの進み具合" value={progress} />}
        {problem || error ? <Notice tone="danger">{problem || error?.message}</Notice> : null}
        {photos ? <Gallery label="写真" images={photos} /> : error ? null : <Loading of="cards" />}
      </Stack>
    </Page>
  )
}
```

- 一度に何枚も選べるようにするには、`FileDrop`に`multiple`を付け、`await Promise.all(photos.map((f) => files.upload(f)))`と書きます。SDKが順番に送ります。
- 同じ名前のファイルは両方とも残り、あとのほうが「名前 (2)」になります。元の内容を置き換えるには`replace: true`を付けます。人は以前のバージョンも見られます。
- キャンセルには`AbortController`を使い、`signal`を`upload`に渡します。
- フォルダの名前と場所は、人が変えることがあります。コードではサブフォルダだけを使い、外側のフォルダの名前を直接書かないでください。
- SVGとHTMLはダウンロードしかできず、画面には表示できません。
- 共有リンクで開いたゲストがこのアプリのファイルを読むには、オーナーの同意が必要です。同意を求める一覧にファイルが出るのは、アプリが最初のファイルを保存したあとです。そのため、オーナーはアプリの「開ける人」をもう一度開く必要があります。それまでは`useFiles`の`error.code`が`not_found`になり、ファイル列は空です。故障として扱わず、画面に「ファイルの閲覧はまだ許可されていません」と表示してください。

## スプレッドシート

```tsx
import { readSheet, sheetTabs, writeSheet } from '@aina/sdk'

const budget = 'nd_…'
const [tab] = await sheetTabs(budget)
const { values } = await readSheet(budget, tab.name, 'A1:B10')
await writeSheet(budget, tab.name, 'B2:B3', [[12000], ['=B2*2']])
```

- `values`の行数と列数は、範囲と同じにします。`=`で始まるものは数式になり、`null`はセルを空にします。
- 書き込む前に読み取ってください。読み取ったあとに、ほかの人がそのセルを変更したか行を挿入していると、`code`が`conflict`のエラーになり、何も書き込まれません。読み取り直してから、どこに書くかを決めます。
- 1行ずつ増えていくデータは、スプレッドシートではなくデータベースに置きます。

## 画面

`@aina/ui`のコンポーネントを使い、ボタン、フォーム、ダイアログ、表、グラフを自作しないでください。Ainaの画面と同じ部品で、ダークモード、スマートフォン、キーボード、スクリーンリーダーに対応済みです。コンポーネントの一覧とダッシュボードのサンプルは`read_skill`の`app-ui`の付属ファイルに、各propsの説明は`types/aina-ui.d.ts`にあります。

- いちばん外側には`Page`を使います。スタイルは自動で読み込まれるので、CSSのimportは不要です。
- 見た目は`aina.json`の`look`に書きます。例：`{ "style": "tool", "color": "teal" }`。書かないとビルドに失敗し、公開できません。選び方はskill `app-ui`にあります。
  - `style`は必須で、`tool`、`story`、`poster`のどれかです。`density`には`compact`か`roomy`を書けます。ふだんは書きません。
  - `color`に書ける名前は「カバー」と同じで、カラーコードは使えません。書かなければ`cover.color`を使い、どちらもなければAinaが1色を選んで固定します。
  - コンポーネントでできるところでは、色、文字の大きさ、余白を自分で書かないでください。そうすれば、`look`を変えるだけでアプリ全体が変わります。
  - 以前のアプリには`look`がありません。新しいバージョンを公開するには、先に`app-ui`の「以前のアプリを新しいスタイルにする」に沿って、すべての画面を書き直します。公開版はそのまま使えます。
  - 自作したボタン、入力欄、表、ダイアログ、自分で書いた色は、pushのあとに一覧で出ます。注意だけで、公開は止まりません。コンポーネントと変数に置き換えてください。アプリの主役に合うコンポーネントがないときは自分で描いてよく、その分の注意は無視してかまいません。
  - `aina-dev`は作業フォルダの`look`を使うので、先にpushする必要はありません。読み取れないときや間違っているときは、直すまで`tool`で表示します。
- アイコンは2種類あります。ボタンと操作には`import { Plus } from 'lucide-react'`を使います。もの（カテゴリ、場所、一覧の1行）を表すには、`@aina/ui`の`<AinaIcon name="map-point" />`を使います。名前はプロジェクトのアイコンと同じです。どちらもコンポーネントにそのまま入れ、大きさは指定しません。アイコンやその中の線を`opacity`で薄くせず、`var(--aina-icon)`を使ってください。
- 自分のCSSでは、`--aina-`の変数を使います：`--aina-ink`、`--aina-ink-muted`、`--aina-paper`、`--aina-line`、`--aina-accent`、`--aina-danger`、`--aina-space-1`から`5`、`--aina-radius-s`、`m`、`l`。ダークモードでは自動で切り替わります。classの名前を`aina-`で始めないでください。
- ライトモードとダークモードはAinaに合わせて変わります。切り替えを自分で作らないでください。
- `alert()`と`confirm()`は使わず、`toast()`と`ConfirmDialog`を使います。
- インラインスタイルには、止められるものと使えるものがあります。HTML文字列の中の`style="…"`、`<style>`、`setAttribute('style', …)`は効きません。Reactの`style={{ }}`と`el.style`は使えます。ライブラリに渡すHTML文字列（地図のマーカー、ツールチップ）も同じなので、classか、自分で作った要素を渡してください。

## カバー

アプリには1200×630のカバー画像が1枚付きます。プロジェクトのトップページと、共有リンクのプレビューに表示されます。何も書かなくても、名前とアイコン、`look`の色からAinaが描きます。スマートフォンのホーム画面に追加したアイコンも同じ色になります。

変えるときは`aina.json`に`cover`を加えます。どの項目も省略できます：

```json
{ "read": [], "write": [], "cover": { "template": "points", "color": "teal", "line": "毎日の行き先と費用をみんなで決める", "points": ["毎日の予定", "割り勘", "持ち物リスト"] } }
```

- `template`：`bold`（濃い背景に大きなアイコン。既定）、`plain`（淡い背景）、`points`（右側に要点を並べる）。`points`を書くと、自動で3つ目になります。
- `color`に書けるのは次の名前だけです：{{coverColors}}。テーマに合うものを選びます。カラーコードは使えません。カバーを画面と違う色にするときだけ書きます。
- `line`は紹介の1文で、最大{{coverLine}}文字です。`points`は短い語句を最大{{coverPoints}}個、それぞれ{{coverPoint}}文字までです。半角の英数字は0.5文字と数えます。
- **カバーは公開されます**：共有リンクを知っている人にも、チャットアプリにも見えます。アプリで何ができるかを書き、データの内容、人の名前、金額は書かないでください。
- カバーはバージョンごとのもので、公開すると切り替わります。pushしたら、`get_app`に`"cover": "preview"`を付けて仕上がりを確認します。

テンプレートで足りないときは、アプリのフォルダに`cover.html`を置いて自分で描きます。テンプレートだけで十分きれいなので、特に考えがなければ描かないでください。

```html
<div style="position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:16px;width:1200px;height:630px;box-sizing:border-box;padding:72px 84px;background:#0b5257;color:#ffffff">
  <img src="icon:map-point#0f8088" style="position:absolute;right:-60px;top:-60px;width:460px;height:460px">
  <div style="position:relative;font-size:112px;font-weight:800;line-height:1.15">京都旅行</div>
  <div style="position:relative;font-size:38px;color:#e6f5f5">毎日の行き先と費用をみんなで決める</div>
</div>
```

- いちばん外側の要素は、必ず幅1200px、高さ630pxにします。レイアウトにはflexかgridを使い、スタイルは`style`か`<style>`に書きます。
- 画像は、このフォルダにあるPNG、JPEG、WebP、SVGを相対パスで指定します。最大{{coverPictures}}枚、合計{{coverPicturesMB}} MBです。アイコンは`icon:名前#色`と書きます。名前はプロジェクトのアイコンと同じです。外部のURLとファイルライブラリのファイルは使えません。
- スクリプトは実行されません。縦書き（`writing-mode`）と段組み（`columns`）は効きません。フォントは内蔵の1種類だけで、日本語、中国語、英語、絵文字があります。韓国語はありません。
- 画像に重ねる文字には`position:relative`を付けます。付けないと画像に隠れます。
- 描けなかったときも、バージョンはそのまま公開され、カバーはテンプレートになります。理由はpushの出力と`get_app`に出ます。
- 名前は画像の一部です。アプリの名前を変えたら、`cover.html`も直してください。

## URL

アプリは`<AinaのURL>/app/<名前>/`で開きます。プレビューでは、そのあとに`preview/<バージョン番号>/`が付きます。

- ページの切り替えには、`#/settings`のようなURLを使うのがいちばん簡単です。どのブラウザでも使え、再読み込みしても同じページに戻ります。
- `history.pushState`を使うときは、パスを`document.baseURI`のあとにつなげます。`/settings`とは書かないでください。なお、Safariではページを切り替えてもURLは変わりません。
- 自分の画像とフォントはimportで使い、URLを自分で組み立てないでください。

## 使えるもの

- 最初から使えるもの：`react`、`react-dom`、`@aina/sdk`、`@aina/ui`、`lucide-react`。バージョンはAinaが決めます（React {{react}}）。package.jsonとlockfileは見ないので、別のバージョンをインストールしても使われません。型と`typescript`も最初から使えるので、どれも`package.json`に書く必要はありません。古いリポジトリにまだ書いてあるときは削除できます。`pnpm remove react react-dom @types/react @types/react-dom lucide-react typescript`を実行し、`bun run typecheck`で確かめてから、`package.json`と`pnpm-lock.yaml`をコミットします。
- ほかのnpmパッケージ：リポジトリのルートで`pnpm add <パッケージ名>`を実行し、`package.json`と`pnpm-lock.yaml`を一緒にコミットします。Ainaはlockfileのとおりにダウンロードしてバンドルします。`aina-dev`も同じlockfileを使うので、バージョンの違いは起きません。
  - Ainaのターミナルでは、サイトの許可もログインもなしでインストールできます。できるのはパッケージのダウンロードだけで、公開と検索はできません。失敗したときは、出力の`[Aina]`で始まる行に理由があります。
  - Ainaはスクリプトを一切実行しません。pnpmも、パッケージのインストールスクリプトを既定で実行しません。ブラウザ用のパッケージなら、ほとんどの場合は不要です。
  - 使えるのは、npmで公開されているブラウザ用のパッケージだけです。Nodeの組み込みモジュールが必要なもの、ネイティブモジュール、git、ローカルのパスは使えません。どれが原因かは、ビルドのエラーに書かれます。
  - パッケージのCSSは自分でimportします：`import 'leaflet/dist/leaflet.css'`。フォントと画像も一緒にバンドルされます。
  - グラフ、表、ダイアログ、日付は、先に`@aina/ui`にないか確認してください。パッケージが少ないほど、アプリは速く開きます。
- TypeScript、JSX、CSS（`*.module.css`を含む）、JSON、画像、フォント、音声、動画。相対パスでimportします。tsconfigのpathsには対応していません。`.wasm`（リポジトリとパッケージのもの）をimportできるのはバックエンドだけで、Workersと同じように`WebAssembly.Module`になります。自分でコンパイルするパッケージにはバイト列が必要です。`import bytes from '….wasm' with { type: 'bytes' }`と書くと`Uint8Array`になります。型チェックは`.wasm`を知らないので、そのimportの上に`// @ts-expect-error`と書きます。
- コード、スタイル、フォントは外部から読み込めません。リポジトリに入れてください。画像とデータを外部から取得するときは、「外部サイトへの接続」を見てください。
- worker、service worker、iframe、`eval`、HTMLのインラインscriptは使えません。自分で新しいウィンドウを開いたり、ページ全体を別のURLに移動させたりもできません。ほかのサイトへのリンクは、「外部リンク」を見てください。
- `localStorage`と`sessionStorage`は再読み込みすると消え、CookieとIndexedDBは使えません。残しておくものはデータベースに書き込みます。
- クリップボードへのコピー、ダウンロード、ファイルの選択は、人がボタンを押したときにしかできません。
- 画像をcanvasに描いてから読み出すときは、`<img>`に`crossOrigin="anonymous"`を付けます。

## 上限

npmパッケージは、依存しているものも含めて最大{{packages}}個、圧縮後の合計で{{packagesMB}} MBまでです。1回のpushは{{pushMB}} MBまで、リポジトリ全体は{{files}}ファイル、{{repoMB}} MBまで、1ファイルは{{fileMB}} MBまで、ビルドは{{buildSeconds}}秒までです。シンボリックリンク、submodule、Git LFSは使えません。受け付けるのはmainだけで、強制pushはできません。

## 作業の流れ

1. `run_command`が使えるときは、Ainaの中で直接変更します。このリポジトリは`~/app`にあり、`git pull`、`git push`、`pnpm add`にログインは不要です。使えないときは、`get_app`の`repo`から自分のコンピューターにcloneします。`get_app`の`howTo`に従ってください。
2. コードを変更し、`bun run typecheck`、`git commit`、`git push`の順に実行します。pushすると公開されるので、書きかけのものはpushしないでください。使われている画面と入れ替える前に見る方法は、skill `debug-app`の「公開する前に見る」にあります。pushの出力には、ビルドの結果と、公開されたかどうかが書かれます。エラーにはファイルと行番号が付きます。ビルドに失敗しても、前のバージョンはそのまま使えます。公開の前には復元ポイントが自動で作られます。作れないときは公開されず、前のバージョンがそのまま使えます。オーナーにストレージの空き容量を確認してもらってください。
   画面を見てもらいながら変更するときは、`~/app/apps/<名前>`で`aina-dev`を実行し、`get_app`の`devUrl`を開いてもらいます。保存するとすぐに画面が更新されます。データは読み取りだけです。`aina.json`を変えたときは、先にpushしないと反映されません。`look`だけは不要です。設定はAinaが用意しているので、`vite.config`は書かないでください。
3. MCPの`get_app`で、バージョン、ビルドのエラー、アプリの実行中のエラーを見ます。
4. すぐに自分で一度試します。持ち主がブラウザの使用を許可していれば、`browser_open`の`app`に`{ "nodeId": "このアプリのID", "version": "preview" }`を指定します。画面は`browser_read`で、コンソールとリクエストは`browser_devtools`で見ます。エラーの場所は、リポジトリのファイル名と行番号で出ます。
5. 公開したバージョンが壊れていたら、先に`publish_app`に`number`を付けて前のバージョンに戻し、それから手順2に戻ります。
6. pushの出力に、このバージョンは公開されていないと書かれていたら、`publish_app`でメッセージを残し、応答の`url`をプロジェクトのオーナーに渡します。

Ainaのビルドでは型を確認しません。pushの前に`bun run typecheck`を実行してください。`~/app`では、最初から使えるパッケージだけなら、先に何かをインストールする必要はありません。`git pull`でほかの人が追加したパッケージが増えたときだけ、`pnpm install`を実行してください。

### 自分のコンピューターで型をチェックする

自分のコンピューターには、最初から使えるパッケージがありません。リポジトリの1つ上のフォルダにインストールし、リポジトリには追加しないでください：

```sh
cd ..
pnpm add typescript@7 @types/react@19 @types/react-dom@19 lucide-react@{{lucide}}
```

- 1つ上のフォルダには`package.json`と`node_modules`が作られるので、このリポジトリ専用のフォルダにします。`npm install`や`bun add`でもインストールできます。
- そのあと、リポジトリで`bun run typecheck`か`npm run typecheck`を実行します。`pnpm run`では、1つ上のフォルダの`tsc`が見つかりません。
- リポジトリでほかのnpmパッケージを使っているときは、リポジトリでも`pnpm install`を実行します。
