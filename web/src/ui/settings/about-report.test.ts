import { expect, test } from 'bun:test'
import { bugReport } from './about-report'

const browser = {
  userAgent: 'Mozilla/5.0 (Test)',
  viewport: { width: 390, height: 844 },
  pixelRatio: 3,
  language: 'ja',
  browserLanguage: 'ja-JP',
  timeZone: 'Asia/Tokyo',
  dark: true,
  secure: false,
  installed: true,
}

test('an admin copies the server’s lines too', () => {
  const server = { bun: '1.4.4', os: 'linux', arch: 'x64', kernel: '6.18.0', browser: 'ready', terminal: 'off' }
  expect(bugReport({ ...browser, version: '0.3.0', commit: 'abc1234', server })).toBe(
    [
      'aina: 0.3.0',
      'commit: abc1234',
      'server_bun: 1.4.4',
      'server_os: linux',
      'server_arch: x64',
      'server_kernel: 6.18.0',
      'server_browser: ready',
      'server_terminal: off',
      'user_agent: Mozilla/5.0 (Test)',
      'viewport: 390x844',
      'device_pixel_ratio: 3',
      'language: ja',
      'browser_language: ja-JP',
      'time_zone: Asia/Tokyo',
      'color_scheme: dark',
      'secure_context: no',
      'display: installed',
    ].join('\n'),
  )
})

test('no server lines for anyone else, an unknown commit is said, and what the browser keeps is left out', () => {
  const told = { version: '0.3.0', commit: null, server: null, language: 'en', dark: false, installed: false }
  expect(bugReport({ ...told, browserLanguage: '' })).toBe(
    ['aina: 0.3.0', 'commit: unknown', 'language: en', 'color_scheme: light', 'display: browser_tab'].join('\n'),
  )
})
