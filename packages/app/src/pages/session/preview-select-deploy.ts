import type { DirectorySDK } from "@/context/sdk"
import type { ProjectStructure } from "@/pages/session/preview-project"
import {
  astroLayoutPaths,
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
  resolvePreviewWorktree,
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

/** i18n keys shown when preview element selection cannot be prepared. */
export type PreviewSelectErrorToast = {
  titleKey:
    | "session.preview.select.unavailable"
    | "session.preview.select.missingEntry"
    | "session.preview.select.writeFailed"
    | "session.preview.select.pickerUnavailable"
    | "session.preview.select.pickerNotLoaded"
    | "session.preview.select.deployFailed"
  descriptionKey?:
    | "session.preview.select.unavailable.hint"
    | "session.preview.select.missingEntry.hint"
    | "session.preview.select.writeFailed.noop"
    | "session.preview.select.writeFailed.verify"
    | "session.preview.select.writeFailed.hint"
    | "session.preview.select.pickerUnavailable.hint"
    | "session.preview.select.pickerNotLoaded.hint"
  /** Extra technical detail (e.g. host write error). Prefer over descriptionKey when set. */
  descriptionDetail?: string
}

export function resolvePreviewSelectDeployError(
  result: Extract<PreviewSelectDeployResult, { ok: false }>,
): PreviewSelectErrorToast {
  if (result.reason === "unsupported") {
    return {
      titleKey: "session.preview.select.unavailable",
      descriptionKey: "session.preview.select.unavailable.hint",
    }
  }
  if (result.reason === "missing-entry") {
    return {
      titleKey: "session.preview.select.missingEntry",
      descriptionKey: result.message ? undefined : "session.preview.select.missingEntry.hint",
      descriptionDetail: result.message,
    }
  }
  if (result.reason === "picker-unavailable") {
    return {
      titleKey: "session.preview.select.pickerUnavailable",
      descriptionKey: "session.preview.select.pickerUnavailable.hint",
    }
  }
  if (result.reason === "write-failed") {
    if (result.message === "preview-select-deploy-noop-failed") {
      return {
        titleKey: "session.preview.select.writeFailed",
        descriptionKey: "session.preview.select.writeFailed.noop",
      }
    }
    if (result.message === "preview-select-deploy-verify-failed") {
      return {
        titleKey: "session.preview.select.writeFailed",
        descriptionKey: "session.preview.select.writeFailed.verify",
      }
    }
    if (result.message) {
      return {
        titleKey: "session.preview.select.writeFailed",
        descriptionDetail: result.message,
      }
    }
    return {
      titleKey: "session.preview.select.writeFailed",
      descriptionKey: "session.preview.select.writeFailed.hint",
    }
  }
  return {
    titleKey: "session.preview.select.deployFailed",
    descriptionDetail: result.message,
  }
}

export function previewSelectPickerNotLoadedError(): PreviewSelectErrorToast {
  return {
    titleKey: "session.preview.select.pickerNotLoaded",
    descriptionKey: "session.preview.select.pickerNotLoaded.hint",
  }
}

export const PREVIEW_SELECT_SCRIPT_URL = "/__opencode_preview_select__.js"
export const PREVIEW_SELECT_SCRIPT_MARKER = "data-opencode-preview-select"
export const PREVIEW_SELECT_PICKER_VERSION = "13"
const PREVIEW_SELECT_SCRIPT_TAG = `<script src="${PREVIEW_SELECT_SCRIPT_URL}?v=${PREVIEW_SELECT_PICKER_VERSION}" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script>`
/** Astro bundles/processes <script> unless is:inline — required for public/ picker scripts. */
const PREVIEW_SELECT_ASTRO_SCRIPT_TAG = `<script is:inline src="${PREVIEW_SELECT_SCRIPT_URL}?v=${PREVIEW_SELECT_PICKER_VERSION}" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script>`

type InjectionTarget = {
  path: string
  kind: "html" | "layout"
}

function isAstroInjectionTarget(path?: string, content?: string) {
  if (path && /\.astro$/i.test(path)) return true
  if (!content) return false
  const trimmed = content.trimStart()
  return trimmed.startsWith("---") || /<slot\b/i.test(content)
}

function previewSelectScriptTag(path?: string, content?: string) {
  return isAstroInjectionTarget(path, content) ? PREVIEW_SELECT_ASTRO_SCRIPT_TAG : PREVIEW_SELECT_SCRIPT_TAG
}

function normalizeRelativePath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\/+/, "")
}

