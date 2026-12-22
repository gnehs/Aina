/** The inside of each icon's drawing, out of ui/src/solar.svg. */
export const drawingsIn = (svg: string): ReadonlyMap<string, string> =>
  new Map(
    [...svg.matchAll(/<symbol id="([^"]+)"[^>]*>(.*?)<\/symbol>/gs)].map(([, name = '', inside = '']) => [
      name,
      inside,
    ]),
  )
