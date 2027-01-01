import type { WriteMeta, WriteTx } from '../changes/committer'
import type { ProjectFacts, Role } from '../core/access'
import type { Actor, ActorSnapshot, Session } from '../core/actor'
import type { NodeId, ProjectId, RestorePointId, Rev, UserId } from '../core/ids'
import type { BasisSchema, z } from '../core/schema'
import { translatedAmong } from '../core/speaking'
import { text } from '../core/text'
import type { LinkScope } from '../core/visitor'
import type { Handle, Mode } from '../gate/gate'
import type { FilesShown, ReadView } from '../gate/view'
import type { AccountServices, ProjectServices } from './services'

export type { FilesShown, Handle, Mode, ReadView, WriteMeta, WriteTx }

/**
 * One definition per action. The HTTP route (POST /api/actions/<name>), the MCP tool, input
 * validation, the role needed, the reason rule and dry-run support all come from this value.
 *
 *   effect 'read'      run(view, input, ctx)  content reads, no transaction. May wait for an isolate
 *   effect 'write'     run(tx, input)         content writes, inside the committer's transaction (sync)
 *   effect 'platform'  run(ctx, input)        lifecycle, restore points, history: through injected services
 *   scope 'account'    run(ctx, input)        not bound to one project: create, list, search
 */
type ObjectSchema = z.ZodObject
/** A write's input schema must declare `basis: BasisSchema`; the committer checks every write against it. */
type WriteSchema = ObjectSchema & { readonly shape: { readonly basis: typeof BasisSchema } }

type Common<S extends ObjectSchema> = {
  readonly name: string
  readonly summary: string
  /** MCP tool name, or null for web-only actions (the editor's autosave, for example). */
  readonly mcp: { readonly tool: string } | null
  /** Approvals, rewinds and other actions only a person on the web may do (spec §11). */
  readonly humanOnly?: boolean
  /**
   * Whether an agent-made web page may call it, in its visitor's name. Off unless said: a new action is
   * out of every app's reach. 'files' also needs the app to have declared the file library.
   */
  readonly app?: true | 'files'
  /**
   * A permission of its own, given to one agent in one project by its person. Without it in that project
   * the action does not exist for the agent; without it anywhere the tool is not listed. Never for people.
   */
  readonly requires?: 'browser'
  /**
   * What MCP's annotations say of it. Unsaid, a read changes nothing and everything else may destroy, so
   * one left out errs that way. 'adds': nothing that was there is changed or replaced. 'destroys': a read that
   * can end or replace something.
   */
  readonly impact?: 'adds' | 'destroys'
  readonly input: S
  /**
   * A valid wire input, checked by the contract test. Its words are from `text.examples`, each on its own, and
   * `exampleOf` says it in the language of whoever is told.
   */
  readonly example: z.input<S>
}

/**
 * A read for people without an account (registry.ts names them all). What it answers goes to people
 * nobody knows, so it says nothing about who works in the project.
 */
export type VisitorRead<S extends ObjectSchema = ObjectSchema, O = unknown> = Pick<
  ReadAction<S, O>,
  'input' | 'example'
> & { run(view: ReadView, input: z.output<S> & ProjectInput, ctx: VisitorContext): O | Promise<O> }

type ProjectInput = { readonly projectId: ProjectId }
type WriteInput = ProjectInput & { readonly basis: Rev }

/** What a read action knows besides the content. `payer`: whose turn it uses in an isolate. */
export type ReadContext = { readonly project: ProjectFacts; readonly role: Role; readonly payer: string }
/** `shows`: what the view link they came with does; null for someone with an app's link. */
export type VisitorContext = ReadContext & { readonly shows: LinkScope | null }

export type ReadAction<S extends ObjectSchema = ObjectSchema, O = unknown> = Common<S> & {
  readonly scope: 'project'
  readonly effect: 'read'
  readonly role: Role
  run(view: ReadView, input: z.output<S> & ProjectInput, ctx: ReadContext): O | Promise<O>
}

/**
 * `principal` is the person the write is for (an agent's owner): whose turn it uses in an isolate.
 * `handle` and `services` are for a preparation that needs more than the view: an upload moves its
 * bytes into place here.
 */
export type PrepareContext = {
  readonly principal: UserId
  /** The caller by the name they have now, for what a file or a version says about who made it. */
  readonly by: ActorSnapshot
  readonly handle: Handle<'write'>
  /** Nothing will be written, so nothing should be put in place for it. */
  readonly dryRun: boolean
  readonly services: Pick<ProjectServices, 'files' | 'exports' | 'drawing' | 'apps' | 'restorePoints' | 'printing'>
}

