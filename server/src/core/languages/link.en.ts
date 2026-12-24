import type { LinkWords } from '../text-link'

/**
 * What a person is asked before an app takes them out of Aina, and what the console says when nobody is
 * asked (docs/decisions/26). The web app and the page around an app opened by itself say the same.
 */
const words = {
  title: 'Open an external site?',
  to: 'This goes to',
  address: 'Full address',
  note: 'The app provided this address. It may carry data the app has read.',
  foreign: 'This domain name contains non-English letters, shown here as xn--. It may be impersonating another site.',
  cancel: 'Cancel',
  open: 'Open',
  /** On screen, when a link was pressed too soon after an answer. */
  again: 'You were just asked. Press it again in a few seconds.',
  refused: {
    address: 'Aina didn’t open the link: the address can’t be understood.',
    long: 'Aina didn’t open the link: the address is longer than 2000 characters.',
    protocol: 'Aina didn’t open the link: only http and https can be opened.',
    login: 'Aina didn’t open the link: the address can’t include a username or password.',
    own: 'Aina didn’t open the link: addresses of Aina itself and of this computer can’t be opened.',
    asking: 'Aina didn’t open the link: the previous link is still waiting for an answer.',
    unpressed: 'Aina didn’t open the link: nobody had just pressed anything, and apps can’t open links by themselves.',
    quiet: 'Aina didn’t open the link: the person was just asked. Try again in a few seconds.',
  },
} as const

/**
 * What a person pastes to an agent to connect it. `origin` is where they open this Aina. The MCP address
 * comes first: an agent that can use OAuth needs nothing else, the guide and the name are for the others.
 */
const prompt = (origin: string): string =>
  `Connect to my Aina over MCP: ${origin}/mcp\nIf you support OAuth, connect directly and I’ll confirm in the browser.\nIf you don’t, read ${origin}/connect.md?l=en and follow the steps there to request a connection. Use the name you usually go by, and for the system, say which tool or platform you run on.`

export const link: LinkWords = { linkText: words, connectPrompt: prompt }
