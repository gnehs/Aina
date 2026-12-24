import { useSyncExternalStore } from 'react'

/** What Chromium hands over when Aina can be installed with one press. Other browsers have no such thing. */
type InstallPrompt = Event & {
  prompt(): Promise<{ readonly outcome: 'accepted' | 'dismissed' }>
}
declare global {
  interface WindowEventMap {
    beforeinstallprompt: InstallPrompt
  }
}

export type Device = 'iphone' | 'android' | 'computer'

/** An iPad says it is a Mac, and no Mac has a touch screen. */
export function deviceOf(userAgent: string, touchPoints: number): Device {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return 'iphone'
  return /Android/.test(userAgent) ? 'android' : 'computer'
}
export const thisDevice = () => deviceOf(navigator.userAgent, navigator.maxTouchPoints)

let offered: InstallPrompt | null = null
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of listeners) l()
}
const ownWindow = matchMedia('(display-mode: standalone), (display-mode: minimal-ui)')

/**
 * Whether this browser can be asked to install an app (decision 55): `navigator.install()`, which is very new
 * and only for a secure page. The page around the app checks the same before it asks.
 */
export const canInstallApps = (): boolean => window.isSecureContext && 'install' in navigator

/**
 * Before the first screen, since the browser offers once and early. It is kept from asking by itself, on the
 * login page above all: people install Aina from the account menu.
 */
export function holdInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    offered = e
    tell()
  })
  window.addEventListener('appinstalled', () => {
    offered = null
    tell()
  })
}

/** The browser's own question. An offer is good for one, so it is gone afterwards. */
export async function askToInstall(): Promise<boolean> {
  const asked = offered
  if (!asked) return false
  offered = null
  const { outcome } = await asked.prompt()
  tell()
  return outcome === 'accepted'
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  ownWindow.addEventListener('change', l)
  return () => {
    listeners.delete(l)
    ownWindow.removeEventListener('change', l)
  }
}

/** Whether one press installs Aina here. */
export const useInstallOffered = (): boolean => useSyncExternalStore(subscribe, () => offered !== null)
/** Opened from the home screen or the Dock: a window of its own, without a browser's back and reload. */
export const useInstalled = (): boolean => useSyncExternalStore(subscribe, () => ownWindow.matches)
