---
name: app-data
description: アプリでデータを読み書きするときに間違えやすいこと。読み取り方の選び方、合計、リレーション、ファイル、ほかの人が同時に変更しているとき。
---

# アプリでのデータの読み書き

先に、リポジトリの`AGENTS.md`の「データベースの読み書き」を読んでください。ここには、そこにないことだけを書いています。各関数の詳しい説明は`types/aina-sdk.d.ts`にあります。Ainaの更新後は、付属の[aina-sdk.d.ts](aina-sdk.d.ts)が正しい内容です。違っていたら、ファイルごと置き換えてください。

## 読み取り方を選ぶ

| やりたいこと | 使うもの |
|---|---|
| 1つのテーブルの行を表示し、変わったら更新する | `useRows()` |
| 合計、グループ化、複数のテーブルの結合 | `sql()`。`watch()`で再検索する |
| ボタンを押したときに1回だけ検索する | `query()` |
| ユーザーがアップロードする写真やファイル | `useFiles()`、`files.upload()`。このアプリ専用のフォルダに保存され、宣言は不要 |
| ファイルライブラリに元からあるファイル | `listFiles()`。読み取りのみ。`aina.json`に`files`が必要。バックエンドで中身を読むには`env.readFile` |
| 人がレイアウトを整えたスプレッドシート | `readSheet()`、`writeSheet()` |
| ドキュメントの内容 | `readDoc()`。読み取りのみ |
| 行の本文（カードから文書を開くかんばん） | 行の`docId`、`addDoc()`、`readDoc()`、`openDoc()`。書き方は`AGENTS.md`の「行の本文」 |

人が記録したり変更したりするデータは、スプレッドシートではなくデータベースに置きます。写真やファイルは別にアップロードし、`id`をその行のファイル列に書き込みます。

## 合計はSQLで

`useRows()`が返すのは、既定で100行、最大500行です。`rows`を自分で足し合わせると、行が増えたときに合計が少なくなります。

```tsx
import { type AinaError, sql, watch } from '@aina/sdk'
import { useEffect, useState } from 'react'

const trip = 'nd_…'

/** それぞれが払った金額。「支払った人」はリレーション列で、「同行者」テーブルにつながる。 */
const paidByPerson = `
  SELECT p."名前", SUM(e."金額") AS total
  FROM "同行者" p
  JOIN "支出" e ON p._row_id IN (SELECT value FROM json_each(e."支払った人"))
  GROUP BY p._row_id
  ORDER BY total DESC`

export function usePaid() {
  const [paid, setPaid] = useState<{ name: string; total: number }[] | null>(null)
  const [error, setError] = useState<AinaError | null>(null)
  useEffect(() => {
    const load = () =>
      sql(paidByPerson).then(
        ({ rows }) => setPaid(rows.map(([name, total]) => ({ name: String(name ?? ''), total: Number(total) }))),
        setError,
      )
    void load()
    return watch([trip], load)
  }, [])
  return { paid, error }
}
```

- 先に、MCPの`query_sql`で同じ文を試します。実際の結果を確認してからコードに書いてください。
- `"データベース"."テーブル"`と書く必要があるのは、`aina.json`で複数のデータベースを宣言していて、同じ名前のテーブルがあるときだけです。
- 1回に返るのは最大500行です。`more`が`true`なら、まだ続きがあります。

行を一覧する画面でも、取得しきれなかった場合の処理が必要です。`total`が`rows`の数より多いときは、そのことを人に伝えるか、`filter`と`offset`で分けて取得してください。

## 値

- 値のない列は`cells`に含まれません。チェックの入っていないチェックボックスも同じです。`cells.支払済み`は`undefined`になり得るものとして扱ってください。
- 数値の列が受け付けるのは数値だけです。フォームから得られるのは文字列なので、先に`Number()`で変換します。
- 日付を`toISOString()`で作らないでください。UTCになるため、日本では朝9時より前だと前日の日付になります。`new Date().toLocaleDateString('sv')`を使います。
- 単一選択と複数選択に、存在しない選択肢を書き込むと受け付けられません。人が選択肢を追加できるようにするには、書き込むときに`addOptions`を指定します。
- リレーション列の絞り込みには`contains`を使い、`value`には相手の行のIDではなく名前を指定します。
- リレーションの相手の行が削除されると、その分がセルから消えるだけで、エラーにはなりません。金額などを計算するときは、「支払った人」が空の場合も処理してください。

