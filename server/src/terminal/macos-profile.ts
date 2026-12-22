/**
 * What `sandbox-exec` lets a project's command do on a Mac: read the system's tools, read and write its
 * own folder (HOME), read what this program left for it (RUN), and connect to its own way out. Everything
 * else is refused, which is also what stops AppleScript, the clipboard, `open` and `launchctl`. The
 * checks in macos.ts try those before any project may run, because Apple changes this without notice.
 */
const quoted = (path: string) => JSON.stringify(path)
const subpaths = (all: readonly string[]) => all.map((p) => `(subpath ${quoted(p)})`).join(' ')
const developer = '/Applications/Xcode.app/Contents/Developer'

export const profile = (o: {
  readonly port: number
  readonly read: readonly string[]
  /** Read, and loaded as programs. */
  readonly run: readonly string[]
  /** Where the platform's own commands are, beside the packages they need. */
  readonly kit: string | null
}) => `(version 1)
(deny default)
(import "system.sb")
(allow process-fork process-exec)
(allow signal (target same-sandbox))
(deny process-info*)
(allow process-info* (target same-sandbox))
(allow sysctl-read)
(allow file-read-metadata)
(allow file-read* (literal "/") (subpath "/usr") (subpath "/bin") (subpath "/sbin") (subpath "/System")
  (subpath "/Library/Apple") (subpath "/Library/Developer") (subpath ${quoted(developer)})
  (literal "/private/var/db/xcode_select_link") (subpath "/private/etc") (subpath "/private/var/db/timezone")
  (subpath "/private/var/select") (subpath "/dev") (subpath "/opt/homebrew") ${subpaths([...o.read, ...o.run])})
${
  o.kit
    ? `; Bun lists a folder before it looks for packages in it.
(allow file-read* (literal ${quoted(o.kit)}) (literal ${quoted(`${o.kit}/package.json`)}) (subpath ${quoted(`${o.kit}/bin`)}))`
    : ''
}
; Homebrew keeps databases and settings of the person's own services here.
(deny file-read* (subpath "/opt/homebrew/var") (subpath "/usr/local/var"))
(allow file-map-executable (subpath "/usr") (subpath "/opt/homebrew") (subpath ${quoted(developer)}) (subpath "/Library/Developer") ${subpaths(o.run)})
(allow file-read* file-write* file-map-executable (subpath (param "HOME")))
; Not the folder as such: with a link in its place, this program would follow it the next time.
(deny file-write-unlink file-write-create (literal (param "HOME")))
(allow file-read* (subpath (param "RUN")))
(allow file-write* (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+"))
(allow pseudo-tty)
(allow file-ioctl (regex #"^/dev/ttys[0-9]+") (literal "/dev/tty"))
(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:${o.port}"))
(deny appleevent-send)
(deny mach-lookup (global-name-prefix "com.apple.pasteboard") (global-name-prefix "com.apple.coreservices")
  (global-name-prefix "com.apple.CoreServices") (global-name-prefix "com.apple.lsd"))
`
