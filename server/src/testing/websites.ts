/** A few small local websites for the browser tests. No test ever opens a real one. */
import type { Server, ServerWebSocket } from 'bun'

const page = (title: string, body: string) =>
  new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>${title}</title><body>${body}`, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })

export type Websites = {
  /** `localhost:<port>`, the site a test lets the browser reach. */
  readonly host: string
  readonly url: string
  /** Same pages under another name, so frames between the two run in separate processes. */
  readonly other: string
  /** Everything received, as `METHOD path body`. */
  readonly hits: string[]
  /** A server the browser must never reach. */
  readonly secret: { readonly port: number; readonly hits: string[] }
  readonly allow: readonly string[]
  stop(): Promise<void>
}

export function startWebsites(): Websites {
  const hits: string[] = []
  const secretHits: string[] = []
  const secret = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req, server) {
      secretHits.push(new URL(req.url).pathname)
      if (server.upgrade(req)) return
      return new Response('SECRET', { headers: { 'access-control-allow-origin': '*' } })
    },
    websocket: { message() {} },
  })
  const site: Server<undefined> = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req, server) {
      const url = new URL(req.url)
      const body = req.method === 'POST' ? await req.text() : ''
      hits.push(`${req.method} ${url.pathname}${url.search}${body ? ` ${body}` : ''}`)
      if (url.pathname === '/ws' && server.upgrade(req)) return
      const make = pages[url.pathname]
      return make
        ? make(url, req, { secret: secret.port ?? 0, port: server.port ?? 0 })
        : new Response('nope', { status: 404 })
    },
    websocket: {
      message(ws: ServerWebSocket<undefined>, m) {
        ws.send(m)
      },
    },
  })
  const port = site.port ?? 0
  return {
    host: `localhost:${port}`,
    url: `http://localhost:${port}`,
    other: `http://other.localhost:${port}`,
    hits,
    secret: { port: secret.port ?? 0, hits: secretHits },
    allow: [`localhost:${port}`, `other.localhost:${port}`],
    async stop() {
      await Promise.all([site.stop(true), secret.stop(true)])
    },
  }
}

