/**
 * Writes the icon set Aina offers, from an unpacked @solar-icons/static. The package is 160 MB, so it is
 * not a dependency: its two results are committed instead. To update them:
 *
 *   cd "$(mktemp -d)" && npm pack @solar-icons/static@2.8.0 && tar xzf *.tgz
 *   bun web/scripts/solar-icons.ts <that folder>/package
 */
import { join } from 'node:path'

const [from] = process.argv.slice(2)
if (!from) throw new Error('usage: bun web/scripts/solar-icons.ts <unpacked @solar-icons/static>')

type Described = { name: string; category: string; tags?: string[] }
const described: Described[] = await Bun.file(join(from, 'dist/metadata-descriptions.json')).json()
const drawings: Record<string, string> = await Bun.file(join(from, 'dist/icons.json')).json()
const { version } = await Bun.file(join(from, 'package.json')).json()

/** A hundredth of a 24th of an icon cannot be seen, and leaving out what is finer saves a quarter of the file. */
const rounded = (svg: string) => svg.replace(/-?\d*\.\d+/g, (n) => String(Number(Number(n).toFixed(2))))

const icons = described.toSorted((a, b) => (a.name < b.name ? -1 : 1))
const symbols = icons.map(({ name }) => {
  const drawing = drawings[`${name}-bold`]
  const inside = drawing?.match(/^<svg[^>]*>(.*)<\/svg>$/s)?.[1]
  if (!inside) throw new Error(`no bold drawing of ${name}`)
  return `<symbol id="${name}" viewBox="0 0 24 24">${rounded(inside.replaceAll('\n', ''))}</symbol>`
})
const credit = `Solar Icons ${version} (bold). Icons by 480 Design, CC BY 4.0. https://solar-icons.dev`
await Bun.write(
  join(import.meta.dir, '../../ui/src/solar.svg'),
  `<!-- ${credit} -->\n<svg xmlns="http://www.w3.org/2000/svg">\n${symbols.join('\n')}\n</svg>\n`,
)

const categories: Record<string, Record<string, string>> = {}
for (const { name, category, tags } of icons) {
  categories[category] ??= {}
  categories[category][name] = (tags ?? []).join(' ')
}
await Bun.write(
  join(import.meta.dir, '../../server/src/core/solar-icons.json'),
  `${JSON.stringify(categories, null, 2)}\n`,
)
console.log(`${icons.length} icons in ${Object.keys(categories).length} categories`)
