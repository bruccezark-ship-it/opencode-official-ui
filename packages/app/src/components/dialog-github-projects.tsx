import { Dialog } from "@opencode-ai/ui/dialog"
import { Icon } from "@opencode-ai/ui/icon"
import { Spinner } from "@opencode-ai/ui/spinner"
import { TextField } from "@opencode-ai/ui/text-field"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { fetchRepos, sshCloneUrl, type GitHubRepo } from "@/components/github/api"
import { useGitHubAuth } from "@/components/github/auth"
import { GitHubCloneError, resolveGitHubProjectPath } from "@/components/github/clone-repo"
import { resolveHomeGitHubWorkingDirectory } from "@/components/github/target-directory"
import { openHomeProjectWorkspace } from "@/pages/home-draft"
import { showToast } from "@/utils/toast"

export function DialogGitHubProjects() {
  const language = useLanguage()
  const dialog = useDialog()
  const server = useServer()
  const serverSync = useServerSync()
  const global = useGlobal()
  const layout = useLayout()
  const tabs = useTabs()
  const navigate = useNavigate()
  const github = useGitHubAuth()

  const [query, setQuery] = createSignal("")
  const [opening, setOpening] = createSignal<string | undefined>()

  const [repos] = createResource(
    () => (github.connected() ? github.store().token : undefined),
    async (token) => fetchRepos(token!),
  )

  const filtered = createMemo(() => {
    const items = repos() ?? []
    const value = query().trim().toLowerCase()
    if (!value) return items
    return items.filter(
      (repo) =>
        repo.name.toLowerCase().includes(value) ||
        repo.fullName.toLowerCase().includes(value) ||
        (repo.description?.toLowerCase().includes(value) ?? false),
    )
  })

  const describeOpenError = (error: unknown) => {
    if (error instanceof GitHubCloneError) {
      switch (error.code) {
        case "start":
          return language.t("github.open.cloneStartFailed")
        case "timeout":
          return language.t("github.open.cloneTimeout")
        case "git_missing":
          return language.t("github.open.gitMissing")
        case "failed":
          return language.t("github.open.cloneFailed")
      }
    }
    return error instanceof Error ? error.message : String(error)
  }

  const openRepo = async (repo: GitHubRepo) => {
    if (opening()) return
    setOpening(repo.fullName)

    try {
      const conn = server.current
      if (!conn) return

      const homedir = serverSync().data.path.home
      const serverCtx = global.ensureServerCtx(conn)
      const working = resolveHomeGitHubWorkingDirectory({
        homedir,
        projects: serverCtx.projects.opened(),
        serverProjects: serverSync().data.project,
      })
      if (!working) throw new Error(language.t("github.open.missingDirectory"))

      const sdk = serverCtx.sdk.ensureDirSdkContext(working.contextDirectory)
      const projectPath = await resolveGitHubProjectPath({
        client: sdk.client,
        serveDirectory: working.contextDirectory,
        targetDirectory: working.targetDirectory,
        repoName: repo.name,
        cloneUrl: sshCloneUrl(repo),
      })

      dialog.close()
      await openHomeProjectWorkspace({
        layout,
        global,
        conn,
        tabs,
        directory: projectPath,
        activeServerKey: server.key,
        setActiveServer: server.setActive,
        navigate,
      })
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("github.open.failed"),
        description: describeOpenError(error),
      })
    } finally {
      setOpening(undefined)
    }
  }

  return (
    <Dialog
      title={language.t("github.menu.tooltip")}
      size="normal"
      transition
      action={
        <Show when={github.connected()}>
          <button
            type="button"
            class="shrink-0 px-2 text-12-regular text-text-weak hover:text-text-base"
            onClick={() => {
              github.disconnect()
              dialog.close()
            }}
          >
            {language.t("github.menu.disconnect")}
          </button>
        </Show>
      }
    >
      <div class="flex flex-col gap-3 px-2.5 pb-3">
        <Show when={github.store().username}>
          <div class="px-2.5 text-12-regular text-text-weak">@{github.store().username}</div>
        </Show>

        <div class="px-2.5">
          <TextField
            autofocus
            placeholder={language.t("github.menu.search")}
            value={query()}
            onChange={setQuery}
          />
        </div>

        <div class="max-h-[min(420px,60vh)] overflow-y-auto px-1">
          <Show
            when={!repos.loading}
            fallback={
              <div class="flex items-center justify-center gap-2 px-3 py-8 text-14-regular text-text-weak">
                <Spinner />
                <span>{language.t("github.menu.loading")}</span>
              </div>
            }
          >
            <Show
              when={!repos.error}
              fallback={
                <div class="px-3 py-4 text-14-regular text-text-critical-base">
                  {repos.error instanceof Error ? repos.error.message : String(repos.error)}
                </div>
              }
            >
              <Show
                when={filtered().length > 0}
                fallback={
                  <div class="px-3 py-8 text-center text-14-regular text-text-weak">
                    {language.t("github.menu.empty")}
                  </div>
                }
              >
                <For each={filtered()}>
                  {(repo) => (
                    <button
                      type="button"
                      disabled={!!opening()}
                      onClick={() => void openRepo(repo)}
                      class="flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-surface-raised-base-hover disabled:opacity-60"
                    >
                      <div class="flex w-full items-center gap-2">
                        <Icon name="github" size="small" class="shrink-0 text-icon-weak" />
                        <span class="min-w-0 flex-1 truncate text-14-medium text-text-strong">
                          {repo.fullName}
                        </span>
                        <Show when={opening() === repo.fullName}>
                          <Spinner class="size-3.5 shrink-0" />
                        </Show>
                      </div>
                      <Show when={repo.description}>
                        <div class="line-clamp-2 pl-6 text-12-regular text-text-weak">
                          {repo.description}
                        </div>
                      </Show>
                    </button>
                  )}
                </For>
              </Show>
            </Show>
          </Show>
        </div>
      </div>
    </Dialog>
  )
}
