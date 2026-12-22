/** A picture's size from its first bytes, which a Word file must state. null: a form Word cannot show. */
export type Picture = { readonly type: 'png' | 'jpg' | 'gif' | 'bmp'; readonly width: number; readonly height: number }

export function pictureOf(b: Uint8Array): Picture | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length > 24 && view.getUint32(0) === 0x89504e47) {
    return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  }
  if (b.length > 26 && b[0] === 0x42 && b[1] === 0x4d) {
    return { type: 'bmp', width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) }
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  // Walk the segments to the frame header; a camera's thumbnail sits in a segment of its own, skipped whole.
  let at = 2
  while (at + 9 < b.length && b[at] === 0xff) {
    const marker = b[at + 1] ?? 0
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { type: 'jpg', width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
    }
    at += 2 + view.getUint16(at + 2)
  }
  return null
}
