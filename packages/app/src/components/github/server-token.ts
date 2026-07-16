import type { DirectorySDK } from "@/context/sdk"
import { resolveDeployNodeRuntime } from "@/pages/session/cos-deploy-runner"
import { fileText } from "@/pages/session/preview-structure"
import { formatServerError } from "@/utils/server-errors"

const PTY_TITLE = "__opencode_github_token__"
const OUT_MARKER = ".opencode-github-token-out"
const ERR_MARKER = ".opencode-github-token-err"
const POLL_INTERVAL_MS = 300
const MAX_WAIT_MS = 30_000
const PTY_MISSING_GRACE_MS = 400

/** Server-side token file: ~/.opencode-github/token.json */
export const SERVER_GITHUB_TOKEN_DIR = ".opencode-github"
export const SERVER_GITHUB_TOKEN_FILE = "token.json"

export type ServerGitHubToken = {
  token: string
  username?: string
}

async function waitForPtyExit(client: DirectorySDK["client"], ptyId: string, directory: string) {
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
  throw new Error("操作 GitHub token 超时")
}

async function readProjectTextFile(client: DirectorySDK["client"], directory: string, relativePath: string) {
  const result = await client.file.read({ directory, path: relativePath }).catch(() => undefined)
  return fileText(result?.data)?.trim() || undefined
}

async function clearMarker(client: DirectorySDK["client"], directory: string, relativePath: string) {
  const script = [
    "const fs=require('fs')",
    "const path=require('path')",
    `try{fs.unlinkSync(path.join(process.cwd(),${JSON.stringify(relativePath)}))}catch{}`,
  ].join(";")
  const created = await client.pty
    .create({
      directory,
      command: resolveDeployNodeRuntime(),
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

function buildWriteScript(token: string, username?: string) {
  const payload = btoa(
    unescape(
      encodeURIComponent(
        JSON.stringify({
          token: token.trim(),
          username: username?.trim() || undefined,
          updatedAt: Date.now(),
        }),
      ),
    ),
  )

  return [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    `const dir=path.join(os.homedir(),${JSON.stringify(SERVER_GITHUB_TOKEN_DIR)})`,
    `const target=path.join(dir,${JSON.stringify(SERVER_GITHUB_TOKEN_FILE)})`,
    `const marker=path.join(process.cwd(),${JSON.stringify(OUT_MARKER)})`,
    `const errFile=path.join(process.cwd(),${JSON.stringify(ERR_MARKER)})`,
    `const payload=${JSON.stringify(payload)}`,
    "try{",
    "  fs.mkdirSync(dir,{recursive:true})",
    "  const text=Buffer.from(payload,'base64').toString('utf8')",
    "  fs.writeFileSync(target,text,{mode:0o600})",
    "  try{fs.chmodSync(target,0o600)}catch{}",
    "  fs.writeFileSync(marker,target,'utf8')",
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
    `const target=path.join(os.homedir(),${JSON.stringify(SERVER_GITHUB_TOKEN_DIR)},${JSON.stringify(SERVER_GITHUB_TOKEN_FILE)})`,
    `const marker=path.join(process.cwd(),${JSON.stringify(OUT_MARKER)})`,
    `const errFile=path.join(process.cwd(),${JSON.stringify(ERR_MARKER)})`,
    "try{",
    "  if(!fs.existsSync(target)) throw new Error('not found')",
    "  const raw=JSON.parse(fs.readFileSync(target,'utf8'))",
    "  const token=typeof raw.token==='string'?raw.token.trim():''",
    "  if(!token) throw new Error('empty token')",
    "  fs.writeFileSync(marker,JSON.stringify({token,username:typeof raw.username==='string'?raw.username:undefined}),'utf8')",
    "  process.exit(0)",
    "}catch(error){",
    "  fs.writeFileSync(errFile,(error&&error.message)?error.message:String(error),'utf8')",
    "  process.exit(1)",
    "}",
  ].join(";")
}

function buildClearScript() {
  return [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    `const target=path.join(os.homedir(),${JSON.stringify(SERVER_GITHUB_TOKEN_DIR)},${JSON.stringify(SERVER_GITHUB_TOKEN_FILE)})`,
    `const marker=path.join(process.cwd(),${JSON.stringify(OUT_MARKER)})`,
    "try{fs.unlinkSync(target)}catch{}",
    "fs.writeFileSync(marker,'cleared','utf8')",
    "process.exit(0)",
  ].join(";")
}

/** Persist GitHub token on the opencode serve host at ~/.opencode-github/token.json */
export async function writeGitHubTokenToServer(input: {
  client: DirectorySDK["client"]
  directory: string
  token: string
  username?: string
}) {
  const token = input.token.trim()
  if (!token) throw new Error("Token is required")

  await clearMarker(input.client, input.directory, OUT_MARKER)
  await clearMarker(input.client, input.directory, ERR_MARKER)

  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", buildWriteScript(token, input.username)],
      cwd: input.directory,
      title: PTY_TITLE,
    })
    .catch((error) => {
      throw new Error(formatServerError(error, undefined, "无法将 GitHub token 写入服务器"))
    })

  const pty = created.data
  if (!pty) throw new Error("无法将 GitHub token 写入服务器")

  try {
    const exit = await waitForPtyExit(input.client, pty.id, input.directory)
    const savedPath = await readProjectTextFile(input.client, input.directory, OUT_MARKER)
    const writeError = await readProjectTextFile(input.client, input.directory, ERR_MARKER)

    if ((exit.exitCode ?? 0) !== 0 || !savedPath) {
      throw new Error(
        writeError
          ? `写入服务器 GitHub token 失败：${writeError}`
          : `写入服务器 GitHub token 失败（exitCode: ${exit.exitCode ?? "unknown"}）`,
      )
    }

    return savedPath.replace(/\\/g, "/")
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
    await clearMarker(input.client, input.directory, OUT_MARKER).catch(() => undefined)
    await clearMarker(input.client, input.directory, ERR_MARKER).catch(() => undefined)
  }
}

/** Restore GitHub token from ~/.opencode-github/token.json on the serve host. */
export async function readGitHubTokenFromServer(input: {
  client: DirectorySDK["client"]
  directory: string
}): Promise<ServerGitHubToken | undefined> {
  await clearMarker(input.client, input.directory, OUT_MARKER)
  await clearMarker(input.client, input.directory, ERR_MARKER)

  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveDeployNodeRuntime(),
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

    const parsed = JSON.parse(raw) as { token?: string; username?: string }
    const token = parsed.token?.trim()
    if (!token) return
    return {
      token,
      username: parsed.username?.trim() || undefined,
    }
  } catch {
    return
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
    await clearMarker(input.client, input.directory, OUT_MARKER).catch(() => undefined)
    await clearMarker(input.client, input.directory, ERR_MARKER).catch(() => undefined)
  }
}

/** Remove the server-side GitHub token file. */
export async function clearGitHubTokenOnServer(input: {
  client: DirectorySDK["client"]
  directory: string
}) {
  await clearMarker(input.client, input.directory, OUT_MARKER)
  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", buildClearScript()],
      cwd: input.directory,
      title: `${PTY_TITLE}_clear`,
    })
    .catch(() => undefined)
  const pty = created?.data
  if (!pty) return
  try {
    await waitForPtyExit(input.client, pty.id, input.directory)
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
    await clearMarker(input.client, input.directory, OUT_MARKER).catch(() => undefined)
  }
}
