import { For, Show, createEffect, createMemo, onCleanup } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { Tabs } from "@opencode-ai/ui/tabs"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { TooltipKeybind } from "@opencode-ai/ui/tooltip"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { useFile } from "@/context/file"
import { FileVisual } from "@/components/session"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useWorkspacePreviewUrl } from "@/pages/session/use-workspace-preview-url"
import { WorkspacePreviewContent } from "@/pages/session/workspace-preview-content"
import { WorkspacePreviewFileTree } from "@/pages/session/workspace-preview-file-tree"
import { FileTabContent } from "@/pages/session/file-tabs"
import { createFileTabListSync } from "@/pages/session/file-tab-scroll"
import { createOpenSessionFileTab, createSessionTabs } from "@/pages/session/helpers"
import type { FileNode } from "@opencode-ai/sdk/v2"

export const PREVIEW_WIDTH_MIN = 320
export const SESSION_PANEL_MIN = 360
export const SESSION_PANEL_MAX = 560

const previewTabID = "workspace-preview-preview-tab"
const previewTabPanelID = "workspace-preview-preview-tabpanel"

/**
 * Workspace right pane: preview + open file tabs, with a collapsible file tree.
 */
export function WorkspacePreviewPanel() {
  const language = useLanguage()
  const settings = useSettings()
  const file = useFile()
  const command = useCommand()
  const dialog = useDialog()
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

  const openFileTab = createOpenSessionFileTab({
    normalizeTab,
    openTab: tabs().open,
    pathFromTab: file.pathFromTab,
    loadFile: file.load,
    setActive: tabs().setActive,
  })

  const selectTab = (value: string) => {
    if (value === "preview") {
      void tabs().open(value)
      return
    }
    openFileTab(value)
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

  const openedTabs = tabState.openedTabs
  const activeFileTab = tabState.activeFileTab

  // Always mount preview so URL detect / auto-start keep running even on file tabs.
  const previewContentRendered = createMemo<boolean>(
    (previous) => previous || activeTab() === "preview",
    true,
  )

  createEffect(() => {
    const active = tabs().active()
    if (active) return
    void tabs().open("preview")
  })

  // Drop legacy review tab selections.
  createEffect(() => {
    const active = tabs().active()
    if (active !== "review") return
    void tabs().open("preview")
  })

  const activePath = createMemo(() => {
    const tab = activeFileTab()
    if (!tab) return undefined
    return file.pathFromTab(tab)
  })

  const openTreeFile = (node: FileNode) => {
    if (node.type !== "file") return
    openFileTab(file.tab(node.path))
  }

  return (
    <Show when={isDesktop()}>
      <div class="relative flex min-h-0 h-full min-w-0 flex-1 basis-[320px]">
        <aside
          aria-label={language.t("session.tab.preview")}
          class="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden"
          classList={{
            "bg-v2-background-bg-base rounded-[10px] shadow-[var(--v2-elevation-raised)]": newLayout(),
            "bg-background-base border-l border-border-weaker-base": !newLayout(),
          }}
        >
          <div class="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-base">
              <Tabs value={activeTab()} onChange={selectTab} class="flex min-h-0 h-full flex-col">
                <div class="sticky top-0 shrink-0 flex">
                  <Tabs.List
                    ref={(el: HTMLDivElement) => {
                      const stop = createFileTabListSync({ el, contextOpen: () => false })
                      onCleanup(stop)
                    }}
                  >
                    <Tabs.Trigger
                      value="preview"
                      id={previewTabID}
                      aria-controls={activeTab() === "preview" ? previewTabPanelID : undefined}
                    >
                      {language.t("session.tab.preview")}
                    </Tabs.Trigger>
                    <For each={openedTabs()}>
                      {(tab) => {
                        const path = () => file.pathFromTab(tab)
                        return (
                          <Tabs.Trigger
                            value={tab}
                            closeButton={
                              <TooltipKeybind
                                title={language.t("common.closeTab")}
                                keybind={command.keybind("tab.close")}
                                placement="bottom"
                                gutter={10}
                              >
                                <IconButton
                                  icon="close-small"
                                  variant="ghost"
                                  class="h-5 w-5"
                                  onClick={() => tabs().close(tab)}
                                  aria-label={language.t("common.closeTab")}
                                />
                              </TooltipKeybind>
                            }
                            hideCloseButton
                            onMiddleClick={() => tabs().close(tab)}
                          >
                            <Show when={path()}>{(p) => <FileVisual path={p()} />}</Show>
                          </Tabs.Trigger>
                        )
                      }}
                    </For>
                    <div class="bg-background-stronger h-full shrink-0 sticky right-0 z-10 flex items-center justify-center pr-3">
                      <TooltipKeybind
                        title={language.t("command.file.open")}
                        keybind={command.keybind("file.open")}
                        class="flex items-center"
                      >
                        <IconButton
                          icon="plus-small"
                          variant="ghost"
                          iconSize="large"
                          class="!rounded-md"
                          onClick={() => {
                            void import("@/components/dialog-select-file").then((x) => {
                              dialog.show(() => <x.DialogSelectFile mode="files" />)
                            })
                          }}
                          aria-label={language.t("command.file.open")}
                        />
                      </TooltipKeybind>
                    </div>
                  </Tabs.List>
                </div>

                <Show when={previewContentRendered()}>
                  <div
                    id={previewTabPanelID}
                    role="tabpanel"
                    aria-labelledby={previewTabID}
                    aria-hidden={activeTab() !== "preview"}
                    inert={activeTab() !== "preview"}
                    data-slot="tabs-content"
                    class="flex flex-col h-full overflow-hidden contain-strict"
                    classList={{ hidden: activeTab() !== "preview" }}
                  >
                    <WorkspacePreviewContent
                      detectedUrl={preview.url}
                      detectedManual={preview.manual}
                      onUrlCommit={(url, manual) => preview.setUrl(url, manual)}
                    />
                  </div>
                </Show>

                <Show when={activeFileTab()} keyed>
                  {(tab) => (
                    <div
                      role="tabpanel"
                      data-slot="tabs-content"
                      class="flex min-h-0 flex-1 flex-col overflow-hidden contain-strict"
                      classList={{ hidden: activeTab() !== tab }}
                      aria-hidden={activeTab() !== tab}
                    >
                      <FileTabContent tab={tab} panel />
                    </div>
                  )}
                </Show>
              </Tabs>
            </div>
            <WorkspacePreviewFileTree onFileClick={openTreeFile} activePath={activePath} />
          </div>
        </aside>
      </div>
    </Show>
  )
}