function resolvePreviewAppRoot(structure: ProjectStructure) {
  return structure.packagePath || structure.rootDir || ""
}

function workspaceAppRoot(structure: ProjectStructure) {
  return normalizeRelativePath(structure.packagePath || "")
}

function sdkAppRoot(structure: ProjectStructure) {
  // Empty rootDir means the SDK/worktree directory is already the app package.
  // Do not fall back to packagePath, or writes become packages/<app>/... nested incorrectly.
  if (typeof structure.rootDir === "string") return normalizeRelativePath(structure.rootDir)
  return normalizeRelativePath(structure.packagePath || "")
}

/** Map a package-prefixed path to the path relative to the active read/write root. */
export function resolveDeployRelativePath(
  structure: ProjectStructure,
  path: string,
  input: { worktreeScoped: boolean },
) {
  const normalized = normalizeRelativePath(path)
  if (!normalized) return normalized

  if (input.worktreeScoped) {
    return resolveInjectionReadPath(structure, normalized, { worktreeScoped: true }) || normalized
  }

  // SDK directory is the app package (rootDir === "").
  if (structure.rootDir === "") {
    const stripped = stripWorkspacePrefix(normalized, workspaceAppRoot(structure))
    return stripped || normalized
  }

  return resolveInjectionReadPath(structure, normalized, { worktreeScoped: false }) || normalized
}

function structureRootDirLabel(structure: ProjectStructure) {
  return structure.rootDir === "" ? '(package root)' : structure.rootDir || "(empty)"
}

function stripWorkspacePrefix(path: string, packageRoot: string) {
  const normalized = normalizeRelativePath(path)
  if (!packageRoot) return normalized
  if (normalized === packageRoot) return ""
  const prefix = `${packageRoot}/`
  if (normalized.startsWith(prefix)) return normalized.slice(prefix.length)
  return normalized
}

export function resolveInjectionReadPath(
  structure: ProjectStructure,
  path: string,
  input: { worktreeScoped: boolean },
) {
  const normalized = normalizeRelativePath(path)
  const packageRoot = workspaceAppRoot(structure)
  const packageRelative = stripWorkspacePrefix(normalized, packageRoot)

  if (input.worktreeScoped) return packageRelative

  const sdkRoot = sdkAppRoot(structure)
  if (sdkRoot && packageRelative !== normalized) return joinPath(sdkRoot, packageRelative)
  return packageRelative
}

export function injectionReadPathCandidates(
  structure: ProjectStructure,
  path: string,
  input: { worktreeScoped: boolean },
) {
  const candidates: string[] = []
  const push = (value: string) => {
    const normalized = normalizeRelativePath(value)
    if (!normalized || candidates.includes(normalized)) return
    candidates.push(normalized)
  }

  const normalized = normalizeRelativePath(path)
  const packageRoot = workspaceAppRoot(structure)
  const sdkRoot = sdkAppRoot(structure)
  const packageRelative = stripWorkspacePrefix(normalized, packageRoot)

  push(path)
  push(resolveInjectionReadPath(structure, path, input))

  if (input.worktreeScoped) {
    if (packageRelative !== normalized) push(packageRelative)
  } else if (sdkRoot && packageRelative !== normalized) {
    push(joinPath(sdkRoot, packageRelative))
  }

  const basename = normalized.split("/").pop()
  if (basename) {
    push(basename)
    if (packageRoot) push(joinPath(packageRoot, basename))
    if (sdkRoot && sdkRoot !== packageRoot) push(joinPath(sdkRoot, basename))
  }

  return candidates
}

