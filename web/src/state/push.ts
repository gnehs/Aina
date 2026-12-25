/** Notifications on this device, and what the server is told of the screen someone is looking at (decision 72). */
import { useEffect } from 'react'
import { api } from '../api/client'
import type { Input } from '../api/contract'
import { isConnectPage } from './connect'
import { thisDevice } from './install'
import { openHere, sharePath } from './router'

const worker = '/push-sw.js'
/** An address with no page, so the worker controls none. */
const scope = '/push/'

/** Why there can be no notifications here. `noHttps` is the server's: it has no address for push services. */
export type Cannot = 'noHttps' | 'insecure' | 'homeScreen' | 'unsupported' | 'denied'

const able = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export function whyNot(installed: boolean): Exclude<Cannot, 'noHttps'> | null {
  if (!window.isSecureContext) return 'insecure'
  // Safari on an iPhone has notifications only in what was added to the home screen.
  if (thisDevice() === 'iphone' && !installed) return 'homeScreen'
  if (!able()) return 'unsupported'
  return Notification.permission === 'denied' ? 'denied' : null
}

const registration = () => navigator.serviceWorker.getRegistration(scope)

/** This browser's subscription, if it has one. */
async function subscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null
  return (await (await registration())?.pushManager.getSubscription()) ?? null
}

/** `ready` waits for a worker that controls this page, and this one controls none. */
async function activeWorker(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register(worker, { scope })
  const coming = reg.installing ?? reg.waiting
  if (!reg.active && coming) {
    await new Promise<void>((done, failed) => {
      coming.addEventListener('statechange', () => {
        if (coming.state === 'activated') done()
        if (coming.state === 'redundant') failed(new Error('The service worker did not start'))
      })
    })
  }
  return reg
}

const bytesOf = (base64url: string) =>
  Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

const sameKey = (held: ArrayBuffer | null, wanted: Uint8Array) =>
  held !== null && new Uint8Array(held).join() === wanted.join()

/** The one it has for this server key, or a new one. */
async function subscribed(publicKey: string): Promise<Input<'account.push_subscribe'>> {
  const reg = await activeWorker()
  const key = bytesOf(publicKey)
  let held = await reg.pushManager.getSubscription()
  // Made for another server key, which can happen after the data folder was replaced.
  if (held && !sameKey(held.options.applicationServerKey, key)) {
    await held.unsubscribe()
    held = null
  }
  const made = held ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
  const { endpoint, keys } = made.toJSON()
  return { endpoint: endpoint ?? '', p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' }
}

/** The server is known to send to the subscription this browser has. */
let inStep = false
let comparing: Promise<boolean> | null = null

/**
 * Whether messages for this login come to this browser. A browser drops or changes its subscription by itself
 * and may say so to nobody, so a tab compares it with the server's once, and puts a new one in its place.
 */
export function arrivesHere(): Promise<boolean> {
  comparing ??= compare().finally(() => {
    comparing = null
  })
  return comparing
}

async function compare(): Promise<boolean> {
  if (!able() || Notification.permission !== 'granted') return false
  if (inStep && (await subscription()) !== null) return true
  inStep = false
  const { publicKey, devices } = await api.call('account.push_settings', {})
  if (publicKey === null || !devices.some((d) => d.current)) return false
  inStep = (await api.call('account.push_renew', await subscribed(publicKey))).on
  return inStep
}

/**
 * Turns notifications on here. Call it straight from a press: the browser only asks for the permission then.
 * 'denied' when the person said no, or closed the question.
 */
export async function turnOn(publicKey: string): Promise<'on' | 'denied'> {
  if ((await Notification.requestPermission()) !== 'granted') return 'denied'
  await api.call('account.push_subscribe', await subscribed(publicKey))
  inStep = true
  return 'on'
}

export async function turnOffHere(): Promise<void> {
  inStep = false
  await (await subscription())?.unsubscribe()
}

/** A tab that has any of these has a screen of its own to lose, or none of Aina's. */
const elsewhere = () =>
  location.pathname === sharePath || location.pathname === '/open-app' || isConnectPage(location.pathname)

/**
 * Before the first screen: a pressed notification asks the open tab to show its page, in place, as a link
 * there would. A worker from before a rebuild is asked to look for the new one.
 */
export function listenForNotifications() {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('message', (event) => {
    const message = event.data as { type?: unknown; url?: unknown } | null
    if (message?.type === 'aina:can-open') event.ports[0]?.postMessage(!elsewhere())
    else if (message?.type === 'aina:open' && typeof message.url === 'string') openHere(message.url)
  })
  navigator.serviceWorker.startMessages()
  void registration()
    .then((reg) => reg?.update())
    .catch(() => {})
}

/** How often a screen that is looked at says so. The server forgets after a little more than two of these. */
const beatMs = 15_000
/** A tab left open on a desk is not being looked at. */
const idleMs = 60_000

type Screen = Input<'account.push_seen'>['screen']

/**
 * While this screen is on show and someone is at the machine, the server holds its notifications back.
 * Only the screens a notification leads to say so.
 */
export function useSeen(screen: Screen) {
  const key = screen ? JSON.stringify(screen) : null
  useEffect(() => {
    if (key === null) return
    const here = JSON.parse(key) as Screen
    let input = Date.now()
    let said = false
    const say = (s: Screen) => void api.call('account.push_seen', { screen: s }).catch(() => {})
    const beat = () => {
      const looking = document.visibilityState === 'visible' && Date.now() - input < idleMs
      if (looking) say(here)
      else if (said) say(null)
      said = looking
    }
    const moved = () => {
      input = Date.now()
      if (!said) beat()
    }
    const inputs = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const
    for (const type of inputs) window.addEventListener(type, moved, { capture: true, passive: true })
    const shown = () => {
      if (document.visibilityState === 'visible') input = Date.now()
      beat()
    }
    document.addEventListener('visibilitychange', shown)
    const timer = setInterval(beat, beatMs)
    beat()
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', shown)
      for (const type of inputs) window.removeEventListener(type, moved, { capture: true })
      if (said) say(null)
    }
  }, [key])
}
