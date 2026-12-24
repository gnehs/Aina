import type { DevWords } from './text'

export const text: DevWords = {
  notInApp: 'Run this in the folder of an app, for example cd ~/app/apps/<name>',
  onlyInAina: 'This only works in Aina’s terminal',
  packagesFailed:
    'Not started, because the packages couldn’t be installed. The reason is above. If package.json and pnpm-lock.yaml differ, run pnpm install in ~/app',
  another:
    'Another app in this project is already being developed. Only one can be at a time: stop that aina-dev, then run this again.',
  failed: (why: string) => `The development server didn’t start: ${why}`,
  running: (name: string, path: string) => `The development server is running: ${name}. Open ${path} in Aina`,
}
