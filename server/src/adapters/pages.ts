import { readFileSync } from 'node:fs'
import { frameAllow, frameMessage, frameSandbox, linkDelay, linkGate, outsideLink } from '../core/app-frame'
import { installNote, installQuery, openDocFile, openFile } from '../core/app-places'
import type { Issue } from '../core/errors'
import type { Look } from '../core/looks'
import { passwordRules } from '../core/schema'
import { currentLanguage } from '../core/speaking'
import { linkText, text } from '../core/text'
import { platformFiles } from './app-policy'

/**
 * Server-rendered pages for the steps that run before there is a login: first admin, one-time login
 * link, invite, reset, and the one "link unusable" answer. They work before web/ is built, so the
 * look of the web app's login card is restated here in plain CSS: same colors, type and radii,
 * light and dark. Every color is opaque.
 */

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** Inside the style sheet, because these pages also show under /app/, which loads nothing of Aina's own. Made by design/export.sh. */
const icon = readFileSync(new URL('./icon.png', import.meta.url)).toString('base64')

/** Served at /auth/page.css. A file, not a <style> element, so the CSP needs no 'unsafe-inline'. */
export const pageStyle = `
:root{color-scheme:light dark;--paper:light-dark(#fff,#191d1c);--paper-sidebar:light-dark(#f4f6f5,#101312);
--ink:light-dark(#161c1a,#e6ebe9);--ink-muted:light-dark(#4c5754,#a5b0ac);
--ink-subtle:light-dark(#58635f,#919d99);--line:light-dark(#e9eceb,#29302e);--line-strong:light-dark(#d3d9d6,#3b4441);--edge:light-dark(#c9d0cd,#4a5450);
--accent:light-dark(#17734a,#79cf9b);--accent-ink:light-dark(#fff,#06200f);
--accent-soft:color-mix(in oklab,var(--accent) 13%,var(--paper));--danger:light-dark(#b93a32,#f08a80);
--danger-soft:color-mix(in oklab,var(--danger) 11%,var(--paper));
--font:"PingFang TC","Noto Sans TC","Microsoft JhengHei",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
accent-color:var(--accent)}
:root:lang(en){--font:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif}
:root:lang(ja){--font:"Hiragino Sans","Noto Sans JP","Yu Gothic UI","Yu Gothic",Meiryo,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
:root:lang(zh-CN){--font:"PingFang SC","Noto Sans SC","Microsoft YaHei",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{font-family:var(--font);font-size:15px;line-height:1.6;color:var(--ink);background:var(--paper-sidebar);-webkit-font-smoothing:antialiased;text-autospace:normal;text-spacing-trim:trim-start}
h1,h2,p{margin:0}
.entry{display:grid;place-items:center;min-height:100dvh;padding:32px 24px}
.entry-paper{display:grid;gap:18px;width:min(400px,100%);padding:32px 32px 28px;border-radius:10px;background:var(--paper);box-shadow:0 0 0 1px var(--line)}
.entry-brand{width:40px;height:40px;background:url(data:image/png;base64,${icon}) center/contain no-repeat}
.entry-title{margin-top:-2px;font-size:24px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}
.entry-title+.entry-lead{margin-top:-10px}
.entry-lead,.entry-small,.field-hint{text-wrap:pretty}
.entry-lead{font-size:14px;color:var(--ink-muted);overflow-wrap:anywhere}
.entry-small{font-size:13px;line-height:1.5;color:var(--ink-muted)}
.entry-foot{padding-top:16px;border-top:1px solid var(--line)}
@media (max-width:480px){body{background:var(--paper)}.entry{place-items:start stretch;padding:0}
.entry-paper{width:100%;padding:max(28px,env(safe-area-inset-top)) 20px max(28px,env(safe-area-inset-bottom));border-radius:0;box-shadow:none}}
.form{display:grid;gap:18px}
.field{display:grid;gap:6px}
.field-label{font-size:13px;font-weight:500}
.field-hint{font-size:13px;line-height:1.5;color:var(--ink-muted)}
.field-error{font-size:13px;line-height:1.5;color:var(--danger)}
.input{width:100%;min-height:42px;padding:0 12px;border:1px solid var(--edge);border-radius:7px;background:var(--paper);color:var(--ink);font:inherit;font-size:16px;transition:border-color 120ms ease}
.input:focus-visible{outline:2px solid var(--accent);outline-offset:0;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.input[aria-invalid]{border-color:var(--danger)}
.input[readonly]{border-color:var(--line);background:var(--paper-sidebar);color:var(--ink-muted)}
.button{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:42px;padding:0 14px;border:1px solid var(--edge);border-radius:7px;background:var(--paper);color:var(--ink);font:inherit;font-size:14px;font-weight:500;text-decoration:none;cursor:pointer;touch-action:manipulation;transition:background-color 120ms ease}
.button.primary{background:var(--accent);border-color:transparent;color:var(--accent-ink);font-weight:600}
.button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.button:disabled{cursor:default;border-color:var(--line);color:var(--ink-subtle);background:var(--paper-sidebar)}
@media (hover:hover) and (pointer:fine){.button:hover:not(:disabled){background:color-mix(in oklab,var(--ink) 5%,var(--paper))}
.button.primary:hover:not(:disabled){background:color-mix(in oklab,var(--accent) 90%,var(--ink))}}
@media (pointer:coarse){.input,.button{min-height:44px}}
@media (prefers-reduced-motion:reduce){.input,.button{transition:none}}
.divider{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--ink-subtle)}
.divider::before,.divider::after{content:"";flex:1;border-top:1px solid var(--line)}
.notice{padding:10px 14px;border-radius:7px;font-size:14px;line-height:1.5;background:var(--paper-sidebar);color:var(--ink)}
.notice.error{background:var(--danger-soft);color:var(--danger)}
.notice:empty{display:none}
[hidden]{display:none!important}
.app-alone{display:block;color-scheme:light dark;width:100%;height:100dvh;border:0}
.leave{width:min(440px,100% - 32px);max-height:calc(100dvh - 32px);overflow:auto;padding:20px;border:0;
border-radius:16px;box-shadow:0 0 0 1px var(--line-strong);background:var(--paper);color:var(--ink);font:14px/1.6 var(--font)}
.leave:modal{overscroll-behavior:contain}
.leave::backdrop{background:rgb(0 0 0/.45);overflow:hidden;overscroll-behavior:contain}
.leave>*{margin:0 0 10px}
.leave h1{font-size:17px}
.leave-label{font-size:13px;color:var(--ink-muted);margin:0}
.leave-host{font-size:19px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}
.leave-url{max-height:6.4em;overflow:auto;padding:8px 10px;border-radius:7px;background:var(--paper-sidebar);font-size:13px;word-break:break-all}
.leave-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin:18px 0 0}
.leave-actions .button{width:auto}
.leave-said{position:fixed;inset:auto 16px max(16px,env(safe-area-inset-bottom));width:fit-content;margin:0 auto;border-radius:7px;background:var(--ink);color:var(--paper);font:14px/1.5 var(--font)}
.leave-said:not(:empty){padding:8px 14px}
.add [hidden]{display:none}
.leave-actions .button[aria-disabled]{background:var(--paper-sidebar);border-color:var(--line);color:var(--ink-subtle);cursor:default}
`

