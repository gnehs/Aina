/** The SDK for editors and tsc where it is a package (app-kit): index.ts reads the server's types, which are not there. */
import type { Sdk } from './types'

export type * from './types'
export declare const me: Sdk['me']
export declare const database: Sdk['database']
export declare const links: Sdk['links']
export declare const newRowId: Sdk['newRowId']
export declare const sql: Sdk['sql']
export declare const readDoc: Sdk['readDoc']
export declare const readSheet: Sdk['readSheet']
export declare const sheetTabs: Sdk['sheetTabs']
export declare const writeSheet: Sdk['writeSheet']
export declare const files: Sdk['files']
export declare const listFiles: Sdk['listFiles']
export declare const fileUrl: Sdk['fileUrl']
export declare const api: Sdk['api']
export declare const apiUrl: Sdk['apiUrl']
export declare const watch: Sdk['watch']
export declare const mapUrl: Sdk['mapUrl']
export declare const whenMap: Sdk['whenMap']
export declare const useMap: Sdk['useMap']
export declare const useRows: Sdk['useRows']
export declare const useFiles: Sdk['useFiles']
