/**
 * The picture stream as H.264, made on a graphics card by a small program (deploy/h264.c). Each person who
 * watches has one for the sharp pictures and one for those of a page that scrolls: a program that is given
 * another size has to begin anew. A picture holds only what changed since the one before, so whatever comes out has
 * to be shown to them, in order. What a slow screen skips is skipped before it gets here.
 *
 * Nothing depends on it: null sends the JPEG instead.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { shownInOrder } from './sps'

export type FilmPicture = { readonly key: boolean; readonly body: Buffer }
type Film = {
  readonly program: ChildProcess
  readonly waiting: ((made: FilmPicture | null) => void)[]
  usedAt: number
}

/**
 * A page that stood still this long gives its place on the card back, and the next picture starts anew.
 * Longer than people read before they scroll on.
 */
const idleMs = 5 * 60_000
/** A picture takes some milliseconds, the first one as long as the card needs to begin. */
const pictureMs = 4_000

export function createFilms(exe: string, log: (message: string) => void) {
  const films = new Map<string, Film>()
  /** A program that ended without making one is not started for every picture. */
  let useless = false
  let told = false
  function tell(why: string) {
    if (!told)
      log(`film: pictures go as JPEG, H.264 could not be made. ${why.trim().replaceAll('\n', ' ').slice(0, 500)}`)
    told = true
  }

  function start(viewer: string): Film {
    const program = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    const film: Film = { program, waiting: [], usedAt: Date.now() }
    let read = Buffer.alloc(0)
    let made = false
    program.stdout?.on('data', (chunk: Buffer) => {
      read = Buffer.concat([read, chunk])
      while (read.length >= 5 && read.length >= 5 + read.readUInt32LE(0)) {
        const end = 5 + read.readUInt32LE(0)
        const body = Buffer.from(read.subarray(5, end))
        made ||= body.length > 0
        const key = read[4] === 1
        film.waiting.shift()?.(body.length ? { key, body: key ? shownInOrder(body) : body } : null)
        read = read.subarray(end)
      }
    })
    program.stderr?.on('data', (chunk: Buffer) => {
      tell(chunk.toString())
    })
    // It says why it ended by ending.
    program.stdin?.on('error', () => undefined)
    const over = () => {
      const asked = films.get(viewer) !== film
      if (!asked) films.delete(viewer)
      for (const answer of film.waiting.splice(0)) answer(null)
      if (made || asked) return
      useless = true
      tell('')
    }
    program.once('error', over)
    program.once('close', over)
    films.set(viewer, film)
    return film
  }
  function end(viewer: string) {
    const film = films.get(viewer)
    films.delete(viewer)
    film?.program.kill('SIGKILL')
  }

  return {
    /** null: not this one. Answers come in the order they were asked for. */
    picture(viewer: string, jpeg: Buffer): Promise<FilmPicture | null> {
      if (useless) return Promise.resolve(null)
      const film = films.get(viewer) ?? start(viewer)
      film.usedAt = Date.now()
      return new Promise((resolve) => {
        const timer = setTimeout(() => film.program.kill('SIGKILL'), pictureMs)
        film.waiting.push((made) => {
          clearTimeout(timer)
          resolve(made)
        })
        const length = Buffer.alloc(4)
        length.writeUInt32LE(jpeg.length)
        film.program.stdin?.write(length)
        film.program.stdin?.write(jpeg)
      })
    },
    end,
    sweep() {
      for (const [viewer, film] of films) if (Date.now() - film.usedAt > idleMs) end(viewer)
    },
    stop() {
      for (const viewer of [...films.keys()]) end(viewer)
    },
  }
}