/** A script with words in it, in the language of the page that loads it. */
const inOwn = (script: string) => `${script}?l=${currentLanguage()}`

const page = (title: string, body: string, script = false, style: string = pageAssets.style) => `<!doctype html>
<html lang="${currentLanguage()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Aina</title>
<link rel="stylesheet" href="${style}">${script ? `<script src="${inOwn(pageAssets.script)}" defer></script>` : ''}</head>
<body><main class="entry"><div class="entry-paper">
<div class="entry-brand" aria-hidden="true"></div>${body}</div></main></body></html>`

const errorOf = (issues: readonly Issue[], field: string, id: string) => {
  const m = issues.find((i) => i.path === field)?.message
  return m ? `<div class="field-error" id="${id}-error">${esc(m)}</div>` : ''
}
const invalidAttrs = (issues: readonly Issue[], field: string, id: string) =>
  issues.some((i) => i.path === field) ? ` aria-invalid="true" aria-describedby="${id}-error"` : ''

const usernameField = (value: string, issues: readonly Issue[], fixed: boolean) =>
  `<div class="field"><label class="field-label" for="username">${esc(text.auth.usernameLabel)}</label>
<input class="input" id="username" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required
 value="${esc(value)}"${fixed ? ' readonly' : ''}${invalidAttrs(issues, 'username', 'username')} aria-describedby="username-hint">
<div class="field-hint" id="username-hint">${esc(fixed ? text.auth.usernameFixed : text.auth.usernameHint)}</div>${errorOf(issues, 'username', 'username')}</div>`

