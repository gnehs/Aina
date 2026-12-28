import { expect, test } from 'bun:test'
import { type CoverColor, coverColorNames, coverColors } from '../core/covers'
import { icons } from '../core/icons'
import { readPng } from '../core/png'
import { appPicture } from './picture'

const pixels = (icon: string | null, size: Parameters<typeof appPicture>[2]) => {
  const { width, data } = readPng(Buffer.from(appPicture(icon, 'teal', size).split(',')[1] ?? '', 'base64'))
  return { width, at: (x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)], data }
}

test('every icon there is can be drawn, and stays in the circle Android may cut out', () => {
  for (const { name } of icons) {
    const { width, data } = pixels(name, 'touch')
    let white = 0
    let outside = 0
    for (let i = 0; i < data.length; i += 4) {
      if ((data[i] ?? 0) < 250) continue
      white++
      const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)]
      if (Math.hypot(x - width / 2, y - width / 2) > width * 0.4) outside++
    }
    expect([name, white > 10, outside]).toEqual([name, true, 0])
  }
}, 60_000)

test('a hole stays a hole, corners are cut where nothing else cuts them, and a name nobody knows shows the usual icon', () => {
  const pin = pixels('map-point', 'large')
  expect(pin.at(256, 170)).toEqual([255, 255, 255, 255])
  expect(pin.at(256, 230).slice(0, 3)).not.toEqual([255, 255, 255])
  expect([
    pin.at(0, 0)[3],
    pixels('map-point', 'shaped').at(0, 0)[3],
    pixels('map-point', 'touch').at(0, 0)[3],
  ]).toEqual([0, 255, 255])
  expect(appPicture('🗺️', 'teal', 'small')).toBe(appPicture(null, 'teal', 'small'))
})

test('it is one flat colour, the one of the cover', () => {
  const at = (color: CoverColor) => {
    const { width, data } = readPng(Buffer.from(appPicture('leaf', color, 'shaped').split(',')[1] ?? '', 'base64'))
    return [0, width - 1, width * (width - 1)].map(
      (i) => `#${Buffer.from(data.subarray(i * 4, i * 4 + 3)).toString('hex')}`,
    )
  }
  for (const color of coverColorNames) expect(at(color)).toEqual(Array(3).fill(coverColors[color].main))
})
