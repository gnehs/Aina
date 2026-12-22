import { expect, test } from 'bun:test'
import { createCast } from './cast'

const picture = { width: 1280, height: 800, quality: 75 }
const againMs = 30

/** Notes what is asked; each answer waits until it is given. */
function page() {
  const asked: string[] = []
  const answers: (() => void)[] = []
  const send = (method: string) => {
    asked.push(method)
    return new Promise<void>((resolve) => answers.push(resolve))
  }
  const answer = async () => {
    answers.shift()?.()
    await Bun.sleep(1)
  }
  const starts = () => asked.filter((m) => m === 'Page.startScreencast').length
  return { cast: createCast(send, againMs), asked, answer, starts }
}

test('a start nothing comes of is asked again, until a picture comes', async () => {
  const { cast, answer, starts } = page()
  void cast.start(picture)
  await answer()
  await answer()
  expect(starts()).toBe(1)
  await Bun.sleep(againMs * 2)
  await answer()
  await answer()
  expect(starts()).toBe(2)
  cast.seen()
  await Bun.sleep(againMs * 4)
  await answer()
  expect(starts()).toBe(2)
})

test('a picture of the start before does not count for the new one', async () => {
  const { cast, answer, starts } = page()
  void cast.start(picture)
  await answer()
  cast.seen()
  await answer()
  await Bun.sleep(againMs * 2)
  await answer()
  expect(starts()).toBe(2)
  cast.drop()
})

test('of two starts at once only the later one starts', async () => {
  const { cast, answer, asked } = page()
  void cast.start(picture)
  void cast.start(picture)
  for (let i = 0; i < 4; i++) await answer()
  expect(asked).toEqual(['Page.stopScreencast', 'Page.stopScreencast', 'Page.startScreencast'])
  cast.drop()
})

test('nothing is asked again once it was stopped or the page is gone', async () => {
  for (const end of ['stop', 'drop'] as const) {
    const { cast, answer, starts } = page()
    void cast.start(picture)
    await answer()
    await answer()
    void cast[end]()
    await Bun.sleep(againMs * 3)
    await answer()
    expect(starts()).toBe(1)
  }
})
