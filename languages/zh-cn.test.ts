import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repo } from './modules'
import { toSimplified } from './zh-cn'

const reads = (cases: Record<string, string>) => {
  for (const [from, to] of Object.entries(cases)) expect(toSimplified(from)).toBe(to)
}

test('a document and a file keep apart, though 文件 means the other one on the other side', () => {
  reads({
    把檔案存成文件: '把文件存成文档',
    暫存檔: '临时文件',
    '存檔案，或先存檔': '存文件，或先保存',
  })
})

test('rows and columns change places, and words with the same characters do not', () => {
  reads({
    '三欄五列，選幾列，欄寬': '三列五行，选几行，列宽',
    '列出欄位的清單和工具列，排列側邊欄': '列出字段的列表和工具栏，排列侧边栏',
    '一格最多列 20 個': '一格最多列 20 个',
    '每個子網域都要列。先列 50 筆，有就列，才列得出來': '每个子域名都要列。先列 50 条，有就列，才列得出来',
    側欄上方: '侧栏上方',
  })
})

test('an sso account is tied, and a link is a link', () => {
  reads({ '解除連結，再複製連結': '解除绑定，再复制链接' })
})

test('code stays, and quotes do not end a string', () => {
  reads({
    "undo: '改回「檔案」',": "undo: '改回“文件”',",
    '用 `read_doc` 讀 `aina.json`，設 `AINA_ORIGIN`': '用 `read_doc` 读 `aina.json`，设 `AINA_ORIGIN`',
  })
})

test('what agents are told about the language itself is about Simplified Chinese', () => {
  const told = (path: string) => readFileSync(join(repo, 'languages/zh-CN', path), 'utf8')
  for (const path of [
    'skills/build-app/SKILL.md',
    'skills/app-ui/SKILL.md',
    'server/src/apps/agents-guide.md',
    'ui/src/types.ts',
  ])
    expect(told(path)).toContain("document.documentElement.lang = 'zh-CN'")
  expect(told('skills/app-ui/SKILL.md')).not.toContain('台湾用语')
})
