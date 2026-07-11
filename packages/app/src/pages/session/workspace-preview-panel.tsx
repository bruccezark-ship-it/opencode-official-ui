import { Show, createMemo, createSignal } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { ResizeHandle } from "@opencode-ai/ui/resize-handle"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useSettings } from "@/context/settings"
import { getConfiguredServerHost, getServerPreviewHost } from "@/utils/dev-preview-url"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useWorkspacePreviewUrl } from "@/pages/session/use-workspace-preview-url"
import { useWorkspacePreviewAutostart } from "@/pages/session/use-workspace-preview-autostart"

const PREVIEW_WIDTH_MIN = 320
const PREVIEW_WIDTH_MAX = 1200

function workspaceLabel(directory: string) {
  const normalized = directory.replace(/[\\/]+$/, "")
  const parts = normalized.split(/[\\/]/)
  return parts.at(-1) || normalized
}

export function WorkspacePreviewPanel() {
  const layout = useLayout()
  const settings = useSettings()
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const { params, workspaceKey } = useSessionLayout()
  const isDesktop = createMediaQuery("(min-width: 768px)")

  const preview = useWorkspacePreviewUrl({
    workspaceKey,
    sessionID: () => params.id,
  })

  useWorkspacePreviewAutostart({
    workspaceKey,
    sessionID: () => params.id,
    manual: preview.manual,
    currentUrl: preview.url,
    setPreviewUrl: (url, manual) => preview.setUrl(url, manual),
  })

  const [refreshKey, setRefreshKey] = createSignal(0)

  const width = createMemo(() => layout.session.width())
  const newLayout = createMemo(() => settings.general.newLayoutDesigns())
  const previewUrl = createMemo(() => preview.url())
  const projectName = createMemo(() => workspaceLabel(sdk().directory))
  const urlPlaceholder = createMemo(() => {
    const host = getServerPreviewHost(serverSDK().url, getConfiguredServerHost()) ?? "localhost"
    return `http://${host}:5173`
  })

  const empty = () => (
    <div class="h-full flex flex-col items-center justify-center px-6 text-center gap-2">
      <div class="text-12-regular text-text-weak">{language.t("session.preview.empty")}</div>
      <div class="text-11-regular text-text-weaker">{language.t("session.preview.emptyHint")}</div>
    </div>
  )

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
            "bg-v2-background-bg-base": newLayout(),
            "bg-background-base": !newLayout(),
            "rounded-[10px] shadow-[var(--v2-elevation-raised)]": newLayout(),
            "border-l border-border-weaker-base": !newLayout(),
          }}
        >
          <div
            class="shrink-0 flex items-center gap-2 px-2 py-2 border-b border-border-weaker-base"
            data-slot="workspace-preview-toolbar"
          >
            <div class="shrink-0 max-w-[120px] truncate text-11-regular text-text-weak" title={sdk().directory}>
              {projectName()}
            </div>
            <TextInputV2
              class="min-w-0 flex-1"
              value={preview.draft()}
              onInput={(event) => preview.setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                preview.commitDraft()
                setRefreshKey((value) => value + 1)
              }}
              placeholder={urlPlaceholder()}
              aria-label={urlPlaceholder()}
            />
            <TooltipV2 value={language.t("session.preview.refresh")} placement="bottom">
              <IconButtonV2
                icon={<IconV2 name="reset" size="small" />}
                variant="ghost-muted"
                size="normal"
                aria-label={language.t("session.preview.refresh")}
                onClick={() => {
                  preview.commitDraft()
                  setRefreshKey((value) => value + 1)
                }}
              />
            </TooltipV2>
            <Show when={preview.url()}>
              <TooltipV2 value={language.t("session.preview.openExternal")} placement="bottom">
                <IconButtonV2
                  icon={<IconV2 name="outline-square-arrow" size="small" />}
                  variant="ghost-muted"
                  size="normal"
                  aria-label={language.t("session.preview.openExternal")}
                  onClick={() => {
                    const url = preview.url()
                    if (url) platform.openLink(url)
                  }}
                />
              </TooltipV2>
            </Show>
          </div>
          <div class="flex-1 min-h-0 overflow-hidden bg-background-stronger">
            <Show when={previewUrl()} fallback={empty()}>
              {(url) => (
                <iframe
                  title={language.t("session.preview.title")}
                  src={url()}
                  key={`${url()}-${refreshKey()}`}
                  class="size-full border-0 bg-background-base"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
                  referrerpolicy="no-referrer"
                />
              )}
            </Show>
          </div>
        </aside>
      </div>
    </Show>
  )
}
