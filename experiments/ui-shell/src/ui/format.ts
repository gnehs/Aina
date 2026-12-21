import { t } from "../i18n/zh-TW"

const absolute = new Intl.DateTimeFormat("zh-TW", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime())
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return t.time.justNow
  if (minutes < 60) return t.time.minutesAgo(minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t.time.hoursAgo(hours)
  const days = Math.floor(hours / 24)
  if (days === 1) return t.time.yesterday
  return t.time.daysAgo(days)
}

export function absoluteTime(iso: string): string {
  return absolute.format(new Date(iso))
}