async function readInjectionEntry(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  path: string
  worktreeScoped: boolean
}) {
  const canonical = normalizeRelativePath(input.path)

  for (const candidate of injectionReadPathCandidates(input.structure, input.path, {
    worktreeScoped: input.worktreeScoped,
  })) {
    try {
      const content = await input.readFile(candidate)
      // Empty files are still valid entry points; only skip missing reads.
      if (typeof content !== "string") continue
      // Always persist using the path that actually exists on the read/write root.
      return { path: normalizeRelativePath(candidate) || canonical, content }
    } catch {
      // try next candidate
    }
  }

  return undefined
}

export function createInjectionReadFile(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  worktreeScoped?: boolean
}) {
  const worktreeScoped = input.worktreeScoped ?? false
  return async (path: string) => {
    const result = await readInjectionEntry({
      structure: input.structure,
      readFile: input.readFile,
      path,
      worktreeScoped,
    })
    return result?.content
  }
}

function extraInjectionTargetsFromRootFiles(structure: ProjectStructure): InjectionTarget[] {
  const root = resolvePreviewAppRoot(structure)
  const targets: InjectionTarget[] = []
  const seen = new Set<string>()

  for (const file of structure.rootFiles) {
    const lower = file.toLowerCase()
    const kind =
      lower.endsWith(".html") || lower.endsWith(".htm")
        ? ("html" as const)
        : lower.endsWith(".astro")
          ? ("layout" as const)
          : lower.endsWith(".tsx") || lower.endsWith(".jsx") || lower.endsWith(".js")
            ? ("layout" as const)
            : undefined
    if (!kind) continue

    for (const path of [joinPath(root, file), file]) {
      const normalized = normalizeRelativePath(path)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      targets.push({ path: normalized, kind })
    }
  }

  return targets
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
    joinPath(root, "public/index.html"),
    "public/index.html",
    joinPath(root, "src/index.html"),
    "src/index.html",
    joinPath(root, "app/index.html"),
    "app/index.html",
    joinPath(root, "client/index.html"),
    "client/index.html",
    joinPath(root, "web/index.html"),
    "web/index.html",
    joinPath(root, "app/layout.tsx"),
    joinPath(root, "app/layout.ts"),
    joinPath(root, "app/layout.jsx"),
    joinPath(root, "app/layout.js"),
    joinPath(root, "src/app/layout.tsx"),
    joinPath(root, "src/app/layout.ts"),
    joinPath(root, "src/app/layout.jsx"),
    joinPath(root, "src/app/layout.js"),
    joinPath(root, "pages/_document.tsx"),
    joinPath(root, "pages/_document.jsx"),
    joinPath(root, "pages/_document.js"),
    joinPath(root, "src/pages/_document.tsx"),
    joinPath(root, "src/pages/_document.jsx"),
    joinPath(root, "index.htm"),
    ...astroLayoutPaths(structure),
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

/** HTML/layout targets used when strategy-specific lookup fails. */
export function listFallbackInjectionTargets(structure: ProjectStructure): InjectionTarget[] {
  return [...listInjectionTargets(structure), ...extraInjectionTargetsFromRootFiles(structure)]
}

export function canSupportPreviewSelect(structure: ProjectStructure | undefined) {
  if (!structure) return false
  if (structure.kind === "static") return true
  if (structure.kind !== "node" || !structure.packageJson) return false
  const scripts = structure.packageJson.scripts ?? {}
  return Boolean(scripts.dev || scripts.start || scripts.serve || scripts.preview)
}

function stripPickerScriptTag(content: string) {
  return content.replace(
    /\s*<script\b[^>]*\bdata-opencode-preview-select\b[^>]*>\s*<\/script>\s*/gi,
    "",
  )
}

export function injectPickerTag(content: string, kind: InjectionTarget["kind"], path?: string) {
  if (entryHasCurrentPickerMarker(content, path)) return content

  const base = stripPickerScriptTag(content)
  const tag = previewSelectScriptTag(path, base)

  if (kind === "html") {
    if (base.includes("</body>")) return base.replace("</body>", `  ${tag}\n</body>`)
    if (base.includes("</head>")) return base.replace("</head>", `  ${tag}\n</head>`)
    return `${base}\n${tag}\n`
  }

  if (base.includes("</body>")) return base.replace("</body>", `      ${tag}\n      </body>`)
  if (base.includes("{children}")) return base.replace("{children}", `{children}\n        ${tag}`)
  if (base.includes("</Head>")) return base.replace("</Head>", `      ${tag}\n      </Head>`)
  // Astro layouts typically use <slot /> instead of {children}.
  if (/<slot\b/i.test(base)) {
    return base.replace(/<slot\b[^>]*\/?\s*>/i, (match) => `${tag}\n${match}`)
  }
  if (base.includes("</html>")) return base.replace("</html>", `  ${tag}\n</html>`)
  return `${base}\n${tag}\n`
}

export function resolvePreviewSelectWriteContext(input: { directory: string; worktree: string }) {
  const resolvedWorktree = resolvePreviewWorktree(input.worktree, input.directory)
  const directory = normalizeDeployDirectory(input.directory)
  const worktree = normalizeDeployDirectory(resolvedWorktree)
  const projectRelativeDir =
    worktree === directory ? undefined : relativePathFromTo(input.directory, resolvedWorktree) || undefined

  return {
    directory: input.directory,
    projectRoot: resolvedWorktree,
    projectRelativeDir,
    serveProjectRoot: resolveServeProjectRoot(input.directory, resolvedWorktree, projectRelativeDir),
  }
}

export async function loadPreviewSelectPickerScript() {
  if (cachedPickerScript) return cachedPickerScript
  if (!pickerScriptBundled) throw new Error("picker-script-unavailable:empty")
  cachedPickerScript = pickerScriptBundled
  return cachedPickerScript
}


function entryHasCurrentPickerMarker(content: string, path?: string) {
  if (
    !content.includes(PREVIEW_SELECT_SCRIPT_MARKER) ||
    !content.includes(`${PREVIEW_SELECT_SCRIPT_URL}?v=${PREVIEW_SELECT_PICKER_VERSION}`)
  ) {
    return false
  }
  // Astro public scripts must keep is:inline or the picker never runs in the browser.
  if (isAstroInjectionTarget(path, content) && !/\bis:inline\b/.test(content)) return false
  return true
}

export async function isPreviewSelectFilesReady(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  strategy?: PreviewSelectDeployStrategy
  serverRunning?: boolean
  worktreeScoped?: boolean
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

  if (strategy === "vite-plugin") {
    const root = resolvePreviewAppRoot(input.structure)
    const pluginPath = joinPath(root, PREVIEW_SELECT_VITE_PLUGIN_FILENAME)
    const plugin = await input.readFile(pluginPath)
    if (!plugin || !plugin.includes(PREVIEW_SELECT_VITE_PLUGIN_MARKER)) return false
    // Prefer HTML dual-inject when available; plugin alone is not enough for picker without restart.
    const injection = await resolveInjectionTarget({
      structure: input.structure,
      readFile: input.readFile,
      strategy: "fallback",
      worktreeScoped: input.worktreeScoped,
    })
    if (injection) return entryHasCurrentPickerMarker(injection.content, injection.path)
    return plugin.includes("opencodePreviewLocInject") || plugin.includes(PREVIEW_SELECT_VITE_PLUGIN_MARKER)
  }

  const injection = await resolveInjectionTarget({
    structure: input.structure,
    readFile: input.readFile,
    strategy,
    worktreeScoped: input.worktreeScoped,
  })
  if (!injection) return false

  return entryHasCurrentPickerMarker(injection.content, injection.path)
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
  worktreeScoped?: boolean
}) {
  const strategy = input.strategy ?? "fallback"
  const root = resolvePreviewAppRoot(input.structure)
  const worktreeScoped = input.worktreeScoped ?? false

  const readEntry = async (path: string, kind: InjectionTarget["kind"]) => {
    const found = await readInjectionEntry({
      structure: input.structure,
      readFile: input.readFile,
      path,
      worktreeScoped,
    })
    if (!found) return undefined
    return { path: found.path, content: found.content, kind }
  }

  const tryTargets = async (targets: InjectionTarget[]) => {
    const seen = new Set<string>()
    for (const target of targets) {
      if (!target.path || seen.has(target.path)) continue
      seen.add(target.path)
      const entry = await readEntry(target.path, target.kind)
      if (entry) return entry
    }
    return undefined
  }

  if (strategy === "static") {
    const entry = await tryTargets([
      { path: normalizeRelativePath(joinPath(root, "index.html")), kind: "html" },
      { path: "index.html", kind: "html" },
      { path: normalizeRelativePath(joinPath(root, "public/index.html")), kind: "html" },
      { path: "public/index.html", kind: "html" },
      { path: normalizeRelativePath(joinPath(root, "src/index.html")), kind: "html" },
      { path: "src/index.html", kind: "html" },
      ...extraInjectionTargetsFromRootFiles(input.structure).filter((item) => item.kind === "html"),
    ])
    if (entry) return entry
    // Fall through to full HTML/layout scan below.
  }

  if (strategy === "next-app") {
    const entry = await tryTargets(nextAppLayoutPaths(input.structure).map((path) => ({ path, kind: "layout" as const })))
    if (entry) return entry
  }

  if (strategy === "next-pages") {
    const entry = await tryTargets(
      nextPagesDocumentPaths(input.structure).map((path) => ({ path, kind: "layout" as const })),
    )
    if (entry) return entry
  }

  if (strategy === "astro") {
    const entry = await tryTargets(
      astroLayoutPaths(input.structure).map((path) => ({ path, kind: "layout" as const })),
    )
    if (entry) return entry
  }

  // fallback / vite-plugin dual-inject / strategy-specific miss → scan common HTML & layout entries
  return tryTargets(listFallbackInjectionTargets(input.structure))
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
  worktreeScoped?: boolean
}) {
  const worktreeScoped = input.worktreeScoped ?? false
  const readContent = createInjectionReadFile({
    structure: input.structure,
    readFile: input.readFile,
    worktreeScoped,
  })
  const publicPath = resolvePreviewSelectPublicPath(input.structure)
  const files: Record<string, string> = {}

  const existingPublic = await readContent(publicPath)
  if (existingPublic !== input.pickerScript) {
    files[resolveDeployRelativePath(input.structure, publicPath, { worktreeScoped })] = input.pickerScript
  }

  // Always prefer an HTML/layout injection target so picker works without restart.
  // For vite-plugin strategy, HTML inject is still used as a dual path; loc inject runs via plugin.
  const injection = await resolveInjectionTarget({
    structure: input.structure,
    readFile: input.readFile,
    strategy: input.strategy === "vite-plugin" ? "fallback" : input.strategy,
    worktreeScoped,
  })
  if (!injection && input.strategy !== "vite-plugin") {
    const root = resolvePreviewAppRoot(input.structure)
    const hint = [
      root ? `packagePath=${root}` : "packagePath=(root)",
      `rootDir=${structureRootDirLabel(input.structure)}`,
      worktreeScoped ? "worktreeScoped" : "sdkScoped",
      input.strategy === "astro"
        ? "searched src/layouts/*.astro / src/pages/index.astro"
        : "searched index.html/public/index.html/src/index.html/app layout",
    ].join("; ")
    return { ok: false as const, reason: "missing-entry" as const, message: hint }
  }

  if (injection) {
    const nextEntry = injectPickerTag(injection.content, injection.kind, injection.path)
    if (nextEntry !== injection.content) {
      files[injection.path] = nextEntry
    }
  }

  if (input.strategy === "vite-plugin") {
    const root = resolvePreviewAppRoot(input.structure)
    const pluginPath = joinPath(root, PREVIEW_SELECT_VITE_PLUGIN_FILENAME)
    const existingPlugin = await readContent(pluginPath)
    if (existingPlugin !== PREVIEW_SELECT_VITE_PLUGIN_SOURCE) {
      files[resolveDeployRelativePath(input.structure, pluginPath, { worktreeScoped })] =
        PREVIEW_SELECT_VITE_PLUGIN_SOURCE
    }

    const vite = await resolveViteConfigPath({ structure: input.structure, readFile: readContent })
    if (vite) {
      const patched = patchViteConfig(vite.content)
      if (patched !== vite.content) {
        files[resolveDeployRelativePath(input.structure, vite.path, { worktreeScoped })] = patched
      }
    } else if (!injection) {
      return {
        ok: false as const,
        reason: "missing-entry" as const,
        message: "no injectable HTML entry and no vite.config found",
      }
    }
  }

  if (Object.keys(files).length === 0 && !injection) {
    return {
      ok: false as const,
      reason: "missing-entry" as const,
      message: "no injectable HTML entry found",
    }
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
  worktreeScoped?: boolean
  /** Re-inject even when disk markers look ready (e.g. live preview lost the script after HMR). */
  forceRefresh?: boolean
}): Promise<PreviewSelectDeployResult> {
  if (!canSupportPreviewSelect(input.structure)) {
    return { ok: false as const, reason: "unsupported" as const }
  }

  const readInjection = createInjectionReadFile({
    structure: input.structure,
    readFile: input.readFile,
    worktreeScoped: input.worktreeScoped,
  })

  const strategy = await resolvePreviewSelectDeployStrategy({
    structure: input.structure,
    readFile: readInjection,
    serverRunning: input.serverRunning,
  })

  const serverRunning = input.serverRunning ?? false
  const filesReady =
    !input.forceRefresh &&
    (await isPreviewSelectFilesReady({
      structure: input.structure,
      readFile: readInjection,
      strategy,
      serverRunning: input.serverRunning,
      worktreeScoped: input.worktreeScoped,
    }))

  if (filesReady) {
    return { ok: true as const, refreshed: false, strategy, needsServerRestart: false }
  }

  const pickerScript = await loadPreviewSelectPickerScript().catch(() => "")
  if (!pickerScript) {
    return { ok: false as const, reason: "picker-unavailable" as const }
  }

  // Use the raw reader here so injection path candidates resolve to real on-disk paths
  // (wrapping again would hide which candidate actually existed and break worktree writes).
  const planned = await collectPreviewSelectDeployFiles({
    structure: input.structure,
    readFile: input.readFile,
    strategy,
    pickerScript,
    worktreeScoped: input.worktreeScoped,
  })
  if (!planned.ok) return planned

  if (Object.keys(planned.files).length === 0) {
    const diskReady = await isPreviewSelectFilesReady({
      structure: input.structure,
      readFile: readInjection,
      strategy,
      serverRunning: input.serverRunning,
      worktreeScoped: input.worktreeScoped,
    })
    if (input.forceRefresh && diskReady) {
      return { ok: true as const, refreshed: true, strategy, needsServerRestart: false }
    }
    return {
      ok: false as const,
      reason: "write-failed" as const,
      message: "preview-select-deploy-noop-failed",
    }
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
    readFile: readInjection,
    strategy,
    serverRunning: input.serverRunning,
    worktreeScoped: input.worktreeScoped,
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
