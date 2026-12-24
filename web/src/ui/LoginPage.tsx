import '../styles/auth.css'
import { AinaIcon, Button, Field, Form, IconButton, Input, Loading } from '@aina/ui'
import { useEffect, useRef, useState } from 'react'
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
import { isConnectPage } from '../state/connect'
import { clearSsoFailure, ssoFailure, ssoFailureText } from '../state/sso'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { copyText } from './clipboard'
import { Fold } from './parts'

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
    case 'network':
      return text.signIn.network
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
  const [error, setError] = useState<string | null>(ssoFailure)
  /** A wrong name or password is said at the password; everything else at the button that led to it. */
  const [refused, setRefused] = useState<string | null>(null)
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

  /** Ready to be typed over, and what is wrong is read out with it. */
  const password = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!refused) return
    const field = password.current?.querySelector('input')
    field?.focus()
    field?.select()
  }, [refused])

  const other = (way: typeof busy) => busy !== null && busy !== way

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
        // (no authenticator, nothing saved) and the person never asked for them. Nor for the connection.
        if (!controller.signal.aborted && e instanceof CeremonyError && e.failure.code !== 'network')
          setError(messageOf(e))
      }
    })()
    return () => controller.abort()
  }, [passkeyOffered, methods?.password])

  const start = (way: typeof busy) => {
    setBusy(way)
    setError(null)
    setRefused(null)
  }

  const submitPassword = async (form: FormData) => {
    start('password')
    try {
      await passwordLogin(String(form.get('username') ?? ''), String(form.get('password') ?? ''))
      signedIn()
    } catch (err) {
      setRefused(messageOf(err))
      setBusy(null)
    }
  }

  const signInWithPasskey = async () => {
    autofill.current?.abort()
    start('passkey')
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
    start('sso')
    try {
      await startSso({ purpose: 'login', returnTo: location.pathname + location.search })
    } catch (err) {
      setError(messageOf(err))
      setBusy(null)
    }
  }

  return (
    <main className="entry">
      <div className="entry-paper" data-page="login">
        <img className="entry-brand" src="/icon.png" alt="" width={40} height={40} />
        <h1 className="entry-title" id="login-title">
          {text.signIn.title}
        </h1>
        {expired ? (
          <p className="entry-lead" role="status">
            {text.signIn.expired}
          </p>
        ) : isConnectPage(location.pathname) ? (
          <p className="entry-lead">{text.connect.logInFirst}</p>
        ) : null}
        {methods === null ? (
          <Loading of="list" count={4}>
            {text.main.loading}
          </Loading>
        ) : (
          <>
            {methods.password ? (
              <Form className="entry-form" onSubmit={submitPassword} aria-labelledby="login-title">
                <Field label={text.signIn.username}>
                  <Input
                    name="username"
                    autoComplete={passkeyOffered ? 'username webauthn' : 'username'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    required
                    autoFocus
                    aria-describedby="login-title"
                  />
                </Field>
                <div ref={password}>
                  <Field label={text.signIn.password} error={refused ?? undefined}>
                    <Input name="password" type="password" autoComplete="current-password" enterKeyHint="go" required />
                  </Field>
                </div>
                <Button type="submit" variant="primary" wide busy={busy === 'password'} disabled={other('password')}>
                  {busy === 'password' ? text.signIn.working : text.signIn.submit}
                </Button>
              </Form>
            ) : methods.ssoOnly ? null : (
              <p className="entry-lead">{sso ? text.signIn.passwordOffSso : text.signIn.passwordOff}</p>
            )}
            {methods.ssoOnly && sso ? <p className="entry-lead">{text.signIn.ssoOnly(sso.name)}</p> : null}
            {methods.password && (passkeyOffered || sso) ? <div className="entry-or">{text.signIn.or}</div> : null}
            {passkeyOffered || sso ? (
              <div className="entry-ways">
                {passkeyOffered ? (
                  <Button
                    wide
                    variant={methods.password ? 'default' : 'primary'}
                    busy={busy === 'passkey'}
                    disabled={other('passkey')}
                    onClick={() => void signInWithPasskey()}
                  >
                    <AinaIcon name="key" />
                    {busy === 'passkey' ? text.signIn.working : text.signIn.passkey}
                  </Button>
                ) : null}
                {sso ? (
                  <Button
                    wide
                    variant={methods.ssoOnly ? 'primary' : 'default'}
                    busy={busy === 'sso'}
                    disabled={other('sso')}
                    onClick={() => void signInWithSso()}
                  >
                    <AinaIcon name="login-2" />
                    {busy === 'sso' ? text.signIn.ssoLeaving(sso.name) : text.signIn.sso(sso.name)}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <p className="aina-error" role="alert">
              {error}
            </p>
            {passkeyOffered || (!methods.password && sso) ? null : (
              <p className="aina-hint">
                {methods.passkey === false || support === 'insecure'
                  ? text.signIn.passkeyInsecure
                  : text.signIn.passkeyUnsupported}
              </p>
            )}
          </>
        )}
        <OneTimeLink />
      </div>
    </main>
  )
}

/** For whoever runs this Aina and cannot get in, both ways it can have been installed. */
function OneTimeLink() {
  return (
    <div className="login-help">
      <Fold title={text.signIn.help.title}>
        <p>{text.signIn.help.ask}</p>
        <p>{text.signIn.help.run}</p>
        <Command line={text.signIn.help.docker} />
        <p className="aina-hint">{text.signIn.help.noDocker}</p>
        <Command line={text.signIn.help.source} />
        <p>{text.signIn.help.open}</p>
        <p className="aina-hint">{text.signIn.help.firstRun}</p>
      </Fold>
    </div>
  )
}

function Command({ line }: { line: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copied = state === 'copied'
  const copy = async () => {
    setState((await copyText(line)) === 'copied' ? 'copied' : 'failed')
    setTimeout(() => setState('idle'), 2000)
  }
  return (
    <>
      <div className="login-command">
        <code>{line}</code>
        <IconButton small label={copied ? text.signIn.help.copied : text.signIn.help.copy} onClick={() => void copy()}>
          <AinaIcon name={copied ? 'check' : 'copy'} />
        </IconButton>
      </div>
      {state === 'failed' ? (
        <p className="aina-error" role="alert">
          {text.agents.copyFailed}
        </p>
      ) : null}
    </>
  )
}
