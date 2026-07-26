import type { PackageJson } from "./preview-url"
import { extractPortFromViteConfig, resolvePreviewHost } from "./preview-url"
import { joinPath, parseScriptCwd } from "./preview-structure"

export const PREVIEW_PTY_TITLE = "尚网预览"
export const PREVIEW_START_TIMEOUT_MS = 120_000

export type ProjectKind = "node" | "static" | "python" | "unknown"
export type PackageManager = "bun" | "pnpm" | "yarn" | "npm"

export type ProjectStructure = {
  kind: ProjectKind
  rootDir: string
  rootFiles: string[]
  workspaceRootFiles: string[]
  packageJson: PackageJson | null
  workspacePackageJson: PackageJson | null
  viteConfig: string | null
  workspaceRootDir: string
  packagePath: string
}

export type PreviewStartPlan = {
  kind: ProjectKind
  label: string
  url: string
  port: number
  command: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
}

export function detectPackageManager(input: {
  packageJson?: PackageJson | null
  workspacePackageJson?: PackageJson | null
  rootFiles: string[]
  workspaceRootFiles?: string[]
}) {
  const files = new Set([...(input.workspaceRootFiles ?? []), ...input.rootFiles].map((name) => name.toLowerCase()))
  if (files.has("pnpm-workspace.yaml") || files.has("pnpm-lock.yaml")) return "pnpm" as const
  if (files.has("bun.lockb") || files.has("bun.lock")) return "bun" as const
  if (files.has("yarn.lock")) return "yarn" as const
  if (files.has("package-lock.json")) return "npm" as const

  const manager = input.packageJson?.packageManager?.split("@")[0]
  if (manager === "bun" || manager === "pnpm" || manager === "yarn" || manager === "npm") return manager

  const workspaceManager = input.workspacePackageJson?.packageManager?.split("@")[0]
  if (workspaceManager === "bun" || workspaceManager === "pnpm" || workspaceManager === "yarn" || workspaceManager === "npm") {
    return workspaceManager
  }

  return "npm" as const
}

export function resolveDevScriptName(scripts: Record<string, string> | undefined) {
  if (!scripts) return
  if (scripts.dev) return "dev"
  if (scripts.serve) return "serve"
  if (scripts.start) return "start"
  if (scripts.preview) return "preview"
}

export function buildPackageManagerRun(manager: PackageManager, script: string, extraArgs: string[] = []) {
  switch (manager) {
    case "bun":
      return { command: "bun", args: ["run", script, ...extraArgs] }
    case "pnpm":
      return { command: "pnpm", args: ["run", script, ...extraArgs] }
    case "yarn":
      return { command: "yarn", args: [script, ...extraArgs] }
    default:
      return { command: "npm", args: ["run", script, ...extraArgs] }
  }
}

export function buildPnpmFilterRun(packageName: string, script: string, extraArgs: string[] = []) {
  return { command: "pnpm", args: ["--filter", packageName, "run", script, ...extraArgs] }
}

export function parseDevScriptParts(script: string) {
  const parts: string[] = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(script.trim())) !== null) {
    parts.push(match[1] ?? match[2] ?? match[3])
  }
  return parts
}

export function buildDevScriptPortArgs(input: {
  remote: boolean
  packageJson?: PackageJson | null
  viteConfig?: string | null
  script?: string
  previewPort: number
}) {
  const flags: string[] = []
  const viteLike = usesVite(input) || usesAstro(input)
  if (input.remote && viteLike) flags.push("--host")
  if (input.remote && usesNext(input)) flags.push("-H", "0.0.0.0")
  if (viteLike) {
    flags.push("--port", String(input.previewPort), "--strictPort")
  } else if (usesNext(input)) {
    flags.push("-p", String(input.previewPort))
  } else {
    const configPort = input.viteConfig ? extractPortFromViteConfig(input.viteConfig) : undefined
    if (configPort && input.previewPort !== configPort) {
      flags.push("--port", String(input.previewPort), "--strictPort")
    }
  }
  return flags
}

