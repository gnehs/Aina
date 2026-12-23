/** Which projects have an agent running something in the terminal. */
import { api } from '../api/client'
import { createActivity } from './activity'
import { offer } from './offered'

export const terminalActivity = createActivity(async () => {
  const answer = await api.call('terminal.overview', {})
  offer('terminal', answer.offered)
  return answer
})