const displayNameField = (value: string, issues: readonly Issue[]) =>
  `<div class="field"><label class="field-label" for="displayName">${esc(text.auth.displayNameLabel)}</label>
<input class="input" id="displayName" name="displayName" autocomplete="name" required value="${esc(value)}"${invalidAttrs(issues, 'displayName', 'displayName')}>${errorOf(issues, 'displayName', 'displayName')}</div>`

const newPasswordField = (issues: readonly Issue[]) =>
  `<div class="field"><label class="field-label" for="password">${esc(text.auth.passwordLabel)}</label>
<input class="input" type="password" id="password" name="password" autocomplete="new-password" required minlength="${passwordRules.min}" maxlength="${passwordRules.max}"
 aria-describedby="password-hint"${invalidAttrs(issues, 'password', 'password')}>
<div class="field-hint" id="password-hint">${esc(text.auth.newPasswordHint(passwordRules.min))}</div>${errorOf(issues, 'password', 'password')}</div>`

/** Where the pages' stylesheet and script are served; adapters/http.ts routes them. */
export const pageAssets = { style: '/auth/page.css', script: '/auth/page.js' } as const

/**
 * Served at /auth/page.js, one file for every page. It fills the hidden time zone from the browser,
 * so a new account starts in the person's own zone. On the invite and reset pages it also runs the
 * SSO and passkey buttons; each button's data-fields names the form fields to send first. The SSO one
 * asks the server where to go and goes there. The passkey one is hidden unless this page is a secure
 * context with JSON WebAuthn support; it asks the server for options, lets the browser create the
 * passkey and sends credential.toJSON() back.
 */
export const pageScript = (): string => `
document.querySelectorAll('input[name=timezone]').forEach(function(i){i.value=Intl.DateTimeFormat().resolvedOptions().timeZone});
(function(){
var btn=document.getElementById('sso-button'),status=document.getElementById('status'),form=document.getElementById('account-form');
if(!btn)return;
var fields=(btn.dataset.fields||'').split(' ').filter(Boolean);
function say(m){status.textContent=m;status.className='notice error'}
btn.addEventListener('click',async function(){
  for(var i=0;i<fields.length;i++){var el=form.elements.namedItem(fields[i]);if(el&&!el.reportValidity())return}
  var body={};fields.concat(['timezone']).forEach(function(f){var el=form.elements.namedItem(f);if(el)body[f]=el.value});
  btn.disabled=true;status.textContent='';
  try{
    var r=await fetch(location.pathname+'/sso',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    var data=await r.json();
    if(r.ok){location.assign(data.url);return}
    say(data.error&&data.error.message||${JSON.stringify(text.auth.networkError)});
  }catch(e){say(${JSON.stringify(text.auth.networkError)})}
  btn.disabled=false;
});
window.addEventListener('pageshow',function(){btn.disabled=false});
})();
(function(){
var box=document.getElementById('passkey-choice'),note=document.getElementById('passkey-note'),btn=document.getElementById('passkey-button'),
status=document.getElementById('status'),form=document.getElementById('account-form');
if(!btn)return;
var P=window.PublicKeyCredential;
if(!box||!window.isSecureContext||!P||!P.parseCreationOptionsFromJSON){if(box)box.hidden=true;if(note)note.hidden=false;return}
var fields=(btn.dataset.fields||'').split(' ').filter(Boolean);
function say(m){status.textContent=m;status.className='notice error'}
btn.addEventListener('click',async function(){
  for(var i=0;i<fields.length;i++){var el=form.elements.namedItem(fields[i]);if(el&&!el.reportValidity())return}
  var body={};fields.concat(['timezone']).forEach(function(f){var el=form.elements.namedItem(f);if(el)body[f]=el.value});
  btn.disabled=true;var label=btn.textContent;btn.textContent=${JSON.stringify(text.auth.working)};status.textContent='';
  try{
    var r=await fetch(location.pathname+'/passkey/options',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    var data=await r.json();
    if(!r.ok){say(data.error&&data.error.message||${JSON.stringify(text.auth.passkeyFailed)});return}
    var cred;
    try{cred=await navigator.credentials.create({publicKey:P.parseCreationOptionsFromJSON(data.options)})}
    catch(e){if(e.name!=='NotAllowedError'&&e.name!=='AbortError')say(${JSON.stringify(text.auth.passkeyFailed)});return}
    var json=cred.toJSON();
    var v=await fetch(location.pathname+'/passkey',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(json)});
    if(v.ok){location.assign('/');return}
    if(P.signalUnknownCredential){try{await P.signalUnknownCredential({rpId:data.options.rp.id,credentialId:json.id})}catch(e){console.warn(e)}}
    var err=await v.json().catch(function(){return {}});say(err.error&&err.error.message||${JSON.stringify(text.auth.passkeyFailed)});
  }catch(e){say(${JSON.stringify(text.auth.networkError)})}
  finally{btn.disabled=false;btn.textContent=label}
});
})();`

