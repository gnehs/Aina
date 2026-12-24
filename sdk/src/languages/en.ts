import type { SdkWords } from '../text'

export const text: SdkWords = {
  offline: 'Can’t reach Aina. Check your connection and try again',
  rowDeleted: 'This row has been deleted',
  rowBusy: 'Someone keeps changing this row. Try again',
  fileGone: 'Can’t read this file. It may have been changed or moved. Choose it again',
  uploadFailed: 'Couldn’t upload the file. Try again later',
  unreadable: 'Aina sent an answer that makes no sense',
  /** For whoever writes the app, in the log or the console. */
  apiPath: (path: string) => `The path of api() has to start with /api/, such as '/api/albums', not '${path}'`,
  linkAlone: 'Aina didn’t open the link: there is no outer page here that could ask a person.',
  linkUnasked:
    'Aina didn’t open the link: window.open only works right after a person presses something. Use <a href> and let them press it.',
  linkInside: 'Aina didn’t open the link: window.open can only open http and https addresses of other sites.',
  noNetwork:
    'A backend has no network, so the global fetch doesn’t work. Add the site to connect in aina.json and use env.<name>.fetch(path)',
  serverExport: 'server/index.ts has to export default { async fetch(request, env, ctx) { … } }',
}
