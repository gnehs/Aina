import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { useWorkspace } from '../state/workspace'
import { text } from '../text'

/**
 * Shown to anyone without a login. Logging in happens on server-owned pages (/auth/login/<code>,
 * /auth/setup/<code>) that set the cookie and send the browser back here, so this page only explains
 * how to get such a link.
 */
export default function LoginPage() {
  const expired = useWorkspace((s) => s.expired)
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
    <main className="login">
      <div className="login-card">
        <div className="login-brand" aria-hidden="true">
          🌱
        </div>
        <h1 className="login-title">{text.login.title}</h1>
        {expired ? (
          <p className="login-expired" role="status">
            {text.login.expired}
          </p>
        ) : null}
        <p className="login-lead">{text.login.lead}</p>
        <section className="login-steps" aria-labelledby="login-steps-title">
          <h2 id="login-steps-title" className="login-steps-title">
            {text.login.stepsTitle}
          </h2>
          <ol>
            <li>
              <p>{text.login.stepCommand}</p>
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
            </li>
            <li>
              <p>{text.login.stepOpen}</p>
            </li>
          </ol>
        </section>
        <section className="login-first" aria-labelledby="login-first-title">
          <h2 id="login-first-title" className="login-steps-title">
            {text.login.firstRunTitle}
          </h2>
          <p>{text.login.firstRunBody}</p>
        </section>
      </div>
    </main>
  )
}
