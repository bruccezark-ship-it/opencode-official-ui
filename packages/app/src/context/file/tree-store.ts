import { createStore, produce, reconcile } from "solid-js/store"
import type { FileNode } from "@opencode-ai/sdk/v2"

type DirectoryState = {
  expanded: boolean
  loaded?: boolean
  loading?: boolean
  error?: string
  children?: string[]
}

type TreeStoreOptions = {
  scope: () => string
  normalizeDir: (input: string) => string
  list: (input: string) => Promise<FileNode[]>
  onError: (message: string) => void
}

export function createFileTreeStore(options: TreeStoreOptions) {
  const [tree, setTree] = createStore<{
    node: Record<string, FileNode>
    dir: Record<string, DirectoryState>
  }>({
    node: {},
    dir: { "": { expanded: true } },
  })

  const inflight = new Map<string, Promise<void>>()

  const reset = () => {
    inflight.clear()
    setTree("node", reconcile({}))
    setTree("dir", reconcile({}))
    setTree("dir", "", { expanded: true })
  }

  const ensureDir = (path: string) => {
    if (tree.dir[path]) return
    setTree("dir", path, { expanded: false })
  }

  const listDir = (input: string, opts?: { force?: boolean }) => {
    const dir = options.normalizeDir(input)
    ensureDir(dir)

    const current = tree.dir[dir]
    const pending = inflight.get(dir)

    if (opts?.force) {
      // Don't reuse an in-flight listing — it may have started before the
      // filesystem change (e.g. delete) and would leave stale children.
      if (pending) {
        return pending.then(() => listDir(dir, { force: true }))
      }
    } else {
      if (current?.loaded) return Promise.resolve()
      if (pending) return pending
    }

    setTree(
      "dir",
      dir,
      produce((draft) => {
        draft.loading = true
        draft.error = undefined
      }),
    )

    const directory = options.scope()

    const promise = options
      .list(dir)
      .then((nodes) => {
        if (options.scope() !== directory) return
        const prevChildren = tree.dir[dir]?.children ?? []
        const nextChildren = nodes.map((node) => node.path)
        const nextSet = new Set(nextChildren)

        setTree(
          "node",
          produce((draft) => {
            const removedDirs: string[] = []

            for (const child of prevChildren) {
              if (nextSet.has(child)) continue
              const existing = draft[child]
              if (existing?.type === "directory") removedDirs.push(child)
              delete draft[child]
            }

            if (removedDirs.length > 0) {
              const keys = Object.keys(draft)
              for (const key of keys) {
                for (const removed of removedDirs) {
                  if (!key.startsWith(removed + "/")) continue
                  delete draft[key]
                  break
                }
              }
            }

            for (const node of nodes) {
              draft[node.path] = node
            }
          }),
        )

        setTree(
          "dir",
          dir,
          produce((draft) => {
            draft.loaded = true
            draft.loading = false
            draft.children = nextChildren
          }),
        )
      })
      .catch((e) => {
        if (options.scope() !== directory) return
        setTree(
          "dir",
          dir,
          produce((draft) => {
            draft.loading = false
            draft.error = e.message
          }),
        )
        options.onError(e.message)
      })
      .finally(() => {
        inflight.delete(dir)
      })

    inflight.set(dir, promise)
    return promise
  }

  /** Optimistically drop a path from the tree (used on unlink before refresh). */
  const removePath = (input: string) => {
    const target = options.normalizeDir(input).replace(/\\/g, "/").replace(/\/+$/, "")
    if (!target) return

    const parent = target.includes("/") ? target.split("/").slice(0, -1).join("/") : ""
    const existing = tree.node[target]

    setTree(
      "node",
      produce((draft) => {
        delete draft[target]
        if (existing?.type === "directory") {
          const prefix = target + "/"
          for (const key of Object.keys(draft)) {
            if (key.startsWith(prefix)) delete draft[key]
          }
        }
      }),
    )

    if (tree.dir[parent]?.children) {
      setTree(
        "dir",
        parent,
        produce((draft) => {
          draft.children = (draft.children ?? []).filter((child) => child !== target)
        }),
      )
    }

    if (existing?.type === "directory" || tree.dir[target]) {
      setTree(
        "dir",
        produce((draft) => {
          delete draft[target]
          const prefix = target + "/"
          for (const key of Object.keys(draft)) {
            if (key.startsWith(prefix)) delete draft[key]
          }
        }),
      )
    }
  }

  // `list: false` marks a directory expanded without fetching its children, for
  // trees whose nodes are synthesized from a filter; listing directories that
  // only exist on a diff's base branch fails and surfaces error toasts.
  const expandDir = (input: string, behavior?: { list?: boolean }) => {
    const dir = options.normalizeDir(input)
    ensureDir(dir)
    setTree("dir", dir, "expanded", true)
    if (behavior?.list === false) return
    void listDir(dir)
  }

  const collapseDir = (input: string) => {
    const dir = options.normalizeDir(input)
    ensureDir(dir)
    setTree("dir", dir, "expanded", false)
  }

  const dirState = (input: string) => {
    const dir = options.normalizeDir(input)
    return tree.dir[dir]
  }

  const children = (input: string) => {
    const dir = options.normalizeDir(input)
    const ids = tree.dir[dir]?.children
    if (!ids) return []
    const out: FileNode[] = []
    for (const id of ids) {
      const node = tree.node[id]
      if (node) out.push(node)
    }
    return out
  }

  const refreshAll = () => {
    const dirs = Object.keys(tree.dir).filter((path) => path === "" || tree.dir[path]?.loaded)
    return Promise.all(dirs.map((dir) => listDir(dir, { force: true })))
  }

  return {
    listDir,
    expandDir,
    collapseDir,
    dirState,
    children,
    node: (path: string) => tree.node[path],
    isLoaded: (path: string) => Boolean(tree.dir[path]?.loaded),
    removePath,
    refreshAll,
    reset,
  }
}
