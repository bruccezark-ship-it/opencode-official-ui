import type { OpencodeClient } from "@opencode-ai/sdk/v2/client"
import type { LocalProject } from "@/context/layout"
import type { Project } from "@opencode-ai/sdk/v2/client"
import {
  DEFAULT_PROJECTS_FOLDER,
  normalizeProjectsFolder,
  resolvePtyContextDirectory,
} from "@/pages/home-project-create"
import { fileText } from "@/pages/session/preview-structure"
import { formatServerError } from "@/utils/server-errors"

function resolveNodeRuntime() {
  return import.meta.env.VITE_DEPLOY_NODE_RUNTIME?.trim() || "node"
}

const PTY_TITLE = "__opencode_projects_folder__"
const OUT_MARKER = ".opencode-projects-folder-out"
const ERR_MARKER = ".opencode-projects-folder-err"
const POLL_INTERVAL_MS = 300
const MAX_WAIT_MS = 30_000
const PTY_MISSING_GRACE_MS = 400

/** Server-side UI settings: ~/.opencode-ui/settings.json */
export const SERVER_UI_SETTINGS_DIR = ".opencode-ui"
export const SERVER_UI_SETTINGS_FILE = "settings.json"

async function waitForPtyExit(client: OpencodeClient, ptyId: string, directory: string) {
  const started = Date.now()
  while (Date.now() - started < MAX_WAIT_MS) {
    const response = await client.pty.get({ ptyID: ptyId, directory }).catch(() => undefined)
    const info = response?.data
    if (!info) {
      if (Date.now() - started >= PTY_MISSING_GRACE_MS) return { exitCode: 0 as number | undefined }
    } else if (info.status === "exited") {
      return { exitCode: info.exitCode ?? 0 }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  await client.pty.remove({ ptyID: ptyId, directory }).catch(() => {})
  throw new Error("操作项目目录配置超时")
}

async function readProjectTextFile(client: OpencodeClient, directory: string, relativePath: string) {
  const result = await client.file.read({ directory, path: relativePath }).catch(() => undefined)
  return fileText(result?.data)?.trim() || undefined
}

async function clearMarker(client: OpencodeClient, directory: string, relativePath: string) {
  const script = [
    "const fs=require('fs')",
    "const path=require('path')",
    `try{fs.unlinkSync(path.join(process.cwd(),${JSON.stringify(relativePath)}))}catch{}`,
  ].join(";")
  const created = await client.pty
    .create({
      directory,
      command: resolveNodeRuntime(),
      args: ["-e", script],
      cwd: directory,
      title: `${PTY_TITLE}_cleanup`,
    })
    .catch(() => undefined)
  const pty = created?.data
  if (!pty) return
  try {
    await waitForPtyExit(client, pty.id, directory)
  } finally {
    await client.pty.remove({ ptyID: pty.id, directory }).catch(() => {})
  }
}

function buildWriteScript(projectsFolder: string) {
  const payload = btoa(
    unescape(
      encodeURIComponent(
        JSON.stringify({
          projectsFolder,
          updatedAt: Date.now(),
        }),
      ),
    ),
  )

  return [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    `const dir=path.join(os.homedir(),${JSON.stringify(SERVER_UI_SETTINGS_DIR)})`,
    `const target=path.join(dir,${JSON.stringify(SERVER_UI_SETTINGS_FILE)})`,
    `const marker=path.join(process.cwd(),${JSON.stringify(OUT_MARKER)})`,
    `const errFile=path.join(process.cwd(),${JSON.stringify(ERR_MARKER)})`,
    `const payload=${JSON.stringify(payload)}`,
    "try{",
    "  fs.mkdirSync(dir,{recursive:true})",
    "  const next=JSON.parse(Buffer.from(payload,'base64').toString('utf8'))",
    "  let existing={}",
    "  try{existing=JSON.parse(fs.readFileSync(target,'utf8'))}catch{}",
    "  const merged={...existing,...next}",
    "  fs.writeFileSync(target,JSON.stringify(merged,null,2),'utf8')",
    "  fs.writeFileSync(marker,JSON.stringify({projectsFolder:merged.projectsFolder}),'utf8')",
    "  process.exit(0)",
    "}catch(error){",
    "  fs.writeFileSync(errFile,(error&&error.message)?error.message:String(error),'utf8')",
    "  process.exit(1)",
    "}",
  ].join(";")
}

function buildReadScript() {
  return [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    `const target=path.join(os.homedir(),${JSON.stringify(SERVER_UI_SETTINGS_DIR)},${JSON.stringify(SERVER_UI_SETTINGS_FILE)})`,
    `const marker=path.join(process.cwd(),${JSON.stringify(OUT_MARKER)})`,
    `const errFile=path.join(process.cwd(),${JSON.stringify(ERR_MARKER)})`,
    "try{",
    "  if(!fs.existsSync(target)) throw new Error('not found')",
    "  const raw=JSON.parse(fs.readFileSync(target,'utf8'))",
    "  const projectsFolder=typeof raw.projectsFolder==='string'?raw.projectsFolder.trim():''",
    "  if(!projectsFolder) throw new Error('empty')",
    "  fs.writeFileSync(marker,JSON.stringify({projectsFolder}),'utf8')",
    "  process.exit(0)",
    "}catch(error){",
    "  fs.writeFileSync(errFile,(error&&error.message)?error.message:String(error),'utf8')",
    "  process.exit(1)",
    "}",
  ].join(";")
}

export function resolveProjectsFolderPtyDirectory(input: {
  homedir?: string
  projects: LocalProject[]
  serverProjects?: Project[]
  projectsFolder?: string
  /** Extra cwd when /path.home is unavailable (directory / worktree / open project). */
  fallbackDirectory?: string
}) {
  const home = input.homedir?.trim()
  if (home) {
    return (
      resolvePtyContextDirectory(input.projects, home, input.serverProjects ?? [], input.projectsFolder) ?? home
    )
  }

  const fallback = input.fallbackDirectory?.trim()
  if (fallback) return fallback

  const fromServer = input.serverProjects?.find((project) => !!project.worktree?.trim())?.worktree?.trim()
  if (fromServer) return fromServer

  const fromOpened = input.projects.find((project) => !!project.worktree?.trim())?.worktree?.trim()
  return fromOpened || undefined
}

/** Persist projects folder on the opencode serve host at ~/.opencode-ui/settings.json */
export async function writeProjectsFolderToServer(input: {
  client: OpencodeClient
  directory: string
  projectsFolder: string
}) {
  const projectsFolder = normalizeProjectsFolder(input.projectsFolder)

  await clearMarker(input.client, input.directory, OUT_MARKER)
  await clearMarker(input.client, input.directory, ERR_MARKER)

  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveNodeRuntime(),
      args: ["-e", buildWriteScript(projectsFolder)],
      cwd: input.directory,
      title: PTY_TITLE,
    })
    .catch((error) => {
      throw new Error(formatServerError(error, undefined, "无法将项目目录写入服务器"))
    })

  const pty = created.data
  if (!pty) throw new Error("无法将项目目录写入服务器")

  try {
    const exit = await waitForPtyExit(input.client, pty.id, input.directory)
    const saved = await readProjectTextFile(input.client, input.directory, OUT_MARKER)
    const writeError = await readProjectTextFile(input.client, input.directory, ERR_MARKER)

    if ((exit.exitCode ?? 0) !== 0 || !saved) {
      throw new Error(
        writeError
          ? `写入服务器项目目录失败：${writeError}`
          : `写入服务器项目目录失败（exitCode: ${exit.exitCode ?? "unknown"}）`,
      )
    }

    const parsed = JSON.parse(saved) as { projectsFolder?: string }
    return normalizeProjectsFolder(parsed.projectsFolder)
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
    await clearMarker(input.client, input.directory, OUT_MARKER).catch(() => undefined)
    await clearMarker(input.client, input.directory, ERR_MARKER).catch(() => undefined)
  }
}

