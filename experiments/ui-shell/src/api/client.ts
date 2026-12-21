import { type ActionInput, type ActionName, type ActionOutput, ApiError, type Transport } from "./actions"
import { fakeControls, fakeTransport } from "./fake"

/**
 * The real server's single route: POST `{ action, input }`, answered with
 * `{ ok: true, output }` or `{ ok: false, error: { code, message, current? } }`.
 */
const httpTransport: Transport = async (action, input) => {
  let res: Response
  try {
    res = await fetch("/api/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action, input }),
    })
  } catch {
    throw new ApiError("network", "network")
  }
  const body = (await res.json()) as
    | { ok: true; output: unknown }
    | { ok: false; error: { code: ApiError["code"]; message: string; current?: ApiError["current"] } }
  if (!body.ok) throw new ApiError(body.error.code, body.error.message, body.error.current)
  return body.output as never
}

const useHttp = import.meta.env.VITE_AINA_API === "http"
const transport: Transport = useHttp ? httpTransport : fakeTransport

/** Failure and conflict switches, present only while the shell runs on the in-memory backend. */
export const devControls = useHttp ? null : fakeControls

export const api = {
  call<A extends ActionName>(action: A, input: ActionInput<A>): Promise<ActionOutput<A>> {
    return transport(action, input)
  },
}
