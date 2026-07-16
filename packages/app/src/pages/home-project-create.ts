import { getFilename } from "@opencode-ai/core/util/path"
import type { OpencodeClient, Project } from "@opencode-ai/sdk/v2/client"
import type { LocalProject } from "@/context/layout"
import { pathKey } from "@/utils/path-key"

const PROJECTS_FOLDER = "opencode-projects"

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

function homeProjectsRoot(homedir: string) {
  return pathKey(joinPath(homedir, PROJECTS_FOLDER))
}

function isHomeProjectsPath(worktree: string, homedir: string) {
  const root = homeProjectsRoot(homedir)
  const key = pathKey(worktree)
  return key === root || key.startsWith(`${root}/`)
}

export function isDeletableHomeProjectPath(worktree: string, homedir: string) {
  if (!worktree || !homedir) return false
  const root = homeProjectsRoot(homedir)
  const key = pathKey(worktree)
  return key !== root && key.startsWith(`${root}/`)
}

function isUsablePtyContext(worktree: string, homedir: string) {
  if (!worktree) return false
  if (pathKey(worktree) === pathKey(homedir)) return false
  if (worktree === "/") return false
  if (/^[A-Za-z]:[\\/]?$/.test(worktree)) return false
  if (isHomeProjectsPath(worktree, homedir)) return false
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
) {
  return resolvePtyContextDirectories(projects, homedir, serverProjects)[0]
}

export function resolvePtyContextDirectories(
  projects: LocalProject[],
  homedir: string,
  serverProjects: Project[] = [],
) {
  return ptyContextCandidates(projects, serverProjects).filter((worktree) =>
    isUsablePtyContext(worktree, homedir),
  )
}

export function slugifyHomeProjectName(text: string) {
  const trimmed = text.trim().slice(0, 48)
  const slug = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
  return slug || `project-${Date.now()}`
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

async function runPty(
  client: OpencodeClient,
  ptyContextDirectory: string,
  args: string[],
  title: string,
) {
  const created = await client.pty
    .create({
      directory: ptyContextDirectory,
      cwd: ptyContextDirectory,
      command: isWindowsPath(ptyContextDirectory) ? "cmd.exe" : "sh",
      args,
      title,
    })
    .then((x) => x.data)
    .catch(() => undefined)

  const ptyID = created?.id
  if (!ptyID) return false

  await new Promise((resolve) => setTimeout(resolve, 800))
  await client.pty.remove({ ptyID, directory: ptyContextDirectory }).catch(() => undefined)
  return true
}

async function mkdirDirectory(
  client: OpencodeClient,
  ptyContextDirectories: string[],
  directory: string,
) {
  const win = isWindowsPath(directory)
  const primaryArgs = win
    ? windowsMkdirArgs(directory)
    : ["-c", `mkdir -p "${directory}"`]

  for (const ptyContextDirectory of ptyContextDirectories) {
    if (await runPty(client, ptyContextDirectory, primaryArgs, "create-project")) return directory

    if (!win) continue

    const parent = directory.slice(0, directory.lastIndexOf("\\"))
    const fallback = [
      "/d",
      "/s",
      "/c",
      `mkdir "${parent}" 2>nul & mkdir "${directory}"`,
    ]
    if (await runPty(client, ptyContextDirectory, fallback, "create-project-fallback")) return directory
  }
}

function resolveDeletePtyContextDirectories(
  projects: LocalProject[],
  homedir: string,
  serverProjects: Project[],
  directory: string,
) {
  const remaining = projects.filter((project) => pathKey(project.worktree) !== pathKey(directory))
  const candidates = resolvePtyContextDirectories(remaining, homedir, serverProjects)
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
  const primaryArgs = win
    ? windowsRemoveArgs(directory)
    : ["-c", `rm -rf "${directory}"`]

  for (const ptyContextDirectory of ptyContextDirectories) {
    if (await runPty(client, ptyContextDirectory, primaryArgs, "delete-project")) return true

    if (!win) continue

    const fallback = ["/d", "/s", "/c", `rmdir /s /q "${directory}"`]
    if (await runPty(client, ptyContextDirectory, fallback, "delete-project-fallback")) return true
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
) {
  const worktree = resolvePtyContextDirectory(projects, homedir, serverProjects)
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
}) {
  const { client, homedir, promptText, projects } = input
  if (!homedir) return

  const serverProjects = await resolveServerProjects(client, input.serverProjects)
  const ptyContextDirectories = resolvePtyContextDirectories(projects, homedir, serverProjects)
  if (ptyContextDirectories.length === 0) return

  const used = collectUsedWorktrees(projects, serverProjects)
  const baseName = await resolveProjectName(client, promptText, input.templateProjectID)
  const parent = joinPath(homedir, PROJECTS_FOLDER)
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

  return physical
}

export async function deleteHomeProjectDirectory(input: {
  client: OpencodeClient
  homedir: string
  directory: string
  projects: LocalProject[]
  serverProjects?: Project[]
}) {
  const { client, homedir, directory, projects } = input
  if (!homedir || !isDeletableHomeProjectPath(directory, homedir)) return true

  const serverProjects = await resolveServerProjects(client, input.serverProjects)
  const ptyContextDirectories = resolveDeletePtyContextDirectories(
    projects,
    homedir,
    serverProjects,
    directory,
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
