/**
 * What stands between the program of an app's server and whatever runs it (server/src/backend/contract.ts).
 * A build puts it around `server/index.ts`, so the runner only has to pass calls on: `env.database()` and
 * the rest are made here, in the program's own process, one for each request.
 */
import type { Env as Channel, EnvAnswer, StandIns } from '../../server/src/backend/contract'
import { ApiError } from './api-error'
import type { Call } from './basis'
import { createData } from './data'
import { text } from './text'
import type { Backend, Env, Me } from './types'

/** As in server/src/backend/pipe.ts. */
const maxFileId = 100

/** For a call nobody can stop: the run's own end does. */
const never = new AbortController().signal

/**
 * Nobody outside can guess it, so what an app sends along of what others wrote never becomes the password. Of
 * digits and letters alone, it reads the same in JSON as in a form.
 */
const madeUp = (): string => crypto.randomUUID().replaceAll('-', '')

function envOf(channel: Channel): Env {
  const ask = async (name: string, input: unknown): Promise<unknown> => {
    const answer = await channel({ kind: 'action', name, input }, never)
    if (answer.kind !== 'value') throw failureOf(answer)
    return answer.value
  }
  const { database, sql, readDoc, readSheet, sheetTabs, writeSheet, listFiles } = createData(ask as Call)
  const own: Record<string, unknown> = {
    database,
    sql,
    readDoc,
    readSheet,
    sheetTabs,
    writeSheet,
    listFiles,
    readFile: async (file: { id: string; version?: number }): Promise<Response> => {
      // 0 names no version, as in `fileUrl`.
      const version = file.version || null
      const sound =
        typeof file.id === 'string' &&
        file.id.length <= maxFileId &&
        (version === null || (Number.isSafeInteger(version) && version > 0))
      // What could not be a file at all is asked for as none, so aina answers it in the same words.
      const what = sound ? { id: file.id, version } : { id: '', version: null }
      const answer = await channel({ kind: 'file', ...what }, never)
      if (answer.kind !== 'response') throw failureOf(answer)
      const headers = answer.headers.map(([n, v]): [string, string] => [n, v])
      return new Response(answer.body, { status: answer.status, headers })
    },
    me: async () => ((await ask('me', {})) as { value: Me }).value,
  }
  /** By connection, then by field. Only what the program has read is told to aina, which looks for it in requests. */
  const standIns = new Map<string, Map<string, string>>()
  const standInOf = (name: string, field: string): string => {
    const made = standIns.get(name) ?? new Map<string, string>()
    standIns.set(name, made)
    const one = made.get(field) ?? madeUp()
    made.set(field, one)
    return one
  }
  const connection = (name: string) => ({
    field: (field: string) => standInOf(name, field),
    get username() {
      return standInOf(name, 'username')
    },
    get password() {
      return standInOf(name, 'password')
    },
    async fetch(path: string, init?: RequestInit): Promise<Response> {
      // A Request reads the method, the headers and the body the way fetch would.
      const read = new Request('http://app.invalid/', init)
      const body = init?.body == null ? null : new Uint8Array(await read.arrayBuffer())
      const sent = [...read.headers]
      const about = { connection: name, method: read.method, path, headers: sent, body }
      const made = standIns.get(name)
      // Entries, so a field called `__proto__` is one like any other.
      const theirs: StandIns | null = made ? Object.fromEntries(made) : null
      const call = { kind: 'connect' as const, ...about, standIns: theirs }
      const answer = await channel(call, init?.signal ?? never)
      if (answer.kind !== 'response') throw failureOf(answer)
      const bodiless = answer.status === 204 || answer.status === 205 || answer.status === 304
      const headers = answer.headers.map(([n, v]): [string, string] => [n, v])
      return new Response(bodiless ? null : answer.body, { status: answer.status, headers })
    },
  })
  return new Proxy(own, {
    get(target, name) {
      // `then`: what returns `env` from an async function must get it back, and not wait for it.
      if (typeof name !== 'string' || name === 'then') return undefined
      return Object.hasOwn(target, name) ? target[name] : connection(name)
    },
  }) as unknown as Env
}

const failureOf = (answer: EnvAnswer) =>
  new ApiError(
    answer.kind === 'failed'
      ? { code: answer.code, message: answer.message }
      : { code: 'internal', message: text.unreadable },
  )

/** `app`: what `server/index.ts` exports by default. */
export function serveBackend(app: unknown) {
  const handlers = (typeof app === 'object' && app !== null ? app : {}) as Partial<Backend>
  const { fetch, scheduled } = handlers
  if (typeof fetch !== 'function' && typeof scheduled !== 'function') {
    throw new Error(text.serverExport)
  }
  type Ctx = Parameters<NonNullable<Backend['fetch']>>[2]
  type Controller = Parameters<NonNullable<Backend['scheduled']>>[0]
  return {
    ...(typeof fetch === 'function' && {
      fetch: (request: Request, channel: Channel, ctx: Ctx) => fetch.call(app, request, envOf(channel), ctx),
    }),
    ...(typeof scheduled === 'function' && {
      scheduled: (controller: Controller, channel: Channel, ctx: Ctx) =>
        scheduled.call(app, controller, envOf(channel), ctx),
    }),
  }
}
