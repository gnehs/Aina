---
name: app-ui
description: アプリの画面の作り方。使えるコンポーネント、レイアウトの組み方、どの画面にも必要な状態、画面の文章の書き方、以前のアプリを新しいスタイルにする方法。
---

# アプリの画面

`@aina/ui`のコンポーネントを使います。ルールは、リポジトリの`AGENTS.md`の「画面」にあります。

| 知りたいこと | 読むもの |
|---|---|
| どんなコンポーネントがあるか。それぞれに1行の例付き | 付属の[components.md](components.md)。コードを書く前に読む。ここにあるものは自作しない |
| 1つのコンポーネントのすべてのprops | リポジトリの`types/aina-ui.d.ts`、または付属の[aina-ui.d.ts](aina-ui.d.ts) |
| 合計、グラフ、予算を並べた1ページ分のコード | 付属の[dashboard.tsx](dashboard.tsx) |
| 地図 | 付属の[maps.md](maps.md)。例は[map.tsx](map.tsx)です。インストールも`sites`への記入も不要です |

アプリの言語が台湾の中国語でないときは、`src/main.tsx`の1行目に言語を書きます。日本語なら`document.documentElement.lang = 'ja'`です。これで、`@aina/ui`が表示する文字、日付、数字も日本語になります。新しいアプリのテンプレートは中国語なので、画面の文字もすべて置き換えてください。

## スタイルを選ぶ

コードを書く前に選び、`aina.json`の`look`に書きます。何をするために開くアプリかで決めます：

| どんなアプリか | `style` |
|---|---|
| 何度も開いて作業する：家計簿、在庫、名簿、予約 | `tool` |
| 読む：旅程、レシピ、ノート、作品集 | `story` |
| 招待やイベント：パーティー、展覧会、参加申し込み | `poster` |

- 迷ったら`tool`にします。
- 1つの画面で多くのデータを見比べるなら、`"density": "compact"`を加えます。内容が少なく、ゆっくり見るものは`roomy`です。それ以外は書きません。
- `story`と`poster`でメインの画像があれば、`Page`の`cover`に入れます。合う画像がなければ入れません。関係のない画像で埋めないでください。

## 以前のアプリを新しいスタイルにする

ビルドで`aina.json`に`look`がないと言われたとき、またはユーザーに新しい見た目にするよう頼まれたときに行います。`look`を1行加えるだけでは足りません。すべての画面を今のコンポーネントで書き直します。画面が変わることを先にユーザーに伝え、付属の[restyle.md](restyle.md)のとおりに進めてください：

```json read_skill
{ "skill": "app-ui", "file": "restyle.md" }
```

## コンポーネントを選ぶ

| やりたいこと | 使うもの |
|---|---|
| ある種類、状態、場所のものだけを見る | `FilterBar`。選択肢がいくら多くても1行に収まる |
| 続いた日付から、1日ずつ見る | `DateBar`。最初は自動で今日が選ばれる |
| 同じデータの見せ方を切り替える | 2〜4種類なら`SegmentedControl`。中身がまるごと違うなら`Tabs` |
| 時間の順に並べる予定や記録 | `Timeline`。時刻は`time`に渡す |
| たくさんの写真 | `Gallery`。拡大と前後の移動は対応済み |
| 横に並べて見せる写真やおすすめのカード | `Carousel`。全部を見せたいなら`Grid` |
| 1枚の画像 | `Image` |
| 人の一覧：メンバー、支払った人、予約した人 | どの名前の前にも`Avatar`を置く。`ListItem`の`icon`か、表の最初の列に入れる |
| 50件を超える一覧 | 最初は50件だけ表示し、下に`LoadMore`を置く。書き方は下にある |
| 一覧の中で数を直接変える | `NumberStepper`に`onSave`を付け、`ListItem`の`actions`に入れる |
| 1人分、1件の注文の中に、いくつもの品目がある | 1件を1枚の`Card`にし、中は`DetailList`で1品目1行、最後に合計。小さな文字で1行につなげない |
| 1件の明細、小計、送信前の確認 | `DetailList`。件数が多ければ`Table` |
| 1件ずつ続けて明細を見る | `ListItem`や`Table`の行を押したときに`Detail`を置き、`Aside`で包む。広い画面では一覧の横に並ぶ |
| 今どのステップか | `Steps` |
| 何種類もの項目を入力する：予約、参加申し込み、申請 | ステップに分け、1つのステップでは1種類だけを聞く。最後のステップで、`DetailList`に全部を表示する。上に`Steps`を置く |
| 全員が読むわけではない長い文章 | `Collapsible` |
| 小さなラベル、小見出し | `Badge`、`Section`。自作しない |

