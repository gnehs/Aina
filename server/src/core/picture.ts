/** A picture in an action's answer. MCP sends it as an image; everywhere else it is base64 in the JSON. */
export class Picture {
  constructor(
    readonly mime: 'image/jpeg' | 'image/png' | 'image/webp',
    readonly bytes: Uint8Array,
  ) {}
  get base64(): string {
    return Buffer.from(this.bytes).toString('base64')
  }
  toJSON() {
    return { mime: this.mime, base64: this.base64 }
  }
}
