import type { DirectorySDK } from "@/context/sdk"
import type { ProjectStructure } from "@/pages/session/preview-project"
import {
  nextAppLayoutPaths,
  nextPagesDocumentPaths,
  resolvePreviewSelectDeployStrategy,
  type PreviewSelectDeployStrategy,
  viteConfigPaths,
} from "@/pages/session/preview-project"
import { joinPath, relativePathFromTo } from "@/pages/session/preview-structure"
import {
  patchViteConfig,
  PREVIEW_SELECT_VITE_PLUGIN_FILENAME,
  PREVIEW_SELECT_VITE_PLUGIN_MARKER,
  PREVIEW_SELECT_VITE_PLUGIN_SOURCE,
} from "@/pages/session/preview-select-vite-plugin"
import {
  normalizeDeployDirectory,
  resolveServeProjectRoot,
  writeHostTextFiles,
} from "@/pages/session/preview-write-host-files"
import pickerScriptBundled from "../../../public/preview-select-picker.js?raw"

let cachedPickerScript: string | undefined

export type PreviewSelectDeployResult =
  | {
      ok: true
      refreshed: boolean
      strategy: PreviewSelectDeployStrategy
      /** Vite plugin injection only applies after a dev-server restart. */
      needsServerRestart: boolean
    }
  | {
      ok: false
      reason: "unsupported" | "missing-entry" | "write-failed" | "picker-unavailable"
      message?: string
    }

export const PREVIEW_SELECT_SCRIPT_URL = "/__opencode_preview_select__.js"
export const PREVIEW_SELECT_SCRIPT_MARKER = "data-opencode-preview-select"
export const PREVIEW_SELECT_PICKER_VERSION = "6"
const PREVIEW_SELECT_SCRIPT_TAG = `<script src="${PREVIEW_SELECT_SCRIPT_URL}?v=${PREVIEW_SELECT_PICKER_VERSION}" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script>`

type InjectionTarget = {
  path: string
  kind: "html" | "layout"
}

function normalizeRelativePath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\/+/, "")
}

function resolvePreviewAppRoot(structure: ProjectStructure) {
  return structure.packagePath || structure.rootDir || ""
}

export function resolvePreviewSelectPublicPath(structure: ProjectStructure) {
  const root = resolvePreviewAppRoot(structure)
  return joinPath(root, "public/__opencode_preview_select__.js")
}

export function listInjectionTargets(structure: ProjectStructure): InjectionTarget[] {
  const root = resolvePreviewAppRoot(structure)
  const raw = [
    joinPath(root, "index.html"),
    "index.html",
    joinPath(root, "app/layout.tsx"),
    joinPath(root, "app/layout.jsx"),
    joinPath(root, "app/layout.js"),
    joinPath(root, "src/app/layout.tsx"),
    joinPath(root, "src/app/layout.jsx"),
    joinPath(root, "pages/_document.tsx"),
    joinPath(root, "pages/_document.jsx"),
    joinPath(root, "pages/_document.js"),
    joinPath(root, "src/pages/_document.tsx"),
    joinPath(root, "src/pages/_document.jsx"),
    joinPath(root, "src/index.html"),
    joinPath(root, "index.htm"),
  ]

  const seen = new Set<string>()
  const targets: InjectionTarget[] = []
  for (const path of raw) {
    const normalized = normalizeRelativePath(path)
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    const kind = normalized.endsWith(".html") || normalized.endsWith(".htm") ? "html" : "layout"
    targets.push({ path: normalized, kind })
  }
  return targets
}

export function canSupportPreviewSelect(structure: ProjectStructure | undefined) {
  if (!structure) return false
  if (structure.kind === "static") return true
  if (structure.kind !== "node" || !structure.packageJson) return false
  const scripts = structure.packageJson.scripts ?? {}
  return Boolean(scripts.dev || scripts.start || scripts.serve || scripts.preview)
}

function injectPickerTag(content: string, kind: InjectionTarget["kind"]) {
  if (content.includes(PREVIEW_SELECT_SCRIPT_MARKER)) return content
  const tag = PREVIEW_SELECT_SCRIPT_TAG

  if (kind === "html") {
    if (content.includes("</body>")) return content.replace("</body>", `  ${tag}\n</body>`)
    if (content.includes("</head>")) return content.replace("</head>", `  ${tag}\n</head>`)
    return `${content}\n${tag}\n`
  }

  if (content.includes("</body>")) return content.replace("</body>", `      ${tag}\n      </body>`)
  if (content.includes("{children}")) return content.replace("{children}", `{children}\n        ${tag}`)
  if (content.includes("</Head>")) return content.replace("</Head>", `      ${tag}\n      </Head>`)
  return `${content}\n${tag}\n`
}

