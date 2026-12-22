/** Sites people allow together, because one is of little use without the others. */
export const siteSets = [
  { name: 'npm', sites: ['registry.npmjs.org'] },
  { name: 'Python', sites: ['pypi.org', 'files.pythonhosted.org'] },
  { name: 'GitHub', sites: ['github.com', '*.github.com', '*.githubusercontent.com'] },
] as const

/** The site that covers this connection and nothing else, as the server writes it. */
export const siteOf = ({ host, port }: { host: string; port: number }) =>
  port === 80 || port === 443 ? host : `${host}:${port}`