/** The one answer for every unusable link: unknown, used, expired, or no longer applicable. */
export const linkInvalidPage = (): string =>
  page(
    text.auth.linkInvalidTitle,
    `<h1 class="entry-title">${esc(text.auth.linkInvalidTitle)}</h1><p class="entry-lead">${esc(text.auth.linkInvalid)}</p>`,
  )

/** What is wrong with an authorization address (docs/decisions/43). Nobody is sent on from it. */
export const connectionErrorPage = (why: string): string =>
  page(
    text.connect.badLinkTitle,
    `<h1 class="entry-title">${esc(text.connect.badLinkTitle)}</h1><p class="entry-lead">${esc(why)}</p>
<p class="entry-small">${esc(text.connect.tryAgain)}</p>`,
  )

/** The page around an app that was opened by itself (adapters/app-policy.ts). It holds the address, and puts the app in. */
export const appFrameScript = (): string => `(function(){
var base=document.documentElement.dataset.base,frame=document.querySelector('iframe');
// At this address the page stays, since at any other a browser on plain HTTP gets the app without it.
var kept=location.pathname===base+${JSON.stringify(openFile)};
function here(){return kept?base:location.pathname+location.search+location.hash}
function put(path){var next=frame.cloneNode();next.src=path;frame.replaceWith(next);frame=next}
var read=${frameMessage.toString()};
${outsideLink.toString()}
${linkGate.toString()}
${linkDelay.toString()}
var gate,hush,tried;
function gated(){return gate=gate||linkGate((document.documentElement.dataset.own||'').split(' ').concat(location.hostname))}
// No browser old enough not to know is let through.
function pressed(){return !!navigator.userActivation&&navigator.userActivation.isActive&&document.activeElement===frame}
function tell(ms){
  if(!ms)return;
  var said=document.querySelector('.leave-said');
  said.textContent=${JSON.stringify(linkText.again)};
  clearTimeout(hush);hush=setTimeout(function(){said.textContent=''},ms);
}
function ask(raw){
  var link=gated().ask(raw,pressed(),Date.now());
  if(typeof link==='string'){console.warn(${JSON.stringify(linkText.refused)}[link]);if(link==='quiet')tell(gate.wait(Date.now()));return}
  var box=document.querySelector('dialog'),go=box.querySelector('a'),delay;
  box.querySelector('.leave-host').textContent=link.host;
  box.querySelector('.leave-url').textContent=link.url;
  box.querySelector('#leave-foreign').hidden=!/(^|[.])xn--/.test(link.host);
  go.href=link.url;
  delay=linkDelay(function(works){if(works)go.removeAttribute('aria-disabled');else go.setAttribute('aria-disabled','true')});
  go.onpointerdown=function(){delay.press()};
  go.onclick=go.onauxclick=function(e){
    if(e.button===2)return;
    if(!delay.press()){e.preventDefault();return}
    // After the browser has followed the link.
    setTimeout(function(){box.close()});
  };
  box.querySelector('button').onclick=function(){box.close()};
  // Back into the app, where the person was: to a frame no browser goes back by itself.
  box.onclose=function(){delay.stop();go.removeAttribute('href');gate.answer(Date.now());frame.focus()};
  box.showModal();
}
addEventListener('message',function(e){
  if(e.source!==frame.contentWindow)return;
  var m=read(e.data,base,location.href);if(!m)return;
  if(m.aina==='open')return ask(m.url);
  // Only while the person is pressing in the app: it may not take them anywhere by itself. Aina answers with
  // nothing for a document that is not theirs to see, and then this page stays.
  if(m.aina==='doc'){if(pressed())location.assign(base+${JSON.stringify(openDocFile)}+'?id='+encodeURIComponent(m.id));return}
  // Put in by this page the login comes along, so when it is missing there too it is over: this page loads again,
  // which leads to where people log in. An app on a home screen has no button for that.
  if(m.aina==='login'&&m.path===tried)return location.reload();
  tried=m.aina==='login'?m.path:null;
  if(m.aina!=='at')put(m.path);else if(!kept)history.replaceState(null,'',m.path);
});
// The server puts the dialog in the page when Aina's own page may have opened it, and the note says that the button
// there was what did. It is good once, so loading this page again asks nothing.
var marked=location.search===${JSON.stringify(installQuery)},add=document.querySelector('.add');
if(marked)history.replaceState(null,'',location.pathname+location.hash);
if(marked&&add&&window.isSecureContext&&'install' in navigator&&noted())offer(add);
function noted(){
  try{
    var note=(localStorage.getItem(${JSON.stringify(installNote)})||'').split(' ');
    localStorage.removeItem(${JSON.stringify(installNote)});
    return note[1]===base&&Date.now()-note[0]<60000;
  }catch(e){return false}
}
function offer(box){
  var go=box.querySelector('.primary'),no=box.querySelector('[data-cancel]'),failed=box.querySelector('.error');
  no.onclick=function(){box.close()};
  // The press that closes this is still fresh when the app gets the focus back, and was not one in the app.
  box.onclose=function(){gated().answer(Date.now());frame.focus()};
  go.onclick=function(){
    go.disabled=true;
    // Called within the press, which the browser wants; a refusal it throws is caught like one it promises.
    new Promise(function(done){done(navigator.install())}).then(function(){box.close()},function(e){
      if(e&&e.name==='AbortError')return box.close();
      go.hidden=true;failed.hidden=false;no.textContent=${JSON.stringify(text.apps.install.close)};
    });
  };
  box.showModal();
}
// Aina says how to install an app; its browser does not ask people who only came to use it.
addEventListener('beforeinstallprompt',function(e){e.preventDefault()});
addEventListener('hashchange',function(){put(here())});
put(here());
})();`

