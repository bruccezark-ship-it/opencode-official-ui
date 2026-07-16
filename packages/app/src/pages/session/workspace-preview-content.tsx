import { createEffect, createMemo, createResource, createSignal, For, onCleanup, onMount, Show, untrack, on } from "solid-js"
import { createStore } from "solid-js/store"
import { useParams } from "@solidjs/router"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { Icon } from "@opencode-ai/ui/v2/icon"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"
import { DropdownMenu } from "@opencode-ai/ui/dropdown-menu"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useLocal } from "@/context/local"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { useServerSync } from "@/context/server-sync"

import { showToast } from "@/utils/toast"
import { getConfiguredServerHost, resolveWorkspacePreviewUrl } from "@/utils/dev-preview-url"

import { ensurePreviewDevServer, stopPreviewDevServer, type PreviewStartError } from "@/pages/session/preview-runner"
import { useSessionLayout } from "@/pages/session/session-layout"

import { fileText, loadProjectStructure, packagePathFromWorktree, relativePathFromTo } from "@/pages/session/preview-structure"

import {

  buildPreviewUrl,

  normalizePreviewUrl,

  resolvePreviewHost,

  probePreviewUrl,

  resolvePreviewTarget,

  sanitizePreviewUrl,

} from "@/pages/session/preview-url"

import {
  previewPhaseMessageKey,
  resolvePreviewStartPlan,
  type PreviewRunPhase,
} from "@/pages/session/preview-project"

import {
  PREVIEW_SELECT_CHOOSE_LAYER,
  PREVIEW_SELECT_DISABLE,
  PREVIEW_SELECT_ELEMENT,
  PREVIEW_SELECT_ENABLE,
  PREVIEW_SELECT_LAYERS,
  PREVIEW_SELECT_PING,
  PREVIEW_SELECT_READY,
  locSpanFromSource,
  resolvePreviewSourceFiles,
  resolveSelectionSourceFiles,
  type PreviewElementInfo,
  type PreviewElementSelection,
} from "@/pages/session/preview-element-select"
import { canSupportPreviewSelect, ensurePreviewSelectDeployed } from "@/pages/session/preview-select-deploy"
import { requestAgentStartPreviewServer } from "@/pages/session/preview-agent-start"
import { normalizeDeployDirectory } from "@/pages/session/preview-write-host-files"
import { resolveDeployCliScriptFromConnection, resolveDeployPtyAuth } from "@/pages/session/cos-deploy"
import { PreviewSelectLayerPicker } from "@/pages/session/preview-select-layer-picker"
import {
  applyRefinedLocToElement,
  extractSourceSnippet,
  refineLocSpanFromAst,
} from "@/pages/session/preview-ast-refine"
import { enrichSourceWithLoc, isPreciseConfidence } from "@/pages/session/preview-source-map"
import { jumpToPreviewLoc } from "@/pages/session/preview-loc-jump"
import { useFile } from "@/context/file"

const PREVIEW_SELECT_READY_TIMEOUT_MS = 8_000
const PREVIEW_SELECT_READY_RETRY_MS = 1_500

function waitForPreviewSelectReady(input: {
  frame: HTMLIFrameElement | undefined
  timeoutMs?: number
}) {
  const frame = input.frame
  if (!frame?.contentWindow) return Promise.resolve(false)

  return new Promise<boolean>((resolve) => {
    let done = false
    let pingTimer: ReturnType<typeof setInterval> | undefined

    const finish = (value: boolean) => {
      if (done) return
      done = true
      window.removeEventListener("message", onMessage)
      clearTimeout(timer)
      if (pingTimer) clearInterval(pingTimer)
      resolve(value)
    }

    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return
      const data = event.data
      if (!data || typeof data !== "object") return
      if (data.type !== PREVIEW_SELECT_READY) return
      finish(true)
    }

    const ping = () => {
      try {
        frame.contentWindow?.postMessage({ type: PREVIEW_SELECT_PING }, "*")
      } catch {
        // ignore cross-origin access errors until the frame is ready
      }
    }

    window.addEventListener("message", onMessage)
    const timer = setTimeout(() => finish(false), input.timeoutMs ?? PREVIEW_SELECT_READY_TIMEOUT_MS)
    ping()
    pingTimer = setInterval(ping, 250)
  })
}

