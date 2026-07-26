import "@/index.css"
import * as Sentry from "@sentry/solid"
import { I18nProvider } from "@opencode-ai/ui/context"
import { DialogProvider } from "@opencode-ai/ui/context/dialog"
import { FileComponentProvider } from "@opencode-ai/ui/context/file"
import { MarkedProvider } from "@opencode-ai/ui/context/marked"
import { File } from "@opencode-ai/session-ui/file"
import { Font } from "@opencode-ai/ui/font"
import { Splash } from "@opencode-ai/ui/logo"
import { ThemeProvider } from "@opencode-ai/ui/theme/context"
import { MetaProvider } from "@solidjs/meta"
import { type BaseRouterProps, Navigate, Route, Router, useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createRenderEffect,
  createResource,
  ErrorBoundary,
  type JSX,
  onMount,
  type ParentProps,
  Show,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import { CommandProvider, useCommand, type CommandOption } from "@/context/command"
import { CommentsProvider } from "@/context/comments"
import { FileProvider } from "@/context/file"
import { ServerSDKProvider } from "@/context/server-sdk"
import { ServerSyncProvider, useServerSync } from "@/context/server-sync"
import { GlobalProvider, useGlobal } from "@/context/global"
import { HighlightsProvider } from "@/context/highlights"
import { LanguageProvider, type Locale, useLanguage } from "@/context/language"
import { LayoutProvider, useLayout } from "@/context/layout"
import { ModelsProvider } from "@/context/models"
import { NotificationProvider } from "@/context/notification"
import { PermissionProvider } from "@/context/permission"
import { usePlatform } from "@/context/platform"
import { PromptProvider } from "@/context/prompt"
import { ServerConnection, ServerProvider, useServer, normalizeServerUrl } from "@/context/server"
import { ServerAuthProvider, useServerAuth } from "@/context/server-auth"
import { SettingsProvider, useSettings } from "@/context/settings"
import { HomeGuestComposer } from "@/pages/home-guest-composer"
import { TabsProvider, useTabs, type DraftTab } from "@/context/tabs"
import { SDKProvider, useSDK } from "@/context/sdk"
import { WslServersProvider } from "@/wsl/context"
import DirectoryLayout, { DirectoryDataProvider } from "@/pages/directory-layout"
import LegacyLayout from "@/pages/layout"
import NewLayout from "@/pages/layout-new"
import { ErrorPage } from "./pages/error"
import { legacySessionServer, requireServerKey, sessionHref } from "./utils/session-route"
import { pathKey } from "@/utils/path-key"
import { checkServerHealth } from "@/utils/server-health"
import { showServerConnectDialog } from "@/components/dialog-server-connect"
import { useDialog } from "@opencode-ai/ui/context/dialog"

import { SessionPage, TargetSessionRouteContent } from "@/pages/session"
import { HomeComposer } from "@/pages/home-composer"
import {
  findHomeDraft,
  findMatchingHomeDraft,
  homeDraftHref,
  resolveHomeDraftDirectory,
} from "@/pages/home-draft"

const SessionRoute = () => {
  const settings = useSettings()
  const params = useParams()
  const server = useServer()
  const tabs = useTabs()

  if (params.id && settings.general.newLayoutDesigns()) {
    const sessionID = params.id
    return (
      <Show when={tabs.ready()}>
        {(_) => {
          const persisted = tabs.store.filter((item) => item.type === "session")
          return <Navigate href={sessionHref(legacySessionServer(persisted, sessionID, server.key), sessionID)} />
        }}
      </Show>
    )
  }

  return <SessionPage />
}

const TargetSessionRoute = () => {
  const params = useParams<{ serverKey: string; id: string }>()
  const global = useGlobal()
  const conn = createMemo(() => {
    const key = requireServerKey(params.serverKey)
    return global.servers.list().find((item) => ServerConnection.key(item) === key)
  })

  return (
    // Owns the server-identity remount. Session changes must NOT remount this
    // subtree (SessionRouteErrorBoundary resets and createSessionLineage
    // re-resolves reactively instead); both rely on this key for server changes.
    <Show when={requireServerKey(params.serverKey)} keyed>
      <ServerSDKProvider server={conn}>
        <ServerSyncProvider server={conn}>
          <TargetSessionRouteContent />
        </ServerSyncProvider>
      </ServerSDKProvider>
    </Show>
  )
}

// Wraps the non-draft routes. They are gated on (and keyed to) the globally selected
// server via ServerKey, then provide the server-scoped shell (Permission/Layout/
// Notification/Models + the visual Layout) for that server.
function SelectedServerProviders(props: ParentProps) {
  return (
    <ServerKey>
      <ServerSDKProvider>
        <ServerSyncProvider>{props.children}</ServerSyncProvider>
      </ServerSDKProvider>
    </ServerKey>
  )
}

function LegacyServerLayout(props: ParentProps<{ serverScoped?: JSX.Element }>) {
  return (
    <SelectedServerProviders>
      <LegacyServerScopedShell serverScoped={props.serverScoped}>{props.children}</LegacyServerScopedShell>
    </SelectedServerProviders>
  )
}

function HomeRouteLoading() {
  return (
    <div class="flex min-h-0 w-full flex-1 items-center justify-center">
      <Splash class="h-20 w-16 animate-pulse opacity-50" />
    </div>
  )
}

function UiI18nBridge(props: ParentProps) {
  const language = useLanguage()
  return <I18nProvider value={{ locale: language.intl, t: language.t }}>{props.children}</I18nProvider>
}

declare global {
  interface Window {
    __OPENCODE__?: {
      deepLinks?: string[]
    }
    api?: {
      setTitlebar?: (theme: { mode: "light" | "dark" }) => Promise<void>
      exportDebugLogs?: () => Promise<string>
    }
  }
}

function QueryProvider(props: ParentProps) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnReconnect: false,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
      },
    },
  })
  return <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
}

