import { Icon } from "@opencode-ai/ui/icon"
import { Spinner } from "@opencode-ai/ui/spinner"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { createMemo, createSignal, Show, untrack } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { useGitHubAuth, type GitHubAuth } from "@/components/github/auth"
import { DialogGitHubProjects } from "@/components/dialog-github-projects"
import { openHomeProjectWorkspace } from "@/pages/home-draft"

/** Opens the GitHub repositories dialog from the homepage composer. */
export function GitHubProjectsMenu() {
  const language = useLanguage()
  const server = useServer()
  const global = useGlobal()
  const layout = useLayout()
  const tabs = useTabs()
  const navigate = useNavigate()
  const dialog = useDialog()
  const github = useGitHubAuth()
  const [busy, setBusy] = createSignal(false)

  const visible = createMemo(() => !!server.current)

  const openProject = async (directory: string) => {
    const conn = server.current
    if (!conn) return
    await openHomeProjectWorkspace({
      layout,
      global,
      conn,
      tabs,
      directory,
      activeServerKey: server.key,
      setActiveServer: server.setActive,
      navigate,
    })
  }

  const openProjectsDialog = (auth?: GitHubAuth) => {
    const snapshot = auth ?? untrack(() => github.store())
    dialog.show(() => (
      <DialogGitHubProjects
        token={snapshot.token}
        username={snapshot.username}
        onDisconnect={() => github.disconnect()}
        onOpenProject={openProject}
        onReconnect={() => openConnectDialog()}
      />
    ))
  }

  const openConnectDialog = () => {
    void import("@/components/dialog-github-connect").then((module) => {
      dialog.show(() => (
        <module.DialogGitHubConnect
          onConnected={(next) => {
            queueMicrotask(() => openProjectsDialog(next))
          }}
        />
      ))
    })
  }

  const handleClick = () => {
    if (busy()) return

    setBusy(true)
    void github
      .ensureConnected()
      .then((ok) => {
        if (ok) openProjectsDialog()
        else openConnectDialog()
      })
      .finally(() => setBusy(false))
  }

  return (
    <Show when={visible()}>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-12-medium text-text-weak transition-colors hover:bg-surface-raised-base-hover hover:text-text-strong disabled:opacity-60"
        aria-label={language.t("github.menu.tooltip")}
        disabled={busy()}
        onClick={handleClick}
      >
        <Show when={busy()} fallback={<Icon name="github" size="small" class="text-v2-icon-icon-muted" />}>
          <Spinner class="size-3.5" />
        </Show>
        <span>{language.t("github.menu.title")}</span>
      </button>
    </Show>
  )
}
