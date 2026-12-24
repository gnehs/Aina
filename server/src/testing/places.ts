/**
 * Where tests run that need more than the machine at hand: in containers, each with exactly the rights
 * compose.yaml gives the service it stands for. Nothing is mounted, so a Docker on another machine will do
 * (DOCKER_HOST).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filledIn, guideFolder, repoRoot, serviceOf } from './compose'
import { buildImage, rightsOf } from './docker'

export type PlaceName = 'aina' | 'browser' | 'terminal'
export type Images = {
  /** `<name>:aina`, `:browser` and so on for the real images, `<name>:in-aina` and so on for those with tests. */
  readonly name: string
  /** What `docker build` calls it, such as linux/amd64. null: whatever this Docker runs on. */
  readonly platform: string | null
}

/** All that goes into the images people run. */
const product = [
  ...['Dockerfile', '.dockerignore', 'docker-entrypoint.sh', 'package.json', 'bun.lock', 'patches', 'deploy'],
  ...['server', 'sdk', 'ui', 'web', 'app-kit', 'skills', 'languages'],
]
export const real = ['aina', 'browser', 'terminal', 'single'] as const
export const buildReal = ({ name, platform }: Images, target: (typeof real)[number]) =>
  buildImage({ tag: `${name}:${target}`, target, from: product, platform })

/** The terminal's tools, and the server's modules for what tests both together. The rest of the Dockerfile is not built. */
const toolsWithTests = () => {
  const modules = ['node_modules', ...['server', 'sdk', 'ui'].map((p) => `${p}/node_modules`)]
  return [
    readFileSync(join(repoRoot, 'Dockerfile'), 'utf8'),
    'FROM terminal-tools',
    'COPY . /app',
    ...modules.map((m) => `COPY --from=prod-deps /app/${m} /app/${m}`),
    'WORKDIR /app/server',
    // Where a process sees nothing but /usr, it runs from there (Dockerfile, `terminal`).
    'RUN bun build src/backend/main.ts --target bun --outfile /usr/lib/aina/backend.js',
    'RUN bun build src/backend/no-proc.ts --target bun --outfile /usr/lib/aina/no-proc.js',
    '',
  ].join('\n')
}
/** The image people run, and in it the tests, which it does not have. */
const withTests = (image: string) => `FROM ${image}\nCOPY . /app\nWORKDIR /app/server\n`

type Place = {
  readonly dockerfile: (name: string) => string
  /** A volume to work in, and what the tests know it by. Docker's tmpfs refuses to run what is in it. */
  readonly disk: string
  readonly told: string
}
const places: Readonly<Record<PlaceName, Place>> = {
  aina: { dockerfile: (name) => withTests(`${name}:aina`), disk: '/data', told: 'TMPDIR' },
  // Chromium with the server's own modules beside it, which its end-to-end tests need. The rights are the browser's.
  browser: { dockerfile: (name) => withTests(`${name}:single`), disk: '/data', told: 'TMPDIR' },
  terminal: { dockerfile: toolsWithTests, disk: '/workspaces', told: 'AINA_TERMINAL_TEST' },
}

export const buildPlace = ({ name, platform }: Images, place: PlaceName) =>
  buildImage({
    tag: `${name}:in-${place}`,
    from: [...product, 'compose.yaml', guideFolder('en')],
    dockerfile: places[place].dockerfile(name),
    platform,
  })

/** Backends are kept apart in another way where the kernel has no Landlock. With this their tests try it on any. */
export const asIfNoLandlock = 'AINA_TEST_NO_LANDLOCK=1'
export const diskOf = (place: PlaceName) => places[place].disk

/** The arguments of `docker` that run `command` there. */
export function inPlace(
  { name, platform }: Images,
  place: PlaceName,
  command: readonly string[],
  env: readonly string[] = [],
): string[] {
  const service = serviceOf(place)
  const { disk, told } = places[place]
  return [
    ...['run', '--rm', ...(platform ? ['--platform', platform] : [])],
    ...rightsOf({ ...service, ...(service.user ? { user: filledIn(service.user) } : {}) }),
    // The other site of testing/websites.ts. A Mac knows every name under localhost, Debian and Alpine do not.
    ...['--add-host', 'other.localhost:127.0.0.1'],
    ...env.flatMap((name) => ['-e', name]),
    ...['-v', disk, '-e', `${told}=${disk}`, '-e', 'NODE_ENV=test'],
    `${name}:in-${place}`,
    ...command,
  ]
}