## 書き込み

- `update()`には、変更した列だけを渡します。行全体を送り返すと、ほかの人が変更したばかりのセルを上書きしてしまいます。
- 新しい値が元の値によって決まるとき（1を足す、切り替える、リストから1つ外す）は、`change()`を使います。先に読み取ってから`update()`を呼ばないでください。
- 複数の行をまとめて成功させたいときは、`write()`を1回だけ使います。複数のテーブルなら`writeTables()`です。`insert()`を繰り返し呼ばないでください。データベースをまたぐと、まとめて成功させることはできません。1つのアプリのテーブルは、同じデータベースに置いてください。
- `code`が`conflict`のエラーが返ったら、`message`を表示し、新しい内容を見てもらってから、もう一度押してもらいます。同じ内容を自動で送り直さないでください。
- 画面には`useRows()`のデータをそのまま使い、書き込んだばかりの値を別のstateに持たないでください。ほかの人の変更が隠れ、拒否されたときも元に戻りません。
- 書き込みはどれもAinaで元に戻せるので、「元に戻す」や操作履歴を作る必要はありません。ただし、削除の前には必ず確認してください。

## 必要なデータだけを宣言する

`aina.json`で宣言したものは、画面に出ていなくても、アプリを開ける人なら全員が読めます。オーナーがアプリをリンクで開けるようにしたときも同じで、データベースのすべてのテーブルが対象です。`files`を`true`にすると、ファイルライブラリ全体が対象になります。自分でアップロードしたファイルしか使わないなら、オンにしないでください。全員に見せてはいけないデータは、別のデータベースに置きます。

## バックエンドでモデルを動かす

バックエンドでは`onnxruntime-web`でONNXモデルを動かせます。画像の分類や数値の予測などです。`pnpm add onnxruntime-web`（1.24.3以上）を実行し、モデルは人にファイルライブラリへアップロードしてもらい、`aina.json`に`"files": true`と書きます。

```ts
import type { Backend, BackendData } from '@aina/sdk'
import * as ort from 'onnxruntime-web/wasm'
// @ts-expect-error 型チェックは .wasm を知らない
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm' with { type: 'bytes' }

// この .wasm は共有メモリの最大値を 4 GB と宣言していて、バックエンドには出せないので下げる。単位は 64 KB で、8192 は 512 MB。
const Memory = WebAssembly.Memory
WebAssembly.Memory = class extends Memory {
  constructor(d: WebAssembly.MemoryDescriptor) {
    super(d.shared ? { ...d, maximum: Math.min(d.maximum ?? 8192, 8192) } : d)
  }
}
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmBinary = wasm

let session: ort.InferenceSession | undefined
async function loaded(env: BackendData) {
  if (session) return session
  const { files } = await env.listFiles({ query: 'model.onnx' })
  const file = files.find((f) => f.name === 'model.onnx')
  if (!file) throw new Error('model.onnx is not in the library')
  const model = new Uint8Array(await (await env.readFile(file)).arrayBuffer())
  session = await ort.InferenceSession.create(model)
  return session
}

export default {
  async fetch(request, env) {
    const { values } = (await request.json()) as { values: number[] }
    const model = await loaded(env)
    const input = new ort.Tensor('float32', Float32Array.from(values), [1, values.length])
    const outputs = await model.run({ [model.inputNames[0]!]: input })
    return Response.json(Array.from(outputs[model.outputNames[0]!]!.data as Float32Array))
  },
} satisfies Backend
```

- 管理者に「設定」の「アプリのバックエンド1プロセスのメモリ」を2048にしてもらいます。既定の512 MBでは読み込みもできず、pushするとビルドエラーになります。
- この実行環境を入れると、バンドルしたバックエンドは約19 MBになります（上限は25 MB）。`.wasm`はバイト列として一度だけimportします。
- 作ったsessionはモジュールの変数に置きます。同じプロセスへの次のリクエストは読み直しません。しばらく使わないプロセスは終了し、次に読み込み直します。
