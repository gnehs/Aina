import { text } from '../text'
import { notify } from './feedback'

/**
 * The server sends the browser back with ?sso=<code> when an SSO trip failed. The code is read once,
 * before anything else looks at the address, and taken out of it so a reload does not repeat it.
 */
const url = new URL(location.href)
let failure = url.searchParams.get('sso')
if (failure !== null) {
  url.searchParams.delete('sso')
  history.replaceState(null, '', url)
}

/** A login with SSO settings that are not saved comes back with ?try=<which settings>. */
let tried = url.searchParams.get('try')
if (tried !== null) {
  url.searchParams.delete('try')
  history.replaceState(null, '', url)
}
/** Which settings were just tried, once. */
export function takeTried(): string | null {
  const it = tried
  tried = null
  return it
}

export function ssoFailureText(code: string): string {
  const known: Record<string, string> = text.sso.failures
  return (Object.hasOwn(known, code) ? known[code] : undefined) ?? text.signIn.failed
}

/** Why the trip that ended here failed, for the login page. null after clearSsoFailure. */
export const ssoFailure = (): string | null => (failure === null ? null : ssoFailureText(failure))
export const clearSsoFailure = () => {
  failure = null
}

/** For someone already logged in, who has no login page to read it on. */
export function announceSsoFailure() {
  const message = ssoFailure()
  clearSsoFailure()
  if (message) notify(message, { type: 'error' })
}
