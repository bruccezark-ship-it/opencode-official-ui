import type { ServerConnection } from "@/context/server"
import { requireServerKey, sessionHref } from "@/utils/session-route"
import type { Tab } from "./tabs"

function hrefForTab(tab: Tab) {
  if (tab.type === "draft") return `/?draftId=${encodeURIComponent(tab.draftID)}`
  return sessionHref(tab.server, tab.sessionId)
}

export function locationHref(pathname: string, search: string) {
  return `${pathname}${search}`
}

function isHomePath(pathname: string) {
  return pathname === "/" || pathname === "" || pathname === "/new-session"
}

/**
 * Which server owns the current route.
 * Returns undefined when ownership is ambiguous (e.g. legacy session URL during
 * a server switch) so callers do not attribute another server's page to the
 * newly active server.
 */
export function routeServerKey(input: {
  pathname: string
  search: string
  active: ServerConnection.Key
  tabs: readonly Tab[]
}): ServerConnection.Key | undefined {
  const parts = input.pathname.split("/").filter(Boolean)

  if (parts[0] === "server" && parts[1]) {
    try {
      return requireServerKey(parts[1])
    } catch {
      // Invalid segment — fall through.
    }
  }

  if (parts[0] && parts[1] === "session" && parts[2]) {
    const sessionId = parts[2]
    const match = input.tabs.find((tab) => tab.type === "session" && tab.sessionId === sessionId)
    if (match) return match.server
    // Legacy session routes without a tab are ambiguous across servers.
    return
  }

  const draftId = new URLSearchParams(input.search).get("draftId")
  if (draftId) {
    const draft = input.tabs.find((tab) => tab.type === "draft" && tab.draftID === draftId)
    if (draft) return draft.server
    return
  }

  if (isHomePath(input.pathname)) return input.active

  // Workspace routes like /:dir/session (no id) belong to the active server.
  if (parts[0] && parts[1] === "session") return input.active
  if (parts[0] && parts.length === 1) return input.active

  return
}

/** True when restoring href for this server is safe (matches server / open tab). */
export function hrefBelongsToServer(href: string, key: ServerConnection.Key, tabs: readonly Tab[]) {
  let pathname = href
  let search = ""
  const query = href.indexOf("?")
  if (query !== -1) {
    pathname = href.slice(0, query)
    search = href.slice(query)
  }

  const parts = pathname.split("/").filter(Boolean)

  if (parts[0] === "server" && parts[1]) {
    try {
      return requireServerKey(parts[1]) === key
    } catch {
      return false
    }
  }

  if (parts[0] && parts[1] === "session" && parts[2]) {
    return tabs.some((tab) => tab.type === "session" && tab.server === key && tab.sessionId === parts[2])
  }

  const draftId = new URLSearchParams(search).get("draftId")
  if (draftId) {
    return tabs.some((tab) => tab.type === "draft" && tab.server === key && tab.draftID === draftId)
  }

  if (isHomePath(pathname)) return true

  // Directory/workspace path for the restored active server.
  return true
}

function fallbackTabHref(tabs: readonly Tab[], key: ServerConnection.Key) {
  for (let i = tabs.length - 1; i >= 0; i--) {
    const tab = tabs[i]
    if (tab?.server === key) return hrefForTab(tab)
  }
}

export function resolveServerSwitchTarget(
  routeByServer: Record<string, string> | undefined,
  key: ServerConnection.Key,
  tabs: readonly Tab[] = [],
) {
  const href = routeByServer?.[key]
  if (href && href.length > 0 && hrefBelongsToServer(href, key, tabs)) return href
  return fallbackTabHref(tabs, key) ?? "/"
}

export function isServerScopedHref(href: string) {
  const pathname = href.split("?")[0] ?? href
  return pathname.startsWith("/server/")
}

/**
 * Leave workspace/session URLs before changing the active server. Server-scoped
 * `/server/:key/...` routes carry their own SDK and are safe to enter directly.
 * Legacy workspace routes must stage through home so the old session is not
 * fetched against the newly selected server.
 */
export function planServerSwitchNavigation(target: string) {
  if (isServerScopedHref(target) || target === "/" || target.startsWith("/?")) {
    return { exitHref: target, finalHref: target }
  }
  return { exitHref: "/", finalHref: target }
}

export function rememberServerRoute(
  routeByServer: Record<string, string> | undefined,
  key: ServerConnection.Key,
  href: string,
): Record<string, string> {
  if (routeByServer?.[key] === href) return routeByServer ?? {}
  return { ...routeByServer, [key]: href }
}