function BodyDesignClass() {
  const settings = useSettings()

  createRenderEffect(() => {
    if (typeof document === "undefined") return

    const enabled = settings.general.newLayoutDesigns()
    document.body.toggleAttribute("data-new-layout", enabled)
    document.body.classList.toggle("text-12-regular", !enabled)
    document.body.classList.toggle("font-(family-name:--font-family-text)", enabled)
    document.body.classList.toggle("text-[13px]", enabled)
    document.body.classList.toggle("font-[440]", enabled)
  })

  return null
}

// Server-agnostic providers shared across every route. These live in the shared
// shell (router root) so they stay mounted regardless of the active server/route.
function SharedProviders(props: ParentProps) {
  return (
    <>
      <BodyDesignClass />
      <CommandProvider>
        <DesktopCommands />
        <HighlightsProvider>{props.children}</HighlightsProvider>
      </CommandProvider>
    </>
  )
}

function DesktopCommands() {
  const command = useCommand()
  const language = useLanguage()
  const platform = usePlatform()

  command.register("desktop", () => {
    const commands: CommandOption[] = []
    if (platform.platform === "desktop" && platform.exportDebugLogs) {
      commands.push({
        id: "logs.export",
        title: "Export logs",
        category: language.t("command.category.settings"),
        onSelect: () => {
          void platform.exportDebugLogs?.()
        },
      })
    }
    return commands
  })

  return null
}

// Server-scoped providers shared by the legacy shell and the top-level new shell.
type ServerScopedShellProps = ParentProps<{
  directory?: () => string | undefined
  sessionID?: () => string | undefined
  serverScoped?: JSX.Element
}>

function ServerScopedProviders(props: ServerScopedShellProps) {
  return (
    <PermissionProvider directory={props.directory}>
      <LayoutProvider>
        {props.serverScoped}
        <ModelsProvider directory={props.directory}>{props.children}</ModelsProvider>
      </LayoutProvider>
    </PermissionProvider>
  )
}

