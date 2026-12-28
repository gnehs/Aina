/**
 * Draws HTML and CSS as a picture, in a child process (child.ts), with no browser and no network. For the covers of
 * apps (covers.ts, docs/decisions/81) and what agents draw into the library (kinds/files/draw.ts, 82).
 */
import { join } from 'node:path'
import type { DrawnType } from '../../core/drawing'
import { imageSizeOf } from '../../core/image-size'
import { z } from '../../core/schema'
import { type FailureReason, isolates } from '../../isolate/pool'
import type { DrawingJobs, PageInput, PageOutput } from './child'
import { drawingFolders } from './parts'

export type Drawn =
  | { readonly ok: true; readonly type: DrawnType; readonly ground: string; readonly bytes: Buffer }
  | Extract<PageOutput, { ok: false }>
  /** Whether it can be drawn was not found out, or it took too much. */
  | { readonly ok: false; readonly why: FailureReason }

/** Whether the child gave a picture of the size and kind it says. */
export function isPicture(
  bytes: Buffer,
  is: { type: DrawnType; width: number; height: number; most: number },
): boolean {
  const found = bytes.length <= is.most ? imageSizeOf(bytes, bytes.length) : null
  return (
    found?.type === (is.type === 'jpeg' ? 'jpg' : is.type) && found.width === is.width && found.height === is.height
  )
}

const what = z.string().max(500)
const Answer = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    type: z.enum(['png', 'jpeg', 'webp']),
    ground: z.string().regex(/^#[0-9a-f]{6}$/),
    base64: z.string(),
  }),
  z.object({
    ok: z.literal(false),
    problems: z
      .array(
        z.union([
          z.object({ why: z.enum(['missing', 'outside', 'picture', 'icon', 'letters', 'unreadable']), what }),
          z.object({ why: z.enum(['pixels', 'blank', 'large']) }),
        ]),
      )
      .min(1)
      .max(10),
  }),
]) satisfies z.ZodType<PageOutput>

/** What a child says it drew, once it is seen to be that. */
export function checked(said: PageOutput, asked: Pick<PageInput, 'width' | 'height' | 'as'>): Drawn {
  const answer = Answer.safeParse(said)
  if (!answer.success) return { ok: false, why: 'failed' }
  if (!answer.data.ok) return answer.data
  const { type, ground } = answer.data
  const bytes = Buffer.from(answer.data.base64, 'base64')
  const most = asked.as.find((a) => a.type === type)?.most ?? 0
  return isPicture(bytes, { ...asked, type, most }) ? { ok: true, type, ground, bytes } : { ok: false, why: 'failed' }
}

export function createDrawing(pool: Pick<typeof isolates, 'isolate'> = isolates) {
  const child = pool.isolate<DrawingJobs>({
    entry: join(import.meta.dir, 'child.ts'),
    timeoutMs: 10_000,
    maxMemoryMb: 1024,
    maxBytes: 16 * 1024 * 1024,
    folders: drawingFolders,
  })
  return {
    /** A cover of Aina's own, which is not checked yet. */
    template: (owner: string, input: Parameters<DrawingJobs['template']>[0]) => child.run('template', owner, input),

    /** A page an agent wrote. `owner`: whose turn it takes. */
    async page(owner: string, input: PageInput): Promise<Drawn> {
      const r = await child.run('page', owner, input)
      if (!r.ok) return { ok: false, why: r.why }
      return checked(r.value, input)
    },
  }
}
export type Drawing = ReturnType<typeof createDrawing>