/** In the page around an app, shut until the app asks for an address. */
const leaveDialog =
  () => `<dialog class="leave" aria-labelledby="leave-title" aria-describedby="leave-to leave-host leave-foreign leave-note">
<h1 id="leave-title">${esc(linkText.title)}</h1>
<p class="leave-label" id="leave-to">${esc(linkText.to)}</p>
<p class="leave-host" id="leave-host"></p>
<p class="notice error" id="leave-foreign" hidden>${esc(linkText.foreign)}</p>
<p class="leave-label">${esc(linkText.address)}</p>
<p class="leave-url" tabindex="0"></p>
<p class="leave-label" id="leave-note">${esc(linkText.note)}</p>
<div class="leave-actions"><button class="button" type="button" autofocus>${esc(linkText.cancel)}</button>
<a class="button primary" target="_blank" rel="noopener noreferrer">${esc(linkText.open)}</a></div></dialog><p class="leave-said" role="status"></p>`

/** In the page around an app, only when Aina asked for it: the person presses once more, and the browser installs. */
const installDialog = (title: string): string => `<dialog class="leave add" aria-labelledby="add-title">
<h1 id="add-title">${esc(title)}</h1>
<p class="notice error" role="alert" hidden>${esc(text.apps.install.failed)}</p>
<div class="leave-actions"><button class="button" type="button" data-cancel>${esc(text.apps.install.cancel)}</button>
<button class="button primary" type="button" autofocus>${esc(text.apps.install.press)}</button></div></dialog>`

