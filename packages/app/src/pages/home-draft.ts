import { base64Encode } from "@opencode-ai/core/util/encode"
import { Binary } from "@opencode-ai/core/util/binary"
import type { Session } from "@opencode-ai/sdk/v2/client"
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

type PendingHomeWorkspace = {
  layout: ReturnType<typeof useLayout>
  global: ReturnType<typeof useGlobal>
  conn: ServerConn.Any
  directory: string
}

/** Projects created from the home composer — catalogue/list load waits until home remounts. */
const pendingHomeWorkspaces: PendingHomeWorkspace[] = []

function pendingHomeWorkspaceKey(conn: ServerConn.Any, directory: string) {
  return `${ServerConnection.key(conn)}\0${pathKey(directory)}`
}

/** Register a newly created home project without stealing home-route navigation. */
export function registerHomeWorkspace(
  layout: ReturnType<typeof useLayout>,
  global: ReturnType<typeof useGlobal>,
  conn: ServerConn.Any,
  directory: string,
) {
  if (!directory) return
  const key = ServerConnection.key(conn)
  const ctx = global.ensureServerCtx(conn)
  // Keep the user-selected path — do not collapse subdirectories to a git root.
  layout.home.markExactProject(directory)
  layout.projects.open(directory, { exact: true })
  ctx.projects.open(directory)
  ctx.projects.touch(directory)
  // Do NOT set selection.directory while still on the home route. HomeRouteContent
  // watches that field and will create/switch a project draft, stealing navigation
  // away from the workspace/session after submit.
  layout.home.setSelection({ server: key })
}

/**
 * Defer catalogue registration until the home page mounts again.
 * Homepage submit must enter the workspace first and must not wait on project-list load.
 */
export function scheduleHomeWorkspaceRegistration(
  layout: ReturnType<typeof useLayout>,
  global: ReturnType<typeof useGlobal>,
  conn: ServerConn.Any,
  directory: string,
) {
  if (!directory) return
  const key = pendingHomeWorkspaceKey(conn, directory)
  if (pendingHomeWorkspaces.some((item) => pendingHomeWorkspaceKey(item.conn, item.directory) === key)) {
    return
  }
  pendingHomeWorkspaces.push({ layout, global, conn, directory })
}

/** Flush deferred homepage projects into the opened list (call when home mounts). */
export function flushHomeWorkspaceRegistrations() {
  const pending = pendingHomeWorkspaces.splice(0)
  for (const item of pending) {
    registerHomeWorkspace(item.layout, item.global, item.conn, item.directory)
  }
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
 * Prefer an existing root session; otherwise a session href once created.
 */
export function resolveHomeProjectOpenTarget(input: {
  server: ServerConnection.Key
  directory: string
  sessionId?: string
}) {
  if (input.sessionId) return sessionHref(input.server, input.sessionId)
  return workspaceHref(input.directory)
}

function seedSession(
  ctx: ReturnType<ReturnType<typeof useGlobal>["ensureServerCtx"]>,
  directory: string,
  info: Session,
) {
  ctx.sync.session.remember(info)
  const [, setStore] = ctx.sync.child(directory)
  setStore("session", (list: Session[]) => {
    const result = Binary.search(list, info.id, (item) => item.id)
    const next = [...list]
    if (result.found) {
      next[result.index] = info
      return next
    }
    next.splice(result.index, 0, info)
    return next
  })
}

async function createSessionWithRetry(
  ctx: ReturnType<ReturnType<typeof useGlobal>["ensureServerCtx"]>,
  directory: string,
  attempts = 5,
) {
  let lastError: unknown
  for (let i = 0; i < attempts; i++) {
    const created = await ctx.sdk
      .ensureDirSdkContext(directory)
      .client.session.create()
      .then((result) => result.data ?? undefined)
      .catch((error) => {
        lastError = error
        return undefined
      })
    if (created) return created
    await new Promise((resolve) => setTimeout(resolve, 400 * (i + 1)))
  }
  throw lastError instanceof Error ? lastError : new Error("Failed to create session")
}

function enterSessionTab(input: {
  layout: ReturnType<typeof useLayout>
  tabs: ReturnType<typeof useTabs>
  server: ServerConnection.Key
  directory: string
  sessionId: string
  navigate?: (href: string) => void
}) {
  input.layout.handoff.setTabs(base64Encode(input.directory), input.sessionId)
  const tab = input.tabs.addSessionTab({ server: input.server, sessionId: input.sessionId })
  // Navigate exactly once. Calling both navigate() and tabs.select() remounts the
  // session route mid-transition and flashes a blank workspace.
  if (input.navigate) {
    input.tabs.remember(tab)
    input.navigate(sessionHref(input.server, input.sessionId))
    return
  }
  input.tabs.select(tab)
}

function registerOpenedProject(
  layout: ReturnType<typeof useLayout>,
  global: ReturnType<typeof useGlobal>,
  conn: ServerConn.Any,
  directory: string,
) {
  const key = ServerConnection.key(conn)
  const ctx = global.ensureServerCtx(conn)
  layout.home.markExactProject(directory)
  layout.projects.open(directory, { exact: true })
  ctx.projects.open(directory)
  ctx.projects.touch(directory)
  // Clear directory selection so a return to home does not steal into a project draft.
  layout.home.setSelection({ server: key })
}

/**
 * Create a session in `directory` (if needed) and open it in the session workspace.
 * Always lands on `/server/.../session/...` — never the removed `/new-session` page.
 */
export async function createAndOpenProjectSession(input: {
  layout: ReturnType<typeof useLayout>
  global: ReturnType<typeof useGlobal>
  conn: ServerConn.Any
  tabs: ReturnType<typeof useTabs>
  directory: string
  activeServerKey?: ServerConnection.Key
  setActiveServer?: (key: ServerConnection.Key) => void
  navigate?: (href: string) => void
}): Promise<string | undefined> {
  const key = ServerConnection.key(input.conn)
  if (input.setActiveServer && input.activeServerKey !== key) {
    input.setActiveServer(key)
  }

  const ctx = input.global.ensureServerCtx(input.conn)
  const directory = input.directory

  // Bootstrap/create and warm caches before navigate; catalogue registration is deferred.
  await waitForProjectBootstrap(ctx, directory, 10_000).catch(() => false)
  await ctx.sync.project.loadSessions(directory).catch(() => undefined)

  const existing = latestRootSession([ctx.sync.child(directory, { bootstrap: false })[0]], Date.now())
  const session = existing ?? (await createSessionWithRetry(ctx, directory))
  // Always seed under the server-reported directory so the first session mount
  // key matches lineage (clone path can differ after normalization).
  const sessionDirectory = session.directory || directory
  seedSession(ctx, sessionDirectory, session)
  await ctx.sync.session.sync(session.id).catch(() => undefined)

  enterSessionTab({
    layout: input.layout,
    tabs: input.tabs,
    server: key,
    directory: sessionDirectory,
    sessionId: session.id,
    navigate: input.navigate,
  })
  // Defer catalogue updates until after the router transition commits. Doing
  // this synchronously reshuffles the still-visible home UI mid-transition.
  queueMicrotask(() => {
    registerOpenedProject(input.layout, input.global, input.conn, sessionDirectory)
  })
  return session.id
}

/**
 * Open a home project and enter its workspace.
 * Reuses an existing root session when available; otherwise creates one and opens it.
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
  await createAndOpenProjectSession(input)
}
