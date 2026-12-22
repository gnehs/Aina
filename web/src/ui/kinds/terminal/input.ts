/** What a person puts into a shell, made fit to be sent. */

/**
 * Pasted text without control characters. A shell knows a paste from typing by the marks around it, so an
 * escape sequence inside could end the paste early and Ctrl+C could throw the marks away; what follows
 * would then run as if it had been typed. Tabs and line ends stay.
 */
export const pasted = (text: string) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what it takes out
  text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')

/**
 * Below what the server takes in one message (server/src/adapters/live.ts, and maxPayloadLength in main.ts,
 * where a character can be three bytes and a control character six).
 */
const mostAtOnce = 16_000

/** Long input in pieces to be sent in order. Never cut inside a character. */
export function pieces(data: string, most = mostAtOnce): string[] {
  const out: string[] = []
  for (let at = 0; at < data.length; ) {
    let end = Math.min(at + most, data.length)
    const last = data.charCodeAt(end - 1)
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--
    out.push(data.slice(at, end))
    at = end
  }
  return out
}
