import { expect, test } from 'bun:test'
import { en } from '../../../../server/src/core/languages/en'
import { ja } from '../../../../server/src/core/languages/ja'
import { zhCN } from '../../../../server/src/core/languages/zh-CN'
import { zhTW } from '../../../../server/src/core/text'
import { text as webEn } from '../../languages/en'
import { text as webJa } from '../../languages/ja'
import { text as webZhCN } from '../../languages/zh-CN'
import { text as webZhTW } from '../../text'

test('a busy server is told by the sentence it says, in every language', () => {
  const said = (words: { text: { imports: { unreadable: { busy: string } } } }) => words.text.imports.unreadable.busy
  expect([webZhTW, webEn, webJa, webZhCN].map((w) => w.imports.serverBusy)).toEqual([zhTW, en, ja, zhCN].map(said))
})
