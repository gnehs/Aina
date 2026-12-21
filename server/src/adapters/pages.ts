import type { Issue } from '../core/errors'
import { text } from '../core/text'

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

const page = (title: string, body: string) => `<!doctype html>
<html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;line-height:1.6}
label{display:block;margin-top:1rem}input{width:100%;font-size:1rem;padding:.4rem;box-sizing:border-box}
small{color:#555}.error{color:#b00020}button{margin-top:1.5rem;font-size:1rem;padding:.5rem 1rem}</style>
</head><body>${body}</body></html>`

/** The one answer for every unusable link: unknown, used, expired, or no longer applicable. */
export const linkInvalidPage = page(text.auth.pageTitle, `<p>${esc(text.auth.linkInvalid)}</p>`)

/** The form that creates the first admin. Server-rendered so a fresh install works before the web app is built. */
export function setupPage(
  action: string,
  values: { username?: string; displayName?: string },
  issues: readonly Issue[] = [],
): string {
  const errorOf = (field: string) => {
    const m = issues.find((i) => i.path === field)?.message
    return m ? `<div class="error">${esc(m)}</div>` : ''
  }
  return page(
    text.auth.setupTitle,
    `<h1>${esc(text.auth.setupTitle)}</h1><p>${esc(text.auth.setupIntro)}</p>
<form method="post" action="${esc(action)}">
<label>${esc(text.auth.usernameLabel)}<input name="username" autocomplete="username" required value="${esc(values.username ?? '')}"></label>
<small>${esc(text.auth.usernameHint)}</small>${errorOf('username')}
<label>${esc(text.auth.displayNameLabel)}<input name="displayName" autocomplete="name" required value="${esc(values.displayName ?? '')}"></label>${errorOf('displayName')}
<input type="hidden" name="timezone" id="tz">
<button type="submit">${esc(text.auth.setupSubmit)}</button>
</form>
<script>document.getElementById('tz').value=Intl.DateTimeFormat().resolvedOptions().timeZone</script>`,
  )
}