/**
 * An app moved by itself and its login did not come along: whoever holds the frame puts it in again. A page
 * that waits for something says after how many milliseconds. On plain HTTP it may be in no frame, since
 * browsers do not say there what a request is for, and then it loads by itself. `data-login`: there was no
 * login, which over plain HTTP may also be one that did not come along.
 */
export const appHopScript = `(function(){
var data=document.currentScript.dataset,after=data.after;
setTimeout(function(){
  if(parent!==window)parent.postMessage({aina:'login' in data?'login':'load',path:location.pathname+location.search+location.hash},location.origin);
  else if(after)location.reload();
},Number(after||0));
})();`

/** `lang`: of an app's own page always what it was before Aina spoke others. The app says when it is in another. */
const bare = (
  title: string,
  head: string,
  body: string,
  attributes = '',
  lang: string = currentLanguage(),
) => `<!doctype html>
<html lang="${lang}"${attributes}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${esc(title)}</title>${head}</head>
<body>${body}</body></html>`

/** What a chat shows of a link to an app. Only for a page that anybody with its address may open. */
export type Shared = {
  readonly title: string
  readonly line: string
  /** Whole addresses. */
  readonly url: string
  readonly picture: { readonly url: string; readonly mime: string; readonly width: number; readonly height: number }
}
const sharedTags = ({ title, line, url, picture }: Shared): string =>
  `${[
    ['og:type', 'website'],
    ['og:url', url],
    ['og:title', title],
    ['og:description', line],
    ['og:image', picture.url],
    ['og:image:type', picture.mime],
    ['og:image:width', String(picture.width)],
    ['og:image:height', String(picture.height)],
  ]
    .map(([name = '', said = '']) => `<meta property="${name}" content="${esc(said)}">`)
    .join('')}<meta name="twitter:card" content="summary_large_image">`

/**
 * Only what is `shared` and the title come from the project. `install`: where its manifest is and its icon, when
 * it can go on a home screen. The login is sent along for the manifest, which browsers leave out unless they are told. `own`: the host
 * names of Aina's that no link of the app's opens, beside the one it is open at. `offer`: whether to ask about
 * installing it.
 */
export const appFramePage = (p: {
  title: string
  base: string
  own: readonly string[]
  install: { readonly manifest: string; readonly icon: string } | null
  offer: boolean
  shared: Shared | null
}): string =>
  bare(
    p.title,
    `<link rel="stylesheet" href="${platformFiles.style}">${
      p.install
        ? `<link rel="manifest" crossorigin="use-credentials" href="${esc(p.install.manifest)}"><link rel="apple-touch-icon" href="${esc(p.install.icon)}">`
        : ''
    }${p.shared ? sharedTags(p.shared) : ''}`,
    `<iframe class="app-alone" title="${esc(p.title)}" sandbox="${frameSandbox}" allow="${frameAllow}"></iframe>${leaveDialog()}${p.offer ? installDialog(p.title) : ''}<script src="${inOwn(platformFiles.frame)}"></script>`,
    ` data-base="${esc(p.base)}" data-own="${esc(p.own.join(' '))}"`,
  )
export const appHopPage = (): string => bare(text.auth.pageTitle, `<script src="${platformFiles.hop}"></script>`, '')

/**
 * An app's one document. Its script fills #root. `files` are at `program`, and `meta` is what the SDK
 * works with (sdk/src/host.ts). crossorigin: to a page with no origin, its own files are a stranger's.
 * The empty nonce tells @ui-sdk/react, under @aina/ui, to add its styles without a <style>, which the policy refuses.
 */
