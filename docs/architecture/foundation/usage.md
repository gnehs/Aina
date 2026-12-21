# Aina 後端底座：用法

給在底座上加功能的人看。設計的理由在 `rationale.md`，資料表在 `schema.sql`，模組和分層在 `module-map.md`，文件、試算表、資料庫、檔案庫的起點在 `kinds-contract.md`。程式在 `server/src/`，和這份不同時以程式和 `rationale.md` 的 Implementation reconciliation 為準。

## 一句話

所有動作都是一份 `defineAction`。HTTP 是一條泛用路由 `POST /api/actions/:name`，MCP 工具表從同一份名單導出。動作本體拿不到資料庫連線：讀取拿到 `ReadView`，寫入拿到 `WriteTx`，而 `WriteTx` 只能用 `tx.put` 和 `tx.del` 改受追蹤的資料列。committer 在同一個同步 SQLite 交易裡擷取前後內容、蓋版本、檢查衝突、更新全文索引、寫暫存紀錄表。交易提交後，暫存紀錄搬到 `log.db`。

```
HTTP  ─┐                               ┌─ gate.open(session, projectId, need) → Handle（已授權、帶可見範圍）
MCP   ─┼→ invoke(def, session, raw) ───┤
測試  ─┘                               ├─ read:     def.run(view, input)
                                       ├─ write:    commit(handle, meta, basis, tx => def.run(tx, input))
                                       │              └ put/del → 擷取前後 → 蓋 _rev → 衝突檢查 → FTS → _aina_outbox
                                       └─ platform: def.run(ctx, input)   專案狀態、還原點、撤銷、搜尋
                                       提交後 drain：_aina_outbox → log.db（INSERT OR IGNORE，以修改編號為主鍵）
```

## 核心詞彙

- `Session { actor, via }`：一次呼叫的身分。只有 `auth/` 造得出來。`actor` 是 `human`、`agent`（帶 `owner`）或 `automation`（帶 `authorizedBy`）。`via` 是來源，例如 `{ kind: 'mcp' }`、`{ kind: 'app', appId }`。人透過 app 做事時 actor 是那個人。
- `Handle`：`Gate.open` 的產物。拿到它代表授權已經判斷過，裡面帶著角色和可見範圍。沒有其他匯出的方式能拿到專案連線。
- `Rev`：專案時鐘的值。每次寫入交易取一個新值，蓋在每個寫到的列的 `_rev`。讀取回傳 `basis`，就是讀到時的時鐘值。
- `floor`：倒回時設定的下限。列的有效版本是 `max(_rev, floor)`。
- 受追蹤的表：用 `defineTable` 宣告的表。文件的區塊、試算表的格子、節點的標題和位置，各是一列，各有 `_rev`。

## 衝突規則

寫入時帶 `basis`。這次交易寫到的列，加上用 `tx.depend` 登記的列，任何一個的有效版本大於 `basis` 就整次退回 `conflict`，回應裡附上每一列現在的內容。committer 先套用再檢查，所以連帶寫到的列也會被檢查到。

- 兩個人改不同的列，互不影響。
- 改同一列的後者被退回，拿到現在的內容。
- 倒回後 `floor` 大於任何倒回前讀到的 `basis`，舊版本寫入一定被退回。
- 定位函式（試算表的 `addressRange`、文件的 `findSpan`、樹的祖先鏈）自動登記依賴，動作作者不用記得。

## 呼叫點 1：改名一個節點，從 HTTP 和 MCP 各呼叫一次

動作只定義一次，在 `server/src/tree/actions.ts`：

```ts
export const renameNode = defineAction({
  name: 'tree.rename_node',
  summary: text.actions.renameNode,
  mcp: { tool: 'rename_node' },
  scope: 'project',
  role: 'use',
  effect: 'write',
  input: z.object({ projectId: ProjectIdSchema, basis: BasisSchema, nodeId: NodeIdSchema, title: TitleSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, title: '京都行程' },
  run(tx, input) {
    const node = tx.node(input.nodeId)               // 看不到或不存在 → not_found
    tx.put(nodesTable, { ...node, title: input.title })
    return shape(tx.node(input.nodeId))
  },
})
```

網頁送出：

