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
import { Effect } from "effect"
import {
  type Component,
  createEffect,
  createMemo,
  createRenderEffect,
  createResource,
  createSignal,
  ErrorBoundary,
  For,
  type JSX,
  lazy,
  onCleanup,
  type ParentProps,
  Show,
  startTransition,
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
import { ServerConnection, ServerProvider, serverName, useServer } from "@/context/server"
import { SettingsProvider, useSettings } from "@/context/settings"
import { TabsProvider, draftHref, useTabs, type DraftTab } from "@/context/tabs"
import { SDKProvider, useSDK } from "@/context/sdk"
import { WslServersProvider } from "@/wsl/context"
import DirectoryLayout, { DirectoryDataProvider } from "@/pages/directory-layout"
import LegacyLayout from "@/pages/layout"
import NewLayout from "@/pages/layout-new"
import { ErrorPage } from "./pages/error"
import { checkServerHealth as checkServerHealthRaw } from "./utils/server-health"
import { legacySessionServer, requireServerKey, sessionHref } from "./utils/session-route"
import { pathKey } from "@/utils/path-key"

import { SessionPage, TargetSessionRouteContent } from "@/pages/session"
import { HomeComposer } from "@/pages/home-composer"
import {
  findHomeDraft,
  findMatchingHomeDraft,
  homeDraftHref,
  registerHomeWorkspace,
  resolveDraftServerConnection,
  resolveHomeDraftDirectory,
} from "@/pages/home-draft"

const NewSession = lazy(() => import("@/pages/new-session"))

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

function DraftRoute() {
  const [search] = useSearchParams<{ draftId?: string }>()
  const tabs = useTabs()
  return (
    <Show when={tabs.ready()}>
      <Show
        when={tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === search.draftId)}
        keyed
        fallback={<Navigate href="/" />}
      >
        {(draft) => <ResolvedDraftRoute draft={draft} />}
      </Show>
    </Show>
  )
}

function HomeRouteLoading() {
  return (
    <div class="flex min-h-0 w-full flex-1 items-center justify-center">
      <Splash class="h-20 w-16 animate-pulse opacity-50" />
    </div>
  )
}

function DraftScopedProviders(props: ParentProps<{ draft: DraftTab }>) {
  const global = useGlobal()
  const server = useServer()
  const conn = createMemo(() =>
    resolveDraftServerConnection(global.servers.list(), props.draft.server, server.current),
  )
  const directory = () => props.draft.directory
  const serverKey = () => props.draft.server

  return (
    <Show when={conn()} keyed fallback={<HomeRouteLoading />}>
      <ServerSDKProvider server={conn}>
        <ServerSyncProvider server={conn}>
          <DraftServerScopedProviders directory={directory}>
            <SDKProvider directory={directory}>
              <DirectoryDataProvider directory={directory} server={serverKey} draftID={props.draft.draftID}>
                <DraftProviders>{props.children}</DraftProviders>
              </DirectoryDataProvider>
            </SDKProvider>
          </DraftServerScopedProviders>
        </ServerSyncProvider>
      </ServerSDKProvider>
    </Show>
  )
}

