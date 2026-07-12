import { createEffect, createMemo, createSignal, onMount, Show } from "solid-js"
import { A } from "@solidjs/router"
import { useTheme } from "@opencode-ai/ui/theme/context"
import { Mark } from "@opencode-ai/ui/logo"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"

import { usePlatform } from "@/context/platform"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { ServerConnection, useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { useGlobal } from "@/context/global"
import { useLayout } from "@/context/layout"
import { resolveHomeDraftHref } from "@/pages/home-draft"
import { stopWorkspacePreviewDevServer } from "@/pages/session/preview-runner"
import { StatusPopoverV2 } from "@/components/status-popover"
import { useSettingsCommand, useSettingsDialog } from "@/components/settings-dialog"
import { createMediaQuery } from "@solid-primitives/media"
import "./titlebar.css"

type TauriDesktopWindow = {
  startDragging?: () => Promise<void>
  toggleMaximize?: () => Promise<void>
}

type TauriThemeWindow = {
  setTheme?: (theme?: "light" | "dark" | null) => Promise<void>
}

type TauriApi = {
  window?: {
    getCurrentWindow?: () => TauriDesktopWindow
  }
  webviewWindow?: {
    getCurrentWebviewWindow?: () => TauriThemeWindow
  }
}

const tauriApi = () => (window as unknown as { __TAURI__?: TauriApi }).__TAURI__
const currentDesktopWindow = () => tauriApi()?.window?.getCurrentWindow?.()
const currentThemeWindow = () => tauriApi()?.webviewWindow?.getCurrentWebviewWindow?.()
const legacyTitlebarHeight = 40
const v2TitlebarHeight = 36
const minTitlebarZoom = 0.25
const windowsControlsBaseWidth = 138 // 3 native Windows caption buttons at 46px each.

export type TitlebarUpdate = {
  version: () => string | undefined
  installing: () => boolean
  install: () => void
}

export function useTitlebarRightMount() {
  const [mount, setMount] = createSignal<HTMLElement | null>(null)
  onMount(() => setMount(document.getElementById("opencode-titlebar-right")))
  return mount
}

export function Titlebar(_props: { update?: TitlebarUpdate }) {
  const platform = usePlatform()
  const language = useLanguage()
  const settings = useSettings()
  const theme = useTheme()
  const useV2Titlebar = createMemo(() => settings.general.newLayoutDesigns())
  const mobile = createMediaQuery("(max-width: 767px)")
  const bottom = createMemo(() => useV2Titlebar() && mobile() && settings.general.mobileTitlebarPosition() === "bottom")

  const mac = createMemo(() => platform.platform === "desktop" && platform.os === "macos")
  const windows = createMemo(() => platform.platform === "desktop" && platform.os === "windows")
  const electronWindows = createMemo(() => windows() && !tauriApi())
  const zoom = () => platform.webviewZoom?.() ?? 1
  const titlebarZoom = () => (windows() ? Math.max(zoom(), minTitlebarZoom) : zoom())
  const counterZoom = () => (windows() && titlebarZoom() < 1 ? 1 / titlebarZoom() : 1)
  const minHeight = () => {
    const height = useV2Titlebar() ? v2TitlebarHeight : legacyTitlebarHeight
    if (mac()) return `${height / zoom()}px`
    if (windows()) return `${height / Math.min(titlebarZoom(), 1)}px`
    return undefined
  }
  const windowsControlsWidth = () => `${windowsControlsBaseWidth / Math.max(titlebarZoom(), 1)}px`

  useSettingsCommand()

  const getWin = () => {
    if (platform.platform !== "desktop") return
    return currentDesktopWindow()
  }

  createEffect(() => {
    if (platform.platform !== "desktop") return

    const scheme = theme.colorScheme()
    const value = scheme === "system" ? null : scheme

    const win = currentThemeWindow()
    if (!win?.setTheme) return

    void win.setTheme(value).catch(() => undefined)
  })

  const interactive = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return false

    const selector =
      "button, a, input, textarea, select, option, [role='button'], [role='menuitem'], [contenteditable='true'], [contenteditable='']"

    return !!target.closest(selector)
  }

  const drag = (e: MouseEvent) => {
    if (platform.platform !== "desktop") return
    if (e.buttons !== 1) return
    if (interactive(e.target)) return

    const win = getWin()
    if (!win?.startDragging) return

    e.preventDefault()
    void win.startDragging().catch(() => undefined)
  }

  const maximize = (e: MouseEvent) => {
    if (platform.platform !== "desktop") return
    if (interactive(e.target)) return
    if (e.target instanceof Element && e.target.closest("[data-tauri-decorum-tb]")) return

    const win = getWin()
    if (!win?.toggleMaximize) return

    e.preventDefault()
    void win.toggleMaximize().catch(() => undefined)
  }

  return (
    <header
      data-slot={useV2Titlebar() ? "titlebar-v2" : undefined}
      classList={{
        "shrink-0 relative flex flex-row": true,
        "h-9 bg-v2-background-bg-deep overflow-visible": useV2Titlebar(),
        "h-10 bg-background-base overflow-hidden": !useV2Titlebar(),
        "order-last": bottom(),
      }}
      style={{
        "min-height": minHeight(),
        "padding-left": mac() ? `${84 / zoom()}px` : 0,
        width: electronWindows() ? `env(titlebar-area-width, calc(100vw - ${windowsControlsWidth()}))` : undefined,
        "max-width": electronWindows()
          ? `env(titlebar-area-width, calc(100vw - ${windowsControlsWidth()}))`
          : undefined,
        "align-self": electronWindows() ? "flex-start" : undefined,
      }}
      data-tauri-drag-region
      onMouseDown={drag}
      onDblClick={maximize}
    >
      <div
        class="h-full flex-1 overflow-hidden flex flex-row items-center gap-1.5 px-2 md:pr-3"
        classList={{
          "pt-2": useV2Titlebar() && !bottom(),
          "pb-2": useV2Titlebar() && bottom(),
          "md:pl-2": mac(),
          "md:pl-4": !mac(),
        }}
        style={useV2Titlebar() ? undefined : { zoom: counterZoom() }}
      >
        <TitlebarHomeLogo />
        <ChannelIndicator />
        <div class="flex-1" />
        <TooltipV2 placement="bottom" value={language.t("status.popover.trigger")}>
          <StatusPopoverV2 scope="server" />
        </TooltipV2>
        <TitlebarSettingsButton />
        <TitlebarHelpButton />
        <Show when={windows() && !electronWindows()}>
          <div data-tauri-decorum-tb class="flex flex-row" />
        </Show>
      </div>
    </header>
  )
}

