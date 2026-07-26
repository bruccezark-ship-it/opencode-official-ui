import type { FileNode } from "@opencode-ai/sdk/v2"

type WatcherEvent = {
  type: string
  properties?: unknown
  data?: unknown
}

type WatcherOps = {
  normalize: (input: string) => string
  hasFile: (path: string) => boolean
  isOpen?: (path: string) => boolean
  loadFile: (path: string) => void
  node: (path: string) => FileNode | undefined
  isDirLoaded: (path: string) => boolean
  refreshDir: (path: string) => void
  /** Refresh every loaded directory (same as the manual refresh button). */
  refreshAll?: () => void
  /** Drop a deleted path from the tree immediately (before async refresh). */
  removePath?: (path: string) => void
}

function parentDir(path: string) {
  const normalized = path.replace(/\\/g, "/")
  if (!normalized.includes("/")) return ""
  return normalized.split("/").slice(0, -1).join("/")
}

/** Support both legacy `properties` and current `data` event payloads. */
function eventFields(event: WatcherEvent): Record<string, unknown> | undefined {
  if (typeof event.data === "object" && event.data) return event.data as Record<string, unknown>
  if (typeof event.properties === "object" && event.properties) {
    return event.properties as Record<string, unknown>
  }
  return undefined
}

export function invalidateFromWatcher(event: WatcherEvent, ops: WatcherOps) {
  if (event.type === "file.edited") {
    const fields = eventFields(event)
    const rawPath = typeof fields?.file === "string" ? fields.file : undefined
    if (!rawPath) return
    const path = ops.normalize(rawPath).replace(/\\/g, "/")
    if (!path) return
    if (path.startsWith(".git/")) return
    // file.edited does not say add vs delete — reload the whole loaded tree.
    if (ops.refreshAll) ops.refreshAll()
    else {
      const parent = parentDir(path)
      if (ops.isDirLoaded(parent) || parent === "") ops.refreshDir(parent)
    }
    return
  }

  if (event.type !== "file.watcher.updated") return
  const fields = eventFields(event)
  const rawPath = typeof fields?.file === "string" ? fields.file : undefined
  const kind = typeof fields?.event === "string" ? fields.event : undefined
  if (!rawPath) return
  if (!kind) return

  const path = ops.normalize(rawPath).replace(/\\/g, "/")
  if (!path) return
  if (path.startsWith(".git/")) return

  if (kind === "unlink") {
    ops.removePath?.(path)
    // Prefer full refresh — matches the manual refresh button and avoids
    // missing nested parents when only the root was marked loaded.
    if (ops.refreshAll) {
      ops.refreshAll()
      return
    }
    const parent = parentDir(path)
    if (ops.isDirLoaded(parent) || parent === "") ops.refreshDir(parent)
    return
  }

  if (ops.hasFile(path) || ops.isOpen?.(path)) {
    ops.loadFile(path)
  }

  if (kind === "change") {
    const node = ops.node(path)
    if (path === "" || node?.type === "directory") {
      if (!ops.isDirLoaded(path)) return
      ops.refreshDir(path)
      return
    }
    // File content change or unknown path: refresh parent so the tree stays current
    // (covers creates reported as "change" and keeps listings in sync after edits).
    const parent = parentDir(path)
    if (!ops.isDirLoaded(parent)) return
    ops.refreshDir(parent)
    return
  }
  if (kind !== "add") return

  const parent = parentDir(path)
  if (!ops.isDirLoaded(parent)) return

  ops.refreshDir(parent)
}
