import { For, Match, Show, Switch, createEffect, createMemo, createSignal } from "solid-js"
import { Icon } from "@opencode-ai/ui/icon"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { TextField } from "@opencode-ai/ui/text-field"
import { Tooltip } from "@opencode-ai/ui/tooltip"
import { ResizeHandle } from "@opencode-ai/ui/resize-handle"
import { createMediaQuery } from "@solid-primitives/media"
import FileTree from "@/components/file-tree"
import { FileTreeRefreshButton } from "@/components/file-tree-refresh-button"
import { FileTreeUploadButton } from "@/components/file-tree-upload-button"
import { useFile } from "@/context/file"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { createSizing } from "@/pages/session/helpers"
import type { FileNode } from "@opencode-ai/sdk/v2"

/**
 * Bolt-style code-window file tree: compact icon header + file list / search.
 */
export function WorkspacePreviewFileTree(props: {
  onFileClick?: (node: FileNode) => void
  activePath?: () => string | undefined
  /** When true, tree is always expanded (Code window). */
  forceOpen?: boolean
}) {
  const layout = useLayout()
  const file = useFile()
  const language = useLanguage()
  const isDesktop = createMediaQuery("(min-width: 768px)")
  const size = createSizing()

  const [treeTab, setTreeTab] = createSignal<"files" | "search">("files")
  const [query, setQuery] = createSignal("")
  const [results, setResults] = createSignal<string[]>([])
  const [searching, setSearching] = createSignal(false)

  const fileOpen = createMemo(() => isDesktop() && (props.forceOpen || layout.fileTree.opened()))
  const treeWidth = createMemo(() => (fileOpen() ? `${layout.fileTree.width()}px` : "0px"))

  const nofiles = createMemo(() => {
    const state = file.tree.state("")
    if (!state?.loaded) return false
    return file.tree.children("").length === 0
  })

  createEffect(() => {
    if (!fileOpen()) return
    const state = file.tree.state("")
    if (state?.loaded || state?.loading) return
    void file.tree.list("")
  })

  createEffect(() => {
    const q = query().trim()
    if (treeTab() !== "search") return
    if (!q) {
      setResults([])
      setSearching(false)
      return
    }
    setSearching(true)
    let cancelled = false
    const handle = window.setTimeout(() => {
      void file
        .searchFiles(q)
        .then((hits) => {
          if (cancelled) return
          setResults(hits)
        })
        .catch(() => {
          if (cancelled) return
          setResults([])
        })
        .finally(() => {
          if (!cancelled) setSearching(false)
        })
    }, 150)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  })

  const empty = (msg: string) => (
    <div class="h-full flex flex-col">
      <div class="flex-1 pb-64 flex items-center justify-center text-center px-3">
        <div class="text-12-regular text-text-weak">{msg}</div>
      </div>
    </div>
  )

  const openPath = (path: string) => {
    const name = path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path
    props.onFileClick?.({
      name,
      path,
      absolute: path,
      type: "file",
      ignored: false,
    })
  }

  const headerBtn = (active: boolean) => ({
    "!size-6 !rounded-md": true,
    "bg-surface-raised-base-hover text-text-strong": active,
    "text-text-weak": !active,
  })

  return (
    <div
      id="file-tree-panel"
      aria-hidden={!fileOpen()}
      inert={!fileOpen()}
      class="relative min-w-0 h-full shrink-0 overflow-hidden"
      classList={{
        "pointer-events-none": !fileOpen(),
        "transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width] motion-reduce:transition-none":
          !size.active(),
      }}
      style={{ width: treeWidth() }}
    >
      <div class="h-full flex flex-col overflow-hidden group/filetree bg-background-stronger border-r border-border-weak-base">
        <div class="shrink-0 flex items-center gap-0.5 px-1.5 h-9 border-b border-border-weaker-base">
          <Tooltip value={language.t("session.files.tab")} placement="bottom" gutter={6}>
            <IconButton
              icon="file-tree"
              variant="ghost"
              size="small"
              classList={headerBtn(treeTab() === "files")}
              aria-label={language.t("session.files.tab")}
              aria-pressed={treeTab() === "files"}
              onClick={() => setTreeTab("files")}
            />
          </Tooltip>
          <Tooltip value={language.t("session.files.search")} placement="bottom" gutter={6}>
            <IconButton
              icon="magnifying-glass"
              variant="ghost"
              size="small"
              classList={headerBtn(treeTab() === "search")}
              aria-label={language.t("session.files.search")}
              aria-pressed={treeTab() === "search"}
              onClick={() => setTreeTab("search")}
            />
          </Tooltip>
          <FileTreeUploadButton />
          <FileTreeRefreshButton />
        </div>

        <Show when={treeTab() === "files"}>
          <div class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2 pb-3">
            <Switch>
              <Match when={nofiles()}>{empty(language.t("session.files.empty"))}</Match>
              <Match when={true}>
                <FileTree
                  path=""
                  class="pt-2"
                  active={props.activePath?.()}
                  onFileClick={(node) => props.onFileClick?.(node)}
                />
              </Match>
            </Switch>
          </div>
        </Show>

        <Show when={treeTab() === "search"}>
          <div class="flex flex-col flex-1 min-h-0">
            <div class="shrink-0 px-2 pt-2 pb-1">
              <TextField
                value={query()}
                onChange={setQuery}
                label={language.t("session.files.search.placeholder")}
                hideLabel
                placeholder={language.t("session.files.search.placeholder")}
              />
            </div>
            <div class="flex-1 min-h-0 overflow-y-auto px-1 pb-3">
              <Show when={query().trim()} fallback={empty(language.t("session.files.search.hint"))}>
                <Show
                  when={searching()}
                  fallback={
                    <Show
                      when={results().length > 0}
                      fallback={empty(language.t("session.files.search.empty"))}
                    >
                      <ul class="flex flex-col gap-0.5 py-1">
                        <For each={results()}>
                          {(path) => (
                            <li>
                              <button
                                type="button"
                                class="w-full text-left rounded-md px-2 py-1.5 text-12-regular text-text-base hover:bg-surface-raised-base-hover truncate"
                                classList={{
                                  "bg-surface-raised-base-hover": props.activePath?.() === path,
                                }}
                                onClick={() => openPath(path)}
                              >
                                {path}
                              </button>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  }
                >
                  {empty(language.t("session.files.search.loading"))}
                </Show>
              </Show>
            </div>
          </div>
        </Show>
      </div>

      <Show when={fileOpen()}>
        <div onPointerDown={() => size.start()}>
          <ResizeHandle
            direction="horizontal"
            edge="end"
            size={layout.fileTree.width()}
            min={180}
            max={420}
            onResize={(width) => {
              size.touch()
              layout.fileTree.resize(width)
            }}
          />
        </div>
      </Show>
    </div>
  )
}