フォームの中では：

| 入力するもの | 使うもの |
|---|---|
| 1つ選ぶ | 4つまでは`SegmentedControl`、文字が長めなら`RadioGroup`、10個までは`Select`、それより多ければ`SearchSelect` |
| いくつも選ぶ | `SearchSelect`に`multiple`を付ける |
| 1日 | `DateInput` |
| いつからいつまで | `DateRangeInput`を1つ。`DateInput`を2つ並べない。2つの欄の名前は`startLabel`と`endLabel`で変えられる |
| 数量、人数 | `NumberStepper`。金額は`Input`に`inputMode="decimal"`を付ける |
| 評価の点数 | `Rating`。フォームの外では`onSave`を使い、押したらすぐ保存する |

**絞り込みに`Button`を並べないでください。** スマートフォンでは何行にも折り返し、操作なのか絞り込みなのかも区別できません。

日付と絞り込みを一緒に使うときは、`FilterBar`に`options`を渡します。`data`を渡すと、選んだ日ではなく、すべての日を合わせた件数が表示されてしまいます：

```tsx
import type { Row } from '@aina/sdk'
import { DateBar, FilterBar, Stack } from '@aina/ui'
import { useState } from 'react'

export function Bookings({ rows }: { rows: Row[] }) {
  const [day, setDay] = useState('')
  const [kind, setKind] = useState<string | null>(null)
  const shown = rows.filter((r) => r.cells['日付'] === day && (!kind || r.cells['メニュー'] === kind))
  return (
    <Stack>
      <DateBar label="日付" dates={rows.map((r) => r.cells['日付'])} value={day} onChange={setDay} />
      <FilterBar label="メニュー" options={['カット', 'カラー']} value={kind} onChange={setKind} />
      {shown.length}件
    </Stack>
  )
}
```

一覧を絞り込めるようにするときは、一度に500件を読み取り、画面で絞り込んでから切り出します。こうすると、まだ表示していないものも絞り込みから漏れません：

```tsx
import type { Row } from '@aina/sdk'
import { FilterBar, List, ListItem, LoadMore, Stack } from '@aina/ui'
import { useState } from 'react'

export function Books({ rows }: { rows: Row[] }) {
  const [state, setState] = useState<string | null>(null)
  const [count, setCount] = useState(50)
  const found = rows.filter((r) => !state || r.cells['ステータス'] === state)
  return (
    <Stack>
      <FilterBar label="ステータス" data={{ columns: ['ステータス'], rows }} column="ステータス" value={state} onChange={setState} />
      <List label="本">
        {found.slice(0, count).map((r) => (
          <ListItem key={r.rowId} title={String(r.cells['タイトル'] ?? '')} />
        ))}
      </List>
      <LoadMore shown={Math.min(count, found.length)} total={found.length} onLoadMore={() => setCount(count + 50)} />
    </Stack>
  )
}
```

## レイアウト

ほとんどの人はスマートフォンで開きます。まず幅390pxで考えてください。

- 開いてすぐ目に入るところに、いちばん知りたい数字または一覧と、いちばんよく行う操作を置きます。家計簿なら、支出の合計と「支出を追加」です。
- いちばんよく行う操作は、`Page`の`actions`に`variant="primary"`で置きます。1つの画面に1つだけです。
- フォームは`Dialog`に入れ、押したときだけ開きます。閉じると入力は消えるので、自分でリセットする必要はありません。予想できるものは先に入れておきます：今日の日付、前回使ったカテゴリ、選択肢が1人しかいないときのその人。
- 人に読んでもらう説明、ルール、注意は、画面に表示します。`readDoc()`でドキュメントから読み込んでください。「ドキュメントをご覧ください」とは書きません。アプリを開いた人に、そのドキュメントが見えるとは限らないからです。
- 選んだ条件に合うものを探す画面（おすすめ、マッチング、手元の材料で作れるもの）では、1つでも条件に合えば表示し、合う数が多い順に並べ、それぞれに何が足りないかを書きます。「足りないのは1つか2つまで」のような線引きはしないでください。選んだ条件が少ないと、何も表示されなくなります。
- ステップに分けたときは、送信したあとに完了画面を表示したままにします。何を保存したかを書き、「続けて入力」のボタンを置いてください。`toast()`だけだと、見逃した人がもう一度送信します。
- めったに変えないもの（メンバー、為替レート、設定）は別のページに置き、`Nav`で切り替えます。
- `Table`を使うのは、いくつもの列の数字を見比べるときだけです。ほかの一覧には`List`を使います。1行が1人を表すとき（メンバー、注文、分担）は、`icon`に`<Avatar name={…} />`を渡します。行が多いときは、日付やカテゴリごとに`Section`に分け、それぞれに小計を付けてください。
- 数字には`Stat`を使い、いくつもあるときは`<Grid phoneColumns={2}>`に入れます。大きさを比べるなら`BarChart`、変化を見るなら`LineChart`です。グラフには、`useRows()`と`sql()`の結果をそのまま渡せます。
- いちばん知りたい金額と時刻は、`title`、`time`、`Stat`のどれかに入れます。灰色の小さな文字になる`meta`には入れないでください。
- 自分で組んだレイアウトでは、長い文字に`min-width: 0`と`overflow-wrap: anywhere`を付けます。

