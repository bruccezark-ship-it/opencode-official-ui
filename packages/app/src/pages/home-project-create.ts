import { getFilename } from "@opencode-ai/core/util/path"
import type { OpencodeClient, Project } from "@opencode-ai/sdk/v2/client"
import type { LocalProject } from "@/context/layout"
import { pathKey, isPosixRootWorktree } from "@/utils/path-key"

/** Default relative path under $HOME for homepage new projects / GitHub clones. */
export const DEFAULT_PROJECTS_FOLDER = "opencode-projects"

export function isHomeRoute(pathname: string) {
  return pathname === "/" || pathname === ""
}

function isWindowsPath(path: string) {
  return path.includes("\\") || /^[a-zA-Z]:/.test(path)
}

function joinPath(base: string, segment: string) {
  const sep = isWindowsPath(base) ? "\\" : "/"
  const trimmed = base.replace(/[\\/]+$/, "")
  return `${trimmed}${sep}${segment}`
}

/** Normalize a user-configured path relative to $HOME (e.g. `pnpm_workspace/packages`). */
export function normalizeProjectsFolder(value?: string) {
  const cleaned = (value ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/+/g, "/")
  if (!cleaned) return DEFAULT_PROJECTS_FOLDER
  if (cleaned.includes("..") || cleaned.startsWith("/") || /^[a-zA-Z]:/.test(cleaned)) {
    return DEFAULT_PROJECTS_FOLDER
  }
  return cleaned
}

export function homeProjectsParent(homedir: string, projectsFolder?: string) {
  let result = homedir.replace(/[\\/]+$/, "")
  for (const segment of normalizeProjectsFolder(projectsFolder).split("/")) {
    if (!segment) continue
    result = joinPath(result, segment)
  }
  return result
}

function homeProjectsRoot(homedir: string, projectsFolder?: string) {
  return pathKey(homeProjectsParent(homedir, projectsFolder))
}

function isHomeProjectsPath(worktree: string, homedir: string, projectsFolder?: string) {
  const root = homeProjectsRoot(homedir, projectsFolder)
  const key = pathKey(worktree)
  return key === root || key.startsWith(`${root}/`)
}

export function isDeletableHomeProjectPath(worktree: string, homedir: string, projectsFolder?: string) {
  if (!worktree || !homedir) return false
  const root = homeProjectsRoot(homedir, projectsFolder)
  const key = pathKey(worktree)
  return key !== root && key.startsWith(`${root}/`)
}

function isUsablePtyContext(worktree: string, homedir: string, projectsFolder?: string) {
  if (!worktree) return false
  if (pathKey(worktree) === pathKey(homedir)) return false
  if (isPosixRootWorktree(worktree)) return false
  if (/^[A-Za-z]:[\\/]?$/.test(worktree.trim())) return false
  if (isHomeProjectsPath(worktree, homedir, projectsFolder)) return false
  return true
}

function ptyContextCandidates(projects: LocalProject[], serverProjects: Project[]) {
  const seen = new Set<string>()
  const candidates: string[] = []

  const add = (worktree?: string) => {
    if (!worktree || seen.has(pathKey(worktree))) return
    seen.add(pathKey(worktree))
    candidates.push(worktree)
  }

  for (const project of serverProjects) {
    add(project.worktree)
    for (const sandbox of project.sandboxes ?? []) add(sandbox)
  }
  for (const project of projects) add(project.worktree)

  return candidates
}

export function resolvePtyContextDirectory(
  projects: LocalProject[],
  homedir: string,
  serverProjects: Project[] = [],
  projectsFolder?: string,
) {
  return resolvePtyContextDirectories(projects, homedir, serverProjects, projectsFolder)[0]
}

export function resolvePtyContextDirectories(
  projects: LocalProject[],
  homedir: string,
  serverProjects: Project[] = [],
  projectsFolder?: string,
) {
  return ptyContextCandidates(projects, serverProjects).filter((worktree) =>
    isUsablePtyContext(worktree, homedir, projectsFolder),
  )
}

