/** What a header of a request aina sends for somebody may be called. */

/** Headers about the connection itself are aina's to write. */
export const reservedHeader = (name: string) =>
  /^(host|content-length|transfer-encoding|connection|keep-alive|upgrade|te|trailer|expect|accept-encoding|proxy-.*)$/i.test(
    name,
  )
export const isHeaderName = (name: string) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/.test(name)

/** Some servers take these over the method that was used, which would turn a read into a write. */
export const overridesMethod = (name: string) => /^x-(http-)?method(-override)?$/i.test(name)