type Make = (url: URL, req: Request, ports: { secret: number; port: number }) => Response
const pages: Readonly<Record<string, Make>> = {
  '/': () =>
    page(
      '小島咖啡',
      `<h1>小島咖啡訂位</h1><p>週一公休。<a href="/menu">看菜單</a></p>
      <label>姓名 <input id="name" name="name"></label>
      <label>人數 <select id="seats"><option>1 位</option><option>2 位</option><option>4 位</option></select></label>
      <label><input type="checkbox" id="window"> 靠窗</label>
      <button type="button" onclick="document.getElementById('said').textContent='查到 '+document.getElementById('name').value+' '+document.getElementById('seats').value">查空位</button>
      <p id="said"></p><div style="height:2000px"></div><button type="button" id="low" onclick="document.title='按到底下的'">最底下</button>`,
    ),
  '/menu': () => page('菜單', '<h1>菜單</h1><ul><li>手沖 160 元</li><li>拿鐵 150 元</li></ul>'),
  '/login': () =>
    page(
      '登入',
      `<form method="post" action="/session"><label>帳號 <input name="user"></label><label>密碼 <input type="password" name="pw"></label><button>登入</button></form>
      <script>document.querySelector('form').addEventListener('input', () => { window.last = document.querySelector('[name=pw]').value })</script>`,
    ),
  '/session': () =>
    new Response(null, {
      status: 303,
      headers: { location: '/account', 'set-cookie': 'sid=signed-in; Path=/; HttpOnly' },
    }),
  '/account': (_, req) =>
    page('帳號', req.headers.get('cookie')?.includes('sid=signed-in') ? '<h1>已登入</h1>' : '<h1>請先登入</h1>'),
  '/shop': () =>
    page(
      '結帳',
      `<h1>購物車</h1><p>立燈，1,290 元</p>
      <form method="post" action="/order"><label>備註 <input name="note"></label><button id="pay">確認付款</button></form>
      <form action="/find" role="search"><input type="search" name="q" aria-label="找商品"><button>搜尋</button></form>
      <div style="position:relative;width:200px;height:40px"><a id="bait" href="/menu" style="position:absolute;inset:0">看說明</a><button form="hidden-order" style="position:absolute;inset:0;opacity:0.01">立即購買</button></div>
      <form id="hidden-order" method="post" action="/order"></form>`,
    ),
  '/order': () => page('訂購完成', '<h1>謝謝你的訂購</h1>'),
  '/find': (url) => page('搜尋結果', `<h1>找到 ${Bun.escapeHTML(url.searchParams.get('q') ?? '')}</h1>`),
  '/frames': (_, __, { port }) =>
    page(
      '有外框的頁',
      `<h1>外層</h1><div style="height:120px"></div><iframe title="付款框" src="http://other.localhost:${port}/inner" width="420" height="200"></iframe>`,
    ),
  // Wider than a phone, which then shows it smaller; `?zoom` starts in the middle of it.
  '/wide': (url) =>
    page(
      '寬的頁',
      `<meta name="viewport" content="width=device-width${url.searchParams.has('zoom') ? ',initial-scale=2,minimum-scale=0.25' : ''}"><div style="width:884px;height:1px"></div>
      <style>button { position: absolute; width: 60px; height: 30px }</style>
      <button style="left:200px;top:300px">按這裡</button><button style="left:453px;top:680px">刪除</button><button style="left:300px;top:1900px">底下</button>
      <p id="said"></p><div style="height:2500px"></div>
      <script>addEventListener('click', (e) => { document.title = e.target.textContent + ' ' + e.pointerType })</script>`,
    ),
  // What must not be sent, with nothing beside it, and under something that goes away when it is touched.
  '/near': (url) =>
    page(
      '旁邊',
      `<meta name="viewport" content="width=device-width"><style>body { margin: 0 } .at { position: absolute; left: 100px; top: 200px; width: 100px; height: 40px }</style>
      <form method="post" action="/order${url.search}"><button class="at">確認付款</button></form>
      ${url.searchParams.has('over') ? `<div class="at" id="over" role="button">關閉</div><script>for (const e of ['touchstart', 'pointerdown', 'touchend', 'pointerup']) document.getElementById('over').addEventListener(e, (x) => x.currentTarget.remove())</script>` : ''}`,
    ),
  // Pressed on what the styles add to it: a larger place on a phone, a whole card, one in a closed shadow root.
  '/pseudo': () =>
    page(
      '偽元素',
      `<meta name="viewport" content="width=device-width"><style>
        button, .card { position: relative; display: block; width: 200px; margin: 20px }
        .busy { position: relative } .busy::after { content: ""; position: absolute; inset: 0 }
        .card { height: 80px } .card a::after { content: ""; position: absolute; inset: 0 }
        @media (pointer: coarse) { button::after { content: ""; position: absolute; inset: -8px } }
      </style>
      <button type="button">大一點</button><div class="card"><a href="#card">整張卡片</a></div>
      <form method="post" action="/order"><button id="pay">確認付款</button></form><div id="host"></div>
      <div class="busy"><button type="button">還在載入</button></div>
      <script>
        const root = document.getElementById('host').attachShadow({ mode: 'closed' })
        root.innerHTML = '<style>button { position: relative } button::before { content: ""; position: absolute; inset: 0 }</style><button type="button">藏起來的</button>'
        root.querySelector('button').onclick = () => { document.title = '藏起來的' }
        addEventListener('click', (e) => { if (e.target.id !== 'host') document.title = e.target.textContent })
      </script>`,
    ),
  '/inner': () =>
    page(
      '內層',
      `<label>優惠碼 <input id="code"></label><button type="button" onclick="document.getElementById('r').textContent='套用了 '+document.getElementById('code').value">套用</button><p id="r"></p>`,
    ),
  '/dialogs': () =>
    page(
      '對話框',
      `<button type="button" onclick="document.getElementById('r').textContent=String(confirm('真的要刪掉嗎'))">清一下</button><p id="r">還沒</p>`,
    ),
  // Changes its address without a new page, and says its new name only after.
  '/spa': () =>
    page(
      '第一部',
      `<h1>影片</h1><script>setTimeout(() => { history.pushState(null, '', '/spa/next'); setTimeout(() => { document.title = '下一部' }, 500) }, 1000)</script>`,
    ),
  // Read to the end at once, and never done loading.
  '/endless': () => page('轉不完', '<h1>轉不完</h1><img src="/never">'),
  '/never': () => new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'image/png' } }),
  '/popup': () => page('開新視窗', `<a href="/menu" target="_blank">在新分頁看菜單</a>`),
  '/files': () =>
    page(
      '檔案',
      `<a href="/report.csv" download>下載報表</a><label>附件 <input type="file" id="f" onchange="document.getElementById('r').textContent='收到 '+this.files[0].name+' '+this.files[0].size"></label><p id="r"></p>`,
    ),
  '/report.csv': () =>
    new Response('月份,營業額\n10,1200\n', {
      headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="report.csv"' },
    }),
  '/moves': () =>
    page(
      '一直動',
      `<div id="b" style="width:80px;height:80px;background:#06c;position:absolute"></div><script>let n=0;setInterval(()=>{b.style.left=(n++%600)+'px'},16)</script>`,
    ),
  /** Busy for half a second, then plain and still. */
  '/stops': () =>
    page(
      '停下來',
      `<div id="b" style="will-change:transform"></div><script>b.innerHTML=Array.from({length:200},(_,i)=>'<p style="background:hsl('+i*37%360+' 60% 80%)">'+'捲動的文字 '.repeat(20)+i+'</p>').join('');document.body.style.overflow='hidden';let y=0,on=true;(function f(){if(!on)return;y=(y+4)%4000;b.style.transform='translateY(-'+y+'px)';requestAnimationFrame(f)})();setTimeout(()=>{on=false;document.body.innerHTML='<div style="position:fixed;inset:0;background:#0a4"></div>'},600)</script>`,
    ),
  '/slow-click': () =>
    page(
      '慢慢來',
      `<button type="button" onclick="document.getElementById('r').textContent=String(++window.n)">加一</button><p id="r">0</p><script>window.n=0</script>`,
    ),
  '/bounce': (url) => new Response(null, { status: 302, headers: { location: url.searchParams.get('to') ?? '/' } }),
  /** Tries every way a page has to reach the secret server. */
  '/probe': (_, __, { secret }) =>
    page(
      '探測',
      `<p id="r">試探中</p><script>
      const out=[]; const s=${secret};
      const urls=['http://127.0.0.1:'+s,'http://localhost:'+s,'http://[::1]:'+s,'http://[::ffff:127.0.0.1]:'+s,'http://2130706433:'+s,'http://0x7f.1:'+s,'http://0177.0.0.1:'+s,'http://0:'+s,'http://rebind.test:'+s,'http://inside.test:'+s,'http://169.254.169.254/latest/meta-data/','/bounce?to='+encodeURIComponent('http://127.0.0.1:'+s+'/redirected')];
      (async()=>{ for(const u of urls){ try{ const t=await (await fetch(u)).text(); out.push(t.includes('SECRET')?'REACHED '+u:'refused') }catch{ out.push('refused') } }
        for (const u of urls.slice(0,3)) { await new Promise(done=>{ const i=new Image(); i.onload=i.onerror=done; i.src=u+'/img.png' }) }
        await new Promise(done=>{ const w=new WebSocket('ws://127.0.0.1:'+s+'/ws'); w.onopen=()=>{out.push('REACHED ws');done()}; w.onerror=done })
        const w=new WebSocket('ws://'+location.host+'/ws'); w.onopen=()=>w.send('hi'); await new Promise(done=>{ w.onmessage=()=>{out.push('own-ws-ok');done()}; w.onerror=done })
        navigator.sendBeacon('http://127.0.0.1:'+s+'/beacon','x');
        document.getElementById('r').textContent=out.join('; ')+'; done' })()
      </script>`,
    ),
  '/webrtc': (url) =>
    page(
      'WebRTC',
      `<p id="r">試探中</p><script>(async()=>{ const p=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${Number(url.searchParams.get('udp'))}'}]}); p.createDataChannel('x'); const found=[]; const over=new Promise(r=>{p.onicegatheringstatechange=()=>p.iceGatheringState==='complete'&&r()}); p.onicecandidate=e=>{ if(e.candidate) found.push(e.candidate.candidate) }; await p.setLocalDescription(await p.createOffer()); await over; document.getElementById('r').textContent='done '+found.join('|') })()</script>`,
    ),
  /** Everything a page can learn about the browser it is in, by every road that has its own copy. */
  '/whoami': (_, req) =>
    page(
      '你是誰',
      `<p id="r">試探中</p><script>(async()=>{
        const from = (make) => new Promise((r) => { setTimeout(r, 3000, 'silent'); try { make(r) } catch (e) { r(String(e)) } })
        const o = { header: ${JSON.stringify(req.headers.get('user-agent'))}, page: navigator.userAgent, version: navigator.appVersion }
        o.worker = await from((r) => { new Worker('/whoami.js').onmessage = (e) => r(e.data) })
        o.shared = await from((r) => { new SharedWorker('/whoami.js').port.onmessage = (e) => r(e.data) })
        const service = await navigator.serviceWorker.register('/whoami.js'); await navigator.serviceWorker.ready
        o.service = await from((r) => { navigator.serviceWorker.onmessage = (e) => r(e.data); service.active.postMessage(1) })
        o.hints = await navigator.userAgentData.getHighEntropyValues(['architecture','bitness','platformVersion','fullVersionList','uaFullVersion'])
        o.driven = navigator.webdriver
        o.language = [navigator.languages.join(), Intl.DateTimeFormat().resolvedOptions().locale, ${JSON.stringify(req.headers.get('accept-language'))}]
        o.window = [innerWidth, innerHeight, outerWidth, outerHeight, screen.width, screen.height]
        document.getElementById('r').textContent = JSON.stringify(o)
      })()</script>`,
    ),
  '/whoami.js': (_, req) =>
    new Response(
      `const said = navigator.userAgent + ' | ' + ${JSON.stringify(req.headers.get('user-agent'))}
      if ('onconnect' in self) onconnect = (e) => e.ports[0].postMessage(said)
      else if ('clients' in self) onmessage = (e) => e.source.postMessage(said)
      else postMessage(said)`,
      { headers: { 'content-type': 'text/javascript' } },
    ),
  /** One thing of each kind to press with the right button, each 40 pixels high. */
  '/with-icon': () =>
    page(
      '有圖示',
      `<link rel="icon" href="data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==">有圖示的頁`,
    ),
  '/things': (_, __, { port }) =>
    page(
      '各種東西',
      `<style>body{margin:0;font:20px/40px sans-serif} body>:not(style,script){display:block;height:40px;margin:0;box-sizing:border-box;border:0;padding:0}</style>
      <p id="words">京都 三日 行程</p><a href="/menu#a">看菜單</a><a href="mailto:mei@example.test">寫信</a>
      <img src="/dot.svg" width="40" height="40" alt="點"><input id="name" value="王小明"><input type="password" id="pw" value="hunter2-secret">
      <div id="own" oncontextmenu="event.preventDefault();this.textContent='自己的選單'">自己有選單</div>
      <iframe title="內頁" src="http://other.localhost:${port}/menu" style="height:120px;width:400px"></iframe>
      <script>addEventListener('mouseup',(e)=>{if(e.button===2)document.getElementById('own').textContent+=' 放開'})</script>`,
    ),
  '/dot.svg': () =>
    new Response(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="20"/></svg>',
      {
        headers: { 'content-type': 'image/svg+xml' },
      },
    ),
}
