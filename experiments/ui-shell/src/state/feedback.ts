import { toast } from "@ui-sdk/react/toast"
import { ApiError } from "../api/actions"
import type { Actor } from "../domain"
import { t } from "../i18n/zh-TW"

export function actorName(actor: Actor, meId: string): string {
  if (actor.kind === "agent") return t.actor.agentFor(actor.name, actor.owner.id === meId ? t.actor.me : actor.owner.name)
  return actor.person.id === meId ? t.actor.me : actor.person.name
}

export function reportFailure(error: unknown, meId: string, retry?: () => void) {
  const e = error instanceof ApiError ? error : new ApiError("network", String(error))
  const retryAction = retry ? { label: t.toast.retry, onAction: () => retry() } : undefined
  switch (e.code) {
    case "conflict": {
      const who = e.current ? actorName(e.current.updatedBy, meId) : ""
      toast(t.toast.conflict, {
        type: "warning",
        description: t.toast.conflictBody(who, e.current?.name ?? ""),
        duration: 9000,
      })
      return
    }
    case "forbidden":
      toast(t.toast.forbidden, { type: "error", description: t.toast.forbiddenBody })
      return
    case "invalid":
      toast(t.toast.invalid, { type: "error" })
      return
    default:
      toast(t.toast.failed, { type: "error", description: t.toast.failedBody, action: retryAction, duration: 9000 })
  }
}

export function notify(title: string, options?: Parameters<typeof toast>[1]) {
  toast(title, options)
}