export function appPage(p: {
  title: string
  styles: readonly string[]
  scripts: readonly string[]
  /** What a <style> must carry; null where the policy refuses them all. */
  nonce: string | null
  meta: unknown
  shared: Shared | null
  /** What @aina/ui goes by (ui/src/look.ts). It is in the page itself, so it is there before anything draws. */
  look: (Look & { readonly icon: string }) | null
}): string {
  const { look } = p
  return bare(
    p.title,
    `${p.shared ? sharedTags(p.shared) : ''}<meta property="csp-nonce"${p.nonce ? ` nonce="${esc(p.nonce)}"` : ''}><meta name="aina-app" content="${esc(JSON.stringify(p.meta))}">${look ? `<meta name="aina-icon" content="${esc(look.icon)}">` : ''}
${p.styles.map((at) => `<link rel="stylesheet" crossorigin href="${esc(at)}">`).join('')}
${p.scripts.map((at) => `<script type="module" crossorigin src="${esc(at)}"></script>`).join('')}`,
    '<div id="root"></div>',
    look
      ? ` data-aina-look="${look.style}" data-aina-color="${look.color}"${look.density ? ` data-aina-density="${look.density}"` : ''}`
      : '',
    'zh-Hant-TW',
  )
}

/** Goes on by itself; the link is for a browser that does not. */
export const appEnterPage = (to: string): string =>
  bare(
    text.auth.pageTitle,
    `<meta http-equiv="refresh" content="0;url=${esc(to)}"><link rel="stylesheet" href="${platformFiles.style}">`,
    `<main class="entry"><p class="entry-lead"><a href="${esc(to)}">${esc(text.apps.page.entering)}</a></p></main>`,
  )

/** `home`: a way back to Aina, for a page that is not inside Aina already. `again`: it looks again by itself. */
export const appProblemPage = (p: { title: string; body: string; home: boolean; again?: boolean }): string =>
  page(
    p.title,
    `<h1 class="entry-title">${esc(p.title)}</h1><p class="entry-lead">${esc(p.body)}</p>
${p.home ? `<a class="button" href="/">${esc(text.apps.page.open)}</a>` : ''}
${p.again ? `<script src="${platformFiles.hop}" data-after="3000"></script>` : ''}`,
    false,
    platformFiles.style,
  )

/** In the frame, when the login is over. */
export const appLoginPage = (): string =>
  page(
    text.apps.page.loginTitle,
    `<h1 class="entry-title">${esc(text.apps.page.loginTitle)}</h1><p class="entry-lead">${esc(text.apps.page.loginBody)}</p>
<script src="${platformFiles.hop}" data-login></script>`,
    false,
    platformFiles.style,
  )

/** The form that creates the first admin. Server-rendered so a fresh install works before the web app is built. */
export function setupPage(
  action: string,
  values: { username?: string; displayName?: string },
  issues: readonly Issue[] = [],
): string {
  return page(
    text.auth.setupTitle,
    `<h1 class="entry-title">${esc(text.auth.setupTitle)}</h1><p class="entry-lead">${esc(text.auth.setupIntro)}</p>
<form class="form" method="post" action="${esc(action)}">
${usernameField(values.username ?? '', issues, false)}
${displayNameField(values.displayName ?? '', issues)}
<input type="hidden" name="timezone">
<button class="button primary" type="submit">${esc(text.auth.setupSubmit)}</button>
</form>
<p class="entry-small">${esc(text.auth.setupNext)}</p>`,
    true,
  )
}

/**
 * GET on a one-time login link shows this and spends nothing; the button POSTs and logs in. Link
 * previews in chat apps only GET, so they no longer use the link up.
 */
export function loginConfirmPage(action: string, displayName: string): string {
  return page(
    text.auth.loginConfirmTitle,
    `<h1 class="entry-title">${esc(text.auth.loginConfirmTitle)}</h1>
<p class="entry-lead">${esc(text.auth.loginConfirmIntro(displayName))}</p>
<form class="form" method="post" action="${esc(action)}">
<button class="button primary" type="submit">${esc(text.auth.loginConfirmSubmit)}</button>
</form>
<p class="entry-small">${esc(text.auth.loginConfirmWhy)}</p>`,
  )
}