export function resolvePreviewSelectWriteContext(input: { directory: string; worktree: string }) {
  const directory = normalizeDeployDirectory(input.directory)
  const worktree = normalizeDeployDirectory(input.worktree)
  const projectRelativeDir =
    worktree === directory ? undefined : relativePathFromTo(input.directory, input.worktree) || undefined

  return {
    directory: input.directory,
    projectRoot: input.worktree,
    projectRelativeDir,
    serveProjectRoot: resolveServeProjectRoot(input.directory, input.worktree, projectRelativeDir),
  }
}

export async function loadPreviewSelectPickerScript() {
  if (cachedPickerScript) return cachedPickerScript
  if (!pickerScriptBundled) throw new Error("picker-script-unavailable:empty")
  cachedPickerScript = pickerScriptBundled
  return cachedPickerScript
}


function entryHasCurrentPickerMarker(content: string) {
  return (
    content.includes(PREVIEW_SELECT_SCRIPT_MARKER) &&
    content.includes(`${PREVIEW_SELECT_SCRIPT_URL}?v=${PREVIEW_SELECT_PICKER_VERSION}`)
  )
}

export async function isPreviewSelectFilesReady(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  strategy?: PreviewSelectDeployStrategy
  serverRunning?: boolean
}) {
  const strategy =
    input.strategy ??
    (await resolvePreviewSelectDeployStrategy({
      structure: input.structure,
      readFile: input.readFile,
      serverRunning: input.serverRunning,
    }))

  const publicPath = resolvePreviewSelectPublicPath(input.structure)
  const publicScript = await input.readFile(publicPath)
  if (!publicScript || !publicScript.includes(`PICKER_VERSION = "${PREVIEW_SELECT_PICKER_VERSION}"`)) {
    return false
  }

  const injection = await resolveInjectionTarget({
    structure: input.structure,
    readFile: input.readFile,
    strategy,
  })
  if (!injection) return false

  return entryHasCurrentPickerMarker(injection.content)
}

/** True when written files include vite.config or the preview-select vite plugin. */
export function previewSelectViteConfigChanged(input: {
  strategy: PreviewSelectDeployStrategy
  writtenPaths: Iterable<string>
  structure: ProjectStructure
}) {
  if (input.strategy !== "vite-plugin") return false
  const root = resolvePreviewAppRoot(input.structure)
  const pluginPath = normalizeRelativePath(joinPath(root, PREVIEW_SELECT_VITE_PLUGIN_FILENAME))
  const written = new Set([...input.writtenPaths].map(normalizeRelativePath))
  if (written.has(pluginPath)) return true
  for (const path of viteConfigPaths(input.structure)) {
    if (written.has(normalizeRelativePath(path))) return true
  }
  return false
}

/** Vite plugin HTML injection only runs when the dev server starts with a new config. */
export function previewSelectDeployNeedsServerRestart(input: {
  strategy: PreviewSelectDeployStrategy
  refreshed: boolean
  serverRunning: boolean
  configChanged?: boolean
}) {
  if (!input.refreshed) return false
  if (input.strategy !== "vite-plugin") return false
  if (!input.serverRunning) return false
  return input.configChanged === true
}

/** Disk markers only. Vite-plugin projects still need a dev-server restart to load the plugin. */
export async function isPreviewSelectAlreadyDeployed(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  strategy?: PreviewSelectDeployStrategy
}) {
  const strategy =
    input.strategy ??
    (await resolvePreviewSelectDeployStrategy({
      structure: input.structure,
      readFile: input.readFile,
    }))

  if (strategy === "vite-plugin") return false

  return isPreviewSelectFilesReady({ ...input, strategy })
}

