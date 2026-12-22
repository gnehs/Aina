/** What an npm package is called, where npm keeps it, and which ones never come from there. */

/** These are the platform's, whatever a lockfile says: every app has one React, and the components it was made for. */
export const given: ReadonlySet<string> = new Set(['react', 'react-dom', 'lucide-react', '@aina/sdk', '@aina/ui'])

export type Locked = {
  /** `<name>@<version>` */
  readonly id: string
  readonly name: string
  readonly version: string
  /** `sha512-…` of the file npm sends. */
  readonly integrity: string
}

export const registry = 'https://registry.npmjs.org'

const namePattern = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i
const versionPattern = /^\d{1,10}\.\d{1,10}\.\d{1,10}(?:-[0-9a-z.-]+)?(?:\+[0-9a-z.-]+)?$/i
export const isPackageName = (name: string) => name.length <= 214 && namePattern.test(name)
export const isVersion = (version: string) => version.length <= 128 && versionPattern.test(version)

/** The package an import names: `@scope/a/b.css` is about `@scope/a`. */
export const packageOf = (specifier: string) =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')

/** Made from the name and the version, and never read from a lockfile. */
export const tarballPath = (name: string, version: string) => `${name}/-/${name.split('/').at(-1)}-${version}.tgz`

/** The SHA-512 in an integrity, in hex. null: there is none, and nothing weaker counts. */
export function digestOf(integrity: string): string | null {
  const [, encoded] = integrity.match(/(?:^|\s)sha512-([A-Za-z0-9+/]{86}==)(?:[?\s]|$)/) ?? []
  return encoded ? Buffer.from(encoded, 'base64').toString('hex') : null
}