## どの画面にも必要な状態

| 状態 | 作り方 |
|---|---|
| 読み込み中 | `data`が`null`で`error`もないときは、`Loading`を置く。`of`は、内容に近い形を選ぶ：`list`、`cards`、`stats`、`text`。読み取り直すあいだは、元の内容を残す |
| 空 | `EmptyState`：まだ何がないのかを1文で書く。イラストは置かず、機能の説明もしない。書き込める人には、最初の操作のボタンも表示する |
| 読み取りの失敗 | `Notice`に`error.message`を表示する。人に向けて書かれた文なので、そのまま使える |
| 保存中 | `Form`の`onSubmit`でPromiseを返すと、終わるまで二重に送信されない。ほかのボタンには`busy`を使う |
| 保存の失敗 | フォームの中なら、`Notice`に`message`を表示する。ダイアログは閉じず、入力した内容を残す。一覧での操作なら`toast()`を使う |
| 読み取りのみ | `canWrite`が`false`なら、書き込みのボタンを表示しない |
| 削除 | `ConfirmDialog`で、どれを削除するのかを書く |

## エラーも出ずにブロックされるもの

- `<style>`タグとCSS-in-JSは効きません。スタイルはCSSファイルに書いてimportします。Reactの`style={{ }}`は使えます。
- 位置情報、カメラ、マイクは使えません。ユーザーに頼まれたら、先に「できない」と伝えてください。動かないものを作らないでください。
- 外部の画像と外部のAPIは、先に宣言が必要です。方法は、リポジトリの`AGENTS.md`の「外部サイトへの接続」にあります。地図は外部サイトが不要です。付属の[maps.md](maps.md)を見てください。
- 状態を更新する関数の中で`e.currentTarget`を読まないでください。そのときにはもう`null`になっていて、画面全体が真っ白になります。先に`const { value } = e.currentTarget`と取り出し、`value`を使います。

## 文章

- 説明とメッセージは「です・ます」で書きます。「〜することができます」は「〜できます」に、「〜させていただきます」は「〜します」にします。
- ボタンには、何をどうするかを書きます：「支出を追加」「メンバーを招待」。「OK」「送信」「確定」だけのボタンは作らず、1つの画面に同じ文字のボタンを2つ置かないでください。
- ボタン、見出し、ラベルの最後に「。」は付けません。「！」や「♪」で盛り上げないでください。
- 句読点は「、」「。」、かっこは全角にします。英数字は半角で書き、日本語との間にスペースを入れません：「残り3件」。
- 表記をそろえます：「ユーザー」と「ユーザ」、「メンバー」と「参加者」を混ぜない。「下さい」「出来る」「致します」は、ひらがなで書きます。
- 画面で操作のしかたを説明しないでください。説明がないとわからないなら、レイアウトを変えます。
- 数字には単位を付け、`formatNumber()`で表示します。`money`は台湾ドルです。円は自分で関数を渡します：`(n) => n.toLocaleString('ja-JP') + '円'`。
- 日付は、見出しと文の中では「4月1日（水）」、ボタン、小さな文字、表の中では「4/1（水）」と書きます。2026-04-01をそのまま表示しないでください。年を書くのは、今年でないときだけです。
- 絵文字をアイコンの代わりに使わないでください。

## pushの前に、コードを見て確認する

- 画面に出る人の名前の前には、すべて`Avatar`がある。
- 50件を超えることがある`List`は、すべて切り出してあり、下に`LoadMore`がある。一度に500件を表示すると、スマートフォンでは動きが重くなる。
- 絞り込みは`FilterBar`、期間は`DateRangeInput`、数量と人数は`NumberStepper`を使っている。ほかの部品を組み合わせて代用していない。
- 短い数字のカードは`<Grid phoneColumns={2}>`に入れてある。