/** Short English adjective/noun pairs for homepage auto-project folders. */
const ENGLISH_ADJECTIVES = [
  "amber",
  "brave",
  "bright",
  "calm",
  "clear",
  "clever",
  "cosmic",
  "crisp",
  "eager",
  "fresh",
  "gentle",
  "golden",
  "happy",
  "keen",
  "kind",
  "lively",
  "lucky",
  "mighty",
  "noble",
  "quick",
  "quiet",
  "rapid",
  "sharp",
  "silent",
  "smart",
  "swift",
  "tidy",
  "vivid",
  "warm",
  "witty",
] as const

const ENGLISH_NOUNS = [
  "badger",
  "beacon",
  "cedar",
  "comet",
  "coral",
  "crane",
  "falcon",
  "forest",
  "harbor",
  "hawk",
  "island",
  "maple",
  "meadow",
  "nova",
  "orbit",
  "otter",
  "pine",
  "prism",
  "quill",
  "ridge",
  "river",
  "rocket",
  "sparrow",
  "stone",
  "tiger",
  "valley",
  "wave",
  "willow",
  "wizard",
  "wolf",
] as const

/** Random `adjective-noun` directory name (ASCII only). */
export function randomEnglishProjectName() {
  const adjective = ENGLISH_ADJECTIVES[Math.floor(Math.random() * ENGLISH_ADJECTIVES.length)]!
  const noun = ENGLISH_NOUNS[Math.floor(Math.random() * ENGLISH_NOUNS.length)]!
  return `${adjective}-${noun}`
}

/**
 * Homepage project folders must be ASCII English.
 * Latin prompt words become `kebab-case`; non-English / empty input → random English name.
 */
export function slugifyHomeProjectName(text: string) {
  const slug = text
    .trim()
    .slice(0, 64)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
  if (slug && /[a-z]/.test(slug)) return slug
  return randomEnglishProjectName()
}

function collectUsedWorktrees(projects: LocalProject[], serverProjects: Project[]) {
  const used = new Set<string>()
  for (const project of projects) used.add(pathKey(project.worktree))
  for (const project of serverProjects) {
    used.add(pathKey(project.worktree))
    for (const sandbox of project.sandboxes ?? []) used.add(pathKey(sandbox))
  }
  return used
}

function uniqueProjectDirectory(parent: string, name: string, used: Set<string>) {
  let candidate = name
  let index = 2
  while (used.has(pathKey(joinPath(parent, candidate)))) {
    candidate = `${name}-${index++}`
  }
  return joinPath(parent, candidate)
}

