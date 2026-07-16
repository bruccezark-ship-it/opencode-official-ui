import { Icon } from "@opencode-ai/ui/icon"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServer } from "@/context/server"
import { useGitHubAuth } from "@/components/github/auth"

/** Opens the GitHub repositories dialog from the homepage composer. */
export function GitHubProjectsMenu() {
  const language = useLanguage()
  const server = useServer()
  const dialog = useDialog()
  const github = useGitHubAuth()

  const visible = createMemo(() => !!server.current)

  const openProjectsDialog = () => {
    void import("@/components/dialog-github-projects").then((module) => {
      dialog.show(() => <module.DialogGitHubProjects />)
    })
  }

  const openConnectDialog = () => {
    void import("@/components/dialog-github-connect").then((module) => {
      dialog.show(() => <module.DialogGitHubConnect onConnected={openProjectsDialog} />)
    })
  }

  const handleClick = () => {
    if (github.connected()) {
      openProjectsDialog()
      return
    }
    openConnectDialog()
  }

  return (
    <Show when={visible()}>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-12-medium text-text-weak transition-colors hover:bg-surface-raised-base-hover hover:text-text-strong"
        aria-label={language.t("github.menu.tooltip")}
        onClick={handleClick}
      >
        <Icon name="github" size="small" class="text-v2-icon-icon-muted" />
        <span>{language.t("github.menu.title")}</span>
      </button>
    </Show>
  )
}
