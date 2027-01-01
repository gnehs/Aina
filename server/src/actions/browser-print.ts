/**
 * A PDF of a page Aina made, printed by the browser program (browser/print.ts). What goes in and comes out
 * can be larger than one frame on the socket, so both go a piece at a time. Nobody's browser takes part,
 * and a project's switch for agents' browsing has no say: the page can open no website.
 */
import { open } from 'node:fs/promises'
import type { Answer, Link } from '../browser/link'
import type { RequestName, Requests } from '../browser/protocol'
import { fail } from '../core/errors'
import { text } from '../core/text'
import { ProgramFailure } from '../programs/wire'

const piece = 8 * 1024 * 1024

/** A picture (`p/<number>`) or a piece of a font (`f/<number>`) of the page. */
export type PrintFile = { readonly at: string; readonly path: string; readonly type: string }

export function createPrinting(deps: {
  /** Why there is no browser to print with, in words, or null. */
  readonly cannot: () => Promise<string | null>
  readonly link: () => Link | null
}) {
  async function ask<N extends RequestName>(name: N, input: Requests[N]['in'], body?: Uint8Array): Promise<Answer<N>> {
    const link = deps.link()
    if (!link) return fail.notAllowed(text.exports.pdf.noBrowser)
    try {
      return await link.ask(name, input, body)
    } catch (e) {
      if (!(e instanceof ProgramFailure)) throw e
      const said = text.exports.pdf
      if (e.code === 'busy') return fail.notAllowed(said.busy)
      if (e.code === 'too_large' || e.code === 'timeout') return fail.notAllowed(said.tooLarge)
      return fail.notAllowed(said.failed)
    }
  }

  async function put(id: string, at: string | null, type: string, path: string): Promise<void> {
    const file = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(piece)
      for (;;) {
        const { bytesRead } = await file.read(buffer, 0, piece, null)
        if (!bytesRead) return
        await ask('print_put', { id, at, type }, buffer.subarray(0, bytesRead))
      }
    } finally {
      await file.close()
    }
  }

  return {
    cannot: deps.cannot,
    /** Asked before anything is done for a PDF. */
    async require(): Promise<void> {
      const why = await deps.cannot()
      if (why) fail.notAllowed(why)
    },
    /** Writes the PDF of the HTML at `html` to `to`. The page asks for each of `files` as `/<at>`. */
    async print(html: string, files: readonly PrintFile[], to: string): Promise<void> {
      const { id } = (await ask('print_start', {})).value
      try {
        await put(id, null, 'text/html', html)
        for (const sent of files) await put(id, sent.at, sent.type, sent.path)
        await ask('print_run', { id })
        const file = await open(to, 'w')
        try {
          for (let offset = 0; ; ) {
            const { body } = await ask('print_take', { id, offset })
            if (!body.length) break
            await file.write(body)
            offset += body.length
          }
        } finally {
          await file.close()
        }
      } finally {
        // A program that went away has already dropped everything.
        await deps
          .link()
          ?.ask('print_drop', { id })
          .catch(() => undefined)
      }
    },
  }
}
export type Printing = ReturnType<typeof createPrinting>
