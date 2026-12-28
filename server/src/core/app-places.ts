/** One of an app's addresses, under /app/<label>/ on Aina's own. */
export type AppPlace = {
  readonly label: string
  readonly at:
    | { readonly kind: 'live' }
    | { readonly kind: 'preview'; readonly number: number }
    /** The live version for whoever has the link, logged in or not. */
    | { readonly kind: 'link'; readonly link: string }
    /** Straight from the server someone runs in the project's terminal while they write the app. */
    | { readonly kind: 'dev' }
}

/** Where every app is. Nothing of Aina's own is under it, and Aina's own pages are never served from it. */
export const appsPath = '/app/'
/** The platform's own files for the pages of every app. No app's name starts with `_`. */
export const platformPath = `${appsPath}_aina/`
/**
 * Under an app's own path: the page around it, for a browser that does not say it opens a page by itself. Over plain
 * HTTP none does, and an app on a home screen needs that page (docs/decisions/55).
 */
export const openFile = '_aina/open'
/** Under the address of a link: the picture that a chat shows beside it (docs/decisions/81). */
export const coverAddress = '_aina/cover'
/**
 * Under an app's own path, with `?id=`: the page around the app asks to leave for the document of a row. It goes
 * there when this version of the app declares the row's database, and stays where it is otherwise.
 */
export const openDocFile = '_aina/doc'
/**
 * On the address of what is live: Aina asks the page around the app to offer to install it (docs/decisions/55).
 * That page takes it off the address at once.
 */
export const installQuery = '?_aina=install'
/**
 * Where Aina's page notes in localStorage that its button was pressed: the time, a space, the app's path. The page
 * around the app asks only for such a note, so a link with the query on it asks nothing, whoever wrote it. An app
 * has no origin, and cannot write one.
 */
export const installNote = 'aina.install'

/** Ends in a slash. */
export function pathOf(place: AppPlace): string {
  const own = `${appsPath}${place.label}/`
  switch (place.at.kind) {
    case 'live':
      return own
    case 'preview':
      return `${own}preview/${place.at.number}/`
    case 'link':
      return `${own}link/${place.at.link}/`
    case 'dev':
      return `${own}dev/`
  }
}

/** A path under /app/ → which app's address it is and what of the app is asked for. null: no app could have it. */
export function placeAt(path: string): { place: AppPlace; rest: string | null } | null {
  const [, label, rest] = path.match(/^\/app\/([a-z0-9][a-z0-9-]{0,62})(\/.*)?$/) ?? []
  if (label === undefined) return null
  const [, number, inPreview] = rest?.match(/^\/preview\/([1-9]\d{0,8})(\/.*)?$/) ?? []
  if (number !== undefined) {
    return { place: { label, at: { kind: 'preview', number: Number(number) } }, rest: inPreview?.slice(1) ?? null }
  }
  const [, link, inLink] = rest?.match(/^\/link\/([\w-]{32})(\/.*)?$/) ?? []
  if (link !== undefined) return { place: { label, at: { kind: 'link', link } }, rest: inLink?.slice(1) ?? null }
  const [inDev, underDev] = rest?.match(/^\/dev(\/.*)?$/) ?? []
  if (inDev !== undefined) return { place: { label, at: { kind: 'dev' } }, rest: underDev?.slice(1) ?? null }
  return { place: { label, at: { kind: 'live' } }, rest: rest?.slice(1) ?? null }
}
