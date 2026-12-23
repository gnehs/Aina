import { readFileSync } from 'node:fs'
import { frameAllow, frameMessage, frameSandbox } from '../core/app-frame'
import type { Issue } from '../core/errors'
import { passwordRules } from '../core/schema'
import { text } from '../core/text'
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
:root{color-scheme:light dark;--paper:light-dark(#fff,#171d19);--paper-sidebar:light-dark(#eef2ea,#0f1411);
--paper-raised:light-dark(#fff,#1f2722);--ink:light-dark(#19241d,#e4eae5);--ink-muted:light-dark(#55625a,#a3afa7);
--ink-subtle:light-dark(#616e66,#8b998f);--line:light-dark(#e3e8df,#28312b);--line-strong:light-dark(#c9d2c5,#3a463f);
--line-control:light-dark(#7f8c84,#6b7a70);--accent:light-dark(#17734a,#79cf9b);--accent-ink:light-dark(#fff,#06200f);
--accent-soft:color-mix(in oklab,var(--accent) 13%,var(--paper));--danger:light-dark(#b93a32,#f08a80);
--danger-soft:color-mix(in oklab,var(--danger) 11%,var(--paper));--warning:light-dark(#8f5a00,#e6b45c);
--warning-soft:color-mix(in oklab,var(--warning) 12%,var(--paper));
--font:"PingFang TC","Noto Sans TC","Microsoft JhengHei",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
accent-color:var(--accent)}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{font-family:var(--font);font-size:15px;line-height:1.6;color:var(--ink);background:var(--paper-sidebar);-webkit-font-smoothing:antialiased}
h1,h2,p{margin:0}
.login{display:grid;place-items:center;min-height:100dvh;padding:24px}
.login-card{display:grid;gap:14px;width:min(460px,100%);padding:36px 28px 28px;border:1px solid var(--line);border-radius:14px;background:var(--paper);box-shadow:0 1px 2px rgb(0 0 0/.04)}
.login-brand{justify-self:center;width:48px;height:48px;background:url(data:image/png;base64,${icon}) center/contain no-repeat}
.login-title{justify-self:center;font-size:20px;font-weight:700}
.login-lead{font-size:14px;color:var(--ink-muted)}
.form{display:grid;gap:16px}
.field{display:grid;gap:6px}
.field-label{font-size:13px;font-weight:500}
.field-hint{font-size:12px;color:var(--ink-muted)}
.field-error{font-size:13px;color:var(--danger)}
.input{width:100%;min-height:38px;padding:0 12px;border:1px solid var(--line-control);border-radius:8px;background:var(--paper);color:var(--ink);font:inherit;font-size:16px}
.input:focus-visible{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.input[aria-invalid]{border-color:var(--danger)}
.input[readonly]{background:var(--paper-sidebar);color:var(--ink-muted)}
.button{display:inline-flex;align-items:center;justify-content:center;gap:6px;width:100%;min-height:40px;padding:0 14px;border:1px solid var(--line-strong);border-radius:8px;background:var(--paper-raised);color:var(--ink);font:inherit;font-size:14px;font-weight:500;cursor:pointer}
.button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.button:disabled{cursor:default;opacity:1;color:var(--ink-subtle);background:var(--paper)}
@media (hover:hover) and (pointer:fine){.button:hover:not(:disabled){background:color-mix(in oklab,var(--ink) 5%,var(--paper))}
.button.primary:hover:not(:disabled){background:color-mix(in oklab,var(--accent) 88%,var(--ink))}}
.choice{display:grid;gap:10px;padding:14px;border:1px solid var(--line);border-radius:8px}
.divider{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--ink-subtle)}
.divider::before,.divider::after{content:"";flex:1;border-top:1px solid var(--line)}
.notice{padding:8px 12px;border-radius:8px;font-size:13px;background:var(--paper-sidebar);color:var(--ink-muted)}
.notice.warn{background:var(--warning-soft);color:var(--warning)}
.notice.error{background:var(--danger-soft);color:var(--danger)}
.notice:empty{display:none}
[hidden]{display:none!important}
.app-alone{display:block;color-scheme:light dark;width:100%;height:100dvh;border:0}
`

const page = (title: string, body: string, script = false, style: string = pageAssets.style) => `<!doctype html>
<html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Aina</title>
<link rel="stylesheet" href="${style}">${script ? `<script src="${pageAssets.script}" defer></script>` : ''}</head>
<body><main class="login"><div class="login-card">
<div class="login-brand" aria-hidden="true"></div>${body}</div></main></body></html>`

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
<small class="field-hint" id="username-hint">${esc(fixed ? text.auth.usernameFixed : text.auth.usernameHint)}</small>${errorOf(issues, 'username', 'username')}</div>`

const displayNameField = (value: string, issues: readonly Issue[]) =>
  `<div class="field"><label class="field-label" for="displayName">${esc(text.auth.displayNameLabel)}</label>
<input class="input" id="displayName" name="displayName" autocomplete="name" required value="${esc(value)}"${invalidAttrs(issues, 'displayName', 'displayName')}>${errorOf(issues, 'displayName', 'displayName')}</div>`

const newPasswordField = (issues: readonly Issue[]) =>
  `<div class="field"><label class="field-label" for="password">${esc(text.auth.passwordLabel)}</label>
<input class="input" type="password" id="password" name="password" autocomplete="new-password" required minlength="${passwordRules.min}" maxlength="${passwordRules.max}"
 aria-describedby="password-hint"${invalidAttrs(issues, 'password', 'password')}>
<small class="field-hint" id="password-hint">${esc(text.auth.newPasswordHint(passwordRules.min))}</small>${errorOf(issues, 'password', 'password')}</div>`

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
export const pageScript = `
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
export const linkInvalidPage = page(
  text.auth.pageTitle,
  `<h1 class="login-title">${esc(text.auth.pageTitle)}</h1><p class="login-lead">${esc(text.auth.linkInvalid)}</p>`,
)

/** The page around an app that was opened by itself (adapters/app-policy.ts). It holds the address, and puts the app in. */
export const appFrameScript = `(function(){
var base=document.documentElement.dataset.base,frame=document.querySelector('iframe');
function here(){return location.pathname+location.search+location.hash}
function put(path){var next=frame.cloneNode();next.src=path;frame.replaceWith(next);frame=next}
var read=${frameMessage.toString()};
addEventListener('message',function(e){
  if(e.source!==frame.contentWindow)return;
  var m=read(e.data,base,location.href);if(!m)return;
  if(m.aina==='at')history.replaceState(null,'',m.path);else put(m.path);
});
addEventListener('hashchange',function(){put(here())});
put(here());
})();`

/**
 * An app moved by itself and its login did not come along: whoever holds the frame puts it in again. A page
 * that waits for something says after how many milliseconds. On plain HTTP it may be in no frame, since
 * browsers do not say there what a request is for, and then it loads by itself.
 */
export const appHopScript = `(function(){
var after=document.currentScript.dataset.after;
setTimeout(function(){
  if(parent!==window)parent.postMessage({aina:'load',path:location.pathname+location.search+location.hash},location.origin);
  else if(after)location.reload();
},Number(after||0));
})();`

const bare = (title: string, head: string, body: string, attributes = '') => `<!doctype html>
<html lang="zh-Hant-TW"${attributes}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${esc(title)}</title>${head}</head>
<body>${body}</body></html>`

/** Only the title comes from the project. */
export const appFramePage = (title: string, base: string): string =>
  bare(
    title,
    `<link rel="stylesheet" href="${platformFiles.style}">`,
    `<iframe class="app-alone" title="${esc(title)}" sandbox="${frameSandbox}" allow="${frameAllow}"></iframe><script src="${platformFiles.frame}"></script>`,
    ` data-base="${esc(base)}"`,
  )
export const appHopPage: string = bare(text.auth.pageTitle, `<script src="${platformFiles.hop}"></script>`, '')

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
}): string {
  return bare(
    p.title,
    `<meta property="csp-nonce"${p.nonce ? ` nonce="${esc(p.nonce)}"` : ''}><meta name="aina-app" content="${esc(JSON.stringify(p.meta))}">
${p.styles.map((at) => `<link rel="stylesheet" crossorigin href="${esc(at)}">`).join('')}
${p.scripts.map((at) => `<script type="module" crossorigin src="${esc(at)}"></script>`).join('')}`,
    '<div id="root"></div>',
  )
}

/** Goes on by itself; the link is for a browser that does not. */
export const appEnterPage = (to: string): string =>
  bare(
    text.auth.pageTitle,
    `<meta http-equiv="refresh" content="0;url=${esc(to)}"><link rel="stylesheet" href="${platformFiles.style}">`,
    `<main class="login"><p class="login-lead"><a href="${esc(to)}">${esc(text.apps.page.entering)}</a></p></main>`,
  )

/** `home`: a way back to Aina, for a page that is not inside Aina already. `again`: it looks again by itself. */
export const appProblemPage = (p: { title: string; body: string; home: boolean; again?: boolean }): string =>
  page(
    p.title,
    `<h1 class="login-title">${esc(p.title)}</h1><p class="login-lead">${esc(p.body)}</p>
${p.home ? `<a class="button" href="/">${esc(text.apps.page.open)}</a>` : ''}
${p.again ? `<script src="${platformFiles.hop}" data-after="3000"></script>` : ''}`,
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
    `<h1 class="login-title">${esc(text.auth.setupTitle)}</h1><p class="login-lead">${esc(text.auth.setupIntro)}</p>
<form class="form" method="post" action="${esc(action)}">
${usernameField(values.username ?? '', issues, false)}
${displayNameField(values.displayName ?? '', issues)}
<input type="hidden" name="timezone">
<button class="button primary" type="submit">${esc(text.auth.setupSubmit)}</button>
</form>`,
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
    `<h1 class="login-title">${esc(text.auth.loginConfirmTitle)}</h1>
<p class="login-lead">${esc(text.auth.loginConfirmIntro(displayName))}</p>
<form class="form" method="post" action="${esc(action)}">
<button class="button primary" type="submit">${esc(text.auth.loginConfirmSubmit)}</button>
</form>
<p class="notice">${esc(text.auth.loginConfirmWhy)}</p>`,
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
    ? `<div class="choice">${newPasswordField(issues)}
<button class="button primary" type="submit">${esc(label)}</button></div>`
    : ''

const ssoChoice = (label: (name: string) => string, ways: Ways, fields: readonly string[]) =>
  ways.sso
    ? `${ways.password || ways.passkey ? `<div class="divider">${esc(text.auth.or)}</div>` : ''}
<div class="choice"><button class="button${ways.ssoOnly ? ' primary' : ''}" type="button" id="sso-button" data-fields="${esc(fields.join(' '))}">${esc(label(ways.sso.name))}</button></div>`
    : ''

const passkeyChoice = (label: string, ways: Ways, fields: readonly string[]) => {
  if (!ways.passkey && !ways.password && ways.sso) return ''
  return ways.passkey
    ? `${ways.password ? `<div class="divider">${esc(text.auth.or)}</div>` : ''}
<div class="choice" id="passkey-choice"><button class="button" type="button" id="passkey-button" data-fields="${esc(fields.join(' '))}">${esc(label)}</button></div>
<p class="notice warn" id="passkey-note" hidden>${esc(text.auth.passkeyHttpNote)}</p>`
    : `<p class="notice warn" id="passkey-note">${esc(ways.password ? text.auth.passkeyHttpNote : text.auth.noWayIn)}</p>`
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
    `<h1 class="login-title">${esc(text.auth.inviteTitle)}</h1>
<p class="login-lead">${esc(text.auth.inviteIntro)}</p>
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
<p class="notice">${esc(text.auth.hostNotice)}</p>`,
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
    `<h1 class="login-title">${esc(text.auth.resetTitle)}</h1>
<p class="login-lead">${esc(text.auth.resetIntro(account.displayName))}</p>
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
