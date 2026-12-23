import type { AgentId, UserId } from './ids'

/** What an agent asking to be connected says about itself. Nobody has checked it. */
export type ConnectClaim = { readonly name: string; readonly system: string }

/** An agent's request to be connected, as the person deciding on it sees it. */
export type Connection = ConnectClaim & {
  /** Shown here and by the agent, so the person can tell it is their agent's. */
  readonly code: string
  /** Where the request came from. null when that is not known (adapters/address.ts). */
  readonly ip: string | null
  readonly requestedAt: string
  readonly expiresAt: string
  /** approved: the agent has not picked its token up yet. */
  readonly stage: 'waiting' | 'approved' | 'connected' | 'refused'
  /** Which agent it became. null until the person says yes: before that the request may only claim to be one. */
  readonly agentId: AgentId | null
  /**
   * Where the browser goes back to on approval, for a tool that asked through the authorization address
   * (docs/decisions/43): the site, and the path, since one site may hold anyone's pages. Such a request has
   * no code to compare. null for an agent that asked with a prompt.
   */
  readonly returnsTo: { readonly host: string; readonly path: string } | null
}

/** What approving answers. */
export type Approval = Connection & {
  /** The address to go back to, carrying the authorization code. In this answer and nowhere else. */
  readonly returnUrl: string | null
}

/** A code as it is shown and put in addresses: WDJB-MJHT. */
export const shownCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`
/** However it was typed: small letters, spaces, no dash. */
export const plainCode = (typed: string): string => typed.toUpperCase().replace(/[^A-Z]/g, '')

/** The agent a request was connected to, and the token it will get. No token exists until it is picked up. */
export type ApprovedAgent = {
  readonly agentId: AgentId
  readonly tokenName: string
  readonly tokenExpiresAt: string | null
}

/** null: no such code, or someone else has dealt with it. */
export type ConnectAnswer = Connection | { readonly retryAfterMs: number } | null

/**
 * The requests as the people who decide on them reach them (auth/connect.ts keeps them). Both ways of
 * asking are decided on here, through the same actions and page.
 */
export type ConnectDesk = {
  look(by: UserId, code: string): ConnectAnswer
  /** `decide` runs in one aina.db transaction; when it throws, nothing is written and the request still waits. */
  approve(
    by: UserId,
    code: string,
    decide: (claim: ConnectClaim) => ApprovedAgent,
  ): Approval | Exclude<ConnectAnswer, Connection>
  refuse(by: UserId, code: string): ConnectAnswer
}

/**
 * What a person pastes to an agent to connect it. `origin` is where they open this Aina. The MCP address
 * comes first: an agent that can use OAuth needs nothing else, the guide and the name are for the others.
 */
export const connectPrompt = (origin: string): string =>
  `請用 MCP 連到我的 Aina：${origin}/mcp\n支援 OAuth 就直接連，我會在瀏覽器確認。\n不支援再讀 ${origin}/connect.md，照裡面的步驟申請。名字用你平常的稱呼，系統寫你在哪個工具或平台上執行。`
