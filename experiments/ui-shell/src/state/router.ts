import { useSyncExternalStore } from "react"
import type { NodeId, ProjectId } from "../domain"

export type Route =
  | { name: "login"; token: string | null }
  | { name: "home" }
  | { name: "project"; id: ProjectId }
  | { name: "node"; id: NodeId }

export function parseRoute(path: string, search: string): Route {
  const parts = path.split("/").filter(Boolean)
  if (parts[0] === "login") return { name: "login", token: new URLSearchParams(search).get("token") }
  if (parts[0] === "p" && parts[1]) return { name: "project", id: decodeURIComponent(parts[1]) as ProjectId }
  if (parts[0] === "n" && parts[1]) return { name: "node", id: decodeURIComponent(parts[1]) as NodeId }
  return { name: "home" }
}

export function hrefOf(route: Route): string {
  switch (route.name) {
    case "login":
      return route.token ? `/login?token=${encodeURIComponent(route.token)}` : "/login"
    case "home":
      return "/"
    case "project":
      return `/p/${encodeURIComponent(route.id)}`
    case "node":
      return `/n/${encodeURIComponent(route.id)}`
  }
}

const listeners = new Set<() => void>()
let current = parseRoute(location.pathname, location.search)
const refresh = () => {
  current = parseRoute(location.pathname, location.search)
  listeners.forEach((l) => l())
}
window.addEventListener("popstate", refresh)

export function navigate(route: Route, { replace = false } = {}) {
  const href = hrefOf(route)
  if (href === location.pathname + location.search) return
  if (replace) history.replaceState(null, "", href)
  else history.pushState(null, "", href)
  refresh()
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
}