export async function resolveInjectionTarget(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  strategy?: PreviewSelectDeployStrategy
}) {
  const strategy = input.strategy ?? "fallback"
  const root = resolvePreviewAppRoot(input.structure)

  if (strategy === "static") {
    for (const path of [joinPath(root, "index.html"), "index.html"]) {
      const content = await input.readFile(path)
      if (content) return { path, content, kind: "html" as const }
    }
    return undefined
  }

  if (strategy === "next-app") {
    for (const path of nextAppLayoutPaths(input.structure)) {
      const content = await input.readFile(path)
      if (content) return { path, content, kind: "layout" as const }
    }
    return undefined
  }

  if (strategy === "next-pages") {
    for (const path of nextPagesDocumentPaths(input.structure)) {
      const content = await input.readFile(path)
      if (content) return { path, content, kind: "layout" as const }
    }
    return undefined
  }

  for (const target of listInjectionTargets(input.structure)) {
    const content = await input.readFile(target.path)
    if (content) return { ...target, content }
  }
  return undefined
}

async function resolveViteConfigPath(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
}) {
  for (const path of viteConfigPaths(input.structure)) {
    const content = await input.readFile(path)
    if (content) return { path, content }
  }
  return undefined
}

async function collectPreviewSelectDeployFiles(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  strategy: PreviewSelectDeployStrategy
  pickerScript: string
}) {
  const publicPath = resolvePreviewSelectPublicPath(input.structure)
  const files: Record<string, string> = {}

  const existingPublic = await input.readFile(publicPath)
  if (existingPublic !== input.pickerScript) {
    files[publicPath] = input.pickerScript
  }

  const injection = await resolveInjectionTarget({
    structure: input.structure,
    readFile: input.readFile,
    strategy: input.strategy,
  })
  if (!injection) return { ok: false as const, reason: "missing-entry" as const }

  const nextEntry = injectPickerTag(injection.content, injection.kind)
  if (nextEntry !== injection.content) {
    files[injection.path] = nextEntry
  }

  return { ok: true as const, files }
}

export async function ensurePreviewSelectDeployed(input: {
  client: DirectorySDK["client"]
  directory: string
  worktree: string
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  serverRunning?: boolean
}): Promise<PreviewSelectDeployResult> {
  if (!canSupportPreviewSelect(input.structure)) {
    return { ok: false as const, reason: "unsupported" as const }
  }

  const strategy = await resolvePreviewSelectDeployStrategy({
    structure: input.structure,
    readFile: input.readFile,
    serverRunning: input.serverRunning,
  })

  const serverRunning = input.serverRunning ?? false
  const filesReady = await isPreviewSelectFilesReady({
    structure: input.structure,
    readFile: input.readFile,
    strategy,
    serverRunning: input.serverRunning,
  })

  if (filesReady) {
    return { ok: true as const, refreshed: false, strategy, needsServerRestart: false }
  }

  const pickerScript = await loadPreviewSelectPickerScript().catch(() => "")
  if (!pickerScript) {
    return { ok: false as const, reason: "picker-unavailable" as const }
  }

  const planned = await collectPreviewSelectDeployFiles({
    structure: input.structure,
    readFile: input.readFile,
    strategy,
    pickerScript,
  })
  if (!planned.ok) return planned

  if (Object.keys(planned.files).length === 0) {
    return { ok: true as const, refreshed: false, strategy, needsServerRestart: false }
  }

  const writeContext = resolvePreviewSelectWriteContext({
    directory: input.directory,
    worktree: input.worktree,
  })

  try {
    await writeHostTextFiles({
      client: input.client,
      directory: writeContext.directory,
      projectRoot: writeContext.projectRoot,
      projectRelativeDir: writeContext.projectRelativeDir,
      files: planned.files,
    })
  } catch (error) {
    return {
      ok: false as const,
      reason: "write-failed" as const,
      message: error instanceof Error ? error.message : "write failed",
    }
  }

  const verified = await isPreviewSelectFilesReady({
    structure: input.structure,
    readFile: input.readFile,
    strategy,
    serverRunning: input.serverRunning,
  })
  if (!verified) {
    return {
      ok: false as const,
      reason: "write-failed" as const,
      message: "preview-select-deploy-verify-failed",
    }
  }

  const configChanged = previewSelectViteConfigChanged({
    strategy,
    writtenPaths: Object.keys(planned.files),
    structure: input.structure,
  })
  const needsServerRestart = previewSelectDeployNeedsServerRestart({
    strategy,
    refreshed: true,
    serverRunning,
    configChanged,
  })

  return { ok: true as const, refreshed: true, strategy, needsServerRestart }
}
