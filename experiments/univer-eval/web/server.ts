import { cropSnapshot } from '../src/crop';

const root = new URL('..', import.meta.url).pathname;
const build = await Bun.build({ entrypoints: [`${root}web/main.ts`], outdir: `${root}out/web`, target: 'browser', minify: true });
if (!build.success) throw new AggregateError(build.logs, 'build failed');
const files: Record<string, string> = {
  '/': `${root}web/index.html`,
  '/workbook.json': `${root}out/univer-snapshot.json`,
};
export const server = Bun.serve({
  port: Number(process.env.PORT ?? 0),
  fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === '/crop.json') {
      return Bun.file(files['/workbook.json']!).json().then((snap) => Response.json(cropSnapshot(snap, url.searchParams.get('sheet')!, url.searchParams.get('range')!)));
    }
    const file = files[path] ?? `${root}out/web${path}`;
    return new Response(Bun.file(file));
  },
});
console.log(`serving ${server.url} build outputs ${build.outputs.map((o) => o.path.split('/').pop()).join(',')}`);