```http
POST /api/actions/tree.rename_node
Authorization: Bearer <token>
Content-Type: application/json

{ "projectId": "prj_…", "nodeId": "nd_…", "title": "每日行程", "basis": 12 }
```

Agent 送出的 MCP 呼叫：

```json
{ "name": "rename_node",
  "arguments": { "projectId": "prj_…", "nodeId": "nd_…", "title": "每日行程", "basis": 12,
                 "reason": "使用者要求改名", "task_id": "rename-pass", "model": "claude-sonnet-5" } }
```

兩邊共用輸入 schema（MCP 的 inputSchema 由它加上 `reason`、`task_id`、`model`、`dry_run` 導出）、權限需求、reason 規則、`invoke` 裡唯一的授權和交易流程、`run` 本體，以及 committer 的版本檢查和紀錄。不同的只有身分從哪裡來和結果怎麼渲染。Agent 少了 `reason` 會在 `invoke` 被擋下，錯誤附上 `example`。

## 呼叫點 2：新增一個動作

要碰的檔案：

| 檔案 | 改什麼 |
|---|---|
| `server/src/<模組>/actions.ts` | 新增一個 `defineAction` 並匯出 |
| `server/src/registry.ts` | 名單加一行。漏加時 `registry.test.ts` 會掃檔案系統找到它並失敗 |
| `server/src/<模組>/<模組>.test.ts` | 行為測試 |
| `server/src/core/text.ts` | 介面文字 |

不用碰：HTTP 路由、MCP 工具表、權限表、紀錄、搜尋索引、撤銷。契約測試會自動對新動作跑一次「範例通過 schema、HTTP 和 MCP 各跑一次、沒權限和不存在的回應逐位元組相同」。

## 呼叫點 3：只授權 A 專案的 token 讀 B 專案的節點

```ts
test('只授權 A 的 token 讀 B 的節點，回應和專案不存在逐位元組相同，B 的檔案沒被打開', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const a = await w.createProject(ann, '旅行安排')
  const b = await w.createProject(ann, '資產管理')
  await w.ok(ann.session, 'tree.create_node', { projectId: b, basis: 0, parentId: null, kind: 'doc', title: '帳戶' })
  w.reopen()                                          // 關掉所有專案連線，從乾淨的狀態開始數

  const agent = w.agent(ann, 'Rakazo', { grants: [{ project: a, role: 'use' }, { project: b, role: 'use' }] })
  const scoped = w.agentSession(agent, { projects: [a] })

  const real = await w.http(scoped, 'projects.get', { projectId: b })
  const ghost = await w.http(scoped, 'projects.get', { projectId: w.unknownProjectId() })
  expect(real).toEqual(ghost)
  expect(w.openCount(b)).toBe(0)
})
```

測試不啟動 HTTP 伺服器。`w.http` 用 Hono 的 `app.request()`，`w.mcp` 用 SDK 的 `InMemoryTransport`，`w.invoke` 直接呼叫轉接器呼叫的同一個函式。資料是暫存資料夾裡真的 SQLite 檔。

## 其他常見呼叫

```ts
// 讀取：effect 'read'，不開寫入交易。回傳的 basis 是之後寫入要帶的版本
await w.ok(session, 'projects.get', { projectId })

// 撤銷一筆（changeId）或整組（groupId，例如 'task:rename-pass'）。
// 有衝突時不寫入，回 undo_conflict 列出衝突；帶 resolutions 再呼叫一次
await w.invoke(session, 'history.undo', { projectId, groupId: 'task:rename-pass', reason: '…' })
await w.invoke(session, 'history.undo', {
  projectId, groupId: 'task:rename-pass',
  resolutions: [{ table: '_aina_nodes', key: [nodeId], choice: 'keep' }],   // 或 'revert'
})

// 倒回整個專案：只有擁有者，只有人。回傳 before，倒回到它就是反悔
await w.ok(session, 'timemachine.rewind', { projectId, pointId })

// 看某個還原點當時的樹（唯讀）
await w.ok(session, 'timemachine.tree_at', { projectId, pointId })
```

實際程式裡呼叫的是同一個函式 `aina.invoke(def, session, input)`，`w.ok` 和 `w.invoke` 只是依名稱找到 `def`。
