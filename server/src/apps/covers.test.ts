/** The covers Aina draws of its templates, and what it takes from the child that draws them. */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type CoverWish, coverColorNames, coverColors, coverLength, coverLimits, coverTemplates } from '../core/covers'
import type { ProjectId } from '../core/ids'
import { languages } from '../core/languages'
import { readPng } from '../core/png'
import { inLanguage } from '../core/speaking'
import { createIsolates, type FailureReason } from '../isolate/pool'
import { type CoverOf, createCovers, lookOf } from './covers'
import { createDrawing } from './drawing/draw'
import { agentsGuide } from './template'

setDefaultTimeout(60_000)

const pool = createIsolates({ startMs: 120_000 })
const covers = createCovers(createDrawing(pool))
afterAll(() => pool.stop())

const project = 'prj_a' as ProjectId
const app = (title: string, wish?: CoverWish): CoverOf => ({
  ...{ project, title, icon: 'map-point', color: wish?.color ?? 'teal', wish, own: null },
})
const pixels = (png: Buffer | null) => {
  const { width, height, channels, data } = readPng(png ?? Buffer.alloc(0))
  const at = (x: number, y: number) => {
    const i = (y * width + x) * channels
    return `#${Buffer.from(data.subarray(i, i + 3)).toString('hex')}`
  }
  return { size: `${width}×${height}`, at, data: Buffer.from(data) }
}

describe('a cover of Aina’s own', () => {
  test('is 1200×630 on one flat colour, the one it says it can go on in', async () => {
    for (const template of coverTemplates) {
      for (const color of coverColorNames) {
        const of = app('京都旅行', { template, color, points: ['行程'] })
        const { size, at } = pixels(await covers.get(of))
        const { ground } = lookOf(of)
        expect([size, at(0, 0), at(0, 629), at(1199, 629)]).toEqual(['1200×630', ground, ground, ground])
        expect(Object.values<string>(coverColors[color])).toContain(ground)
      }
    }
  })

  test('has no hole where no font has a letter: the letter goes, and the room it took', async () => {
    for (const template of coverTemplates) {
      const drawn = (title: string, line: string) => covers.get(app(title, { template, line }))
      const without = pixels(await drawn('京都 旅行', '每天')).data
      expect(pixels(await drawn('京都 한국 旅行', '한 每天 글')).data.equals(without)).toBe(true)
      expect(pixels(await drawn('京都 🎉 旅行', '每天')).data.equals(without)).toBe(false)
    }
  })

  test('holds the longest there can be without its words running out of it', async () => {
    const [line, point] = ['進'.repeat(coverLimits.line), '度'.repeat(coverLimits.point)]
    for (const template of coverTemplates) {
      for (const title of ['展覽'.repeat(100), 'W'.repeat(200), '<b>&"\'']) {
        const of = app(title, { template, line, points: Array<string>(coverLimits.points).fill(point) })
        const { at } = pixels(await covers.get(of))
        const bottom = [...Array(1200).keys()].map((x) => at(x, 620))
        const right = [...Array(300).keys()].map((y) => at(1190, 320 + y))
        expect([title, ...new Set([...bottom, ...right])]).toEqual([title, lookOf(of).ground])
      }
    }
  })
})

describe('what aina takes from the child', () => {
  /** A child that answers with `say`, and how often it was asked. */
  const fake = (say: () => { ok: true; value: string } | { ok: false; why: FailureReason }) => {
    let asked = 0
    let now = 0
    const template = async () => {
      asked++
      await Promise.resolve()
      return say()
    }
    const drawn = createCovers({ template, page: () => Promise.reject(new Error('not asked')) }, () => now)
    const pass = (ms: number) => {
      now += ms
    }
    return { drawn, asked: () => asked, pass }
  }

  test('is only a PNG of the right size, and one that failed is not drawn again for a while', async () => {
    const small = Buffer.from(await new Bun.Image((await covers.get(app('a'))) ?? '').resize(600).png().bytes())
    for (const value of ['', small.toString('base64'), Buffer.from('<svg/>').toString('base64')]) {
      const { drawn, asked, pass } = fake(() => ({ ok: true, value }))
      expect(await drawn.get(app('a'))).toBeNull()
      expect(await drawn.get(app('a'))).toBeNull()
      expect(asked()).toBe(1)
      pass(11 * 60_000)
      await drawn.get(app('a'))
      expect(asked()).toBe(2)
    }
  })

  test('is drawn once for all who ask at once and later, and again when it changes', async () => {
    const value = (await covers.get(app('a')))?.toString('base64') ?? ''
    const { drawn, asked } = fake(() => ({ ok: true, value }))
    await Promise.all(Array.from({ length: 50 }, () => drawn.get(app('a'))))
    await drawn.get(app('a'))
    expect(asked()).toBe(1)
    await drawn.get(app('b'))
    await drawn.get({ ...app('a'), project: 'prj_b' as ProjectId })
    expect(asked()).toBe(3)
  })

  test('that everything was busy says nothing about a cover', async () => {
    const { drawn, asked } = fake(() => ({ ok: false, why: 'busy' }))
    await drawn.get(app('a'))
    await drawn.get(app('a'))
    expect(asked()).toBe(2)
  })
})

test('the page that agents are shown is drawn, in every language', async () => {
  for (const language of languages) {
    const guide = inLanguage(language, agentsGuide)
    const [, page = ''] = guide.match(/```html\n([\s\S]*?)```/) ?? []
    expect(await covers.own(project, page, {})).toMatchObject({ ok: true, type: 'png' })
    const cover = JSON.parse(guide.match(/^.*"cover": \{ "template".*$/m)?.[0] ?? '').cover as Required<CoverWish>
    expect(coverLength(cover.line ?? '')).toBeLessThanOrEqual(coverLimits.line)
    for (const point of cover.points ?? []) expect(coverLength(point)).toBeLessThanOrEqual(coverLimits.point)
  }
})
