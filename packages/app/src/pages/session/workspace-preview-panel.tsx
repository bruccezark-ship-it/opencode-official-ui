import { Show, createMemo } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { ResizeHandle } from "@opencode-ai/ui/resize-handle"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useSettings } from "@/context/settings"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useWorkspacePreviewUrl } from "@/pages/session/use-workspace-preview-url"
import { WorkspacePreviewContent } from "@/pages/session/workspace-preview-content"

export const PREVIEW_WIDTH_MIN = 320
export const PREVIEW_WIDTH_MAX = 1200
export const SESSION_PANEL_MIN = 380

export function WorkspacePreviewPanel(props: { splitWidth?: number }) {
  const layout = useLayout()
  const language = useLanguage()
  const settings = useSettings()
  const { workspaceKey, params } = useSessionLayout()
  const isDesktop = createMediaQuery("(min-width: 768px)")

  const preview = useWorkspacePreviewUrl({
    workspaceKey,
    sessionID: () => params.id,
  })

  const preferredWidth = createMemo(() => layout.session.width())
  const effectiveWidth = createMemo(() => {
    const preferred = preferredWidth()
    const total = props.splitWidth ?? 0
    if (total <= 0) return preferred
    const maxPreview = Math.max(PREVIEW_WIDTH_MIN, total - SESSION_PANEL_MIN)
    return Math.max(PREVIEW_WIDTH_MIN, Math.min(preferred, maxPreview, PREVIEW_WIDTH_MAX))
  })
  const resizeMax = createMemo(() => {
    const total = props.splitWidth ?? 0
    if (total <= 0) return PREVIEW_WIDTH_MAX
    return Math.max(PREVIEW_WIDTH_MIN, Math.min(PREVIEW_WIDTH_MAX, total - SESSION_PANEL_MIN))
  })
  const newLayout = createMemo(() => settings.general.newLayoutDesigns())

  return (
    <Show when={isDesktop()}>
      <div
        class="relative flex min-h-0 h-full min-w-0 shrink"
        style={{
          width: `${effectiveWidth()}px`,
          "flex-basis": `${effectiveWidth()}px`,
          "max-width": `${effectiveWidth()}px`,
        }}
      >
        <div class="absolute top-0 bottom-0 -left-1 z-10">
          <ResizeHandle
            direction="horizontal"
            edge="start"
            size={effectiveWidth()}
            min={PREVIEW_WIDTH_MIN}
            max={resizeMax()}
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
