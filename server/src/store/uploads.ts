import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { type FileHandle, open } from 'node:fs/promises'
import { join } from 'node:path'
import type { ActorSnapshot } from '../core/actor'
import type { LoginId } from '../core/ids'
import {
  AgentIdSchema,
  FileIdSchema,
  NodeIdSchema,
  TokenIdSchema,
  UploadIdSchema,
  UserIdSchema,
  z,
} from '../core/schema'
import { isPast } from '../core/time'
import { replaceFile } from './files'

/**
 * Uploads in progress: `uploads/<id>.json` says what is coming and how much of it is safely on disk,
 * `<id>.part` holds the bytes. Kept beside the databases, not in them, so a rewind does not touch a
 * running upload and a restore point does not carry one.
 *
 *   open    `received` bytes are written and synced. After a restart the .part is cut back to that.
 *   sealed  every byte arrived and was read back: this is its hash, size and type. It is written
 *           before the .part becomes a blob, so a crash in between is finished by asking again.
 *   listed  it is a file now and holds no place. What was answered is kept for a while, for a sender
 *           that never heard it. Only an app's uploads end here; the others are removed.
 */
const state = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('open'), received: z.number() }),
  z.object({ kind: z.literal('sealed'), sha256: z.string(), size: z.number(), mime: z.string() }),
  z.object({ kind: z.literal('listed'), answer: z.string() }),
])

const record = z.object({
  id: UploadIdSchema,
  folder: z.string(),
  name: z.string(),
  /** Bytes to expect. A link learns this only when its request ends; until then it is null. */
  size: z.number().nullable(),
  maxBytes: z.number(),
  /** What the uploader says the hash is, checked once the last byte is in. */
  sha256: z.string().nullable(),
  /** Only the same person or agent may send bytes to it, and it counts only while they may. */
  holder: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('human'), userId: UserIdSchema }),
    z.object({ kind: z.literal('agent'), agentId: AgentIdSchema, owner: UserIdSchema }),
  ]),
  by: z.custom<ActorSnapshot>((v) => typeof v === 'object' && v !== null),
  /** What the change log will say about the file this becomes. */
  meta: z.object({
    reason: z.string().nullable(),
    taskId: z.string().nullable(),
    model: z.string().nullable(),
    /** The persona that started it, by name. */
    as: z.string().optional(),
  }),
  expiresAt: z.string(),
  /**
   * Set for an upload an app started: only through that app does it go on, and `folder` is inside the
   * app's own. Which folder that is by then is settled when the file is listed.
   */
  app: z.object({ id: NodeIdSchema, title: z.string().nullable(), replace: z.boolean() }).nullable().default(null),
  /** Set for a one-time link: its secret's hash, who made it, and the version it may follow. */
  link: z
    .object({
      hash: z.string(),
      grantee: z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('login'),
          userId: UserIdSchema,
          loginId: z.custom<LoginId>((v) => typeof v === 'string'),
          via: z.enum(['web', 'mcp']),
        }),
        z.object({ kind: z.literal('token'), tokenId: TokenIdSchema, via: z.enum(['web', 'mcp']) }),
      ]),
      replaces: z.object({ fileId: FileIdSchema, version: z.number() }).nullable(),
    })
    .nullable(),
  state,
})

export type UploadRecord = z.infer<typeof record>

/** Why bytes stopped being accepted. 'interrupted' is the sender going away; what arrived is kept. */
export type Stop = 'interrupted' | 'too_large' | 'disk_full' | null

const isDiskFull = (e: unknown) =>
  e instanceof Error && 'code' in e && (e.code === 'ENOSPC' || e.code === 'EDQUOT' || e.code === 'EFBIG')

type Live = {
  /** Work on one upload runs one at a time; each task waits for the one before. */
  tail: Promise<unknown>
  /** How many tasks are running or waiting. While there are any, nothing about the upload is idle. */
  turns: number
  /**
   * Ends the newest request sending to it, whether that waits, opens the file or writes. Each newer
   * request does this to the one before, so all older ones have been told already.
   */
  newest: AbortController | null
  received: number
  /** How much of `received` is certain to be on disk. */
  synced: number
}

/** How much one upload may bring before its limit is asked again. */
const limitEvery = 4 * 1024 * 1024
/** How much may arrive before the disk is asked again, and before one upload's bytes are synced. */
const checkEvery = 32 * 1024 * 1024