export type WriteAction<S extends WriteSchema = WriteSchema, O = unknown, P = undefined> = Common<S> & {
  readonly scope: 'project'
  readonly effect: 'write'
  readonly role: Role
  /**
   * Optional asynchronous work before the transaction, on a read view of the current state (a
   * document parses its Markdown here, in an isolate). Other writes may land while it runs; whatever `run` then writes or
   * depends on, and what the view here was told it depends on, is still checked against `basis`, so a stale
   * preparation ends in a conflict.
   */
  prepare?(view: ReadView, input: z.output<S> & WriteInput, ctx: PrepareContext): Promise<P>
  /**
   * Whether to make a restore point of the project as it is before this write, for writes that throw
   * content away on purpose. The point is dropped again if the write is refused or changes nothing.
   * With `app`, for a version of an app going live: `required` refuses the write when no point can be made.
   */
  restorePointBefore?(
    view: ReadView,
    input: z.output<S> & WriteInput,
    prepared: P,
  ): boolean | { readonly app: { readonly nodeId: NodeId; readonly number: number }; readonly required: boolean }
  /**
   * Synchronous: it runs inside the project's single write transaction. Write only via tx.put / tx.del.
   * `point`: the one made or reused for it. null: `restorePointBefore` asked and none could be made.
   */
  run(tx: WriteTx, input: z.output<S> & WriteInput, prepared: P, point?: RestorePointId | null): O
  /**
   * Synchronous, right after the transaction: what goes with the write and is kept outside the project's
   * databases. A write that was refused, by a conflict for one, never gets here.
   */
  landed?(prepared: P): void
}

export type ProjectContext<M extends Mode = Mode, R extends Role = Role> = {
  readonly handle: Handle<M, R>
  readonly view: ReadView
  readonly meta: WriteMeta
  readonly services: ProjectServices
  /** null when it came another way than over HTTP. */
  readonly from: RequestFrom | null
}

export type PlatformAction<
  S extends ObjectSchema = ObjectSchema,
  O = unknown,
  M extends Mode = Mode,
  R extends Role = Role,
> = Common<S> & {
  readonly scope: 'project'
  readonly effect: 'platform'
  readonly mode: M
  readonly role: R
  /** Whether it changes anything; mutating actions require `reason` from agents. */
  readonly mutates: boolean
  run(ctx: ProjectContext<M, R>, input: z.output<S> & ProjectInput): O | Promise<O>
}

/** How the request reached the server, for the few actions about just that. */
export type RequestFrom = {
  /** The address the browser has Aina open at. The adapter has checked it is one of Aina's own. */
  readonly origin: string | null
  readonly headers: Headers
  /** Who the connection is with: the browser, or the last proxy before Aina. */
  readonly connection: string | null
  /** Where this request opened Aina, for an address handed back to the caller. */
  readonly site: string
}

export type AccountContext = {
  readonly session: Session
  /** null when it came another way than over HTTP. */
  readonly from: RequestFrom | null
  readonly meta: WriteMeta
  readonly services: AccountServices
}

export type AccountAction<S extends ObjectSchema = ObjectSchema, O = unknown> = Common<S> & {
  readonly scope: 'account'
  readonly mutates: boolean
  /** Hides the action, as not_found and absent from the MCP tool list, from actors it does not apply to. */
  availableTo?(actor: Actor): boolean
  /** It is how a persona gets its name, so it takes no `as` and nobody has to give one (decision 44). */
  readonly namesCaller?: true
  /** Only an enabled admin sees it; to anyone else it does not exist, whatever input they send. */
  readonly adminOnly?: boolean
  run(ctx: AccountContext, input: z.output<S>): O | Promise<O>
}

export type ActionDef =
  | ReadAction<ObjectSchema, unknown>
  | WriteAction<WriteSchema, unknown, unknown>
  | PlatformAction<ObjectSchema, unknown, Mode, Role>
  | AccountAction<ObjectSchema, unknown>

export function defineAction<S extends ObjectSchema, O>(def: ReadAction<S, O>): ReadAction<S, O>
export function defineAction<S extends WriteSchema, O, P = undefined>(def: WriteAction<S, O, P>): WriteAction<S, O, P>
export function defineAction<S extends ObjectSchema, O, M extends Mode, R extends Role>(
  def: PlatformAction<S, O, M, R>,
): PlatformAction<S, O, M, R>
export function defineAction<S extends ObjectSchema, O>(def: AccountAction<S, O>): AccountAction<S, O>
export function defineAction(def: ActionDef): ActionDef {
  return Object.freeze(def)
}

export function visitorRead<S extends ObjectSchema, O>(def: VisitorRead<S, O>): VisitorRead<S, O> {
  return Object.freeze(def)
}

const exampleWord = translatedAmong(text.examples)
const said = (value: unknown): unknown =>
  typeof value === 'string'
    ? exampleWord(value)
    : Array.isArray(value)
      ? value.map(said)
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [exampleWord(k), said(v)]))
        : value

/** An action's example as the one who asked reads it, the names of columns too. */
export const exampleOf = ({ example }: Pick<ActionDef | VisitorRead, 'example'>) =>
  said(example) as Record<string, unknown>

export function mutates(def: ActionDef): boolean {
  if (def.scope === 'account') return def.mutates
  return def.effect === 'write' || (def.effect === 'platform' && def.mutates)
}
