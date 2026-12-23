import { chunk } from '../OnDemand'

/** A project's files, for its members and for guests. */
export const filesPage = chunk(() => import('./FilesPage'))
