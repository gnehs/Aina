---
name: app-data
description: APP 读写数据时容易做错的地方：该用哪一种读法、合计、关联、文件，以及有人同时在改的时候。
---

# 在 APP 里读写数据

先读 repo 的 `AGENTS.md`“读写数据库”，这里只写那里没有的。每个函数的完整说明在 `types/aina-sdk.d.ts`。Aina 更新后以附件 [aina-sdk.d.ts](aina-sdk.d.ts) 为准，不同就整份换掉。

## 先选读法

| 要做的事 | 用 |
|---|---|
| 显示一张表的行，有变就更新 | `useRows()` |
| 合计、分组、好几张表接起来 | `sql()`，再用 `watch()` 重查 |
| 按了按钮才查一次 | `query()` |
| 用户上传的照片和文件 | `useFiles()`、`files.upload()`，存在这个 APP 自己的文件夹，不用声明 |
| 文件库里原本就有的文件 | `listFiles()`，只能读，`aina.json` 要有 `files`。后端读内容用 `env.readFile` |
| 人已经排好版面的电子表格 | `readSheet()`、`writeSheet()` |
| 文档的内容 | `readDoc()`，只能读 |
| 数据行的正文（看板的卡片打开一份文档） | 行的 `docId`、`addDoc()`、`readDoc()`、`openDoc()`。写法见 `AGENTS.md` 的“数据行的正文” |

要给人记录和修改的数据放数据库，不要放电子表格。照片和文件另外上传，再把 `id` 写进那一行的文件列。

## 合计用 SQL

`useRows()` 默认只拿 100 行，最多 500。拿 `rows` 自己合计，行数一多就会少算。

```tsx
import { type AinaError, sql, watch } from '@aina/sdk'
import { useEffect, useState } from 'react'

const trip = 'nd_…'

/** 每个人付了多少。“付款人”是关联列，连到“旅伴”这张表。 */
const paidByPerson = `
  SELECT p."名称", SUM(e."金额") AS total
  FROM "旅伴" p
  JOIN "开销" e ON p._row_id IN (SELECT value FROM json_each(e."付款人"))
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

- 先用 MCP 的 `query_sql` 试同一句，看到真的结果再写进程序。
- `aina.json` 声明了好几个数据库、又有同名的表时，才要写 `"数据库"."表"`。
- 一次最多 500 行，`more` 是 `true` 就是没拿完。

列出每一行的画面也要处理没拿完：`total` 比 `rows` 多时告诉人，或用 `filter`、`offset` 分批。

## 值

- 没有值的字段不会出现在 `cells`，没勾的勾选列也是。`cells.已付` 要当成可能是 `undefined`。
- 数字列只收数字。表单拿到的是字符串，先用 `Number()` 转。
- 日期不要用 `toISOString()` 生成，那是 UTC，台湾早上八点前会变成前一天。用 `new Date().toLocaleDateString('sv')`。
- 单选和多选写了不存在的选项会被退回。要让人自己加选项，写入时给 `addOptions`。
- 筛选关联列用 `contains`，`value` 放对方那一行的名称，不是编号。
- 关联到的那一行被删掉后，格子里就少了那一条，不会报错。计算金额这类的东西时，要处理“付款人”是空的情况。

## 写入

- `update()` 只给有改的字段。把整行送回去会盖掉别人刚改的格子。
- 新的值要看旧的值（加一、切换、从列表拿掉一项）就用 `change()`，不要先读再 `update()`。
- 好几行要一起成功就用一次 `write()`，好几张表用 `writeTables()`，不要用循环调用 `insert()`。跨数据库没有一起成功这回事，所以一个 APP 的表放在同一个数据库。
- 收到 `code` 是 `conflict` 的错误：显示 `message`，让人看过新的内容再按一次。不要自动重送同一份内容。
- 画面直接用 `useRows()` 的数据，不要另外用 state 记刚写入的值。那一份会盖住别人的修改，被拒绝时也不会退回去。
- 人可以在 Aina 撤销每一次写入，所以不用做“撤销”和操作记录。删除前仍然要确认一次。

## 只列需要的数据

`aina.json` 列出来的，打得开 APP 的人都读得到，不只画面上的。所有者把 APP 开放给有链接的人时也一样，而且是整个数据库的每一张表。`files` 设成 `true` 就是整个文件库，只用自己上传的文件时不要开。不该给所有人看的数据放在另一个数据库。

## 在后端跑模型

后端可以用 `onnxruntime-web` 跑 ONNX 模型，例如图片分类或数值预测。`pnpm add onnxruntime-web`（1.24.3 以上），模型请人上传到文件库，`aina.json` 写 `"files": true`。

```ts
import type { Backend, BackendData } from '@aina/sdk'
import * as ort from 'onnxruntime-web/wasm'
// @ts-expect-error 类型检查不认得 .wasm
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm' with { type: 'bytes' }

// 这个 .wasm 声明的共享内存最大值是 4 GB，后端给不起，要压低。单位是 64 KB，8192 是 512 MB。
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

- 请管理员把“设置”的“APP 后端一个进程的内存”调到 2048。默认的 512 MB 连加载都过不了，推送时就是构建错误。
- 这个运行环境让打包后的后端约 19 MB，上限 25 MB。`.wasm` 只导入一次，只导入字节。
- 模型和建好的 session 放在模块的变量里。同一个进程的下一个请求不用重读，闲置久了进程会结束，下一次重新加载。
