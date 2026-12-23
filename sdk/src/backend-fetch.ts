/**
 * What `fetch` means in the source of an app's server (server/src/apps/bundle.ts puts it in the place of the
 * global one). There is no network there; this says what to do instead of failing with no reason given.
 */
const noNetwork = () =>
  Promise.reject(
    new TypeError('後端沒有網路，不能用全域的 fetch。把網站寫進 aina.json 的 connect，改用 env.<名稱>.fetch(路徑)'),
  )

export { noNetwork as fetch, noNetwork as 'globalThis.fetch' }
