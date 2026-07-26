import { Show, createEffect, createResource, onMount, untrack } from "solid-js"
import { useSearchParams } from "@solidjs/router"
import { PromptInput } from "@/components/prompt-input"
import { HomeComposerView } from "@/components/home-composer-view"
import { useComments } from "@/context/comments"
import { usePrompt } from "@/context/prompt"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { useGlobal } from "@/context/global"
import { useServer } from "@/context/server"
import { useSettings } from "@/context/settings"
import { createPromptInputController } from "@/pages/session/composer"
import { useSessionKey } from "@/pages/session/session-layout"
import { useComposerCommands } from "@/pages/session/use-composer-commands"
import { HomeComposerProjectCards } from "@/pages/home-project-cards"
import { syncProjectsFolderFromServer } from "@/pages/projects-folder-settings"

export function HomeComposer() {
  const prompt = usePrompt()
  const serverSync = useServerSync()
  const comments = useComments()
  const language = useLanguage()
  const route = useSessionKey()
  const global = useGlobal()
  const server = useServer()
  const settings = useSettings()
  const [searchParams, setSearchParams] = useSearchParams<{ draftId?: string; prompt?: string }>()

  useComposerCommands()

  // Re-read opencode.db project catalogue whenever home mounts.
  onMount(() => {
    void serverSync().project.reload().catch(() => undefined)
  })

  let inputRef: HTMLDivElement | undefined

  const inputController = createPromptInputController({
    sessionKey: route.sessionKey,
    sessionID: () => route.params.id,
    queryOptions: serverSync().queryOptions,
  })

  createEffect(() => {
    const conn = server.current
    if (!conn) return
    const ctx = global.ensureServerCtx(conn)
    const home = ctx.sync.data.path.home
    if (!home) return
    void syncProjectsFolderFromServer({
      client: ctx.sdk.client,
      homedir: home,
      fallbackDirectory: untrack(() => {
        const path = ctx.sync.data.path
        return path.directory || path.worktree
      }),
      projects: untrack(() => ctx.projects.opened()),
      serverProjects: untrack(() => ctx.sync.data.project),
      saved: untrack(() => settings.general.projectsFolder()),
      setProjectsFolder: settings.general.setProjectsFolder,
    })
  })

  createEffect(() => {
    if (!prompt.ready()) return
    untrack(() => {
      const text = searchParams.prompt
      if (!text) return
      prompt.set([{ type: "text", content: text, start: 0, end: text.length }], text.length)
      setSearchParams({ ...searchParams, prompt: undefined })
    })
  })

  createEffect(() => {
    if (!prompt.ready()) return
    requestAnimationFrame(() => inputRef?.focus())
  })

  const ready = Promise.resolve()
  const [promptReady] = createResource(
    () => prompt.ready.promise ?? ready,
    (promise) => promise.then(() => true),
  )

  return (
    <div class="m-2 flex min-h-0 w-full flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]">
      <HomeComposerView
        title={language.t("home.hero.title")}
        subtitle={language.t("home.hero.subtitle")}
        footer={<HomeComposerProjectCards />}
      >
        <div class="flex w-full flex-col">
          <Show
            when={prompt.ready() || promptReady()}
            fallback={
              <div class="pointer-events-none min-h-32 w-full rounded-md border border-border-weak-base bg-background-base/50 px-4 py-3 text-text-weak md:min-h-40">
                {language.t("prompt.loading")}
              </div>
            }
          >
            <PromptInput
              controls={inputController()}
              variant="new-session"
              ref={(el) => {
                inputRef = el
              }}
              onSubmit={() => comments.clear()}
            />
          </Show>
        </div>
      </HomeComposerView>
    </div>
  )
}
