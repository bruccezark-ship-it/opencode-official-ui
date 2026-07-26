import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { createMediaQuery } from "@solid-primitives/media"
import { Icon } from "@opencode-ai/ui/icon"
import { useFile } from "@/context/file"
import { useLanguage } from "@/context/language"
import { useTitlebarWorkspaceMount } from "@/components/titlebar"
import { useSessionLayout } from "@/pages/session/session-layout"
import { createSessionTabs } from "@/pages/session/helpers"

/**
 * Bolt-style titlebar view switcher: Preview | Files (aligned to workspace column).
 */
export function WorkspaceTitlebarControls() {
  const language = useLanguage()
  const file = useFile()
  const { tabs } = useSessionLayout()
  const mount = useTitlebarWorkspaceMount()
  const isDesktop = createMediaQuery("(min-width: 768px)")

  const [lastCodeTab, setLastCodeTab] = createSignal<string | undefined>()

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

  createEffect(() => {
    const tab = tabState.activeFileTab()
    if (tab) setLastCodeTab(tab)
  })

  onCleanup(() => {
    document.documentElement.style.removeProperty("--session-workspace-left")
  })

  const openPreview = () => {
    void tabs().open("preview")
  }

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

  const openFiles = () => {
    const preferred = lastCodeTab()
    const opened = tabState.openedTabs()
    const next = preferred && opened.includes(preferred) ? preferred : opened[0]
    if (next) {
      openSingleFile(next)
      return
    }
    void tabs().open("code")
  }

  const selectView = (mode: "preview" | "code") => {
    if (mode === "preview") openPreview()
    else openFiles()
  }

  const segmentClass = (active: boolean) => ({
    "flex h-6 items-center justify-center gap-1.5 rounded-[5px] px-2 text-12-medium transition-colors": true,
    "bg-surface-brand-base text-white": active,
    "text-text-weak hover:text-text-base": !active,
  })

  return (
    <Show when={isDesktop() && mount()}>
      {(el) => (
        <Portal mount={el()}>
          <div
            role="group"
            aria-label={language.t("session.workspace.viewMode")}
            class="flex h-7 items-center rounded-md p-0.5 gap-0.5 bg-surface-base border border-border-weak-base"
            data-slot="workspace-titlebar-controls"
          >
            <button
              type="button"
              classList={segmentClass(viewMode() === "preview")}
              aria-pressed={viewMode() === "preview"}
              aria-label={language.t("session.tab.preview")}
              onClick={() => selectView("preview")}
            >
              <Icon name="eye" size="small" class="shrink-0" />
              <Show when={viewMode() === "preview"}>
                <span>{language.t("session.tab.preview")}</span>
              </Show>
            </button>
            <button
              type="button"
              classList={segmentClass(viewMode() === "code")}
              aria-pressed={viewMode() === "code"}
              aria-label={language.t("session.tab.files")}
              onClick={() => selectView("code")}
            >
              <Icon name="file-tree" size="small" class="shrink-0" />
              <Show when={viewMode() === "code"}>
                <span>{language.t("session.tab.files")}</span>
              </Show>
            </button>
          </div>
        </Portal>
      )}
    </Show>
  )
}

/** Align titlebar workspace controls with the workspace column's left edge. */
export function syncSessionWorkspaceLeft(leftPx: number) {
  const header = document.querySelector<HTMLElement>("header[data-slot='titlebar-v2'], header")
  const headerLeft = header?.getBoundingClientRect().left ?? 0
  document.documentElement.style.setProperty(
    "--session-workspace-left",
    `${Math.max(0, Math.round(leftPx - headerLeft))}px`,
  )
}
