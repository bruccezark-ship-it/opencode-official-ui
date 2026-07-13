import type { DirectorySDK } from "@/context/sdk"
import { formatServerError } from "@/utils/server-errors"

const PREVIEW_GIT_PTY_TITLE = "__opencode_preview_git__"
export const PREVIEW_GIT_LOG_PATH = ".opencode/preview-git-log.json"
const POLL_INTERVAL_MS = 500
const MAX_WAIT_MS = 120_000

export type GitVersionEntry = {
  hash: string
  subject: string
  at: number
  version: number
}

function normalizePath(path: string) {
  return path.replace(/\\/g, "/")
}

function buildRootedScript(projectRoot: string, body: string) {
  return [
    'const fs=require("fs")',
    'const path=require("path")',
    'const {execSync}=require("child_process")',
    `const ROOT=${JSON.stringify(normalizePath(projectRoot))}`,
    body,
  ].join(";")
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
  throw new Error("Git command timed out")
}

async function runGitPtyScript(input: {
  client: DirectorySDK["client"]
  directory: string
  script: string
  errorMessage: string
}) {
  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: "node",
      args: ["-e", input.script],
      title: PREVIEW_GIT_PTY_TITLE,
    })
    .catch((error) => {
      throw new Error(`${input.errorMessage}: ${formatServerError(error)}`)
    })

  const pty = created?.data
  if (!pty) throw new Error(input.errorMessage)

  const exit = await waitForPtyExit(input.client, pty.id)
  await input.client.pty.remove({ ptyID: pty.id }).catch(() => {})

  if (exit.exitCode !== 0 && exit.exitCode !== undefined) {
    throw new Error(`${input.errorMessage} (exit ${exit.exitCode})`)
  }
}

function parseGitLogPayload(raw: string | undefined): GitVersionEntry[] {
  if (!raw?.trim()) return []

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }

  if (!Array.isArray(parsed)) return []

  const entries = parsed
    .map((item) => {
      if (!item || typeof item !== "object") return
      const record = item as Record<string, unknown>
      const hash = typeof record.hash === "string" ? record.hash : undefined
      const subject = typeof record.subject === "string" ? record.subject : ""
      const at = typeof record.at === "number" ? record.at : Number(record.at)
      if (!hash || !Number.isFinite(at)) return
      return { hash, subject, at, version: 0 }
    })
    .filter((item): item is GitVersionEntry => !!item)

  const total = entries.length
  return entries.map((item, index) => ({ ...item, version: total - index }))
}

export async function listGitVersions(input: {
  client: DirectorySDK["client"]
  directory: string
  readFile: (path: string) => Promise<string | undefined>
}) {
  const outPath = PREVIEW_GIT_LOG_PATH
  const script = buildRootedScript(
    input.directory,
    [
      `const outFile=path.join(ROOT,${JSON.stringify(outPath)})`,
      'try{',
      'const raw=execSync("git log --format=%H\\x1f%s\\x1f%at",{encoding:"utf8",cwd:ROOT,maxBuffer:10*1024*1024})',
      'const lines=raw.trim().split("\\n").filter(Boolean)',
      'const commits=lines.map((line)=>{const parts=line.split("\\x1f");return{hash:parts[0]||"",subject:parts[1]||"",at:Number(parts[2]||0)}}).filter((item)=>item.hash&&Number.isFinite(item.at))',
      'fs.mkdirSync(path.dirname(outFile),{recursive:true})',
      "fs.writeFileSync(outFile,JSON.stringify(commits))",
      "}catch(error){",
      'fs.mkdirSync(path.dirname(outFile),{recursive:true})',
      'fs.writeFileSync(outFile,JSON.stringify([]))',
      "}",
    ].join(""),
  )

  await runGitPtyScript({
    client: input.client,
    directory: input.directory,
    script,
    errorMessage: "Failed to read git history",
  })

  const raw = await input.readFile(outPath)
  return parseGitLogPayload(raw)
}

export async function ensureInitialGitCommit(input: {
  client: DirectorySDK["client"]
  directory: string
  message: string
}) {
  const script = buildRootedScript(
    input.directory,
    [
      "try{execSync('git rev-parse HEAD',{cwd:ROOT,stdio:'ignore'})}",
      "catch{",
      'execSync("git add -A",{cwd:ROOT})',
      `execSync(${JSON.stringify(`git commit -m ${JSON.stringify(input.message)}`)},{cwd:ROOT})`,
      "}",
    ].join(""),
  )

  await runGitPtyScript({
    client: input.client,
    directory: input.directory,
    script,
    errorMessage: "Failed to create initial commit",
  })
}

export async function resetGitVersion(input: {
  client: DirectorySDK["client"]
  directory: string
  hash: string
}) {
  const hash = input.hash.trim()
  if (!/^[0-9a-f]{7,40}$/i.test(hash)) {
    throw new Error("Invalid git commit hash")
  }

  const script = buildRootedScript(
    input.directory,
    `execSync(${JSON.stringify(`git reset --hard ${hash}`)},{cwd:ROOT})`,
  )

  await runGitPtyScript({
    client: input.client,
    directory: input.directory,
    script,
    errorMessage: "Failed to reset git version",
  })
}

export async function initGitRepository(input: {
  client: DirectorySDK["client"]
  directory: string
  initialCommitMessage: string
}) {
  const result = await input.client.project.initGit({ directory: input.directory })
  await ensureInitialGitCommit({
    client: input.client,
    directory: input.directory,
    message: input.initialCommitMessage,
  })
  return result.data
}
