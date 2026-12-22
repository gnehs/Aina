// 每個後端程序執行的第一支程式：載入 APP 的 bundle，只在一個 Unix socket 上聽。
// 用法：bun boot.ts <bundle> <in.sock> <out.sock>。env 裡沒有任何憑證，out.sock 就是身分。
const [bundle = '', inSock = '', outSock = ''] = process.argv.slice(2)
const app = (await import(bundle)).default
const env = {
  immich: {
    fetch: (path: string, init?: RequestInit) =>
      fetch(`http://platform/immich${path}`, { ...init, unix: outSock } as RequestInit),
  },
}
Bun.serve({
  unix: inSock,
  idleTimeout: 60,
  async fetch(request) {
    const late: Promise<unknown>[] = []
    const response = await app.fetch(request, env, { waitUntil: (p: Promise<unknown>) => late.push(p) })
    return response
  },
})
console.log('ready')
