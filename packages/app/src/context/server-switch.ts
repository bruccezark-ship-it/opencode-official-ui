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
  return pathname === "/" || pathname === ""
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

  // Legacy workspace paths (`/:dir` or `/:dir/session`) are not server-scoped in the
  // URL. Never restore them across switches — otherwise a route recorded while the
  // previous server was still active can land the user back in that project's
  // workspace under the newly selected server.
  return false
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

/** True when pathname+search already matches the switch exit/home target. */
export function locationMatchesHref(pathname: string, search: string, href: string) {
  const current = locationHref(pathname, search)
  if (current === href) return true
  if (href === "/") return isHomePath(pathname) && !search
  if (href.startsWith("/?")) return isHomePath(pathname) && (search === href.slice(1) || search === href)
  return false
}

/**
 * Solid Router's navigate() applies via startTransition, so the location signal
 * lags the call. Wait until the URL matches before remounting server providers —
 * otherwise ServerKey remounts under the previous workspace and DirectoryDataProvider
 * can steal navigation back onto a legacy `/:dir/session` route.
 */
export function waitForLocationHref(input: {
  href: string
  getPathname: () => string
  getSearch: () => string
  schedule?: (cb: () => void) => void
  maxAttempts?: number
}): Promise<boolean> {
  const schedule =
    input.schedule ??
    ((cb) => {
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => queueMicrotask(cb))
        return
      }
      queueMicrotask(cb)
    })
  const max = input.maxAttempts ?? 60

  return new Promise((resolve) => {
    let attempts = 0
    const tick = () => {
      if (locationMatchesHref(input.getPathname(), input.getSearch(), input.href)) {
        resolve(true)
        return
      }
      if (attempts++ >= max) {
        resolve(false)
        return
      }
      schedule(tick)
    }
    tick()
  })
}

export function rememberServerRoute(
  routeByServer: Record<string, string> | undefined,
  key: ServerConnection.Key,
  href: string,
): Record<string, string> {
  if (routeByServer?.[key] === href) return routeByServer ?? {}
  return { ...routeByServer, [key]: href }
}
