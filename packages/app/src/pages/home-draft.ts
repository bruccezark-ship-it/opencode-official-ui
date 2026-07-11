import type { DraftTab, Tab } from "@/context/tabs"
import type { useGlobal } from "@/context/global"
import type { useLayout } from "@/context/layout"
import { ServerConnection, type ServerConnection as ServerConn } from "@/context/server"

export const homeDraftHref = (draftID: string) => `/?draftId=${encodeURIComponent(draftID)}`

export function findHomeDraft(tabs: Tab[], draftID?: string) {
  if (!draftID) return
  return tabs.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === draftID)
}

export function findMatchingHomeDraft(tabs: Tab[], server: ServerConnection.Key, directory: string) {
  return tabs.find(
    (tab): tab is DraftTab => tab.type === "draft" && tab.server === server && tab.directory === directory,
  )
}

export function resolveHomeDraftDirectory(
  conn: ServerConn.Any,
  layout: ReturnType<typeof useLayout>,
  global: ReturnType<typeof useGlobal>,
  homedir?: string,
) {
  const key = ServerConnection.key(conn)
  const selection = layout.home.selection()
  if (selection.server === key && selection.directory) return selection.directory

  const ctx = global.ensureServerCtx(conn)
  const last = ctx.projects.last()
  if (last) return last

  const first = ctx.projects.list()[0]
  if (first) return first.worktree

  return homedir ?? layout.projects.list()[0]?.worktree ?? ""
}

export function registerHomeWorkspace(
  layout: ReturnType<typeof useLayout>,
  global: ReturnType<typeof useGlobal>,
  conn: ServerConn.Any,
  directory: string,
) {
  if (!directory) return
  const key = ServerConnection.key(conn)
  const ctx = global.ensureServerCtx(conn)
  ctx.projects.open(directory)
  ctx.projects.touch(directory)
  layout.home.setSelection({ server: key, directory })
  layout.projects.open(directory)
}
