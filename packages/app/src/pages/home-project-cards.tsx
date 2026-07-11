import { DateTime } from "luxon"
import { For, Show, createMemo, startTransition } from "solid-js"
import { ProjectAvatar } from "@opencode-ai/ui/v2/project-avatar-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { getProjectAvatarVariant, useLayout, type HomeProjectSelection, type LocalProject } from "@/context/layout"
import { useDirectoryPicker } from "@/components/directory-picker"
import { ServerConnection, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { useLanguage } from "@/context/language"
import { useGlobal } from "@/context/global"
import { displayName, getProjectAvatarSource, homeProjectDirectories, sortedRootSessions } from "@/pages/layout/helpers"

function projectPreviewUrl(project: LocalProject) {
  const override = project.icon?.override
  if (override && (/^https?:\/\//.test(override) || override.startsWith("data:"))) return override
  if (project.icon?.url) return project.icon.url
  const avatar = getProjectAvatarSource(project.id, project.icon)
  if (avatar && /^https?:\/\//.test(avatar)) return avatar
  return
}

function projectUpdatedAt(project: LocalProject) {
  const stamp = project.time?.updated ?? project.time?.created
  if (!stamp) return
  return DateTime.fromMillis(stamp).toRelative() ?? undefined
}

export function HomeComposerProjectCards() {
  const layout = useLayout()
  const global = useGlobal()
  const server = useServer()
  const tabs = useTabs()
  const language = useLanguage()
  const pickDirectory = useDirectoryPicker()

  const conn = createMemo(() => server.current)
  const serverCtx = createMemo(() => {
    const current = conn()
    return current ? global.ensureServerCtx(current) : undefined
  })
  const projects = createMemo(() => serverCtx()?.projects.list() ?? layout.projects.list())

  function setSelection(next: HomeProjectSelection) {
    layout.home.setSelection(next)
  }

  function enterProject(current: ServerConnection.Any, directory: string) {
    const key = ServerConnection.key(current)
    if (global.servers.health[key]?.healthy === false) return

    const ctx = global.ensureServerCtx(current)
    if (!ctx.projects.list().some((project) => project.worktree === directory)) return

    ctx.projects.open(directory)
    ctx.projects.touch(directory)
    setSelection({ server: key, directory })

    void ctx.sync.project.loadSessions(directory).then(() => {
      const [syncStore] = ctx.sync.child(directory, { bootstrap: false })
      const latest = sortedRootSessions(syncStore, Date.now())[0]
      if (latest) {
        startTransition(() => {
          const tab = tabs.addSessionTab({ server: key, sessionId: latest.id })
          tabs.select(tab)
        })
        return
      }

      tabs.newDraft({ server: key, directory })
    })
  }

  function addProjects(current: ServerConnection.Any, directories: string[]) {
    const directory = directories[0]
    if (!directory) return
    const ctx = global.ensureServerCtx(current)
    directories.forEach(ctx.projects.open)
    ctx.projects.touch(directory)
    enterProject(current, directory)
  }

  function chooseProject(current: ServerConnection.Any) {
    if (global.servers.health[ServerConnection.key(current)]?.healthy === false) return
    pickDirectory({
      server: current,
      title: language.t("command.project.open"),
      multiple: true,
      onSelect: (result) => addProjects(current, homeProjectDirectories(result)),
    })
  }

  return (
    <Show when={conn()} keyed>
      {(current) => (
        <div data-component="home-project-cards" class="w-full">
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <For each={projects()}>
              {(project) => {
                const preview = () => projectPreviewUrl(project)
                const updated = () => projectUpdatedAt(project)
                return (
                  <button
                    type="button"
                    data-action="home-project-card"
                    class="group flex min-w-0 flex-col gap-2 rounded-[10px] text-left transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-v2-border-border-muted"
                    onClick={() => enterProject(current, project.worktree)}
                  >
                    <div class="aspect-[16/10] overflow-hidden rounded-[10px] bg-v2-background-bg-layer-02">
                      <Show
                        when={preview()}
                        fallback={
                          <div class="flex size-full items-center justify-center bg-v2-background-bg-layer-03">
                            <ProjectAvatar
                              fallback={displayName(project)}
                              src={getProjectAvatarSource(project.id, project.icon)}
                              variant={getProjectAvatarVariant(project.icon?.color)}
                              class="scale-[2]"
                            />
                          </div>
                        }
                      >
                        {(src) => (
                          <img
                            src={src()}
                            alt=""
                            class="size-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                            loading="lazy"
                          />
                        )}
                      </Show>
                    </div>
                    <div class="min-w-0 px-0.5">
                      <div class="truncate text-[14px] leading-5 tracking-[-0.02em] text-v2-text-text-base [font-weight:530]">
                        {displayName(project)}
                      </div>
                      <Show when={updated()}>
                        {(label) => (
                          <div class="truncate text-[13px] leading-5 text-v2-text-text-muted [font-weight:440]">
                            {label()}
                          </div>
                        )}
                      </Show>
                    </div>
                  </button>
                )
              }}
            </For>
            <button
              type="button"
              data-action="home-add-project-card"
              class="flex min-h-[180px] flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-v2-border-border-muted bg-transparent text-v2-text-text-muted transition-colors hover:border-v2-border-border-base hover:bg-v2-background-bg-layer-01 hover:text-v2-text-text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-v2-border-border-muted"
              disabled={global.servers.health[ServerConnection.key(current)]?.healthy === false}
              onClick={() => chooseProject(current)}
            >
              <IconV2 name="folder-add-left" size="large" class="text-v2-icon-icon-muted" />
              <span class="text-[13px] [font-weight:440]">{language.t("home.project.add")}</span>
            </button>
          </div>
        </div>
      )}
    </Show>
  )
}