/** Restore projects folder from ~/.opencode-ui/settings.json on the serve host. */
export async function readProjectsFolderFromServer(input: {
  client: OpencodeClient
  directory: string
}): Promise<string | undefined> {
  await clearMarker(input.client, input.directory, OUT_MARKER)
  await clearMarker(input.client, input.directory, ERR_MARKER)

  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveNodeRuntime(),
      args: ["-e", buildReadScript()],
      cwd: input.directory,
      title: PTY_TITLE,
    })
    .catch(() => undefined)

  const pty = created?.data
  if (!pty) return

  try {
    const exit = await waitForPtyExit(input.client, pty.id, input.directory)
    if ((exit.exitCode ?? 0) !== 0) return

    const raw = await readProjectTextFile(input.client, input.directory, OUT_MARKER)
    if (!raw) return

    const parsed = JSON.parse(raw) as { projectsFolder?: string }
    const value = parsed.projectsFolder?.trim()
    if (!value) return
    return normalizeProjectsFolder(value)
  } catch {
    return
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
    await clearMarker(input.client, input.directory, OUT_MARKER).catch(() => undefined)
    await clearMarker(input.client, input.directory, ERR_MARKER).catch(() => undefined)
  }
}

export { DEFAULT_PROJECTS_FOLDER }