function windowsMkdirArgs(directory: string) {
  const escaped = directory.replace(/'/g, "''")
  return [
    "/d",
    "/s",
    "/c",
    "powershell",
    "-NoProfile",
    "-Command",
    `New-Item -ItemType Directory -Force -Path '${escaped}' | Out-Null`,
  ]
}

function windowsRemoveArgs(directory: string) {
  const escaped = directory.replace(/'/g, "''")
  return [
    "/d",
    "/s",
    "/c",
    "powershell",
    "-NoProfile",
    "-Command",
    `Remove-Item -LiteralPath '${escaped}' -Recurse -Force -ErrorAction Stop`,
  ]
}

const PTY_POLL_INTERVAL_MS = 100
const PTY_MAX_WAIT_MS = 30_000
const PTY_MISSING_GRACE_MS = 400

function resolveNodeRuntime() {
  return import.meta.env.VITE_DEPLOY_NODE_RUNTIME?.trim() || "node"
}

async function waitForPtyExit(client: OpencodeClient, ptyID: string, directory: string) {
  const started = Date.now()
  while (Date.now() - started < PTY_MAX_WAIT_MS) {
    const response = await client.pty.get({ ptyID, directory }).catch(() => undefined)
    const info = response?.data
    if (!info) {
      if (Date.now() - started >= PTY_MISSING_GRACE_MS) return { exitCode: 0 as number | undefined }
    } else if (info.status === "exited") {
      return { exitCode: info.exitCode ?? 0 }
    }
    await new Promise((resolve) => setTimeout(resolve, PTY_POLL_INTERVAL_MS))
  }
  await client.pty.remove({ ptyID, directory }).catch(() => undefined)
  return { exitCode: undefined }
}

async function runPty(
  client: OpencodeClient,
  ptyContextDirectory: string,
  command: string,
  args: string[],
  title: string,
) {
  const created = await client.pty
    .create({
      directory: ptyContextDirectory,
      cwd: ptyContextDirectory,
      command,
      args,
      title,
    })
    .then((x) => x.data)
    .catch(() => undefined)

  const ptyID = created?.id
  if (!ptyID) return false

  const exit = await waitForPtyExit(client, ptyID, ptyContextDirectory)
  await client.pty.remove({ ptyID, directory: ptyContextDirectory }).catch(() => undefined)
  return exit.exitCode === 0 || exit.exitCode === undefined
}

async function mkdirDirectory(
  client: OpencodeClient,
  ptyContextDirectories: string[],
  directory: string,
) {
  const win = isWindowsPath(directory)
  const nodeArgs = [
    "-e",
    `require("fs").mkdirSync(${JSON.stringify(directory)},{recursive:true})`,
  ]
  const shellCommand = win ? "cmd.exe" : "sh"
  const primaryArgs = win
    ? windowsMkdirArgs(directory)
    : ["-c", `mkdir -p "${directory}"`]

  for (const ptyContextDirectory of ptyContextDirectories) {
    if (await runPty(client, ptyContextDirectory, resolveNodeRuntime(), nodeArgs, "create-project")) {
      return directory
    }

    if (await runPty(client, ptyContextDirectory, shellCommand, primaryArgs, "create-project-shell")) {
      return directory
    }

    if (!win) continue

    const parent = directory.slice(0, directory.lastIndexOf("\\"))
    const fallback = [
      "/d",
      "/s",
      "/c",
      `mkdir "${parent}" 2>nul & mkdir "${directory}"`,
    ]
    if (await runPty(client, ptyContextDirectory, shellCommand, fallback, "create-project-fallback")) {
      return directory
    }
  }
}

/** Prefer existing project worktrees; fall back to $HOME so homepage can create the first project. */
export function resolveCreatePtyContextDirectories(
  projects: LocalProject[],
  homedir: string,
  serverProjects: Project[],
  projectsFolder?: string,
) {
  const candidates = resolvePtyContextDirectories(projects, homedir, serverProjects, projectsFolder)
  if (candidates.length > 0) return candidates
  if (homedir) return [homedir]
  return []
}

function resolveDeletePtyContextDirectories(
  projects: LocalProject[],
  homedir: string,
  serverProjects: Project[],
  directory: string,
  projectsFolder?: string,
) {
  const remaining = projects.filter((project) => pathKey(project.worktree) !== pathKey(directory))
  const candidates = resolvePtyContextDirectories(remaining, homedir, serverProjects, projectsFolder)
  if (candidates.length > 0) return candidates
  if (homedir) return [homedir]
  return []
}

async function rmdirDirectory(
  client: OpencodeClient,
  ptyContextDirectories: string[],
  directory: string,
) {
  const win = isWindowsPath(directory)
  const nodeArgs = [
    "-e",
    `require("fs").rmSync(${JSON.stringify(directory)},{recursive:true,force:true})`,
  ]
  const shellCommand = win ? "cmd.exe" : "sh"
  const primaryArgs = win
    ? windowsRemoveArgs(directory)
    : ["-c", `rm -rf "${directory}"`]

  for (const ptyContextDirectory of ptyContextDirectories) {
    if (await runPty(client, ptyContextDirectory, resolveNodeRuntime(), nodeArgs, "delete-project")) {
      return true
    }

    if (await runPty(client, ptyContextDirectory, shellCommand, primaryArgs, "delete-project-shell")) {
      return true
    }

    if (!win) continue

    const fallback = ["/d", "/s", "/c", `rmdir /s /q "${directory}"`]
    if (await runPty(client, ptyContextDirectory, shellCommand, fallback, "delete-project-fallback")) {
      return true
    }
  }

  return false
}

async function resolveProjectName(
  client: OpencodeClient,
  promptText: string,
  templateProjectID?: string,
) {
  if (templateProjectID && promptText.trim()) {
    try {
      const generated = await client.experimental.projectCopy
        .generateName({ projectID: templateProjectID, context: promptText })
        .then((x) => x.data?.name)
      if (generated?.trim()) return slugifyHomeProjectName(generated)
    } catch {}
  }
  return slugifyHomeProjectName(promptText)
}

async function seedFromTemplate(
  client: OpencodeClient,
  input: { templateProjectID: string; parent: string; directory: string },
) {
  for (const strategy of ["empty", "blank", "copy", "template", "scaffold"]) {
    try {
      const created = await client.v2.projectCopy
        .create({
          projectID: input.templateProjectID,
          directory: input.parent,
          name: getFilename(input.directory),
          strategy,
        })
        .then((x) => x.data?.directory)
      if (created) return created
    } catch {}
  }
}

async function resolveServerProjects(client: OpencodeClient, serverProjects: Project[] = []) {
  if (serverProjects.length > 0) return serverProjects
  return client.project
    .list()
    .then((x) => x.data ?? [])
    .catch(() => [])
}

export function resolveHomeTemplateProjectID(
  projects: LocalProject[],
  homedir: string,
  serverProjects: Project[] = [],
  projectsFolder?: string,
) {
  const worktree = resolvePtyContextDirectory(projects, homedir, serverProjects, projectsFolder)
  if (!worktree) return
  return serverProjects.find((project) => pathKey(project.worktree) === pathKey(worktree))?.id
}

export async function createHomeProjectDirectory(input: {
  client: OpencodeClient
  homedir: string
  promptText: string
  projects: LocalProject[]
  serverProjects?: Project[]
  templateProjectID?: string
  projectsFolder?: string
}) {
  const { client, homedir, promptText, projects } = input
  if (!homedir) return

  const serverProjects = await resolveServerProjects(client, input.serverProjects)
  const ptyContextDirectories = resolveCreatePtyContextDirectories(
    projects,
    homedir,
    serverProjects,
    input.projectsFolder,
  )
  if (ptyContextDirectories.length === 0) return

  const used = collectUsedWorktrees(projects, serverProjects)
  const baseName = await resolveProjectName(client, promptText, input.templateProjectID)
  const parent = homeProjectsParent(homedir, input.projectsFolder)
  const directory = uniqueProjectDirectory(parent, baseName, used)

  const physical = await mkdirDirectory(client, ptyContextDirectories, directory)
  if (!physical) return

  if (input.templateProjectID) {
    await seedFromTemplate(client, {
      templateProjectID: input.templateProjectID,
      parent,
      directory: physical,
    })
  }

  // Non-git folders are attached to the global `/` project and never appear in
  // project.list(). Initialize git so OpenCode writes a real project row to opencode.db.
  await client.project.initGit({ directory: physical }).catch(() => undefined)

  return physical
}

export async function deleteHomeProjectDirectory(input: {
  client: OpencodeClient
  homedir: string
  directory: string
  projects: LocalProject[]
  serverProjects?: Project[]
  projectsFolder?: string
}) {
  const { client, homedir, directory, projects } = input
  if (!homedir || !isDeletableHomeProjectPath(directory, homedir, input.projectsFolder)) return true

  const serverProjects = await resolveServerProjects(client, input.serverProjects)
  const ptyContextDirectories = resolveDeletePtyContextDirectories(
    projects,
    homedir,
    serverProjects,
    directory,
    input.projectsFolder,
  )
  if (ptyContextDirectories.length === 0) return false

  return rmdirDirectory(client, ptyContextDirectories, directory)
}

/**
 * Best-effort server-side project removal. Current OpenCode servers have no
 * DELETE /project/:id endpoint; when/if it lands this will succeed and stop
 * returning the project from project.list.
 */
export async function deleteServerProject(client: OpencodeClient, projectID: string) {
  if (!projectID || projectID === "global") return false
  try {
    const http = (client as OpencodeClient & { client: { delete: (opts: { url: string }) => Promise<{ response: Response }> } })
      .client
    const result = await http.delete({ url: `/project/${encodeURIComponent(projectID)}` })
    return result.response.ok || result.response.status === 204
  } catch {
    return false
  }
}
