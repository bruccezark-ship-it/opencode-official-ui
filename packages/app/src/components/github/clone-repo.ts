import type { DirectorySDK } from "@/context/sdk"
import { resolveDeployNodeRuntime } from "@/pages/session/cos-deploy-runner"
import { GITHUB_CLONE_PTY_TITLE } from "./constants"

const POLL_INTERVAL_MS = 500
const MAX_WAIT_MS = 300_000
const EXIT_GIT_MISSING = 127

export type GitHubCloneErrorCode = "start" | "timeout" | "git_missing" | "failed"

export class GitHubCloneError extends Error {
  readonly code: GitHubCloneErrorCode
  readonly exitCode?: number

  constructor(code: GitHubCloneErrorCode, exitCode?: number) {
    super(code)
    this.name = "GitHubCloneError"
    this.code = code
    this.exitCode = exitCode
  }
}

function isWindowsPath(path: string) {
  return path.includes("\\") || /^[a-zA-Z]:/.test(path)
}

function joinPath(base: string, segment: string) {
  const sep = isWindowsPath(base) ? "\\" : "/"
  const trimmed = base.replace(/[\\/]+$/, "")
  const normalizedSegment = segment.replace(/^\/+|\/+$/g, "")
  return `${trimmed}${sep}${normalizedSegment}`
}

function resolveNodeRuntime() {
  return resolveDeployNodeRuntime()
}

async function waitForPtyExit(client: DirectorySDK["client"], ptyId: string) {
  const started = Date.now()

  while (Date.now() - started < MAX_WAIT_MS) {
    const response = await client.pty.get({ ptyID: ptyId }).catch(() => undefined)
    const info = response?.data

    if (!info) {
      if (Date.now() - started >= 300) return { exitCode: 0 }
    } else if (info.status === "exited") {
      return { exitCode: info.exitCode ?? 0 }
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }

  await client.pty.remove({ ptyID: ptyId }).catch(() => {})
  throw new GitHubCloneError("timeout")
}

function buildCloneScript(targetDirectory: string, repoName: string, cloneUrl: string) {
  // Keep the server-native path separators — do not rewrite to POSIX, or the
  // returned project path can disagree with where git actually cloned.
  // SSH clone uses the server's keys; BatchMode avoids hanging on passphrase prompts.
  return [
    'const fs=require("fs")',
    'const path=require("path")',
    'const cp=require("child_process")',
    `const ROOT=${JSON.stringify(targetDirectory)}`,
    `const REPO=${JSON.stringify(repoName)}`,
    `const URL=${JSON.stringify(cloneUrl)}`,
    `const GIT_MISSING=${EXIT_GIT_MISSING}`,
    "try{cp.execFileSync('git',['--version'],{stdio:'ignore'})}catch{process.exit(GIT_MISSING)}",
    "if(!fs.existsSync(ROOT))fs.mkdirSync(ROOT,{recursive:true})",
    "const dest=path.join(ROOT, REPO)",
    "if (fs.existsSync(dest)) process.exit(0)",
    'const env={...process.env,GIT_SSH_COMMAND:"ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new"}',
    'const result=cp.spawnSync("git", ["clone", "--depth", "1", URL, REPO], { cwd: ROOT, stdio: "inherit", shell: process.platform==="win32", env })',
    "process.exit(result.status ?? 1)",
  ].join(";")
}

export async function resolveGitHubProjectPath(input: {
  client: DirectorySDK["client"]
  serveDirectory: string
  targetDirectory: string
  repoName: string
  cloneUrl: string
}) {
  const projectPath = joinPath(input.targetDirectory, input.repoName)
  const runtime = resolveNodeRuntime()

  const created = await input.client.pty
    .create({
      directory: input.serveDirectory,
      command: runtime,
      args: ["-e", buildCloneScript(input.targetDirectory, input.repoName, input.cloneUrl)],
      title: GITHUB_CLONE_PTY_TITLE,
    })
    .catch(() => undefined)

  const pty = created?.data
  if (!pty) throw new GitHubCloneError("start")

  const exit = await waitForPtyExit(input.client, pty.id)
  await input.client.pty.remove({ ptyID: pty.id }).catch(() => {})

  if (exit.exitCode === EXIT_GIT_MISSING) {
    throw new GitHubCloneError("git_missing", exit.exitCode)
  }

  if (exit.exitCode !== 0 && exit.exitCode !== undefined) {
    throw new GitHubCloneError("failed", exit.exitCode)
  }

  return projectPath
}
