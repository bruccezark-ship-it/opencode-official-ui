import { For, Show, createEffect, createMemo } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { FileIcon } from "@opencode-ai/ui/file-icon"
import { Icon } from "@opencode-ai/ui/icon"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { useFile } from "@/context/file"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useWorkspacePreviewUrl } from "@/pages/session/use-workspace-preview-url"
import { WorkspacePreviewContent } from "@/pages/session/workspace-preview-content"
import { WorkspacePreviewFileTree } from "@/pages/session/workspace-preview-file-tree"
import { FileTabContent } from "@/pages/session/file-tabs"
import { createSessionTabs } from "@/pages/session/helpers"
import type { FileNode } from "@opencode-ai/sdk/v2"

export const PREVIEW_WIDTH_MIN = 320
export const SESSION_PANEL_MIN = 360
export const SESSION_PANEL_MAX = 560

/** Bolt-style editor header: path breadcrumbs + filename, no divider. */
function WorkspaceCodeFileHeader(props: { path: string }) {
  const segments = createMemo(() => props.path.replace(/\\/g, "/").split("/").filter(Boolean))
  const dirs = createMemo(() => segments().slice(0, -1))
  const filename = createMemo(() => segments().at(-1) ?? props.path)

  return (
    <div class="shrink-0 flex items-center gap-1.5 px-3 h-9 min-w-0 overflow-x-auto">
      <nav
        class="flex items-center gap-1 min-w-0 text-12-regular"
        aria-label={props.path}
        title={props.path}
      >
        <For each={dirs()}>
          {(segment) => (
            <span class="inline-flex items-center gap-1 shrink-0">
              <span class="text-text-weak">{segment}</span>
              <Icon name="chevron-right" size="small" class="size-3 text-text-weak opacity-50" />
            </span>
          )}
        </For>
        <span class="flex items-center gap-1.5 min-w-0">
          <FileIcon node={{ path: props.path, type: "file" }} class="size-4 shrink-0" />
          <span class="text-text-strong text-12-medium truncate">{filename()}</span>
        </span>
      </nav>
    </div>
  )
}

/**
 * Bolt-style workspace: Preview window and Code window are mutually exclusive independent views.
 * - Preview: full preview pane
 * - Code: file tree + single-file editor side by side
 */
export function WorkspacePreviewPanel() {
  const language = useLanguage()
  const settings = useSettings()
  const file = useFile()
  const { workspaceKey, params, tabs } = useSessionLayout()
  const isDesktop = createMediaQuery("(min-width: 768px)")

  const preview = useWorkspacePreviewUrl({
    workspaceKey,
    sessionID: () => params.id,
  })

  const newLayout = createMemo(() => settings.general.newLayoutDesigns())

  const normalizeTab = (tab: string) => {
    if (!tab.startsWith("file://")) return tab
    return file.tab(tab)
  }

  const tabState = createSessionTabs({
    tabs,
    pathFromTab: file.pathFromTab,
    normalizeTab,
    review: () => true,
    hasReview: () => false,
  })

  const activeTab = createMemo(() => {
    const tab = tabState.activeTab()
    return tab === "empty" ? "preview" : tab
  })

  const viewMode = createMemo(() => (activeTab() === "preview" ? "preview" : "code"))
  const activeFileTab = tabState.activeFileTab

  // Keep preview mounted so URL detect / auto-start keep running in Code mode.
  const previewContentRendered = createMemo<boolean>(
    (previous) => previous || viewMode() === "preview",
    true,
  )

  createEffect(() => {
    const active = tabs().active()
    if (active) return
    void tabs().open("preview")
  })

  createEffect(() => {
    const active = tabs().active()
    if (active !== "review") return
    void tabs().open("preview")
  })

  // Code view keeps at most one open file.
  createEffect(() => {
    if (viewMode() !== "code") return
    const active = activeFileTab()
    const opened = tabState.openedTabs()
    if (!active || opened.length <= 1) return
    tabs().setAll([active])
  })

  const activePath = createMemo(() => {
    const tab = activeFileTab()
    if (!tab) return undefined
    return file.pathFromTab(tab)
  })

  const openSingleFile = (value: string) => {
    const next = normalizeTab(value)
    const path = file.pathFromTab(next)
    if (!path) {
      void tabs().open("code")
      return
    }
    tabs().setAll([next])
    tabs().setActive(next)
    void file.load(path)
  }

  const openTreeFile = (node: FileNode) => {
    if (node.type !== "file") return
    openSingleFile(file.tab(node.path))
  }

  return (
    <Show when={isDesktop()}>
      <div class="relative flex min-h-0 h-full min-w-0 flex-1 basis-[320px]">
        <aside
          aria-label={language.t("session.workspace.viewMode")}
          class="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden"
          classList={{
            "bg-v2-background-bg-base rounded-[10px] shadow-[var(--v2-elevation-raised)]": newLayout(),
            "bg-background-base border-l border-border-weaker-base": !newLayout(),
          }}
        >
          {/* Independent Preview window */}
          <Show when={previewContentRendered()}>
            <div
              role="region"
              aria-label={language.t("session.tab.preview")}
              aria-hidden={viewMode() !== "preview"}
              inert={viewMode() !== "preview"}
              class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              classList={{ hidden: viewMode() !== "preview" }}
            >
              <WorkspacePreviewContent
                detectedUrl={preview.url}
                detectedManual={preview.manual}
                onUrlCommit={(url, manual) => preview.setUrl(url, manual)}
              />
            </div>
          </Show>

          {/* Independent Code window: file tree + single-file editor */}
          <div
            role="region"
            aria-label={language.t("session.tab.files")}
            aria-hidden={viewMode() !== "code"}
            inert={viewMode() !== "code"}
            class="flex min-h-0 min-w-0 flex-1 overflow-hidden"
            classList={{ hidden: viewMode() !== "code" }}
          >
            <WorkspacePreviewFileTree
              forceOpen
              onFileClick={openTreeFile}
              activePath={activePath}
            />
            <div class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-base">
              <Show
                when={activeFileTab()}
                fallback={
                  <div class="flex-1 flex items-center justify-center px-6 text-center text-12-regular text-text-weak">
                    {language.t("session.files.selectToOpen")}
                  </div>
                }
                keyed
              >
                {(tab) => {
                  const path = () => file.pathFromTab(tab)
                  return (
                    <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                      <Show when={path()}>{(p) => <WorkspaceCodeFileHeader path={p()} />}</Show>
                      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                        <FileTabContent tab={tab} panel />
                      </div>
                    </div>
                  )
                }}
              </Show>
            </div>
          </div>
        </aside>
      </div>
    </Show>
  )
}
