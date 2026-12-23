/** The page's own reading and writing: one for as long as it is open, so it knows what it has seen. */
import { call } from './client'
import { createData } from './data'

export const page = createData(call)
