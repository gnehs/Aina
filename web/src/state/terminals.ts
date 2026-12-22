/** Which projects have an agent running something in the terminal. */
import { api } from '../api/client'
import { createActivity } from './activity'

export const terminalActivity = createActivity(() => api.call('terminal.overview', {}))
