import { expect, test } from 'bun:test'

// The module looks at the window as it loads.
Object.assign(globalThis, { matchMedia: () => new EventTarget() })
const { deviceOf } = await import('./install')

test('an iPad that says it is a Mac gets the steps for an iPhone', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/27.3 Safari/605.1.15'
  expect(deviceOf(mac, 5)).toBe('iphone')
  expect(deviceOf(mac, 0)).toBe('computer')
  expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', 5)).toBe('iphone')
  expect(deviceOf('Mozilla/5.0 (Linux; Android 16; Pixel 9)', 5)).toBe('android')
  expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10)).toBe('computer')
})
