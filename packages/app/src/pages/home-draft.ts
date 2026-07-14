import { base64Encode } from "@opencode-ai/core/util/encode"
import type { DraftTab, Tab } from "@/context/tabs"
import type { useGlobal } from "@/context/global"
import type { useLayout } from "@/context/layout"
import type { useTabs } from "@/context/tabs"
import { ServerConnection, type ServerConnection as ServerConn } from "@/context/server"
import { latestRootSession } from "@/pages/layout/helpers"
import { pathKey } from "@/utils/path-key"
import { sessionHref } from "@/utils/session-route"

export const homeDraftHref = (draftID: string) => `/?draftId=${encodeURIComponent(draftID)}`

export function findHomeDraft(tabs: Tab[], draftID?: string) {
  if (!draftID) return
  return tabs.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === draftID)
}

export function findMatchingHomeDraft(tabs: Tab[], server: ServerConnection.Key, directory: string) {
  const key = pathKey(directory)
  return tabs.find(
    (tab): tab is DraftTab =>
      tab.type === "draft" && tab.server === server && pathKey(tab.directory) === key,
  )
}

export function resolveDraftServerConnection(
  servers: ServerConn.Any[],
  draftServer: ServerConnection.Key,
  active?: ServerConn.Any,
) {
  const exact = servers.find((item) => ServerConnection.key(item) === draftServer)
  if (exact) return exact
  return active ?? servers[0]
}

export function resolveHomeDraftDirectory(
  _conn: ServerConn.Any,
  _layout: ReturnType<typeof useLayout>,
  _global: ReturnType<typeof useGlobal>,
  homedir?: string,
  fallbackDirectory?: string,
) {
  return homedir || fallbackDirectory || ""
}

/** Align with upstream home.tsx: touch + setSelection only (no layout.projects.open). */
export function registerHomeWorkspace(
  layout: ReturnType<typeof useLayout>,
  global: ReturnType<typeof useGlobal>,
  conn: ServerConn.Any,
  directory: string,
) {
  if (!directory) return
  const key = ServerConnection.key(conn)
  const ctx = global.ensureServerCtx(conn)
  ctx.projects.touch(directory)
  layout.home.setSelection({ server: key, directory })
  layout.home.markExactProject(directory)
}

export async function waitForProjectBootstrap(
  ctx: ReturnType<ReturnType<typeof useGlobal>["ensureServerCtx"]>,
  worktree: string,
  timeoutMs = 15_000,
) {
  ctx.sync.child(worktree, { bootstrap: true })
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const [store] = ctx.sync.child(worktree, { bootstrap: false })
    if (store.status === "complete" || store.status === "partial") return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const [store] = ctx.sync.child(worktree, { bootstrap: false })
  return store.status === "complete" || store.status === "partial"
}

export function resolveHomeDraftHref(input: {
  tabs: Tab[]
  server: ServerConnection.Key
  homedir?: string
  fallbackDirectory?: string
}) {
  const directory = input.homedir || input.fallbackDirectory || ""
  if (!directory) return "/"
  const existing = findMatchingHomeDraft(input.tabs, input.server, directory)
  return existing ? homeDraftHref(existing.draftID) : "/"
}

function projectDirectories(
  ctx: ReturnType<ReturnType<typeof useGlobal>["ensureServerCtx"]>,
  directory: string,
) {
  const project = ctx.projects.list().find((item) => pathKey(item.worktree) === pathKey(directory))
  if (!project) return [directory]
  return [project.worktree, ...(project.sandboxes ?? [])]
}

export function workspaceHref(directory: string) {
  return `/${base64Encode(directory)}/session`
}

/**
 * Decide where opening a home project should land.
 * Prefer an existing root session; otherwise the project workspace route.
 */
export function resolveHomeProjectOpenTarget(input: {
  server: ServerConnection.Key
  directory: string
  sessionId?: string
}) {
  if (input.sessionId) return sessionHref(input.server, input.sessionId)
  return workspaceHref(input.directory)
}

/**
 * Open a home project and enter its workspace.
 * Reuses an existing root session when available; otherwise opens the project workspace.
 */
export async function openHomeProjectWorkspace(input: {
  layout: ReturnType<typeof useLayout>
  global: ReturnType<typeof useGlobal>
  conn: ServerConn.Any
  tabs: ReturnType<typeof useTabs>
  directory: string
  activeServerKey?: ServerConnection.Key
  setActiveServer?: (key: ServerConnection.Key) => void
  navigate?: (href: string) => void
}) {
  const key = ServerConnection.key(input.conn)
  if (input.setActiveServer && input.activeServerKey !== key) {
    input.setActiveServer(key)
  }

  const ctx = input.global.ensureServerCtx(input.conn)
  const directory = input.directory

  // Keep the user-selected path — do not collapse subdirectories to a git root.
  input.layout.home.markExactProject(directory)
  input.layout.projects.open(directory, { exact: true })
  ctx.projects.open(directory)
  ctx.projects.touch(directory)
  // Do NOT set selection.directory while still on the home route. HomeRouteContent
  // watches that field and will create/switch a project draft, stealing navigation
  // away from the workspace (especially visible after a server switch when sessions
  // load quickly with an empty list).
  input.layout.home.setSelection({ server: key })

  const directories = projectDirectories(ctx, directory)
  for (const dir of directories) {
    ctx.sync.child(dir, { bootstrap: true })
  }
  await Promise.all(directories.map((dir) => ctx.sync.project.loadSessions(dir).catch(() => undefined)))

  const latest = latestRootSession(
    directories.map((dir) => ctx.sync.child(dir, { bootstrap: false })[0]),
    Date.now(),
  )
  if (latest) {
    const tab = input.tabs.addSessionTab({ server: key, sessionId: latest.id })
    // Navigate immediately — startTransition can lose to the home draft redirect.
    input.tabs.select(tab)
    return
  }

  const href = resolveHomeProjectOpenTarget({ server: key, directory })
  if (input.navigate) {
    input.navigate(href)
    return
  }

  input.tabs.newDraft({ server: key, directory })
}
