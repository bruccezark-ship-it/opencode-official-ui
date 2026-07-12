import { Show, createMemo } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { ResizeHandle } from "@opencode-ai/ui/resize-handle"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useSettings } from "@/context/settings"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useWorkspacePreviewUrl } from "@/pages/session/use-workspace-preview-url"
import { WorkspacePreviewContent } from "@/pages/session/workspace-preview-content"

const PREVIEW_WIDTH_MIN = 320
const PREVIEW_WIDTH_MAX = 1200

export function WorkspacePreviewPanel() {
  const layout = useLayout()
  const language = useLanguage()
  const settings = useSettings()
  const { workspaceKey, params } = useSessionLayout()
  const isDesktop = createMediaQuery("(min-width: 768px)")

  const preview = useWorkspacePreviewUrl({
    workspaceKey,
    sessionID: () => params.id,
  })

  const width = createMemo(() => layout.session.width())
  const newLayout = createMemo(() => settings.general.newLayoutDesigns())

  return (
    <Show when={isDesktop()}>
      <div class="relative shrink-0 flex min-h-0 h-full" style={{ width: `${width()}px` }}>
        <div class="absolute top-0 bottom-0 -left-1 z-10">
          <ResizeHandle
            direction="horizontal"
            edge="start"
            size={width()}
            min={PREVIEW_WIDTH_MIN}
            max={PREVIEW_WIDTH_MAX}
            onResize={(next) => layout.session.resize(next)}
          />
        </div>
        <aside
          aria-label={language.t("session.preview.title")}
          class="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden"
          classList={{
            "bg-v2-background-bg-base rounded-[10px] shadow-[var(--v2-elevation-raised)]": newLayout(),
            "bg-background-base border-l border-border-weaker-base": !newLayout(),
          }}
        >
          <WorkspacePreviewContent
            detectedUrl={preview.url}
            detectedManual={preview.manual}
            onUrlCommit={(url, manual) => preview.setUrl(url, manual)}
          />
        </aside>
      </div>
    </Show>
  )
}
