import { Button } from "@opencode-ai/ui/button"
import {
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
} from "@opencode-ai/ui/v2/dialog-v2"
import { Icon } from "@opencode-ai/ui/icon"
import { Spinner } from "@opencode-ai/ui/spinner"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { For, Show, createSignal, onMount } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServer } from "@/context/server"
import { useGlobal } from "@/context/global"
import { fetchRepos, sshCloneUrl, type GitHubRepo } from "@/components/github/api"
import { GitHubCloneError, resolveGitHubProjectPath } from "@/components/github/clone-repo"
import { resolveHomeGitHubWorkingDirectory } from "@/components/github/target-directory"
import { showToast } from "@/utils/toast"

export type DialogGitHubProjectsProps = {
  token: string
  username?: string
  onDisconnect: () => void
  onOpenProject: (directory: string) => void | Promise<void>
  onReconnect: () => void
}

export function DialogGitHubProjects(props: DialogGitHubProjectsProps) {
  const language = useLanguage()
  const dialog = useDialog()
  const server = useServer()
  const global = useGlobal()

  const [query, setQuery] = createSignal("")
  const [opening, setOpening] = createSignal<string | undefined>()
  const [repos, setRepos] = createSignal<GitHubRepo[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | undefined>()

  const load = async () => {
    const token = props.token.trim()
    if (!token) {
      setLoading(false)
      setRepos([])
      setError(undefined)
      return
    }
    setLoading(true)
    setError(undefined)
    try {
      setRepos(await fetchRepos(token))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setRepos([])
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void load()
  })

  const filtered = () => {
    const items = repos()
    const value = query().trim().toLowerCase()
    if (!value) return items
    return items.filter(
      (repo) =>
        repo.name.toLowerCase().includes(value) ||
        repo.fullName.toLowerCase().includes(value) ||
        (repo.description?.toLowerCase().includes(value) ?? false),
    )
  }

  const describeOpenError = (err: unknown) => {
    if (err instanceof GitHubCloneError) {
      switch (err.code) {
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
    return err instanceof Error ? err.message : String(err)
  }

  const openRepo = async (repo: GitHubRepo) => {
    if (opening()) return
    setOpening(repo.fullName)
    try {
      const conn = server.current
      if (!conn) throw new Error(language.t("github.open.missingDirectory"))

      const serverCtx = global.ensureServerCtx(conn)
      const homedir =
        serverCtx.sync.data.path.home ||
        (await serverCtx.sdk.client.path.get().then((x) => x.data?.home).catch(() => undefined))

      const working = resolveHomeGitHubWorkingDirectory({
        homedir,
        projects: serverCtx.projects.opened(),
        serverProjects: serverCtx.sync.data.project,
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
      await props.onOpenProject(projectPath)
    } catch (err) {
      showToast({
        variant: "error",
        title: language.t("github.open.failed"),
        description: describeOpenError(err),
      })
    } finally {
      setOpening(undefined)
    }
  }

  return (
    <Dialog size="large" fit>
      <DialogHeader closeLabel={language.t("common.close")}>
        <DialogTitle>{language.t("github.menu.tooltip")}</DialogTitle>
      </DialogHeader>
      <DialogBody class="flex min-h-0 w-full flex-1 flex-col gap-3 px-4 pb-4">
        <Show
          when={props.token.trim()}
          fallback={
            <div class="flex flex-col items-start gap-4 py-2">
              <div class="text-14-regular text-v2-text-text-base">{language.t("github.connect.description")}</div>
              <Button size="normal" variant="primary" onClick={() => props.onReconnect()}>
                {language.t("github.connect.action")}
              </Button>
            </div>
          }
        >
          <div class="flex items-center justify-between gap-2">
            <Show when={props.username} fallback={<span />}>
              <div class="truncate text-12-regular text-v2-text-text-muted">@{props.username}</div>
            </Show>
            <button
              type="button"
              class="shrink-0 text-12-regular text-v2-text-text-muted hover:text-v2-text-text-base"
              onClick={() => {
                props.onDisconnect()
                dialog.close()
              }}
            >
              {language.t("github.menu.disconnect")}
            </button>
          </div>

          <TextInputV2
            class="w-full"
            appearance="large"
            placeholder={language.t("github.menu.search")}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />

          <div class="min-h-[220px] max-h-[min(420px,55vh)] w-full overflow-y-auto">
            <Show
              when={!loading()}
              fallback={
                <div class="flex items-center justify-center gap-2 px-3 py-8 text-14-regular text-v2-text-text-muted">
                  <Spinner />
                  <span>{language.t("github.menu.loading")}</span>
                </div>
              }
            >
              <Show
                when={!error()}
                fallback={
                  <div class="flex flex-col gap-3 px-1 py-4">
                    <div class="text-14-regular text-text-critical-base">{error()}</div>
                    <Button size="small" variant="ghost" onClick={() => void load()}>
                      {language.t("wsl.onboarding.refresh")}
                    </Button>
                  </div>
                }
              >
                <Show
                  when={filtered().length > 0}
                  fallback={
                    <div class="px-1 py-8 text-center text-14-regular text-v2-text-text-muted">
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
                        class="flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-60"
                      >
                        <div class="flex w-full items-center gap-2">
                          <Icon name="github" size="small" class="shrink-0 text-v2-icon-icon-muted" />
                          <span class="min-w-0 flex-1 truncate text-14-medium text-v2-text-text-base">
                            {repo.fullName}
                          </span>
                          <Show when={opening() === repo.fullName}>
                            <Spinner class="size-3.5 shrink-0" />
                          </Show>
                        </div>
                        <Show when={repo.description}>
                          <div class="line-clamp-2 pl-6 text-12-regular text-v2-text-text-muted">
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
        </Show>
      </DialogBody>
    </Dialog>
  )
}