function LegacyServerScopedShell(props: ServerScopedShellProps) {
  return (
    <ServerScopedProviders directory={props.directory} sessionID={props.sessionID} serverScoped={props.serverScoped}>
      <LegacyLayout>{props.children}</LegacyLayout>
    </ServerScopedProviders>
  )
}

function NewAppLayout(props: ParentProps<{ serverScoped?: JSX.Element }>) {
  return (
    <SelectedServerProviders>
      <ServerScopedProviders serverScoped={props.serverScoped}>
        <NewLayout>{props.children}</NewLayout>
      </ServerScopedProviders>
    </SelectedServerProviders>
  )
}

function HomeRoute() {
  const settings = useSettings()

  return (
    <Show
      when={settings.general.newLayoutDesigns()}
      fallback={
        <SelectedServerProviders>
          <ServerScopedProviders>
            <NewLayout>
              <HomeRouteContent />
            </NewLayout>
          </ServerScopedProviders>
        </SelectedServerProviders>
      }
    >
      <HomeRouteContent />
    </Show>
  )
}

function HomeRouteContent() {
  const auth = useServerAuth()
  const server = useServer()
  const platform = usePlatform()
  const dialog = useDialog()

  onMount(() => {
    void (async () => {
      try {
        await server.ready.promise

        // Prefer the page-origin server. Never probe a stuck localhost entry when the
        // UI itself is served from a real host (nginx).
        const origin = normalizeServerUrl(typeof location !== "undefined" ? location.origin : "")
        const pageIsLoopback =
          typeof location !== "undefined" &&
          (location.hostname === "localhost" ||
            location.hostname === "127.0.0.1" ||
            location.hostname === "[::1]")
        const preferred =
          (origin &&
            server.list.find((conn) => normalizeServerUrl(conn.http.url) === origin)) ||
          (pageIsLoopback ? server.list.find((conn) => ServerConnection.local(conn)) : undefined) ||
          server.current
        if (!preferred) return

        const key = ServerConnection.key(preferred)
        if (server.key !== key) server.setActive(key)

        const result = await checkServerHealth(preferred.http, platform.fetch ?? globalThis.fetch, {
          timeoutMs: 8_000,
          retryCount: 1,
        })
        if (result.healthy) {
          auth.connect()
          return
        }
        if (result.unauthorized) {
          showServerConnectDialog(dialog)
        }
      } finally {
        auth.finishBoot()
      }
    })()
  })

  return (
    <Show when={!auth.booting()} fallback={<HomeRouteLoading />}>
      <Show when={auth.connected() ? auth.generation() : 0} keyed fallback={<HomeGuestComposer />}>
        <HomeRouteConnectedContent />
      </Show>
    </Show>
  )
}