function waitForIframeLoad(frame: HTMLIFrameElement | undefined) {
  if (!frame) return Promise.resolve()
  if (frame.contentDocument?.readyState === "complete") return Promise.resolve()

  return new Promise<void>((resolve) => {
    const onLoad = () => {
      frame.removeEventListener("load", onLoad)
      resolve()
    }
    frame.addEventListener("load", onLoad)
  })
}

import { Persist, persisted } from "@/utils/persist"

const PROBE_INTERVAL_MS = 3000

export function WorkspacePreviewContent(props: {
  detectedUrl?: () => string | undefined
  detectedManual?: () => boolean
  onUrlCommit?: (url: string, manual: boolean) => void
}) {
  const language = useLanguage()
  const layout = useLayout()
  const local = useLocal()
  const platform = usePlatform()
  const dialog = useDialog()
  const { workspaceKey, tabs } = useSessionLayout()
  const params = useParams<{ id?: string }>()
  const sync = useSync()
  const serverSync = useServerSync()
  const server = useServer()
  const file = useFile()

  const sdk = useSDK()

  const serverSDK = useServerSDK()

  const previewSelection = layout.previewElementSelection(() => params.id)
  const previewSelectMode = layout.previewSelectMode(() => params.id)

  const [pickFromLayers, setPickFromLayers] = createSignal(false)
  const [layerCandidates, setLayerCandidates] = createSignal<PreviewElementInfo[] | undefined>()
  const [deployingSelect, setDeployingSelect] = createSignal(false)
  const [preparingSelect, setPreparingSelect] = createSignal(false)
  const [publishedDomains, setPublishedDomains] = createSignal<
    Array<{ domain: string; url: string; cosPath: string; publishedAt: string }>
  >([])
  const [domainsLoading, setDomainsLoading] = createSignal(false)
  let previewFrame: HTMLIFrameElement | undefined



  const [store, setStore] = persisted(

    Persist.serverWorkspace(serverSDK().scope, sdk().directory, "preview-url"),

    createStore({

      override: "" as string,

      ptyId: "" as string,

      previewUrl: "" as string,

    }),

  )



  const [draft, setDraft] = createSignal("")

  const [reloadKey, setReloadKey] = createSignal(0)

  const [reachable, setReachable] = createSignal<boolean | undefined>()

  const [draftTouched, setDraftTouched] = createSignal(false)

  const [phase, setPhase] = createSignal<PreviewRunPhase>("idle")

  const [startError, setStartError] = createSignal<PreviewStartError | undefined>()

  const [startToken, setStartToken] = createSignal(0)

  const [autoStart, setAutoStart] = createSignal(true)

  const [stopping, setStopping] = createSignal(false)

  const readFile = async (path: string) => {
    try {
      const result = await sdk().client.file.read({ path })
      return fileText(result.data)
    } catch {
      return undefined
    }
  }



  const listFiles = async (path: string) => {

    const result = await sdk().client.file.list({ path })

    return result.data ?? []

  }



  const worktree = createMemo(() => sync().data.path?.worktree ?? sdk().directory)

  const worktreeRootDir = createMemo(() => relativePathFromTo(sdk().directory, worktree()))

  const sdkPackagePath = createMemo(() => packagePathFromWorktree(worktree(), sdk().directory))



  const isSdkWorktree = () =>
    normalizeDeployDirectory(worktree()) === normalizeDeployDirectory(sdk().directory)

  const readWorktreeFile = async (path: string) => {
    try {
      if (isSdkWorktree()) return await readFile(path)

      const result = await sdk().client.file.read({ directory: worktree(), path })

      return fileText(result.data)
    } catch {
      return undefined
    }
  }

  const listWorktreeFiles = async (path: string) => {
    if (isSdkWorktree()) return listFiles(path)

    const result = await sdk().client.file.list({ directory: worktree(), path })

    return result.data ?? []
  }

  const [projectStructure, { refetch: refetchStructure }] = createResource(

    () => `${serverSDK().scope}\0${sdk().directory}\0${worktree()}`,

    () =>
      loadProjectStructure(readFile, listFiles, {
        worktreeRootDir: worktreeRootDir(),
        sdkPackagePath: sdkPackagePath(),
        readWorktree: readWorktreeFile,
        listWorktree: listWorktreeFiles,
      }),

  )



  const previewHost = createMemo(() => resolvePreviewHost(sdk().url, getConfiguredServerHost()))

  const remoteHost = createMemo(() => previewHost() !== "localhost")

  const alignPreviewUrl = (raw: string) => {
    const normalized = normalizePreviewUrl(raw)
    if (!normalized) return ""
    const aligned = resolveWorkspacePreviewUrl({
      raw: normalized,
      serverUrl: sdk().url,
      serverHost: getConfiguredServerHost(),
    })
    return sanitizePreviewUrl(aligned ?? normalized)
  }



  const previewTarget = createMemo(() => {

    const structure = projectStructure()

    if (!structure || structure.kind === "unknown") return

    return resolvePreviewTarget({

      kind: structure.kind,

      packageJson: structure.packageJson,

      viteConfig: structure.viteConfig,

      host: previewHost(),

      rootFiles: structure.rootFiles,

    })

  })



  const startPlan = createMemo(() => {

    const structure = projectStructure()

    const preview = previewTarget()

    if (!structure || !preview) return

    return resolvePreviewStartPlan({

      structure,

      host: previewHost(),

      remote: remoteHost(),

      preview,

    })

  })



  const activeUrl = createMemo(() => {
    const override = alignPreviewUrl(store.override)
    if (override) return override

    const resolved = alignPreviewUrl(store.previewUrl)
    if (resolved) return resolved

    const detected = props.detectedUrl?.()
    if (detected && !props.detectedManual?.()) {
      const sanitized = alignPreviewUrl(detected)
      if (sanitized) return sanitized
    }

    if (!startPlan()) return ""

    return alignPreviewUrl(previewTarget()?.url ?? "")
  })



  createEffect(() => {

    if (draftTouched()) return

    const url = activeUrl()

    if (url) setDraft(url)

  })



  createEffect(() => {

    const url = activeUrl()

    if (!url) {

      setReachable(undefined)

      return

    }



    let cancelled = false

    const check = async () => {

      const ok = await probePreviewUrl(url)

      if (!cancelled) setReachable(ok)

    }



    void check()

    const timer = setInterval(() => {

      void check()

    }, PROBE_INTERVAL_MS)



    onCleanup(() => {

      cancelled = true

      clearInterval(timer)

    })

  })



  createEffect(() => {

    if (store.override) {

      setPhase("idle")

      return

    }



    if (!autoStart()) return



    const plan = startPlan()

    const structure = projectStructure()

    if (!plan || !structure || projectStructure.loading) return

    startToken()

    setStartError(undefined)



    const abort = new AbortController()

    const ptyId = untrack(() => store.ptyId) || undefined

    const storedUrl = untrack(() => store.previewUrl) || undefined

    void (async () => {
      let selectInjected = false

      if (canSupportPreviewSelect(structure)) {
        setPreparingSelect(true)
        try {
          const deployed = await ensurePreviewSelectDeployed({
            client: sdk().client,
            directory: sdk().directory,
            worktree: worktree(),
            structure,
            readFile: readWorktreeFile,
            serverRunning: false,
            worktreeScoped: !isSdkWorktree(),
          })

          if (abort.signal.aborted) return

          if (!deployed.ok) {
            console.error("[session-preview] preview select pre-deploy failed:", deployed.reason, deployed)
            const title =
              deployed.reason === "missing-entry"
                ? language.t("session.preview.select.missingEntry")
                : language.t("session.preview.select.deployFailed")
            showToast({
              variant: "warning",
              title,
              description:
                "message" in deployed && deployed.message
                  ? deployed.message
                  : deployed.reason === "picker-unavailable"
                    ? language.t("session.preview.select.pickerNotLoaded")
                    : deployed.reason,
            })
          } else {
            selectInjected = true
            if (deployed.needsServerRestart && ptyId) {
              await stopPreviewDevServer({
                client: sdk().client,
                ptyId,
                directory: sdk().directory,
              })
              if (untrack(() => store.ptyId)) setStore("ptyId", "")
            }
          }
        } catch (error) {
          console.error("[session-preview] failed to pre-deploy preview select", error)
        } finally {
          if (!abort.signal.aborted) setPreparingSelect(false)
        }
      }

      if (abort.signal.aborted) return

      let startFailure: PreviewStartError | undefined

      const ready = await ensurePreviewDevServer({

        client: sdk().client,

        plan,

        serverUrl: sdk().url,

        directory: sdk().directory,

        ptyId: abort.signal.aborted ? undefined : untrack(() => store.ptyId) || undefined,

        storedUrl,

        signal: abort.signal,

        onPhase: setPhase,

        onPtyId: (next) => {

          if (untrack(() => store.ptyId) !== next) setStore("ptyId", next)

        },

        onResolvedUrl: (url) => {

          if (untrack(() => store.previewUrl) !== url) setStore("previewUrl", url)

        },

        resolvePlanWithPort: (port) => {

          const preview = resolvePreviewTarget({

            kind: structure.kind,

            packageJson: structure.packageJson,

            viteConfig: structure.viteConfig,

            host: previewHost(),

            rootFiles: structure.rootFiles,

          })

          if (!preview) return plan

          return (

            resolvePreviewStartPlan({

              structure,

              host: previewHost(),

              remote: remoteHost(),

              preview: { url: buildPreviewUrl(previewHost(), port), port },

            }) ?? plan

          )

        },

        onError: (error) => {
          startFailure = error
          setStartError(error)
        },

      })

      if (abort.signal.aborted) return

      if (!ready && selectInjected) {
        const sessionID = params.id
        const model = local.model.current()
        const agent = local.agent.current()?.name
        if (sessionID && agent && model) {
          const sent = await requestAgentStartPreviewServer({
            client: sdk().client,
            sync: sync(),
            serverSync: serverSync(),
            sessionID,
            sessionDirectory: sdk().directory,
            plan,
            error: startFailure,
            agent,
            model: { providerID: model.provider.id, modelID: model.id },
            variant: local.model.selected(),
            t: language.t,
          }).catch((error) => {
            console.error("[session-preview] failed to request agent start preview server", error)
            return false
          })

          if (sent) {
            showToast({
              variant: "info",
              title: language.t("session.preview.agentStartRequested"),
            })
          }
        }
      }

      if (ready) setReloadKey((key) => key + 1)
    })()



    onCleanup(() => abort.abort())

  })



  const commitUrl = () => {
    const next = alignPreviewUrl(draft())
    if (!next) return

    setStore("override", next)

    setDraft(next)

    setDraftTouched(false)

    setPhase("idle")

    setReloadKey((key) => key + 1)

    props.onUrlCommit?.(next, true)
  }



  const resetUrl = () => {

    setStore("override", "")

    setDraftTouched(false)

    setAutoStart(true)

    setStartToken((token) => token + 1)

    setReloadKey((key) => key + 1)

  }



  const refresh = () => {

    void refetchStructure()

    setAutoStart(true)

    setStartToken((token) => token + 1)

    setReloadKey((key) => key + 1)

  }

  const stopServer = async () => {

    if (stopping()) return

    setStopping(true)

    await stopPreviewDevServer({

      client: sdk().client,

      ptyId: store.ptyId || undefined,

      directory: sdk().directory,

    })

    layout.workspacePreview(workspaceKey()).clear()

    setStore("ptyId", "")

    setStore("previewUrl", "")

    setAutoStart(false)

    setPhase("idle")

    setReachable(false)

    setStartError(undefined)

    setReloadKey((key) => key + 1)

    setStopping(false)

  }

  onCleanup(() => {
    void stopPreviewDevServer({
      client: sdk().client,
      ptyId: store.ptyId || undefined,
      directory: sdk().directory,
    })
    layout.workspacePreview(workspaceKey()).clear()
  })



  const openExternal = () => {
    const url = activeUrl()
    if (!url) return
    platform.openLink(url)
  }

  const deployCtx = createMemo(() => {
    const serverUrl = sdk().url
    const connection = server.current
    return {
      client: sdk().client,
      serverUrl,
      directory: sdk().directory,
      projectRoot: worktree(),
      cliScript: resolveDeployCliScriptFromConnection(connection),
      ...resolveDeployPtyAuth(connection, serverUrl),
    }
  })

  const openCosPublish = () => {
    const root = worktree()
    void import("@/components/dialog-cos-publish").then((module) => {
      dialog.show(() => <module.DialogCosPublish projectRoot={root} />)
    })
  }

  async function loadPublishedDomains() {
    setDomainsLoading(true)
    try {
      const { fetchDomainRegistry } = await import("@/pages/session/cos-deploy")
      const data = await fetchDomainRegistry(deployCtx())
      setPublishedDomains(data.domains)
    } catch {
      setPublishedDomains([])
    } finally {
      setDomainsLoading(false)
    }
  }

  const openCosUndeploy = (domain: string) => {
    const root = worktree()
    void import("@/components/dialog-cos-undeploy").then((module) => {
      dialog.show(() => (
        <module.DialogCosUndeploy
          projectRoot={root}
          domain={domain}
          onComplete={() => void loadPublishedDomains()}
        />
      ))
    })
  }

  const gitflowProjectRelative = createMemo(() => {
    const structure = projectStructure()
    if (!structure || structure.kind !== "node") return ""
    const path = structure.packagePath || structure.rootDir || ""
    return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
  })

  const gitflowProjectRoot = createMemo(() => {
    const relative = gitflowProjectRelative()
    const root = worktree()
    return relative ? `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/${relative}` : root
  })

  const canGitflow = createMemo(() => {
    const structure = projectStructure()
    return structure?.kind === "node" && !projectStructure.loading
  })

  const openGitflow = () => {
    const root = gitflowProjectRoot()
    const relative = gitflowProjectRelative()
    void import("@/components/dialog-gitflow").then((module) => {
      dialog.show(() => (
        <module.DialogGitflow
          projectRoot={root}
          projectRelativeDir={relative || undefined}
          readFile={readWorktreeFile}
          listFiles={listWorktreeFiles}
        />
      ))
    })
  }

  const statusKey = createMemo(() => previewPhaseMessageKey(phase()))

  const showIframe = createMemo(() => {
    const url = activeUrl()
    if (!url) return false
    const detected = props.detectedUrl?.()
    const external =
      Boolean(store.override) ||
      Boolean(detected && !props.detectedManual?.() && !store.previewUrl && !autoStart())
    if (external) return reachable() === true
    if (previewSelectMode.active() || deployingSelect()) return phase() === "ready"
    return phase() === "ready"
  })

  const notifyPicker = () => {
    if (!previewSelectMode.active()) return
    const frame = previewFrame?.contentWindow
    if (!frame) return
    frame.postMessage({ type: PREVIEW_SELECT_ENABLE, pickFromLayers: pickFromLayers() }, "*")
  }

  const reloadPreviewFrame = async () => {
    setReloadKey((key) => key + 1)
    await waitForIframeLoad(previewFrame)
  }

  const activatePicker = async () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      notifyPicker()
      await new Promise((resolve) => setTimeout(resolve, 80))
    }
  }

  const exitSelectMode = () => {
    previewFrame?.contentWindow?.postMessage({ type: PREVIEW_SELECT_DISABLE }, "*")
    previewSelectMode.set(false)
    setLayerCandidates(undefined)
  }

  const deployPreviewSelect = (input?: { forceRefresh?: boolean }) =>
    ensurePreviewSelectDeployed({
      client: sdk().client,
      directory: sdk().directory,
      worktree: worktree(),
      structure: projectStructure()!,
      readFile: readWorktreeFile,
      serverRunning: Boolean(store.ptyId) && phase() === "ready",
      worktreeScoped: !isSdkWorktree(),
      forceRefresh: input?.forceRefresh,
    })

  const waitForPickerReady = async () => {
    let ready = await waitForPreviewSelectReady({
      frame: previewFrame,
      timeoutMs: PREVIEW_SELECT_READY_RETRY_MS,
    })
    if (!ready) {
      await reloadPreviewFrame()
      ready = await waitForPreviewSelectReady({
        frame: previewFrame,
        timeoutMs: PREVIEW_SELECT_READY_TIMEOUT_MS,
      })
    }
    if (!ready) {
      await reloadPreviewFrame()
      ready = await waitForPreviewSelectReady({
        frame: previewFrame,
        timeoutMs: PREVIEW_SELECT_READY_TIMEOUT_MS,
      })
    }
    return ready
  }

  const enterSelectMode = async () => {
    if ((!showIframe() && !activeUrl()) || deployingSelect()) return
    const structure = projectStructure()
    if (!canSupportPreviewSelect(structure)) {
      showToast({
        variant: "error",
        title: language.t("session.preview.select.unavailable"),
      })
      return
    }

    setDeployingSelect(true)
    let enabled = false
    try {
      let deployed = await deployPreviewSelect()

      if (!deployed.ok) {
        const title =
          deployed.reason === "missing-entry"
            ? language.t("session.preview.select.missingEntry")
            : deployed.reason === "unsupported"
              ? language.t("session.preview.select.unavailable")
              : language.t("session.preview.select.deployFailed")
        showToast({
          variant: "error",
          title,
          description:
            "message" in deployed && deployed.message
              ? deployed.message
              : deployed.reason === "picker-unavailable"
                ? language.t("session.preview.select.pickerNotLoaded")
                : undefined,
        })
        return
      }

      if (deployed.refreshed) await reloadPreviewFrame()

      let ready = await waitForPickerReady()

      if (!ready) {
        // Agent edits (e.g. removing a background image) can drop the injected script from the live page.
        deployed = await deployPreviewSelect({ forceRefresh: true })
        if (!deployed.ok) {
          showToast({
            variant: "error",
            title: language.t("session.preview.select.deployFailed"),
            description:
              "message" in deployed && deployed.message
                ? deployed.message
                : language.t("session.preview.select.pickerNotLoaded"),
          })
          return
        }
        if (deployed.refreshed) await reloadPreviewFrame()
        ready = await waitForPickerReady()
      }

      if (!ready) {
        showToast({
          variant: "error",
          title: language.t("session.preview.select.deployFailed"),
          description: language.t("session.preview.select.pickerNotLoaded"),
        })
        return
      }

      previewSelectMode.set(true)
      enabled = true
      await activatePicker()
    } finally {
      setDeployingSelect(false)
      if (!enabled) exitSelectMode()
    }
  }

  const jumpToSelectionLoc = (loc: NonNullable<PreviewElementSelection["loc"]>) => {
    jumpToPreviewLoc(
      {
        tab: file.tab,
        load: file.load,
        setSelectedLines: file.setSelectedLines,
        openTab: (tab) => tabs().open(tab),
        setActiveTab: (tab) => tabs().setActive(tab),
      },
      loc,
    )
  }

  const applyElementSelection = (element: PreviewElementInfo, pathname: string) => {
    void (async () => {
      const sessionID = params.id
      const url = activeUrl()
      const structure = projectStructure()
      if (!sessionID || !url) return

      let nextElement = element
      if (nextElement.source?.file) {
        nextElement = {
          ...nextElement,
          source: enrichSourceWithLoc(nextElement.source),
        }
      }

      let loc = locSpanFromSource(nextElement.source, structure)
      let snippet: string | undefined

      const candidateFile = loc?.file ?? nextElement.source?.file
      if (candidateFile && structure) {
        try {
          const code = await readWorktreeFile(candidateFile)
          if (code) {
            if (!isPreciseConfidence(loc?.confidence)) {
              const refined = refineLocSpanFromAst({
                code,
                file: candidateFile,
                element: nextElement,
                structure,
              })
              if (refined) {
                loc = refined
                nextElement = applyRefinedLocToElement(nextElement, refined)
              }
            }
            if (loc) snippet = extractSourceSnippet(code, loc, 8)
          }
        } catch {
          // refine is best-effort; keep runtime/heuristic loc
        }
      }

      const fallback = structure ? resolvePreviewSourceFiles({ url, structure }) : []
      let sourceFiles =
        structure && nextElement.source?.file
          ? resolveSelectionSourceFiles({ structure, element: nextElement, fallbackFiles: fallback })
          : fallback

      if (loc && isPreciseConfidence(loc.confidence)) {
        sourceFiles = [loc.file]
      }

      const selection: PreviewElementSelection = {
        element: nextElement,
        previewUrl: url,
        pathname,
        sourceFiles,
        loc,
        snippet,
      }

      previewSelection.set(selection)
      exitSelectMode()

      if (loc) {
        jumpToSelectionLoc(loc)
      }

      requestAnimationFrame(() => {
        const editor = document.querySelector('[data-component="prompt-input"]') as HTMLElement | null
        editor?.focus()
      })
    })()
  }

  const chooseLayer = (layer: PreviewElementInfo) => {
    previewFrame?.contentWindow?.postMessage(
      { type: PREVIEW_SELECT_CHOOSE_LAYER, selector: layer.selector },
      "*",
    )
    setLayerCandidates(undefined)
  }

  createEffect(
    on(activeUrl, (url, prev) => {
      if (prev !== undefined && url !== prev) exitSelectMode()
    }),
  )

  createEffect(() => {
    if (!previewSelectMode.active()) return
    pickFromLayers()
    queueMicrotask(() => notifyPicker())
  })

  onMount(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== previewFrame?.contentWindow) return
      const data = event.data
      if (!data || typeof data !== "object") return

      if (data.type === PREVIEW_SELECT_ELEMENT && data.element) {
        applyElementSelection(data.element as PreviewElementInfo, String(data.pathname ?? "/"))
        return
      }

      if (data.type === PREVIEW_SELECT_LAYERS && Array.isArray(data.layers)) {
        setLayerCandidates(data.layers as PreviewElementInfo[])
      }
    }

    window.addEventListener("message", onMessage)
    onCleanup(() => window.removeEventListener("message", onMessage))
  })

  const showStatusBar = createMemo(
    () => !showIframe() && (Boolean(statusKey()) || (!autoStart() && phase() === "idle" && Boolean(startPlan()))),
  )

  const canStopServer = createMemo(() => {
    if (store.override || !startPlan()) return false
    if (store.ptyId) return true
    const current = phase()
    return current === "starting" || current === "waiting" || current === "ready"
  })

  return (

    <div class="flex flex-col h-full overflow-hidden">

      <div class="shrink-0 flex min-w-0 items-center gap-2 overflow-x-auto px-3 py-2 border-b border-border-weaker-base bg-background-base">

        <div class="min-w-[10rem] flex-1 basis-[12rem]">

          <TextInputV2

            value={draft()}

            onInput={(event) => {

              setDraftTouched(true)

              setDraft(event.currentTarget.value)

            }}

            onKeyDown={(event) => {

              if (event.key !== "Enter") return

              event.preventDefault()

              commitUrl()

            }}

            placeholder={language.t("session.preview.urlPlaceholder")}

            aria-label={language.t("session.preview.urlPlaceholder")}

          />

        </div>

        <TooltipV2 value={language.t("session.preview.go")}>

          <IconButtonV2

            variant="ghost"

            size="small"

            icon={<Icon name="check" />}

            aria-label={language.t("session.preview.go")}

            onClick={commitUrl}

          />

        </TooltipV2>

        <Show when={store.override}>

          <TooltipV2 value={language.t("session.preview.reset")}>

            <IconButtonV2

              variant="ghost"

              size="small"

              icon={<Icon name="close" />}

              aria-label={language.t("session.preview.reset")}

              onClick={resetUrl}

            />

          </TooltipV2>

        </Show>

        <Show when={showIframe()}>
          <TooltipV2 value={language.t("session.preview.select")}>
            <IconButtonV2
              variant={previewSelectMode.active() ? "contrast" : "ghost"}
              size="small"
              icon={<Icon name="edit" />}
              aria-label={language.t("session.preview.select")}
              aria-pressed={previewSelectMode.active()}
              disabled={deployingSelect() || preparingSelect()}
              onClick={() => {
                if (previewSelectMode.active()) exitSelectMode()
                else void enterSelectMode()
              }}
            />
          </TooltipV2>
        </Show>

        <TooltipV2 value={language.t("session.preview.refresh")}>

          <IconButtonV2

            variant="ghost"

            size="small"

            icon={<Icon name="reset" />}

            aria-label={language.t("session.preview.refresh")}

            onClick={refresh}

          />

        </TooltipV2>

        <Show when={canStopServer()}>

          <TooltipV2 value={language.t("session.preview.stop")}>

            <IconButtonV2

              variant="ghost"

              size="small"

              icon={<Icon name="stop" />}

              aria-label={language.t("session.preview.stop")}

              disabled={stopping()}

              onClick={() => void stopServer()}

            />

          </TooltipV2>

        </Show>

        <DropdownMenu gutter={4} placement="bottom-end">
          <DropdownMenu.Trigger
            as={ButtonV2}
            size="small"
            variant="outline"
            class="shrink-0 gap-1 px-2 data-[expanded]:bg-surface-base-active"
            aria-label={language.t("session.preview.publish")}
          >
            {language.t("session.preview.publish")}
            <Icon name="chevron-down" size="small" class="text-icon-weak" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="min-w-[140px]">
              <DropdownMenu.Item onSelect={openCosPublish}>
                <DropdownMenu.ItemLabel>{language.t("session.preview.publishCos")}</DropdownMenu.ItemLabel>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu>

        <DropdownMenu gutter={4} placement="bottom-end" onOpenChange={(open) => open && void loadPublishedDomains()}>
          <DropdownMenu.Trigger
            as={ButtonV2}
            size="small"
            variant="outline"
            class="shrink-0 gap-1 px-2 data-[expanded]:bg-surface-base-active"
            aria-label={language.t("session.preview.undeploy")}
          >
            {language.t("session.preview.undeploy")}
            <Icon name="chevron-down" size="small" class="text-icon-weak" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="min-w-[220px] max-h-[280px] overflow-y-auto">
              <Show
                when={!domainsLoading()}
                fallback={
                  <div class="px-3 py-2 text-12-regular text-text-weak">
                    {language.t("session.preview.undeployCos.loading")}
                  </div>
                }
              >
                <Show
                  when={publishedDomains().length > 0}
                  fallback={
                    <div class="px-3 py-2 text-12-regular text-text-weak">
                      {language.t("session.preview.undeployCos.empty")}
                    </div>
                  }
                >
                  <For each={publishedDomains()}>
                    {(entry) => (
                      <DropdownMenu.Item onSelect={() => openCosUndeploy(entry.domain)}>
                        <DropdownMenu.ItemLabel>{entry.domain}</DropdownMenu.ItemLabel>
                        <DropdownMenu.ItemDescription>{entry.url}</DropdownMenu.ItemDescription>
                      </DropdownMenu.Item>
                    )}
                  </For>
                </Show>
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu>

        <Show when={canGitflow()}>
          <TooltipV2 value={language.t("session.preview.gitflow")}>
            <ButtonV2
              size="small"
              variant="outline"
              class="shrink-0 gap-1 px-2"
              aria-label={language.t("session.preview.gitflow")}
              onClick={openGitflow}
            >
              <Icon name="branch" size="small" />
              {language.t("session.preview.gitflow")}
            </ButtonV2>
          </TooltipV2>
        </Show>

        <TooltipV2 value={language.t("command.fileTree.toggle")}>
          <IconButton
            icon={layout.fileTree.opened() ? "file-tree-active" : "file-tree"}
            variant="ghost"
            size="small"
            aria-label={language.t("command.fileTree.toggle")}
            aria-pressed={layout.fileTree.opened()}
            aria-controls="file-tree-panel"
            onClick={() => layout.fileTree.toggle()}
          />
        </TooltipV2>

        <TooltipV2 value={language.t("session.preview.openExternal")}>

          <IconButton

            icon="expand"

            variant="ghost"

            size="small"

            aria-label={language.t("session.preview.openExternal")}

            onClick={openExternal}

          />

        </TooltipV2>

      </div>



      <Show

        when={!projectStructure.loading}

        fallback={

          <div class="flex-1 flex items-center justify-center px-6 text-center text-12-regular text-text-weak">

            {language.t("session.preview.detecting")}

          </div>

        }

      >

        <Show

          when={activeUrl()}

          fallback={

            <div class="flex-1 flex flex-col items-center justify-center px-6 text-center gap-2 text-12-regular text-text-weak">

              <Show

                when={projectStructure()?.kind === "node" && previewTarget() && !startPlan()}

                fallback={

                  <>

                    <div>{language.t("session.preview.noProject")}</div>

                    <div>{language.t("session.preview.noProjectHint")}</div>

                  </>

                }

              >

                <div>{language.t("session.preview.noDevScript")}</div>

              </Show>

            </div>

          }

        >

          {(url) => (

            <>

              <Show when={showStatusBar()}>

                <div class="shrink-0 px-3 py-2 text-12-regular text-text-weak border-b border-border-weaker-base bg-background-stronger">

                  <div>

                    {!autoStart() && phase() === "idle"

                      ? language.t("session.preview.stopped")

                      : language.t(statusKey()!)}

                  </div>

                  <Show when={phase() === "failed" && startError()}>

                    {(error) => (

                      <div class="mt-1 text-11-regular text-text-weaker space-y-0.5">

                        <Show when={error().command}>

                          <div class="truncate">{language.t("session.preview.command", { command: error().command! })}</div>

                        </Show>

                        <Show when={error().exitCode !== undefined}>

                          <div>{language.t("session.preview.exitCode", { code: String(error().exitCode) })}</div>

                        </Show>

                        <Show when={error().message}>

                          <div class="truncate">{error().message}</div>

                        </Show>

                      </div>

                    )}

                  </Show>

                </div>

              </Show>

              <Show when={showIframe()}>

                <div class="relative flex-1 min-h-0 w-full">
                  <iframe
                    ref={(el) => {
                      previewFrame = el
                    }}
                    key={`${reloadKey()}:${url()}`}
                    src={url()}
                    title={language.t("session.tab.preview")}
                    class="absolute inset-0 w-full h-full border-0 bg-background-base"
                    sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
                    onLoad={() => notifyPicker()}
                  />

                  <Show when={layerCandidates()}>
                    {(layers) => (
                      <PreviewSelectLayerPicker
                        layers={layers()}
                        title={language.t("session.preview.select.chooseElement")}
                        cancelLabel={language.t("common.cancel")}
                        onChoose={chooseLayer}
                        onCancel={() => setLayerCandidates(undefined)}
                      />
                    )}
                  </Show>
                </div>

              </Show>

            </>

          )}

        </Show>

      </Show>

    </div>

  )

}


