import type { DevWords } from './text'

export const text: DevWords = {
  notInApp: '请在 APP 的文件夹里运行，例如 cd ~/app/apps/<名称>',
  onlyInAina: '只能在 Aina 的终端里运行',
  packagesFailed:
    '软件包没有装好，所以没有启动。上面写了原因。package.json 和 pnpm-lock.yaml 不同时，在 ~/app 运行 pnpm install',
  another: '这个项目已经有另一个 APP 正在开发。一次只能开发一个：先停掉那个 aina-dev，再运行一次。',
  failed: (why: string) => `开发服务器没有启动：${why}`,
  running: (name: string, path: string) => `开发服务器在运行：${name}。在 Aina 打开 ${path}`,
}