export function hasDevViteConfig(rootFiles: string[]) {
  return rootFiles.some((file) => file.toLowerCase() === "vite.config.dev.ts")
}

export function resolvePnpmDevScriptParts(structure: ProjectStructure, devScript: string) {
  const parts = parseDevScriptParts(devScript)
  if (!hasDevViteConfig(structure.rootFiles)) return parts
  if (parts[0] !== "vite") return parts

  const configIndex = parts.findIndex((part) => part === "--config" || part === "-c")
  if (configIndex !== -1) return parts

  parts.splice(1, 0, "--config", "vite.config.dev.ts")
  return parts
}

export function buildPnpmLocalDevRun(structure: ProjectStructure, devScript: string, portArgs: string[] = []) {
  return { command: "pnpm", args: [...resolvePnpmDevScriptParts(structure, devScript), ...portArgs] }
}

export function previewPackageCwd(structure: ProjectStructure) {
  if (structure.rootDir) return structure.rootDir
  if (structure.workspaceRootDir) return undefined
  return structure.packagePath || undefined
}

export function isPreviewStartable(structure: ProjectStructure) {
  if (structure.kind === "static") return true
  if (structure.kind === "python" && structure.rootFiles.some((file) => file === "manage.py")) return true
  if (structure.kind === "node" && structure.packageJson) {
    return Boolean(resolveDevScriptName(structure.packageJson.scripts))
  }
  return false
}

export function matchesWorkspaceTarget(delegatedCwd: string | undefined, structure: ProjectStructure) {
  if (!delegatedCwd) return false
  if (delegatedCwd === structure.rootDir) return true
  if (delegatedCwd === structure.packagePath) return true
  return false
}

