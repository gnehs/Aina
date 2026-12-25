/**
 * The block of facts a person pastes into a bug report. The keys and values are the same in every language,
 * so whoever looks after Aina can read it. What the browser does not give is left out.
 */
export type ReportFacts = {
  readonly version: string
  readonly commit: string | null
  /** Told to an admin only. */
  readonly server: {
    readonly bun: string
    readonly os: string
    readonly arch: string
    readonly kernel: string
    readonly browser: string
    readonly terminal: string
  } | null
  readonly userAgent?: string
  readonly viewport?: { readonly width: number; readonly height: number }
  readonly pixelRatio?: number
  readonly language: string
  readonly browserLanguage?: string
  readonly timeZone?: string
  readonly dark: boolean
  readonly secure?: boolean
  readonly installed: boolean
}

export function bugReport(f: ReportFacts): string {
  const lines: readonly (readonly [string, string | number | undefined])[] = [
    ['aina', f.version],
    ['commit', f.commit ?? 'unknown'],
    ['server_bun', f.server?.bun],
    ['server_os', f.server?.os],
    ['server_arch', f.server?.arch],
    ['server_kernel', f.server?.kernel],
    ['server_browser', f.server?.browser],
    ['server_terminal', f.server?.terminal],
    ['user_agent', f.userAgent],
    ['viewport', f.viewport && `${f.viewport.width}x${f.viewport.height}`],
    ['device_pixel_ratio', f.pixelRatio],
    ['language', f.language],
    ['browser_language', f.browserLanguage],
    ['time_zone', f.timeZone],
    ['color_scheme', f.dark ? 'dark' : 'light'],
    ['secure_context', f.secure === undefined ? undefined : f.secure ? 'yes' : 'no'],
    ['display', f.installed ? 'installed' : 'browser_tab'],
  ]
  return lines
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')
}
