import { frameSandbox } from '../core/app-frame'

/**
 * The headers that keep an app in. Every answer under /app/ gets one of these policies, and an app's own
 * pages get theirs from `appPolicy` alone, whoever made the page: a build, a preview, or a server in development.
 *
 * An app is a program nobody at Aina has read, run by people who are logged in. Its page has no origin
 * (`sandbox` without allow-same-origin), may load and reach what is under its own path and nothing else,
 * and keeps no worker that would outlive a rollback.
 */
export type Policy = Readonly<Record<string, string>>

declare const checked: unique symbol
/** The name of a host outside Aina that an app may reach over https. Only `outsideHost` makes one. */
export type OutsideHost = string & { readonly [checked]: true }
const hostName = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
const isOutsideHost = (raw: string): raw is OutsideHost => hostName.test(raw)
/** null: not a plain host name, so nothing of it may end up in a header. */
export const outsideHost = (raw: string): OutsideHost | null => (isOutsideHost(raw) ? raw : null)

/** Where an app is served from: Aina's origin as this person's browser has it, and the app's own path on it. */
export type Ground = { readonly origin: string; readonly base: string }

const csp = (rules: readonly string[]) => rules.join('; ')
const nothingElse = ["base-uri 'none'", "form-action 'none'", "object-src 'none'"]

const everywhere: Policy = {
  'permissions-policy':
    'camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-dns-prefetch-control': 'off',
  'x-robots-tag': 'noindex',
}

/** Files of the platform's own under /app/, for the pages it makes there. No app can have this name. */
export const platformFiles = {
  style: '/app/_aina/page.css',
  frame: '/app/_aina/frame.js',
  hop: '/app/_aina/hop.js',
} as const

/**
 * An app's own page. `hosts` is what this version declared and an owner agreed to; nothing can be
 * agreed to yet, so callers pass none. `nonce`: for a server in development, which puts styles in the
 * page as <style>. They are held to the same addresses as every other.
 */
export function appPolicy({ origin, base }: Ground, hosts: readonly OutsideHost[], nonce?: string): Policy {
  const own = `${origin}${base}`
  const outside = hosts.map((h) => `https://${h}`)
  const from = (...sources: string[]) => [own, ...sources].join(' ')
  return {
    ...everywhere,
    'content-security-policy': csp([
      "default-src 'none'",
      `script-src ${from()}`,
      `style-src ${from(...(nonce ? [`'nonce-${nonce}'`] : []))}`,
      `img-src ${from('data:', 'blob:', ...outside)}`,
      `font-src ${from()}`,
      `media-src ${from('blob:', ...outside)}`,
      `connect-src ${from(own.replace(/^http/, 'ws'), ...outside)}`,
      "worker-src 'none'",
      ...nothingElse,
      "frame-ancestors 'self'",
      `sandbox ${frameSandbox}`,
    ]),
    // CSP has no say over WebRTC or over where the page itself goes. This does, in browsers that know it.
    'connection-allowlist': `(${[own, own.replace(/^http/, 'ws'), ...outside.map((o) => `${o}/`)].map((o) => `"${o}*"`).join(' ')})`,
    'cross-origin-resource-policy': 'same-origin',
  }
}

/**
 * The page a browser gets when it opens an app's address itself, with the app in a frame. It is Aina's
 * own page: without its origin the frame could neither recognise it nor get the login cookie. So it runs
 * one script of the platform's and holds nothing of the app but the title, as text.
 */
export const framePolicy = ({ origin, base }: Ground): Policy => ({
  ...everywhere,
  'content-security-policy': csp([
    "default-src 'none'",
    `script-src ${origin}${platformFiles.frame}`,
    `style-src ${origin}${platformFiles.style}`,
    `frame-src ${origin}${base}`,
    ...nothingElse,
    "frame-ancestors 'none'",
  ]),
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
})

/** A page of the platform's with nothing of an app in it: on the way to log in, or saying what is wrong. */
export const noticePolicy = (origin: string): Policy => ({
  ...everywhere,
  'content-security-policy': csp([
    "default-src 'none'",
    `script-src ${origin}${platformFiles.hop}`,
    `style-src ${origin}${platformFiles.style}`,
    'img-src data:',
    ...nothingElse,
    "frame-ancestors 'self'",
    'sandbox allow-scripts',
  ]),
  'cross-origin-resource-policy': 'same-origin',
})

/** Everything that is not a page. Opened by itself it runs nothing, whatever is in it. */
export const inertPolicy: Policy = {
  ...everywhere,
  'content-security-policy': "default-src 'none'; frame-ancestors 'self'; sandbox",
  // A page with no origin is a stranger to every address, its own included.
  'cross-origin-resource-policy': 'cross-origin',
}