export function matchesPnpmFilterTarget(filter: string, structure: ProjectStructure) {
  const normalized = filter.replace(/^['"]|['"]$/g, "")
  const packageName = structure.packageJson?.name
  if (packageName && (normalized === packageName || normalized.endsWith(`/${packageName}`))) return true
  if (structure.packagePath) {
    if (normalized === structure.packagePath) return true
    if (normalized === `./${structure.packagePath}`) return true
    if (normalized.endsWith(`/${structure.packagePath}`)) return true
  }
  return false
}

export function isPnpmWorkspaceStructure(structure: ProjectStructure) {
  const files = new Set(structure.workspaceRootFiles.map((name) => name.toLowerCase()))
  if (files.has("pnpm-workspace.yaml") || files.has("pnpm-lock.yaml")) return true
  if (structure.workspacePackageJson?.packageManager?.split("@")[0] === "pnpm") return true
  return (
    detectPackageManager({
      packageJson: structure.packageJson,
      workspacePackageJson: structure.workspacePackageJson,
      rootFiles: structure.rootFiles,
      workspaceRootFiles: structure.workspaceRootFiles,
    }) === "pnpm"
  )
}

export function shouldUsePnpmLocalDev(structure: ProjectStructure) {
  return isPnpmWorkspaceStructure(structure)
}

export function usesAstro(input: { packageJson?: PackageJson | null; script?: string }) {
  const deps = { ...input.packageJson?.dependencies, ...input.packageJson?.devDependencies }
  return Boolean(deps?.astro || (input.script && /\bastro\b/.test(input.script)))
}

export function usesVite(input: { packageJson?: PackageJson | null; viteConfig?: string | null; script?: string }) {
  if (usesAstro(input)) return false
  const deps = { ...input.packageJson?.dependencies, ...input.packageJson?.devDependencies }
  return Boolean(
    input.viteConfig ||
      deps?.vite ||
      deps?.["@vitejs/plugin-react"] ||
      input.script?.includes("vite"),
  )
}

export function usesNext(input: { packageJson?: PackageJson | null; script?: string }) {
  const deps = { ...input.packageJson?.dependencies, ...input.packageJson?.devDependencies }
  return Boolean(deps?.next || input.script?.includes("next"))
}

export type PreviewSelectDeployStrategy = "static" | "next-app" | "next-pages" | "vite-plugin" | "astro" | "fallback"

function previewAppRoot(structure: ProjectStructure) {
  return structure.packagePath || structure.rootDir || ""
}

export function nextAppLayoutPaths(structure: ProjectStructure) {
  const root = previewAppRoot(structure)
  return [
    joinPath(root, "app/layout.tsx"),
    joinPath(root, "app/layout.jsx"),
    joinPath(root, "app/layout.js"),
    joinPath(root, "src/app/layout.tsx"),
    joinPath(root, "src/app/layout.jsx"),
  ]
}

export function nextPagesDocumentPaths(structure: ProjectStructure) {
  const root = previewAppRoot(structure)
  return [
    joinPath(root, "pages/_document.tsx"),
    joinPath(root, "pages/_document.jsx"),
    joinPath(root, "pages/_document.js"),
    joinPath(root, "src/pages/_document.tsx"),
    joinPath(root, "src/pages/_document.jsx"),
  ]
}

export function astroLayoutPaths(structure: ProjectStructure) {
  const root = previewAppRoot(structure)
  const names = [
    "src/layouts/Layout.astro",
    "src/layouts/BaseLayout.astro",
    "src/layouts/Base.astro",
    "src/layouts/MainLayout.astro",
    "src/layouts/Main.astro",
    "src/layouts/RootLayout.astro",
    "src/layouts/DefaultLayout.astro",
    "layouts/Layout.astro",
    "src/pages/index.astro",
    "pages/index.astro",
    "src/components/Layout.astro",
  ]
  const paths = names.flatMap((name) => [joinPath(root, name), name])
  const seen = new Set<string>()
  return paths.filter((path) => {
    const normalized = path.replace(/\\/g, "/")
    if (!normalized || seen.has(normalized)) return false
    seen.add(normalized)
    return true
  })
}

export function viteConfigPaths(structure: ProjectStructure) {
  const root = previewAppRoot(structure)
  const paths = [
    structure.viteConfig,
    joinPath(root, "vite.config.ts"),
    joinPath(root, "vite.config.js"),
    joinPath(root, "vite.config.mjs"),
    joinPath(root, "vite.config.cjs"),
    "vite.config.ts",
    "vite.config.js",
    "vite.config.mjs",
    "vite.config.cjs",
  ].filter(Boolean) as string[]

  const seen = new Set<string>()
  return paths.filter((path) => {
    const normalized = path.replace(/\\/g, "/")
    if (seen.has(normalized)) return false
    seen.add(normalized)
    return true
  })
}

export async function resolvePreviewSelectDeployStrategy(input: {
  structure: ProjectStructure
  readFile: (path: string) => Promise<string | undefined>
  /** When the dev server is already running, prefer index.html injection over vite-plugin. */
  serverRunning?: boolean
}): Promise<PreviewSelectDeployStrategy> {
  const { structure, readFile } = input

  if (structure.kind === "static") return "static"

  const scripts = structure.packageJson?.scripts ?? {}
  const scriptName = resolveDevScriptName(scripts)
  const script = scriptName ? scripts[scriptName] : undefined

  if (usesNext({ packageJson: structure.packageJson, script })) {
    for (const path of nextAppLayoutPaths(structure)) {
      if (await readFile(path)) return "next-app"
    }
    for (const path of nextPagesDocumentPaths(structure)) {
      if (await readFile(path)) return "next-pages"
    }
  }

  // Astro has no root index.html; inject into layouts/pages instead of vite-plugin
  // (transformIndexHtml is unreliable under Astro).
  if (usesAstro({ packageJson: structure.packageJson, script })) {
    for (const path of astroLayoutPaths(structure)) {
      if (await readFile(path)) return "astro"
    }
    return "astro"
  }

  // Prefer vite-plugin (picker HTML inject + JSX loc AST inject) when a Vite config exists and
  // the server is not yet running so the plugin loads on cold start. When the server is already
  // running, fall back to index.html injection so picker works immediately without restart.
  const hasVite =
    Boolean(structure.viteConfig) ||
    Boolean(script && /\bvite\b/.test(script)) ||
    Boolean(structure.packageJson?.dependencies?.vite || structure.packageJson?.devDependencies?.vite)

  if (hasVite) {
    for (const path of viteConfigPaths(structure)) {
      // Skip Astro config content accidentally stored in viteConfig — only real vite.config paths.
      if (/\bastro\.config\./i.test(path)) continue
      if (await readFile(path)) {
        if (input.serverRunning) return "fallback"
        return "vite-plugin"
      }
    }
  }

  // Other node projects: inject via index.html / layout entry.
  return "fallback"
}

export function buildDevScriptExtraArgs(input: {
  remote: boolean
  packageJson?: PackageJson | null
  viteConfig?: string | null
  script?: string
  previewPort: number
}) {
  const flags = buildDevScriptPortArgs(input)
  if (flags.length === 0) return []
  return ["--", ...flags]
}

export function previewLaunchPlatform(serverUrl: string, configuredHost?: string) {
  if (resolvePreviewHost(serverUrl, configuredHost) !== "localhost") return "unix" as const
  if (typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent)) return "windows" as const
  return "unix" as const
}

export function formatPreviewShellCommand(input: { command: string; args: string[]; cwd?: string }) {
  const run = [input.command, ...input.args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(" ")
  if (!input.cwd) return run
  return `cd "${input.cwd}" && ${run}`
}

export function buildPreviewPtyLaunch(plan: PreviewStartPlan, platform: "windows" | "unix") {
  const script = formatPreviewShellCommand(plan)
  if (platform === "windows") {
    return {
      command: "cmd.exe",
      args: ["/d", "/s", "/c", script],
      env: plan.env,
    }
  }
  return {
    command: "sh",
    args: ["-lc", script],
    env: plan.env,
  }
}

function remoteDevEnv(remote: boolean) {
  if (!remote) return undefined
  return {
    HOST: "0.0.0.0",
    NUXT_HOST: "0.0.0.0",
  }
}

function previewEnv(remote: boolean, structure?: ProjectStructure) {
  const env: Record<string, string> = {
    BROWSER: "none",
    ...(remoteDevEnv(remote) ?? {}),
  }
  if (structure && shouldUsePnpmLocalDev(structure)) {
    env.PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN = "false"
  }
  return env
}

function resolveNodeStartPlan(input: {
  structure: ProjectStructure
  host: string
  remote: boolean
  preview: { url: string; port: number }
  cwd?: string
  scriptPackageJson: PackageJson
  script: string
  label: string
  run?: { command: string; args: string[] }
}) {
  const scripts = input.scriptPackageJson.scripts ?? {}
  const devScript = scripts[input.script] ?? input.script
  const manager = detectPackageManager({
    packageJson: input.scriptPackageJson,
    workspacePackageJson: input.structure.workspacePackageJson,
    rootFiles: input.structure.rootFiles,
    workspaceRootFiles: input.structure.workspaceRootFiles,
  })
  const extraArgs = buildDevScriptExtraArgs({
    remote: input.remote,
    packageJson: input.structure.packageJson,
    viteConfig: input.structure.viteConfig,
    script: devScript,
    previewPort: input.preview.port,
  })
  const run = input.run ?? buildPackageManagerRun(manager, input.script, extraArgs)

  return {
    kind: "node" as const,
    label: input.label,
    url: input.preview.url,
    port: input.preview.port,
    command: run.command,
    args: run.args,
    cwd: input.cwd,
    env: previewEnv(input.remote, input.structure),
  }
}

function resolvePnpmLocalStartPlan(input: {
  structure: ProjectStructure
  host: string
  remote: boolean
  preview: { url: string; port: number }
  script: string
  scripts: Record<string, string>
}) {
  const { structure, remote, preview, script, scripts } = input
  const devScript = scripts[script] ?? script
  const portArgs = buildDevScriptPortArgs({
    remote,
    packageJson: structure.packageJson,
    viteConfig: structure.viteConfig,
    script: devScript,
    previewPort: preview.port,
  })
  const run = buildPnpmLocalDevRun(structure, devScript, portArgs)
  const cwd = previewPackageCwd(structure)

  return resolveNodeStartPlan({
    structure,
    host: input.host,
    remote,
    preview,
    cwd,
    scriptPackageJson: structure.packageJson!,
    script,
    label: ["pnpm", ...run.args].join(" "),
    run,
  })
}

export function detectProjectKind(rootFiles: string[], packageJson: PackageJson | null) {
  const files = new Set(rootFiles.map((name) => name.toLowerCase()))
  if (packageJson) return "node" as const
  if (files.has("index.html")) return "static" as const
  if (files.has("manage.py") || files.has("pyproject.toml") || files.has("requirements.txt")) return "python" as const
  return "unknown" as const
}

export function resolvePreviewStartPlan(input: {
  structure: ProjectStructure
  host: string
  remote: boolean
  preview: { url: string; port: number }
}): PreviewStartPlan | undefined {
  const { structure, host, remote, preview } = input

  if (structure.kind === "node" && structure.packageJson) {
    const workspace = structure.workspacePackageJson
    const workspaceDev = workspace?.scripts?.dev ?? workspace?.scripts?.start
    const delegatedCwd = workspaceDev ? parseScriptCwd(workspaceDev) : undefined
    const workspaceScript = workspace ? resolveDevScriptName(workspace.scripts ?? {}) : undefined

    const scripts = structure.packageJson.scripts ?? {}
    const script = resolveDevScriptName(scripts)
    if (!script) return

    if (shouldUsePnpmLocalDev(structure)) {
      return resolvePnpmLocalStartPlan({
        structure,
        host,
        remote,
        preview,
        script,
        scripts,
      })
    }

    if (
      workspace &&
      workspaceScript &&
      matchesWorkspaceTarget(delegatedCwd, structure)
    ) {
      return resolveNodeStartPlan({
        structure,
        host,
        remote,
        preview,
        cwd: structure.workspaceRootDir || undefined,
        scriptPackageJson: workspace,
        script: workspaceScript,
        label: `${detectPackageManager({
          packageJson: workspace,
          workspacePackageJson: workspace,
          rootFiles: structure.workspaceRootFiles,
          workspaceRootFiles: structure.workspaceRootFiles,
        })} run ${workspaceScript}`,
      })
    }

    return resolveNodeStartPlan({
      structure,
      host,
      remote,
      preview,
      cwd: structure.rootDir || undefined,
      scriptPackageJson: structure.packageJson,
      script,
      label: structure.rootDir ? `${detectPackageManager({
        packageJson: structure.packageJson,
        workspacePackageJson: structure.workspacePackageJson,
        rootFiles: structure.rootFiles,
        workspaceRootFiles: structure.workspaceRootFiles,
      })} run ${script} (${structure.rootDir})` : `${detectPackageManager({
        packageJson: structure.packageJson,
        workspacePackageJson: structure.workspacePackageJson,
        rootFiles: structure.rootFiles,
        workspaceRootFiles: structure.workspaceRootFiles,
      })} run ${script}`,
    })
  }

  if (structure.kind === "static") {
    return {
      kind: "static",
      label: "npx serve",
      url: preview.url,
      port: preview.port,
      command: "npx",
      args: ["--yes", "serve", "-l", String(preview.port)],
      env: previewEnv(remote),
    }
  }

  if (structure.kind === "python" && structure.rootFiles.some((file) => file === "manage.py")) {
    return {
      kind: "python",
      label: "python manage.py runserver",
      url: preview.url,
      port: preview.port,
      command: "python",
      args: ["manage.py", "runserver", `${remote ? "0.0.0.0" : host}:${preview.port}`],
      env: previewEnv(remote),
    }
  }

  return undefined
}

export type PreviewRunPhase = "idle" | "checking" | "starting" | "waiting" | "ready" | "failed"

export function previewPhaseMessageKey(phase: PreviewRunPhase) {
  switch (phase) {
    case "checking":
      return "session.preview.checking"
    case "starting":
      return "session.preview.starting"
    case "waiting":
      return "session.preview.waiting"
    case "failed":
      return "session.preview.failed"
    default:
      return undefined
  }
}
