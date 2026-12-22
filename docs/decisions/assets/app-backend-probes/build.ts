// 打包成一支檔案，和上線時一樣（用 Bun 打包只為了實驗，正式版用 esbuild-wasm）。
// 用法：bun build.ts <輸出的資料夾> [有裝 zod 的資料夾，預設是這個 repo 的 server]
const out = process.argv[2] ?? import.meta.dir
const server = process.argv[3] ?? `${import.meta.dir}/../../../../server`
for (const [entry, name] of [
  ['app.ts', 'app'],
  ['boot.ts', 'boot'],
] as const) {
  const r = await Bun.build({
    entrypoints: [`${import.meta.dir}/${entry}`],
    target: 'bun',
    minify: true,
    plugins: [
      {
        name: 'zod',
        setup: (b) => void b.onResolve({ filter: /^zod$/ }, () => ({ path: Bun.resolveSync('zod', server) })),
      },
    ],
  })
  if (!r.success) throw new Error(r.logs.join('\n'))
  await Bun.write(`${out}/${name}.js`, r.outputs[0] ?? '')
}
