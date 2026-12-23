/** Shows the H.264 pictures of the live view. Without a decoder, over plain HTTP for one, there are only JPEGs. */
import type { FrameHead } from '../../../../../server/src/actions/browser'

/** High profile, level 5.2: more than the largest picture that is sent. */
const config: VideoDecoderConfig = { codec: 'avc1.640034', optimizeForLatency: true }
/** A decoder that takes longer keeps pictures back, and then the last one would never show. */
const stuckMs = 2_000

export const canFilm: Promise<boolean> =
  typeof VideoDecoder === 'undefined'
    ? Promise.resolve(false)
    : VideoDecoder.isConfigSupported(config).then(
        (r) => r.supported === true,
        () => false,
      )

export class Film {
  private decoder: VideoDecoder | null = null
  private readonly heads: FrameHead[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private at = 0

  constructor(
    private readonly show: (head: FrameHead, picture: VideoFrame) => void,
    /** It cannot go on. Nothing more is shown. */
    private readonly over: (why: 'stuck' | 'failed') => void,
  ) {}

  add(head: FrameHead, data: Uint8Array<ArrayBuffer>) {
    try {
      if (head.film === 'key') this.start()
      if (!this.decoder) return
      this.heads.push(head)
      this.decoder.decode(
        new EncodedVideoChunk({ type: head.film === 'key' ? 'key' : 'delta', timestamp: this.at++, data }),
      )
      this.timer ??= setTimeout(this.stuck, stuckMs)
    } catch {
      this.end('failed')
    }
  }

  close() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.heads.length = 0
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close()
    this.decoder = null
  }

  private start() {
    if (this.decoder) return
    const decoder = new VideoDecoder({
      output: (picture) => {
        const head = this.decoder === decoder ? this.heads.shift() : undefined
        if (head) {
          clearTimeout(this.timer)
          this.timer = this.heads.length ? setTimeout(this.stuck, stuckMs) : undefined
          this.show(head, picture)
        }
        picture.close()
      },
      error: () => this.decoder === decoder && this.end('failed'),
    })
    decoder.configure(config)
    this.decoder = decoder
  }
  private readonly stuck = () => this.end('stuck')
  private end(why: 'stuck' | 'failed') {
    this.close()
    this.over(why)
  }
}