function HomeRouteConnectedContent() {
  const [search] = useSearchParams<{ draftId?: string; prompt?: string }>()
  const navigate = useNavigate()
  const tabs = useTabs()
  const global = useGlobal()
  const server = useServer()
  const layout = useLayout()
  const sync = useServerSync()
  const auth = useServerAuth()
  const dialog = useDialog()

  let homeDraftAction: string | undefined
  let recovered = false

  const homeDirectory = createMemo(() => {
    const conn = server.current
    if (!conn) return ""

    const path = sync().data.path
    const fromPath = resolveHomeDraftDirectory(
      conn,
      layout,
      global,
      path.home,
      path.directory || path.worktree,
    )
    if (fromPath) return fromPath

    // /path can lag behind /global/health under nginx; fall back so home can mount.
    return sync().data.project.find((project) => !!project.worktree)?.worktree ?? ""
  })

  // Only leave the connected shell when the backend is confirmed down/unauthorized.
  // Do NOT disconnect just because path/home is still empty — that raced the first
  // bootstrap and bounced healthy nginx deploys back to the guest composer.
  createEffect(() => {
    if (recovered || !auth.connected() || !tabs.ready()) return

    const conn = server.current
    if (!conn) return
    const health = global.servers.health[ServerConnection.key(conn)]
    if (health?.healthy !== false) return

    recovered = true
    auth.disconnect()
    if (health.unauthorized) showServerConnectDialog(dialog)
  })

  const draft = createMemo(() => {
    if (!tabs.ready()) return

    const byID = findHomeDraft(tabs.store, search.draftId)
    if (byID) return byID

    const conn = server.current
    if (!conn) return

    const directory = homeDirectory()
    if (!directory) return

    return findMatchingHomeDraft(tabs.store, ServerConnection.key(conn), directory)
  })

  const draftScope = createMemo(() => {
    const current = draft()
    if (!current) return
    return current.draftID
  })

  createEffect(() => {
    if (!tabs.ready()) return

    const draftID = search.draftId
    const conn = server.current
    if (!conn) return

    const key = ServerConnection.key(conn)
    const directory = homeDirectory()

    if (draftID) {
      const byID = findHomeDraft(tabs.store, draftID)
      if (!byID) {
        const invalidKey = `invalid:${draftID}`
        if (homeDraftAction === invalidKey) return
        homeDraftAction = invalidKey
        queueMicrotask(() => {
          if (findHomeDraft(tabs.store, draftID)) return
          const href = search.prompt ? `/?prompt=${encodeURIComponent(search.prompt)}` : "/"
          navigate(href, { replace: true })
        })
        return
      }

      if (byID.server !== key) {
        const mismatchKey = `server:${key}\0${draftID}`
        if (homeDraftAction === mismatchKey) return
        homeDraftAction = mismatchKey
        // Drop the previous server's draft/selection so the new server's home
        // can mount. Keeping selection.directory from the old server caused
        // switches to bounce into a project draft instead of home.
        layout.home.setSelection({ server: key })
        const href = search.prompt ? `/?prompt=${encodeURIComponent(search.prompt)}` : "/"
        navigate(href, { replace: true })
        return
      }

      const selection = layout.home.selection()
      if (
        selection.server === key &&
        selection.directory &&
        pathKey(selection.directory) !== pathKey(byID.directory)
      ) {
        const projectDraft = findMatchingHomeDraft(tabs.store, key, selection.directory)
        if (projectDraft && projectDraft.draftID !== draftID) {
          const redirectKey = `selection:${projectDraft.draftID}`
          if (homeDraftAction === redirectKey) return
          homeDraftAction = redirectKey
          const href = search.prompt
            ? `${homeDraftHref(projectDraft.draftID)}&prompt=${encodeURIComponent(search.prompt)}`
            : homeDraftHref(projectDraft.draftID)
          navigate(href, { replace: true })
          return
        }

        if (!projectDraft) {
          const createKey = `create:${key}\0${pathKey(selection.directory)}`
          if (homeDraftAction === createKey) return
          homeDraftAction = createKey
          tabs.newDraft({ server: key, directory: selection.directory }, search.prompt)
          return
        }
      }

      homeDraftAction = undefined
      return
    }

    homeDraftAction = undefined

    if (!directory) return

    let selection = layout.home.selection()
    if (selection.server !== key) {
      layout.home.setSelection({ server: key })
      selection = { server: key }
    }

    if (
      selection.server === key &&
      selection.directory &&
      pathKey(selection.directory) !== pathKey(directory)
    ) {
      const projectDraft = findMatchingHomeDraft(tabs.store, key, selection.directory)
      if (projectDraft) {
        const redirectKey = `redirect:${projectDraft.draftID}`
        if (homeDraftAction === redirectKey) return
        homeDraftAction = redirectKey
        const href = search.prompt
          ? `${homeDraftHref(projectDraft.draftID)}&prompt=${encodeURIComponent(search.prompt)}`
          : homeDraftHref(projectDraft.draftID)
        navigate(href, { replace: true })
        return
      }
    }

    const existing = findMatchingHomeDraft(tabs.store, key, directory)
    if (existing) {
      const redirectKey = `redirect:${existing.draftID}`
      if (homeDraftAction === redirectKey) return
      homeDraftAction = redirectKey
      const href = search.prompt
        ? `${homeDraftHref(existing.draftID)}&prompt=${encodeURIComponent(search.prompt)}`
        : homeDraftHref(existing.draftID)
      navigate(href, { replace: true })
      return
    }

    const alreadyCreating = tabs.store.some(
      (tab): tab is DraftTab =>
        tab.type === "draft" && tab.server === key && pathKey(tab.directory) === pathKey(directory),
    )
    if (alreadyCreating) return

    const createKey = `create:${key}\0${pathKey(directory)}`
    if (homeDraftAction === createKey) return
    homeDraftAction = createKey
    tabs.newDraft({ server: key, directory }, search.prompt)
  })

  return (
    <Show when={tabs.ready()} fallback={<HomeRouteLoading />}>
      <Show when={draftScope()} keyed fallback={<HomeRouteLoading />}>
        {() => {
          const current = draft()
          if (!current) return null
          const draftDirectory = () => draft()?.directory ?? current.directory
          const draftServer = () => draft()?.server ?? current.server
          return (
            <SDKProvider directory={draftDirectory}>
              <DirectoryDataProvider
                directory={draftDirectory}
                server={draftServer}
                draftID={current.draftID}
              >
                <DraftProviders>
                  <div class="flex min-h-0 w-full flex-1 flex-col">
                    <HomeComposer />
                  </div>
                </DraftProviders>
              </DirectoryDataProvider>
            </SDKProvider>
          )
        }}
      </Show>
    </Show>
  )
}

