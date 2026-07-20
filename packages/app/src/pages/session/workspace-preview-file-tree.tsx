import { Match, Show, Switch, createEffect, createMemo } from "solid-js"
import { Tabs } from "@opencode-ai/ui/tabs"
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
 * 预览窗口内的侧边文件树（与源项目 SessionSidePanel 中文件树同构：
 * 可折叠宽度、可拖拽调宽、展开目录、点击打开文件）。
 * 预览场景下仅展示「所有文件」；变更 diff 由同窗 Review 面板（WorkspacePreviewReview）承载。
 */
export function WorkspacePreviewFileTree(props: {
  onFileClick?: (node: FileNode) => void
  activePath?: () => string | undefined
}) {
  const layout = useLayout()
  const file = useFile()
  const language = useLanguage()
  const isDesktop = createMediaQuery("(min-width: 768px)")
  const size = createSizing()

  const fileOpen = createMemo(() => isDesktop() && layout.fileTree.opened())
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

  const empty = (msg: string) => (
    <div class="h-full flex flex-col">
      <div class="h-6 shrink-0" aria-hidden />
      <div class="flex-1 pb-64 flex items-center justify-center text-center">
        <div class="text-12-regular text-text-weak">{msg}</div>
      </div>
    </div>
  )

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
      <div class="h-full flex flex-col overflow-hidden group/filetree border-l border-border-weaker-base">
        <Tabs variant="pill" value="all" class="h-full" data-scope="filetree">
          <Tabs.List>
            <Tabs.Trigger value="all" class="flex-1" classes={{ button: "w-full" }}>
              {language.t("session.files.all")}
            </Tabs.Trigger>
            <div class="shrink-0 flex items-center gap-0.5">
              <FileTreeRefreshButton />
              <FileTreeUploadButton />
            </div>
          </Tabs.List>
          <Tabs.Content value="all" class="bg-background-stronger px-3 py-0">
            <Switch>
              <Match when={nofiles()}>{empty(language.t("session.files.empty"))}</Match>
              <Match when={true}>
                <FileTree
                  path=""
                  class="pt-3"
                  active={props.activePath?.()}
                  onFileClick={(node) => props.onFileClick?.(node)}
                />
              </Match>
            </Switch>
          </Tabs.Content>
        </Tabs>
      </div>
      <Show when={fileOpen()}>
        <div onPointerDown={() => size.start()}>
          <ResizeHandle
            direction="horizontal"
            edge="start"
            size={layout.fileTree.width()}
            min={200}
            max={480}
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
