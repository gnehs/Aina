/**
 * The covers of apps (docs/decisions/81), drawn in a child process (drawing/). What aina makes of its own
 * templates is kept in memory by what is on it; a cover that a version brought was drawn when it was built, and
 * is a file of that version (builds.ts).
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  type CoverColor,
  type CoverWish,
  coverBytes,
  coverColors,
  coverSize,
  type OwnCover,
  templateOf,
} from '../core/covers'
import { isIcon } from '../core/icons'
import type { ProjectId } from '../core/ids'
import { createKept } from '../core/kept'
import { type Drawing, isPicture } from './drawing/draw'
import { usualIcon } from './picture'

/** All that a cover depends on. */
export type CoverOf = {
  readonly project: ProjectId
  readonly title: string
  /** As the node has it. */
  readonly icon: string | null
  readonly color: CoverColor
  readonly wish: CoverWish | undefined
  /** The one its version brought, and where it is. */
  readonly own: (OwnCover & { readonly path: string }) | null
}
export type CoverLook = {
  /** Another cover has another one. */
  readonly mark: string
  readonly mime: 'image/png' | 'image/jpeg'
  /** What the cover can go on in where there is more room than it has. */
  readonly ground: string
}

const timing = { retryMs: 10 * 60_000, remembered: 2000 }
/** Goes up when the templates change, for whoever keeps a cover by its mark. */
const recipe = 1

/** What it looks like, known without drawing it. */
export function lookOf({ title, icon, color, wish, own }: CoverOf): CoverLook {
  const template = templateOf(wish)
  const { deep, pale } = coverColors[color]
  const on = own ? [own.path] : [recipe, title, icon, color, template, wish?.line, wish?.points]
  const mark = createHash('sha256').update(JSON.stringify(on)).digest('base64url').slice(0, 16)
  if (own) return { mark, mime: `image/${own.type}`, ground: own.ground }
  return { mark, mime: 'image/png', ground: template === 'bold' ? deep : pale }
}

/** `drawing`: the child, which others draw with too. */
export function createCovers(drawing: Drawing, now: () => number = () => performance.now()) {
  const kept = createKept<Buffer>({ each: coverBytes.most, all: 24 * 1024 * 1024 }, (b) => b.length)
  const underWay = new Map<string, Promise<Buffer | null>>()
  /** Until when one that could not be drawn is left alone. */
  const failed = new Map<string, number>()

  async function draw(key: string, { project, title, icon, color, wish }: CoverOf): Promise<Buffer | null> {
    const r = await drawing.template(project, {
      title,
      icon: icon !== null && isIcon(icon) ? icon : usualIcon,
      hues: coverColors[color],
      template: templateOf(wish),
      line: wish?.line ?? '',
      points: wish?.points ?? [],
    })
    const drawn = r.ok && typeof r.value === 'string' ? Buffer.from(r.value, 'base64') : null
    if (drawn && isPicture(drawn, { ...coverSize, type: 'png', most: coverBytes.most })) {
      kept.put(key, drawn)
      return drawn
    }
    // Too many at once says nothing about this one.
    if (r.ok || (r.why !== 'busy' && r.why !== 'unconfined')) {
      failed.set(key, now() + timing.retryMs)
      if (failed.size > timing.remembered) failed.delete(failed.keys().next().value ?? '')
    }
    return null
  }

  return {
    /** null: it cannot be drawn now. Whoever asks has made sure that the one who gets it may see the app. */
    async get(of: CoverOf): Promise<Buffer | null> {
      if (of.own) return readFile(of.own.path).catch(() => null)
      const key = `${of.project} ${lookOf(of).mark}`
      const had = kept.get(key)
      if (had) return had
      if ((failed.get(key) ?? 0) > now()) return null
      failed.delete(key)
      // Asked for by many at once, it is drawn once.
      const one =
        underWay.get(key) ??
        draw(key, of).finally(() => {
          underWay.delete(key)
        })
      underWay.set(key, one)
      return one
    },

    /** The cover a version brings, drawn once and for all while it is built. */
    own: (owner: string, html: string, pictures: Readonly<Record<string, string>>) =>
      drawing.page(owner, {
        ...{ html, pictures, ...coverSize },
        as: [
          { type: 'png', most: coverBytes.asPng },
          { type: 'jpeg', most: coverBytes.most },
        ],
      }),
  }
}
export type Covers = ReturnType<typeof createCovers>