function DraftServerScopedProviders(props: ParentProps<{ directory?: () => string | undefined }>) {
  return (
    <PermissionProvider directory={props.directory}>
      <ModelsProvider directory={props.directory}>{props.children}</ModelsProvider>
    </PermissionProvider>
  )
}

// The draft page only renders the prompt composer, so it drops TerminalProvider.
// FileProvider and CommentsProvider stay because PromptInput uses file search and comment context.
function DraftProviders(props: ParentProps) {
  return (
    <FileProvider>
      <PromptProvider>
        <CommentsProvider>{props.children}</CommentsProvider>
      </PromptProvider>
    </FileProvider>
  )
}

export function AppBaseProviders(props: ParentProps<{ locale?: Locale }>) {
  return (
    <MetaProvider>
      <Font />
      <ThemeProvider
        onThemeApplied={(_, mode) => {
          void window.api?.setTitlebar?.({ mode })
        }}
      >
        <LanguageProvider locale={props.locale}>
          <UiI18nBridge>
            <ErrorBoundary
              fallback={(error) => {
                Sentry.captureException(error)
                return <ErrorPage error={error} />
              }}
            >
              <QueryProvider>
                <WslServersProvider>
                  <DialogProvider>
                    <MarkedProvider>
                      <FileComponentProvider component={File}>{props.children}</FileComponentProvider>
                    </MarkedProvider>
                  </DialogProvider>
                </WslServersProvider>
              </QueryProvider>
            </ErrorBoundary>
          </UiI18nBridge>
        </LanguageProvider>
      </ThemeProvider>
    </MetaProvider>
  )
}

function ConnectionGate(props: ParentProps<{ disableHealthCheck?: boolean; startup?: Promise<void> }>) {
  const server = useServer()
  const platform = usePlatform()

  // Drop a persisted default that no longer exists in the server list (common after
  // setting a remote as default then removing it / opening a clean session).
  createEffect(() => {
    const known = new Set(server.list.map((conn) => ServerConnection.key(conn)))
    void platform.getDefaultServer?.().then((stored) => {
      if (stored && !known.has(stored)) void platform.setDefaultServer?.(null)
    })
  })

  // Deferred login verifies health in the connect dialog; skip the startup gate so
  // flipping connected never unmounts the router (which previously required a refresh).
  const [startup] = createResource(async () => {
    if (!props.startup) return true
    await props.startup.catch((error) => {
      console.error("[startup] startup gate failed", error)
    })
    return true
  })
  const loading = createMemo(() => ["unresolved", "pending"].includes(startup.state))

  return (
    <>
      {props.children}
      <Show when={loading()}>
        <div class="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-background-base">
          <Splash class="w-16 h-20 opacity-50 animate-pulse" />
        </div>
      </Show>
    </>
  )
}

