import '../styles/auth.css'
import { Check, Copy, KeyRound, LogIn } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import {
  CeremonyError,
  conditionalAvailable,
  loginMethods,
  type Methods,
  passkeyLogin,
  passkeySupport,
  passwordLogin,
  startSso,
} from '../api/auth'
import { connectPath } from '../state/connect'
import { clearSsoFailure, ssoFailure, ssoFailureText } from '../state/sso'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'

function messageOf(error: unknown): string {
  if (!(error instanceof CeremonyError)) return text.signIn.failed
  const f = error.failure
  if (f.code.startsWith('sso_')) return ssoFailureText(f.code.slice('sso_'.length))
  switch (f.code) {
    case 'invalid_credentials':
      return text.signIn.invalid
    case 'throttled':
      return text.signIn.throttled(f.retryAfter ?? 60)
    case 'password_login_disabled':
      return text.signIn.passwordOff
    case 'unknown_credential':
      return text.signIn.passkeyUnknown
    case 'passkey_failed':
      return text.signIn.passkeyFailed
    default:
      return text.signIn.failed
  }
}

/**
 * Shown to anyone without a login: account name and password, a passkey button when this address
 * and browser allow one, and how to get a one-time link when neither works.
 */
export default function LoginPage() {
  const expired = useWorkspace((s) => s.expired)
  const [methods, setMethods] = useState<Methods | null>(null)
  const [error, setError] = useState(ssoFailure)
  const [busy, setBusy] = useState<'password' | 'passkey' | 'sso' | null>(null)
  const autofill = useRef<AbortController | null>(null)
  const support = passkeySupport()
  const passkeyOffered = methods?.passkey === true && support === 'ok'
  const sso = methods?.sso ?? null

  useEffect(clearSsoFailure, [])

  /** Coming back with the browser's Back button can restore this page as it was left: waiting. */
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null)
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])

  useEffect(() => {
    let live = true
    loginMethods().then(
      (m) => live && setMethods(m),
      () => live && setMethods({ password: true, passkey: false, sso: null, ssoOnly: false }),
    )
    return () => {
      live = false
    }
  }, [])

  const signedIn = () => {
    autofill.current?.abort()
    void workspace.boot()
  }

  /** Passkeys offered in the account field's autofill, where the browser supports it. */
  useEffect(() => {
    if (!passkeyOffered || !methods?.password) return
    const controller = new AbortController()
    autofill.current = controller
    void (async () => {
      if (!(await conditionalAvailable()) || controller.signal.aborted) return
      try {
        if (await passkeyLogin({ signal: controller.signal, conditional: true })) void workspace.boot()
      } catch (e) {
        // Only a refusal from Aina is worth showing: the browser rejects autofill requests on its own
        // (no authenticator, nothing saved) and the person never asked for them.
        if (!controller.signal.aborted && e instanceof CeremonyError) setError(messageOf(e))
      }
    })()
    return () => controller.abort()
  }, [passkeyOffered, methods?.password])

  const submitPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy('password')
    setError(null)
    try {
      await passwordLogin(String(form.get('username') ?? ''), String(form.get('password') ?? ''))
      signedIn()
    } catch (err) {
      setError(messageOf(err))
      setBusy(null)
    }
  }

  const signInWithPasskey = async () => {
    autofill.current?.abort()
    setBusy('passkey')
    setError(null)
    try {
      if (await passkeyLogin()) signedIn()
      else setBusy(null)
    } catch (err) {
      setError(messageOf(err))
      setBusy(null)
    }
  }

  const signInWithSso = async () => {
    autofill.current?.abort()
    setBusy('sso')
    setError(null)
    try {
      await startSso({ purpose: 'login', returnTo: location.pathname + location.search })
    } catch (err) {
      setError(messageOf(err))
      setBusy(null)
    }
  }

  return (
    <main className="login">
      <div className="login-card">
        <img className="login-brand" src="/icon.png" alt="" width={48} height={48} />
        <h1 className="login-title" id="login-title">
          {text.signIn.title}
        </h1>
        {expired ? (
          <p className="login-expired" role="status">
            {text.login.expired}
          </p>
        ) : location.pathname === connectPath ? (
          <p className="login-lead">{text.connect.logInFirst}</p>
        ) : null}
        {methods === null ? (
          <p className="muted login-loading" role="status" aria-busy="true">
            {text.boot.loading}
          </p>
        ) : (
          <>
            {methods.password ? (
              <form className="form auth-form" onSubmit={(e) => void submitPassword(e)} aria-labelledby="login-title">
                <div className="field">
                  <label className="field-label" htmlFor="login-username">
                    {text.signIn.username}
                  </label>
                  <input
                    className="input"
                    id="login-username"
                    name="username"
                    autoComplete={passkeyOffered ? 'username webauthn' : 'username'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    required
                    // biome-ignore lint/a11y/noAutofocus: a dedicated sign-in page; focus shows saved passkeys and passwords
                    autoFocus
                    aria-describedby="login-title"
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="login-password">
                    {text.signIn.password}
                  </label>
                  <input
                    className="input"
                    id="login-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    enterKeyHint="go"
                    required
                  />
                </div>
                <button type="submit" className="button primary wide" disabled={busy !== null}>
                  {busy === 'password' ? text.signIn.working : text.signIn.submit}
                </button>
              </form>
            ) : methods.ssoOnly ? null : (
              <p className="notice-box">{sso ? text.signIn.passwordOffSso : text.signIn.passwordOff}</p>
            )}
            {!passkeyOffered && !methods.password && sso ? null : passkeyOffered ? (
              <>
                {methods.password ? <div className="auth-divider">{text.signIn.or}</div> : null}
                <button
                  type="button"
                  className="button wide"
                  disabled={busy !== null}
                  onClick={() => void signInWithPasskey()}
                >
                  <KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />
                  {busy === 'passkey' ? text.signIn.working : text.signIn.passkey}
                </button>
              </>
            ) : methods.passkey === false || support === 'insecure' ? (
              <p className="notice-box warn">{text.signIn.passkeyInsecure}</p>
            ) : (
              <p className="notice-box">{text.signIn.passkeyUnsupported}</p>
            )}
            {sso ? (
              <>
                {methods.password && !passkeyOffered ? <div className="auth-divider">{text.signIn.or}</div> : null}
                <button
                  type="button"
                  className={methods.ssoOnly ? 'button primary wide' : 'button wide'}
                  disabled={busy !== null}
                  onClick={() => void signInWithSso()}
                >
                  <LogIn size={16} strokeWidth={1.75} aria-hidden="true" />
                  {busy === 'sso' ? text.signIn.ssoLeaving(sso.name) : text.signIn.sso(sso.name)}
                </button>
              </>
            ) : null}
            {methods.ssoOnly && sso ? <p className="notice-box">{text.signIn.ssoOnly(sso.name)}</p> : null}
            <p className="auth-error" role="alert">
              {error}
            </p>
          </>
        )}
        <OneTimeLink />
      </div>
    </main>
  )
}

function OneTimeLink() {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text.login.command)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // The command stays on screen to copy by hand.
    }
  }
  return (
    <details className="login-help">
      <summary>{text.signIn.linkTitle}</summary>
      <p>{text.signIn.linkBody}</p>
      <div className="login-command">
        <code>{text.login.command}</code>
        <button
          type="button"
          className="icon-button small"
          aria-label={copied ? text.login.copied : text.login.copy}
          onClick={() => void copy()}
        >
          {copied ? (
            <Check size={15} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Copy size={15} strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
      </div>
      <p>{text.signIn.linkOpen}</p>
      <p className="muted">{text.login.firstRunBody}</p>
    </details>
  )
}