function TitlebarHomeLogo() {
  const language = useLanguage()
  const tabs = useTabs()
  const server = useServer()
  const sync = useServerSync()
  const global = useGlobal()
  const layout = useLayout()

  const href = createMemo(() => {
    if (!tabs.ready()) return "/"
    const conn = server.current
    if (!conn) return "/"

    const path = sync().data.path
    return resolveHomeDraftHref({
      tabs: tabs.store,
      server: ServerConnection.key(conn),
      homedir: path.home,
      fallbackDirectory: path.directory || path.worktree,
    })
  })

  const stopPreview = () => {
    const selection = layout.home.selection()
    if (!selection.directory) return
    void stopWorkspacePreviewDevServer({
      global,
      layout,
      server: selection.server,
      directory: selection.directory,
    })
  }

  return (
    <A href={href()} data-slot="titlebar-home-logo" aria-label={language.t("home.title")} onClick={stopPreview}>
      <Mark class="shrink-0" />
      <span data-slot="titlebar-home-logo-text">尚网</span>
    </A>
  )
}

function TitlebarSettingsButton() {
  const language = useLanguage()
  const openSettings = useSettingsDialog()

  return (
    <TooltipV2 placement="bottom" value={language.t("sidebar.settings")}>
      <IconButtonV2
        type="button"
        variant="ghost-muted"
        size="large"
        class="shrink-0"
        icon={<IconV2 name="settings-gear" />}
        onClick={openSettings}
        aria-label={language.t("sidebar.settings")}
      />
    </TooltipV2>
  )
}

function TitlebarHelpButton() {
  const language = useLanguage()
  const platform = usePlatform()

  return (
    <TooltipV2 placement="bottom" value={language.t("sidebar.help")}>
      <IconButtonV2
        type="button"
        variant="ghost-muted"
        size="large"
        class="shrink-0"
        icon={<IconV2 name="help" />}
        onClick={() => platform.openLink("https://opencode.ai/desktop-feedback")}
        aria-label={language.t("sidebar.help")}
      />
    </TooltipV2>
  )
}

function ChannelIndicator() {
  return (
    <>
      {["beta", "dev"].includes(import.meta.env.VITE_OPENCODE_CHANNEL) && (
        <div class="bg-icon-interactive-base text-[#FFF] font-medium px-2 rounded-sm uppercase font-mono">
          {import.meta.env.VITE_OPENCODE_CHANNEL.toUpperCase()}
        </div>
      )}
    </>
  )
}