function ServerKey(props: ParentProps) {
  const server = useServer()
  return (
    <Show when={server.key} keyed>
      {props.children}
    </Show>
  )
}

export function AppInterface(props: {
  children?: JSX.Element
  defaultServer: ServerConnection.Key
  canonicalLocalServer?: ServerConnection.Key
  servers?: Array<ServerConnection.Any>
  router?: Component<BaseRouterProps>
  disableHealthCheck?: boolean
  startup?: Promise<void>
  serverScoped?: JSX.Element
}) {
  // The visual new layout lives in the router root so it remains mounted across
  // route changes. Draft and session routes override only their server-bound data
  // providers beneath it.
  const ServerShell = (shellProps: ParentProps) => (
    <QueryProvider>
      <SharedProviders>
        {props.children}
        {shellProps.children}
      </SharedProviders>
    </QueryProvider>
  )

  return (
    <ServerProvider
      defaultServer={props.defaultServer}
      canonicalLocalServer={props.canonicalLocalServer}
      servers={props.servers}
    >
      <ServerAuthProvider>
        <GlobalProvider>
          <SettingsProvider>
            <ConnectionGate disableHealthCheck={props.disableHealthCheck} startup={props.startup}>
              <Show when={useSettings().general.newLayoutDesigns().toString()} keyed>
                <Dynamic
                  component={props.router ?? Router}
                  root={(routerProps) => (
                    <TabsProvider>
                      <NotificationProvider>
                        <ServerShell>
                          <Show when={useSettings().general.newLayoutDesigns()} fallback={routerProps.children}>
                            <NewAppLayout serverScoped={props.serverScoped}>{routerProps.children}</NewAppLayout>
                          </Show>
                        </ServerShell>
                      </NotificationProvider>
                    </TabsProvider>
                  )}
                >
                  <Routes serverScoped={props.serverScoped} />
                </Dynamic>
              </Show>
            </ConnectionGate>
          </SettingsProvider>
        </GlobalProvider>
      </ServerAuthProvider>
    </ServerProvider>
  )
}

function Routes(props: { serverScoped?: JSX.Element }) {
  const settings = useSettings()

  return (
    <>
      <Route
        component={(routeProps) => (
          <LegacyServerLayout serverScoped={props.serverScoped}>{routeProps.children}</LegacyServerLayout>
        )}
      >
        <Route path="/:dir" component={DirectoryLayout}>
          <Route path="/" component={() => <Navigate href="session" />} />
          <Route path="/session/:id?" component={SessionRoute} />
        </Route>
      </Route>
      <Route path="/" component={HomeRoute} />
      <Show when={settings.general.newLayoutDesigns()}>
        <Route path="/:dir/session/:id" component={LegacyTargetSessionRoute} />
      </Show>
      <Route path="/new-session" component={() => <Navigate href="/" />} />
      <Route path="/server/:serverKey/session/:id" component={TargetSessionRoute} />
    </>
  )
}

function LegacyTargetSessionRoute() {
  const server = useServer()
  const tabs = useTabs()
  const params = useParams<{ id: string }>()

  return (
    <Show when={tabs.ready()}>
      <Navigate
        href={sessionHref(
          legacySessionServer(
            tabs.store.filter((item) => item.type === "session"),
            params.id,
            server.key,
          ),
          params.id,
        )}
      />
    </Show>
  )
}