/** Which ways the invite and reset pages offer: passkeys need HTTPS or localhost, passwords the site setting, SSO an issuer. */
export type Ways = {
  readonly password: boolean
  readonly passkey: boolean
  readonly sso: { readonly name: string } | null
  readonly ssoOnly: boolean
}

const passwordChoice = (label: string, ways: Ways, issues: readonly Issue[]) =>
  ways.password
    ? `${newPasswordField(issues)}
<button class="button primary" type="submit">${esc(label)}</button>`
    : ''

const ssoChoice = (label: (name: string) => string, ways: Ways, fields: readonly string[]) =>
  ways.sso
    ? `${ways.password || ways.passkey ? `<div class="divider">${esc(text.auth.or)}</div>` : ''}
<button class="button${ways.password || ways.passkey ? '' : ' primary'}" type="button" id="sso-button" data-fields="${esc(fields.join(' '))}">${esc(label(ways.sso.name))}</button>`
    : ''

const passkeyChoice = (label: string, ways: Ways, fields: readonly string[]) => {
  if (!ways.passkey && !ways.password && ways.sso) return ''
  return ways.passkey
    ? `${ways.password ? `<div class="divider">${esc(text.auth.or)}</div>` : ''}
<div id="passkey-choice"><button class="button${ways.password ? '' : ' primary'}" type="button" id="passkey-button" data-fields="${esc(fields.join(' '))}">${esc(label)}</button></div>
<p class="entry-small" id="passkey-note" hidden>${esc(text.auth.passkeyHttpNote)}</p>`
    : `<p class="entry-small" id="passkey-note">${esc(ways.password ? text.auth.passkeyHttpNote : text.auth.noWayIn)}</p>`
}

export function invitePage(
  action: string,
  invite: { readonly username: string | null; readonly isAdmin: boolean },
  ways: Ways,
  values: { username?: string; displayName?: string } = {},
  issues: readonly Issue[] = [],
  failure: string | null = null,
): string {
  return page(
    text.auth.inviteTitle,
    `<h1 class="entry-title">${esc(text.auth.inviteTitle)}</h1>
<p class="entry-lead">${esc(text.auth.inviteIntro)}</p>
${invite.isAdmin ? `<p class="notice">${esc(text.auth.inviteAdmin)}</p>` : ''}
<form class="form" method="post" action="${esc(action)}" id="account-form">
${usernameField(invite.username ?? values.username ?? '', issues, invite.username !== null)}
${displayNameField(values.displayName ?? '', issues)}
<input type="hidden" name="timezone">
${passwordChoice(text.auth.createWithPassword, ways, issues)}
${passkeyChoice(text.auth.createWithPasskey, ways, ['username', 'displayName'])}
${ssoChoice(text.auth.createWithSso, ways, ['username', 'displayName'])}
<p class="notice${failure ? ' error' : ''}" id="status" role="status">${failure ? esc(failure) : ''}</p>
</form>
<p class="entry-small entry-foot">${esc(text.auth.hostNotice)}</p>`,
    true,
  )
}

export function resetPage(
  action: string,
  account: { readonly username: string; readonly displayName: string },
  ways: Ways,
  issues: readonly Issue[] = [],
  failure: string | null = null,
): string {
  return page(
    text.auth.resetTitle,
    `<h1 class="entry-title">${esc(text.auth.resetTitle)}</h1>
<p class="entry-lead">${esc(text.auth.resetIntro(account.displayName))}</p>
<form class="form" method="post" action="${esc(action)}" id="account-form">
<input type="text" name="username" autocomplete="username" value="${esc(account.username)}" hidden readonly>
${passwordChoice(text.auth.resetWithPassword, ways, issues)}
${passkeyChoice(text.auth.resetWithPasskey, ways, [])}
${ssoChoice(text.auth.resetWithSso, ways, [])}
<p class="notice${failure ? ' error' : ''}" id="status" role="status">${failure ? esc(failure) : ''}</p>
</form>`,
    ways.passkey || ways.sso !== null,
  )
}
