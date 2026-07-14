import { Show, createMemo } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useWorkspacePreviewUrl } from "@/pages/session/use-workspace-preview-url"
import { WorkspacePreviewContent } from "@/pages/session/workspace-preview-content"

export const PREVIEW_WIDTH_MIN = 320
export const SESSION_PANEL_MIN = 360
export const SESSION_PANEL_MAX = 560

export function WorkspacePreviewPanel() {
  const language = useLanguage()
  const settings = useSettings()
  const { workspaceKey, params } = useSessionLayout()
  const isDesktop = createMediaQuery("(min-width: 768px)")

  const preview = useWorkspacePreviewUrl({
    workspaceKey,
    sessionID: () => params.id,
  })

  const newLayout = createMemo(() => settings.general.newLayoutDesigns())

  return (
    <Show when={isDesktop()}>
      <div class="relative flex min-h-0 h-full min-w-0 flex-1 basis-[320px]">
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
