import { createSimpleContext } from "@opencode-ai/ui/context"
import { createEffect, createMemo, createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { createServerProjects, RECENTLY_CLOSED_DISPLAY_LIMIT, ServerConnection, useServer } from "./server"
import { pathKey, isFilesystemRootWorktree } from "@/utils/path-key"
import { useServerHealth } from "@/utils/server-health"
import { createServerSdkContext } from "./server-sdk"
import { createServerSyncContext } from "./server-sync"
import { getOwner } from "solid-js/web"
import { QueryClient, useQueryClient } from "@tanstack/solid-query"
import type { ServerScope } from "@/utils/server-scope"

export const { use: useGlobal, provider: GlobalProvider } = createSimpleContext({
  name: "Global",
  init: () => {
    const server = useServer()
    const queryClient = useQueryClient()
    // Always probe health like shangwang_ui — do not gate on ServerAuth, or providers
    // stay empty until a manual connect even when serve is already healthy.
    const serverHealth = useServerHealth(
      () => server.list,
      () => true,
    )
    const [store, setStore] = createStore({
      settings: {
        serverKey: undefined as ServerConnection.Key | undefined,
      },
    })

    const settingsServer = createMemo(() => {
      const list = server.list
      return list.find((conn) => ServerConnection.key(conn) === store.settings.serverKey) ?? list[0]
    })

    createEffect(() => {
      const conn = settingsServer()
      const key = conn ? ServerConnection.key(conn) : undefined
      if (store.settings.serverKey !== key) setStore("settings", "serverKey", key)
    })

    const serverCtxs = new Map<
      ServerConnection.Key,
      { dispose: () => void; fingerprint: string; serverCtx: ReturnType<typeof createServerCtx> }
    >()

    const owner = getOwner()

    const disposeServerCtx = (key: ServerConnection.Key) => {
      const existing = serverCtxs.get(key)
      if (!existing) return
      existing.dispose()
      serverCtxs.delete(key)
      const scope = server.scope(key)
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] === scope,
      })
    }

    const ensureServerCtx = (conn: ServerConnection.Any) => {
      const key = ServerConnection.key(conn)
      const fingerprint = ServerConnection.fingerprint(conn)
      const existing = serverCtxs.get(key)
      if (existing) {
        if (existing.fingerprint === fingerprint) return existing.serverCtx
        disposeServerCtx(key)
      }
      const root = createRoot((dispose) => {
        const serverCtx = createServerCtx(conn, server.scope(key), server.projects.forServer(key))
        return { dispose, fingerprint, serverCtx }
      }, owner as any)
      serverCtxs.set(key, root)
      return root.serverCtx
    }

    // Eagerly warm SDK/sync for every known server so /provider is fetched before
    // the home model dialog / settings providers tab open (same as shangwang_ui).
    createMemo(() => {
      for (const conn of server.list) {
        ensureServerCtx(conn)
      }
    })

    createEffect(() => {
      for (const [key] of serverCtxs) {
        if (!server.list.find((conn) => ServerConnection.key(conn) === key)) {
          disposeServerCtx(key)
        }
      }
    })

    return {
      servers: {
        list: () => server.list,
        health: serverHealth,
      },
      settings: {
        server: {
          get key() {
            return store.settings.serverKey
          },
          selected: settingsServer,
          set(key: ServerConnection.Key) {
            if (store.settings.serverKey !== key) setStore("settings", "serverKey", key)
          },
        },
      },
      ensureServerCtx(conn: ServerConnection.Any) {
        return ensureServerCtx(conn)
      },
      /** Drop cached SDK/sync roots so the next ensure picks up fresh credentials. */
      invalidateServerContexts() {
        for (const key of [...serverCtxs.keys()]) {
          disposeServerCtx(key)
        }
      },
    }
  },
})

function createServerCtx(
  conn: ServerConnection.Any,
  scope: ServerScope,
  projects: ReturnType<typeof createServerProjects>,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnReconnect: false,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
      },
    },
  })
  const sdk = createServerSdkContext(conn, scope)
  const sync = createServerSyncContext(sdk)

  function enrich(project: { worktree: string; expanded: boolean }) {
    const [childStore] = sync.child(project.worktree, { bootstrap: false })
    const projectID = childStore.project
    const metadata = projectID
      ? sync.data.project.find((x) => x.id === projectID)
      : sync.data.project.find(
          (x) =>
            pathKey(x.worktree) === pathKey(project.worktree) ||
            x.sandboxes?.some((sandbox) => pathKey(sandbox) === pathKey(project.worktree)),
        )

    // Preserve local icon override from per-workspace localStorage cache (childStore.icon).
    // Without this, different subdirectories of the same git repo would share the same
    // icon from the database instead of using their individual overrides.
    const base = { ...metadata, ...project }
    if (childStore.icon) {
      return { ...base, icon: { ...base.icon, override: childStore.icon } }
    }
    return base
  }

  /**
   * Home / sidebar list = server project.list() minus records the user deleted
   * from the catalogue (forget), plus any locally opened paths not yet in that list.
   * Closing a project only affects "recently closed"; it does not hide catalogue rows.
   * Filesystem roots (`/`, `C:\`, …) and the server "global" project are never shown.
   */
  const projectsList = createMemo(() => {
    const opened = projects.list()
    const deleted = new Set(projects.deleted().map((worktree) => pathKey(worktree)))
    const seen = new Set<string>()
    const entries: { worktree: string; expanded: boolean }[] = []

    for (const project of sync.data.project) {
      if (!project?.worktree) continue
      if (project.id === "global" || isFilesystemRootWorktree(project.worktree)) continue
      const key = pathKey(project.worktree)
      if (seen.has(key) || deleted.has(key)) continue
      seen.add(key)
      const local = opened.find((item) => pathKey(item.worktree) === key)
      entries.push(local ?? { worktree: project.worktree, expanded: true })
    }

    for (const item of opened) {
      const key = pathKey(item.worktree)
      if (seen.has(key) || deleted.has(key) || isFilesystemRootWorktree(item.worktree)) continue
      seen.add(key)
      entries.push(item)
    }

    return entries.map(enrich)
  })
  const recentlyClosedList = createMemo(() => {
    const known = new Set(sync.data.project.map((project) => pathKey(project.worktree)))
    const deleted = new Set(projects.deleted().map((worktree) => pathKey(worktree)))
    return projects
      .recentlyClosed()
      .filter((worktree) => known.has(pathKey(worktree)) && !deleted.has(pathKey(worktree)))
      .slice(0, RECENTLY_CLOSED_DISPLAY_LIMIT)
      .map((worktree) => enrich({ worktree, expanded: false }))
  })

  const isLocal =
    (conn?.type === "sidecar" && conn.variant === "base") || (conn?.type === "http" && isLocalHost(conn.http.url))

  return {
    queryClient,
    sdk,
    sync,
    isLocal,
    projects: {
      ...projects,
      opened: projects.list,
      list: projectsList,
      recentlyClosed: recentlyClosedList,
    },
  }
}

export type ServerCtx = ReturnType<typeof createServerCtx>

function isLocalHost(url: string) {
  const host = url.replace(/^https?:\/\//, "").split(":")[0]
  if (host === "localhost" || host === "127.0.0.1") return "local"
}
