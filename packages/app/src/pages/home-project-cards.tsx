import { DateTime } from "luxon"
import { For, Show, createMemo } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { createStore } from "solid-js/store"
import { ProjectAvatar } from "@opencode-ai/ui/v2/project-avatar-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { MenuV2 } from "@opencode-ai/ui/v2/menu-v2"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { getProjectAvatarVariant, useLayout, type HomeProjectSelection, type LocalProject } from "@/context/layout"
import { useDirectoryPicker } from "@/components/directory-picker"
import { ServerConnection, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { useLanguage } from "@/context/language"
import { useGlobal } from "@/context/global"
import {
  closeHomeProject,
  displayName,
  getProjectAvatarSource,
  homeProjectDirectories,
} from "@/pages/layout/helpers"
import { openHomeProjectWorkspace } from "@/pages/home-draft"
import { pathKey } from "@/utils/path-key"
import {
  deleteHomeProjectDirectory,
  isDeletableHomeProjectPath,
} from "@/pages/home-project-create"
import { showToast } from "@/utils/toast"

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

function HomeProjectCard(props: {
  project: LocalProject
  server: ServerConnection.Any
  serverUnreachable: boolean
  onEnter: () => void
  onRename: () => void
  onRemove: () => void
  language: ReturnType<typeof useLanguage>
}) {
  const [state, setState] = createStore({ menuOpen: false })
  const preview = () => projectPreviewUrl(props.project)
  const updated = () => projectUpdatedAt(props.project)

  return (
    <div class="group/card relative flex min-w-0 flex-col gap-2">
      <button
        type="button"
        data-action="home-project-card"
        class="flex min-w-0 flex-col gap-2 rounded-[10px] text-left transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-v2-border-border-muted disabled:opacity-60"
        disabled={props.serverUnreachable}
        onClick={props.onEnter}
      >
        <div class="aspect-[16/10] overflow-hidden rounded-[10px] bg-v2-background-bg-layer-02">
          <Show
            when={preview()}
            fallback={
              <div class="flex size-full items-center justify-center bg-v2-background-bg-layer-03">
                <ProjectAvatar
                  fallback={displayName(props.project)}
                  src={getProjectAvatarSource(props.project.id, props.project.icon)}
                  variant={getProjectAvatarVariant(props.project.icon?.color)}
                  class="scale-[2]"
                />
              </div>
            }
          >
            {(src) => (
              <img
                src={src()}
                alt=""
                class="size-full object-cover transition-transform duration-200 group-hover/card:scale-[1.02]"
                loading="lazy"
              />
            )}
          </Show>
        </div>
        <div class="min-w-0 px-0.5">
          <div class="truncate text-[14px] leading-5 tracking-[-0.02em] text-v2-text-text-base [font-weight:530]">
            {displayName(props.project)}
          </div>
          <Show when={updated()}>
            {(label) => (
              <div class="truncate text-[13px] leading-5 text-v2-text-text-muted [font-weight:440]">{label()}</div>
            )}
          </Show>
        </div>
      </button>
      <div
        class="hover-reveal absolute right-1.5 top-1.5 z-10 group-hover/card:opacity-100 focus-within:opacity-100 data-[menu=true]:opacity-100"
        data-menu={state.menuOpen}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <MenuV2
          gutter={6}
          modal={false}
          placement="bottom-end"
          open={state.menuOpen}
          onOpenChange={(open) => setState("menuOpen", open)}
        >
          <MenuV2.Trigger
            as={IconButtonV2}
            data-action="home-project-card-menu"
            variant="ghost-muted"
            size="small"
            class="bg-v2-background-bg-layer-02/90 backdrop-blur-sm"
            icon={<IconV2 name="outline-dots" />}
            aria-label={props.language.t("common.moreOptions")}
            disabled={props.serverUnreachable}
          />
          <MenuV2.Portal>
            <MenuV2.Content>
              <MenuV2.Item onSelect={props.onRename}>{props.language.t("common.rename")}</MenuV2.Item>
              <MenuV2.Separator />
              <MenuV2.Item onSelect={props.onRemove}>{props.language.t("common.delete")}</MenuV2.Item>
            </MenuV2.Content>
          </MenuV2.Portal>
        </MenuV2>
      </div>
    </div>
  )
}

function dedupeProjectsByPath<T extends { worktree: string }>(projects: T[]) {
  const seen = new Set<string>()
  return projects.filter((project) => {
    const key = pathKey(project.worktree)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function HomeComposerProjectCards() {
  const layout = useLayout()
  const global = useGlobal()
  const server = useServer()
  const tabs = useTabs()
  const navigate = useNavigate()
  const language = useLanguage()
  const dialog = useDialog()
  const pickDirectory = useDirectoryPicker()

  let opening: string | undefined

  const conn = createMemo(() => server.current)
  const serverCtx = createMemo(() => {
    const current = conn()
    return current ? global.ensureServerCtx(current) : undefined
  })
  // Align with upstream home.tsx: prefer serverCtx.projects.list()
  const projects = createMemo(() =>
    dedupeProjectsByPath(serverCtx()?.projects.list() ?? layout.projects.list()),
  )
  const selection = createMemo(() => layout.home.selection())
  const homedir = createMemo(() => serverCtx()?.sync.data.path.home ?? "")

  function setSelection(next: HomeProjectSelection) {
    layout.home.setSelection(next)
  }

  function enterProject(current: ServerConnection.Any, directory: string) {
    if (global.servers.health[ServerConnection.key(current)]?.healthy === false) return
    const key = pathKey(directory)
    if (opening === key) return
    opening = key
    try {
      void openHomeProjectWorkspace({
        layout,
        global,
        conn: current,
        tabs,
        directory,
        activeServerKey: ServerConnection.key(current),
        setActiveServer: server.setActive,
        navigate,
      })
    } finally {
      if (opening === key) opening = undefined
    }
  }

  function addProjects(current: ServerConnection.Any, directories: string[]) {
    const directory = directories[0]
    if (!directory) return
    const ctx = global.ensureServerCtx(current)
    for (const dir of directories) {
      layout.home.markExactProject(dir)
      layout.projects.open(dir, { exact: true })
      ctx.projects.open(dir)
    }
    void openHomeProjectWorkspace({
      layout,
      global,
      conn: current,
      tabs,
      directory,
      activeServerKey: ServerConnection.key(current),
      setActiveServer: server.setActive,
      navigate,
    })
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

  function renameProject(current: ServerConnection.Any, project: LocalProject) {
    void import("@/components/dialog-edit-project").then((x) => {
      dialog.show(() => <x.DialogEditProject server={current} project={project} />)
    })
  }

  async function removeProject(current: ServerConnection.Any, directory: string) {
    const ctx = global.ensureServerCtx(current)
    const home = homedir()

    if (home && isDeletableHomeProjectPath(directory, home)) {
      const deleted = await deleteHomeProjectDirectory({
        client: ctx.sdk.client,
        homedir: home,
        directory,
        projects: ctx.projects.list(),
        serverProjects: ctx.sync.data.project,
      })

      if (!deleted) {
        showToast({
          title: language.t("home.project.deleteFailed.title"),
          description: language.t("home.project.deleteFailed.description"),
        })
        return
      }
    }

    const key = ServerConnection.key(current)
    const next = closeHomeProject(selection(), key, ctx.projects, directory)
    if (next) setSelection(next)
  }

  return (
    <Show when={conn()} keyed>
      {(current) => {
        const serverUnreachable = () => global.servers.health[ServerConnection.key(current)]?.healthy === false
        return (
          <div data-component="home-project-cards" class="w-full">
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <For each={projects()}>
                {(project) => (
                  <HomeProjectCard
                    project={project}
                    server={current}
                    serverUnreachable={serverUnreachable()}
                    language={language}
                    onEnter={() => enterProject(current, project.worktree)}
                    onRename={() => renameProject(current, project)}
                    onRemove={() => removeProject(current, project.worktree)}
                  />
                )}
              </For>
              <button
                type="button"
                data-action="home-add-project-card"
                class="flex min-h-[180px] flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-v2-border-border-muted bg-transparent text-v2-text-text-muted transition-colors hover:border-v2-border-border-base hover:bg-v2-background-bg-layer-01 hover:text-v2-text-text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-v2-border-border-muted"
                disabled={serverUnreachable()}
                onClick={() => chooseProject(current)}
              >
                <IconV2 name="folder-add-left" size="large" class="text-v2-icon-icon-muted" />
                <span class="text-[13px] [font-weight:440]">{language.t("home.project.add")}</span>
              </button>
            </div>
          </div>
        )
      }}
    </Show>
  )
}