function ResolvedDraftRoute(props: { draft: DraftTab }) {
  return (
    <Show when={`${props.draft.server}\0${props.draft.directory}`} keyed>
      <DraftScopedProviders draft={props.draft}>
        <NewSession />
      </DraftScopedProviders>
    </Show>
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
  const [search] = useSearchParams<{ draftId?: string; prompt?: string }>()
  const navigate = useNavigate()
  const tabs = useTabs()
  const global = useGlobal()
  const server = useServer()
  const layout = useLayout()
  const sync = useServerSync()

  let homeDraftAction: string | undefined

  const homeDirectory = createMemo(() => {
    const conn = server.current
    if (!conn) return ""

    const path = sync().data.path
    return resolveHomeDraftDirectory(
      conn,
      layout,
      global,
      path.home,
      path.directory || path.worktree,
    )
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
        if (layout.home.selection().server !== key) {
          layout.home.setSelection({ server: key })
        }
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
  const fetcher = platform.fetch ?? globalThis.fetch

  const [checkMode, setCheckMode] = createSignal<"blocking" | "background">("blocking")
  const [failReason, setFailReason] = createSignal<{ unauthorized?: boolean } | undefined>()

  // Drop a persisted default that no longer exists in the server list (common after
  // setting a remote as default then removing it / opening a clean session).
  createEffect(() => {
    const known = new Set(server.list.map((conn) => ServerConnection.key(conn)))
    void platform.getDefaultServer?.().then((stored) => {
      if (stored && !known.has(stored)) void platform.setDefaultServer?.(null)
    })
  })

  // Re-run the gate whenever the active server changes (e.g. switching to a remote).
  // Previously the check only ran once on mount, so a failed remote switch left the
  // home route spinning forever waiting for path bootstrap that never arrives.
  createEffect(() => {
    server.key
    setCheckMode("blocking")
    setFailReason(undefined)
  })

  // performs repeated health check with a grace period for
  // non-http connections, otherwise fails instantly
  const [startupHealthCheck, healthCheckActions] = createResource(
    () => (props.disableHealthCheck ? ("off" as const) : server.key),
    (key) =>
      key === "off"
        ? Promise.resolve(true)
        : Effect.gen(function* () {
            const current = server.current
            if (!current) return true
            const { http, type } = current

            while (true) {
              // Short timeout so a slow/unreachable remote cannot freeze the splash.
              const res = yield* Effect.promise(() =>
                checkServerHealthRaw(http, fetcher, { timeoutMs: 3_000, retryCount: 1 }),
              )
              if (res.healthy) {
                setFailReason(undefined)
                return true
              }
              setFailReason({ unauthorized: res.unauthorized === true })
              if (checkMode() === "background" || type === "http") return false
            }
          }).pipe(
            Effect.timeoutOrElse({ duration: "6 seconds", orElse: () => Effect.succeed(false) }),
            Effect.ensuring(Effect.sync(() => setCheckMode("background"))),
            Effect.runPromise,
          ),
  )
  const checking = createMemo(
    () => checkMode() === "blocking" && ["unresolved", "pending"].includes(startupHealthCheck.state),
  )
  const [startup] = createResource(async () => {
    if (!props.startup) return true
    await props.startup.catch((error) => {
      console.error("[startup] startup gate failed", error)
    })
    return true
  })
  const startupChecking = createMemo(
    () => startupHealthCheck.latest === true && ["unresolved", "pending"].includes(startup.state),
  )
  const loading = createMemo(() => checking() || startupChecking())

  return (
    <>
      <Show when={!checking()}>
        <Show
          when={startupHealthCheck.latest}
          fallback={
            <ConnectionError
              unauthorized={failReason()?.unauthorized === true}
              onRetry={() => {
                if (checkMode() === "background") void healthCheckActions.refetch()
              }}
              onServerSelected={(key) => {
                setCheckMode("blocking")
                server.setActive(key)
              }}
            />
          }
        >
          {props.children}
        </Show>
      </Show>
      <Show when={loading()}>
        <div class="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-background-base">
          <Splash class="w-16 h-20 opacity-50 animate-pulse" />
        </div>
      </Show>
    </>
  )
}

function ConnectionError(props: {
  unauthorized?: boolean
  onRetry?: () => void
  onServerSelected?: (key: ServerConnection.Key) => void
}) {
  const language = useLanguage()
  const server = useServer()
  const platform = usePlatform()
  const others = () => server.list.filter((s) => ServerConnection.key(s) !== server.key)
  const local = () => server.list.find((s) => ServerConnection.local(s))
  const name = createMemo(() => server.name || server.key)
  const serverToken = "\u0000server\u0000"
  const unreachable = createMemo(() => language.t("app.server.unreachable", { server: serverToken }).split(serverToken))

  // Slow down automatic retries — a remote that returns 401 will never recover
  // without credentials, and 1s polling feels like an endless "connecting" state.
  const timer = setInterval(() => props.onRetry?.(), props.unauthorized ? 15_000 : 3_000)
  onCleanup(() => clearInterval(timer))

  const useLocal = async () => {
    const conn = local()
    if (!conn) return
    await platform.setDefaultServer?.(null)
    props.onServerSelected?.(ServerConnection.key(conn))
  }

  return (
    <div class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base gap-6 p-6">
      <div class="flex flex-col items-center max-w-md text-center">
        <Splash class="w-12 h-15 mb-4" />
        <p class="text-14-regular text-text-base">
          {unreachable()[0]}
          <span class="text-text-strong font-medium">{name()}</span>
          {unreachable()[1]}
        </p>
        <p class="mt-1 text-12-regular text-text-weak">
          {props.unauthorized ? language.t("app.server.unauthorized") : language.t("app.server.retrying")}
        </p>
      </div>
      <Show when={local()}>
        <button
          type="button"
          class="h-9 px-4 rounded-md bg-surface-base hover:bg-surface-raised-base-hover text-14-regular text-text-strong"
          onClick={() => void useLocal()}
        >
          {language.t("app.server.useLocal")}
        </button>
      </Show>
      <Show when={others().length > 0}>
        <div class="flex flex-col gap-2 w-full max-w-sm">
          <span class="text-12-regular text-text-base text-center">{language.t("app.server.otherServers")}</span>
          <div class="flex flex-col gap-1 bg-surface-base rounded-lg p-2">
            <For each={others()}>
              {(conn) => {
                const key = ServerConnection.key(conn)
                return (
                  <button
                    type="button"
                    class="flex items-center gap-3 w-full px-3 py-2 rounded-md hover:bg-surface-raised-base-hover transition-colors text-left"
                    onClick={() => props.onServerSelected?.(key)}
                  >
                    <span class="text-14-regular text-text-strong truncate">{serverName(conn)}</span>
                  </button>
                )
              }}
            </For>
          </div>
        </div>
      </Show>
    </div>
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
      <Route path="/new-session" component={DraftRoute} />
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
