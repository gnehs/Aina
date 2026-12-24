import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { languages } from '../server/src/core/languages'
import { repo } from './modules'
import { strange } from './words'
import { toSimplified } from './zh-cn'

const script = readFileSync(join(repo, 'docker-entrypoint.sh'), 'utf8')
const said = Object.fromEntries(
  languages.map((l) => {
    const block = script.split(`\t${l})\n`)[1]?.split('\t\tesac\n')[0] ?? ''
    return [l, Object.fromEntries([...block.matchAll(/^\t\t(\w+)\) echo "(.*)" ;;$/gm)].map(([, k, v]) => [k, v]))]
  }),
)

test('what the containers say before the server starts is there in every language', () => {
  const keys = Object.keys(said['zh-TW'] ?? {})
  expect(keys.length).toBeGreaterThan(15)
  const used = [...script.matchAll(/\b(?:say|stop|words) (\w+)/g)].map(([, k]) => k ?? '').filter((k) => k !== 'what')
  expect([...new Set(used)].toSorted()).toEqual(keys.toSorted())
  const places = (s = '') => [...s.matchAll(/\$\{\d\}/g)].map(([p]) => p).toSorted()
  for (const l of languages) {
    expect([l, Object.keys(said[l] ?? {})]).toEqual([l, keys])
    for (const k of keys) {
      const [here, there] = [said[l]?.[k] ?? '', said['zh-TW']?.[k] ?? '']
      expect([l, k, [...new Set(places(here))]]).toEqual([l, k, [...new Set(places(there))]])
      if (l === 'zh-CN') expect(here).toBe(toSimplified(there))
      else if (l !== 'zh-TW') expect([k, strange(l, here, undefined)]).toEqual([k, null])
    }
  }
})

test('the entry script goes by the environment’s language, and by Traditional Chinese when it says none', () => {
  const run = (env: Record<string, string>) =>
    Bun.spawnSync(['sh', join(repo, 'docker-entrypoint.sh'), 'true'], {
      env: { PATH: process.env.PATH ?? '', AINA_DATA: '/nowhere', UMASK: '9', ...env },
    }).stderr.toString()
  expect(run({})).toStartWith('aina：UMASK 是')
  expect(run({ LANG: 'C.UTF-8' })).toStartWith('aina：UMASK 是')
  expect(run({ LANG: 'en_US.UTF-8' })).toStartWith('aina: UMASK is')
  expect(run({ AINA_LANGUAGE: 'ja', LANG: 'en_US.UTF-8' })).toStartWith('aina：UMASK が')
  expect(run({ AINA_LANGUAGE: 'zh-CN' })).toStartWith('aina：UMASK 是“9”')
})
