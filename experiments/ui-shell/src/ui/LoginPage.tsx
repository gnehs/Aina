import { Building2, KeyRound, Link2Off, LoaderCircle } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { ApiError } from "../api/actions"
import { api, devControls } from "../api/client"
import { t } from "../i18n/zh-TW"
import { navigate } from "../state/router"

type Phase =
  | { name: "idle" }
  | { name: "redeeming" }
  | { name: "failed"; title: string; body: string }

const failure = (e: unknown): Phase => {
  const code = e instanceof ApiError ? e.code : "network"
  switch (code) {
    case "link_expired":
      return { name: "failed", title: t.login.expiredTitle, body: t.login.expiredBody }
    case "link_used":
      return { name: "failed", title: t.login.usedTitle, body: t.login.usedBody }
    case "link_invalid":
      return { name: "failed", title: t.login.invalidTitle, body: t.login.invalidBody }
    default:
      return { name: "failed", title: t.login.networkTitle, body: t.login.networkBody }
  }
}

export function LoginPage({ token }: { token: string | null }) {
  const [phase, setPhase] = useState<Phase>(token ? { name: "redeeming" } : { name: "idle" })
  const started = useRef<string | null>(null)

  useEffect(() => {
    if (!token || started.current === token) return
    started.current = token
    setPhase({ name: "redeeming" })
    api.call("auth.redeemLink", { token }).then(
      () => navigate({ name: "home" }, { replace: true }),
      (e) => setPhase(failure(e)),
    )
  }, [token])

  return (
    <main className="login">
      <div className="login-card" aria-live="polite">
        {phase.name !== "failed" ? (
          <div className="login-brand" aria-hidden="true">
            🌱
          </div>
        ) : null}
        {phase.name === "redeeming" ? (
          <>
            <h1 className="login-title">{t.login.redeeming}</h1>
            <LoaderCircle className="spin login-spinner" size={22} strokeWidth={2} aria-hidden="true" />
          </>
        ) : phase.name === "failed" ? (
          <>
            <div className="login-problem-icon" aria-hidden="true">
              <Link2Off size={22} strokeWidth={1.75} />
            </div>
            <h1 className="login-title">{phase.title}</h1>
            <p className="login-lead">{phase.body}</p>
            <a
              className="button"
              href="/login"
              onClick={(e) => {
                e.preventDefault()
                navigate({ name: "login", token: null }, { replace: true })
                setPhase({ name: "idle" })
              }}
            >
              {t.login.goHome}
            </a>
          </>
        ) : (
          <>
            <h1 className="login-title">{t.login.title}</h1>
            <p className="login-lead">{t.login.lead}</p>
            {devControls ? (
              <div className="login-demo">
                <p>{t.login.demoHint}</p>
                <a
                  className="button primary wide"
                  href={`/login?token=valid-${Date.now()}`}
                  onClick={(e) => {
                    e.preventDefault()
                    navigate({ name: "login", token: `valid-${Date.now()}` })
                  }}
                >
                  {t.login.demoLink}
                </a>
              </div>
            ) : null}
          </>
        )}
        {phase.name !== "redeeming" ? (
          <div className="login-alt">
            <button type="button" className="button wide" disabled aria-describedby="login-soon">
              <KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />
              {t.login.passkey}
            </button>
            <button type="button" className="button wide" disabled aria-describedby="login-soon">
              <Building2 size={16} strokeWidth={1.75} aria-hidden="true" />
              {t.login.sso}
            </button>
            <p id="login-soon" className="login-soon">
              {t.login.soon}
            </p>
          </div>
        ) : null}
      </div>
    </main>
  )
}