export function createUploads(deps: { freeBytes: (dir: string) => number; reserveBytes: number }) {
  const live = new Map<string, Live>()
  /** Of all uploads together: many connections that each bring little can fill the disk too. */
  let sinceCheck = 0

  /**
   * Bytes not synced yet are taken off, because a file system may not have counted them. While the
   * answer is yes it is asked for every piece, so every upload stops, not only the one that asked.
   */
  function diskFull(dir: string): boolean {
    let unsynced = 0
    for (const l of live.values()) unsynced += l.received - l.synced
    const full = deps.freeBytes(dir) - unsynced < deps.reserveBytes
    if (!full) sinceCheck = 0
    return full
  }

  const recordPath = (dir: string, id: string) => join(dir, `${id}.json`)
  const partPath = (dir: string, id: string) => join(dir, `${id}.part`)

  /** The records in each folder, read once. Only this process writes them, and they are asked for while bytes arrive. */
  const folders = new Map<string, Map<string, UploadRecord>>()

  function recordsIn(dir: string): Map<string, UploadRecord> {
    let records = folders.get(dir)
    if (!records) {
      records = new Map()
      for (const f of existsSync(dir) ? readdirSync(dir) : []) {
        if (!/^up_[0-9A-Z]{26}\.json$/.test(f)) continue
        const parsed = record.safeParse(JSON.parse(readFileSync(join(dir, f), 'utf8')))
        if (parsed.success) records.set(parsed.data.id, parsed.data)
      }
      folders.set(dir, records)
    }
    return records
  }

  const read = (dir: string, id: string): UploadRecord | null => recordsIn(dir).get(id) ?? null

  /** Replaced whole, so a reader or a crash sees the old record or the new one. */
  function write(dir: string, r: UploadRecord): UploadRecord {
    const path = recordPath(dir, r.id)
    writeFileSync(`${path}.tmp`, JSON.stringify(r), { flush: true })
    replaceFile(`${path}.tmp`, path)
    recordsIn(dir).set(r.id, r)
    return r
  }

  function liveOf(dir: string, r: UploadRecord): Live {
    let l = live.get(r.id)
    if (!l) {
      const part = partPath(dir, r.id)
      let received = 0
      if (r.state.kind === 'open') {
        const onDisk = statSync(part, { throwIfNoEntry: false })?.size ?? 0
        received = Math.min(onDisk, r.state.received)
        if (onDisk > received) truncateSync(part, received)
      } else if (r.state.kind === 'sealed') {
        received = r.state.size
      }
      l = { tail: Promise.resolve(), turns: 0, newest: null, received, synced: received }
      live.set(r.id, l)
    }
    return l
  }

  function inTurn<T>(l: Live, task: () => Promise<T>): Promise<T> {
    l.turns++
    const next = l.tail.then(task, task).finally(() => l.turns--)
    l.tail = next.catch(() => undefined)
    return next
  }

  /** What a failed sync wrote may be lost without another error, so it has to be sent again. */
  async function sync(l: Live, file: FileHandle) {
    try {
      await file.sync()
      l.synced = l.received
    } finally {
      l.received = l.synced
    }
  }

  async function receive(
    l: Live,
    dir: string,
    file: FileHandle,
    body: ReadableStream<Uint8Array>,
    limit: () => number,
    ended: AbortSignal,
  ) {
    const reader = body.getReader()
    const cancel = () => void reader.cancel().catch(() => undefined)
    ended.addEventListener('abort', cancel)
    if (ended.aborted) cancel()
    let allowed = limit()
    let askedAt = l.received
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (ended.aborted) return 'interrupted'
        if (done) return l.received > limit() ? 'too_large' : null
        if (l.received - askedAt > limitEvery) {
          allowed = limit()
          askedAt = l.received
        }
        if (l.received + value.length > allowed) {
          cancel()
          return 'too_large'
        }
        sinceCheck += value.length
        if (sinceCheck > checkEvery && diskFull(dir)) return 'disk_full'
        for (let sent = 0; sent < value.length; ) {
          const { bytesWritten } = await file.write(value, sent, value.length - sent, l.received + sent)
          sent += bytesWritten
        }
        l.received += value.length
        if (l.received - l.synced > checkEvery) await sync(l, file)
      }
    } catch (e) {
      if (isDiskFull(e)) return 'disk_full'
      return 'interrupted'
    } finally {
      ended.removeEventListener('abort', cancel)
    }
  }

  const uploads = {
    read,

    create(dir: string, r: UploadRecord): UploadRecord {
      mkdirSync(dir, { recursive: true })
      return write(dir, r)
    },

    list: (dir: string): UploadRecord[] => [...recordsIn(dir).values()],

    /**
     * Disk space an upload has a claim to: what it said it would bring, or for a link, which says
     * nothing, what has arrived. Any other is a blob by now and counted there.
     */
    claim: (dir: string, r: UploadRecord): number =>
      r.state.kind === 'open' ? (r.size ?? liveOf(dir, r).received) : 0,

    /** Whether a request is sending to it, or its content is being checked, right now. */
    active: (id: string): boolean => (live.get(id)?.turns ?? 0) > 0,

    /**
     * Writes `body` at `offset`, which must be where the upload stands (null: start over). Every request
     * still holding the same upload, or waiting for it, is a connection the sender gave up on, so it is
     * ended first. What arrived is synced and recorded even when the sender goes away half way, so the
     * next request continues from there.
     *
     * `limit` is the most the whole file may be. It is asked again on the way and at the end, because
     * other uploads take from the same room. `keepUntil` is asked when bytes start and again when they
     * stop: a link's few minutes are for starting, not for the sending.
     */
    async append(
      dir: string,
      id: string,
      offset: number | null,
      body: ReadableStream<Uint8Array> | null,
      limit: () => number,
      keepUntil: () => string,
    ): Promise<{ readonly at: 'gone' | 'elsewhere' | 'written'; readonly received: number; readonly stop: Stop }> {
      const first = read(dir, id)
      if (!first) return { at: 'gone', received: 0, stop: null }
      const l = liveOf(dir, first)
      l.newest?.abort()
      l.newest = new AbortController()
      const ended = l.newest.signal
      return inTurn(l, async () => {
        let r = read(dir, id)
        if (!r) return { at: 'gone', received: 0, stop: null }
        if (ended.aborted) {
          body?.cancel().catch(() => undefined)
          return { at: 'written', received: l.received, stop: 'interrupted' }
        }
        if (r.state.kind !== 'open') return { at: 'elsewhere', received: l.received, stop: null }
        if (offset === null && l.received > 0) {
          truncateSync(partPath(dir, id), 0)
          l.received = l.synced = 0
        }
        if (offset !== null && offset !== l.received) return { at: 'elsewhere', received: l.received, stop: null }
        if (diskFull(dir)) return { at: 'written', received: l.received, stop: 'disk_full' }
        if (r.link) r = write(dir, { ...r, size: null, expiresAt: keepUntil() })
        const file = await open(partPath(dir, id), existsSync(partPath(dir, id)) ? 'r+' : 'w+')
        let stop: Stop
        try {
          stop = body ? await receive(l, dir, file, body, limit, ended) : null
          // The next request to a link starts over, so what this one brought would only take up space.
          if (r.link && stop !== null) l.received = l.synced = 0
          // A failed write can leave part of a piece past the last whole one.
          await file.truncate(l.received)
          await sync(l, file)
        } finally {
          await file.close()
        }
        if (r.link && stop !== null) rmSync(partPath(dir, id), { force: true })
        write(dir, {
          ...r,
          size: r.link ? (stop === null ? l.received : null) : r.size,
          state: { kind: 'open', received: l.received },
          expiresAt: keepUntil(),
        })
        return { at: 'written', received: l.received, stop }
      })
    },

    /** Drops the bytes and keeps the upload, for one whose content turned out wrong. */
    restart(dir: string, r: UploadRecord): void {
      rmSync(partPath(dir, r.id), { force: true })
      const l = liveOf(dir, r)
      l.received = l.synced = 0
      write(dir, { ...r, size: r.link ? null : r.size, state: { kind: 'open', received: 0 } })
    },

    /** Runs `task` on the finished .part with nothing else writing. It returns the record to keep. */
    seal<T>(dir: string, id: string, task: (r: UploadRecord, part: string, save: typeof write) => Promise<T>) {
      const first = read(dir, id)
      if (!first) return Promise.resolve(null)
      return inTurn(liveOf(dir, first), async () => {
        const r = read(dir, id)
        return r ? task(r, partPath(dir, id), write) : null
      })
    },

    /** The upload has become a file: from now on only `answer` is left of it. */
    async listed(dir: string, id: string, answer: string, expiresAt: string): Promise<void> {
      const first = read(dir, id)
      if (!first) return
      await inTurn(liveOf(dir, first), async () => {
        const r = read(dir, id)
        if (r) write(dir, { ...r, state: { kind: 'listed', answer }, expiresAt })
      })
      live.delete(id)
    },

    /** Forgets an upload and its bytes. One already sealed leaves its blob. */
    async remove(dir: string, id: string): Promise<void> {
      const l = live.get(id)
      l?.newest?.abort()
      await l?.tail
      live.delete(id)
      recordsIn(dir).delete(id)
      for (const p of [recordPath(dir, id), partPath(dir, id)]) rmSync(p, { force: true })
    },

    /** Ends every upload in a folder that is about to go. */
    async forget(dir: string): Promise<void> {
      for (const id of [...recordsIn(dir).keys()]) await uploads.remove(dir, id)
      folders.delete(dir)
    },

    /** Removes what expired, and pieces no record names (a crash between making the two). */
    async sweep(dir: string, now: number): Promise<number> {
      let removed = 0
      if (!existsSync(dir)) return removed
      for (const f of readdirSync(dir)) {
        const id = f.replace(/\.(json|part|json\.tmp)$/, '')
        if (uploads.active(id)) continue
        const r = read(dir, id)
        if (r && !isPast(r.expiresAt, now)) {
          if (f.endsWith('.tmp')) rmSync(join(dir, f), { force: true })
          continue
        }
        await uploads.remove(dir, id)
        rmSync(join(dir, f), { force: true })
        removed++
      }
      return removed
    },
  }
  return uploads
}

export type Uploads = ReturnType<typeof createUploads>
