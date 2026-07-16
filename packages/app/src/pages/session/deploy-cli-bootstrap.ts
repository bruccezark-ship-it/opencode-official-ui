import type { DirectorySDK } from "@/context/sdk"
import { resolveDeployNodeRuntime } from "@/pages/session/cos-deploy-runner"
import { fileText } from "@/pages/session/preview-structure"
import { formatServerError } from "@/utils/server-errors"

const POLL_INTERVAL_MS = 400
const PTY_MISSING_GRACE_MS = 300
const MAX_WAIT_MS = 90_000
/** Keep under common ARG_MAX / cmdline limits. */
const CHUNK_SIZE = 24_000
const BUNDLE_URL = "/deploy-cli/cli.mjs"
const PATH_MARKER_FILE = ".opencode-deploy-cli-path"
const ERROR_MARKER_FILE = ".opencode-deploy-cli-error"
const META_MARKER_FILE = ".opencode-deploy-cli-meta"
/** Reject empty / clearly truncated installs. */
const MIN_BUNDLE_BYTES = 50_000

/** Serialize bootstraps per serve directory to avoid interleaved stage uploads. */
const bootstrapLocks = new Map<string, Promise<string>>()

export type DeployCliBootstrapInput = {
  client: DirectorySDK["client"]
  serverUrl: string
  directory: string
  username?: string
  password?: string
  sameOrigin?: boolean
  authToken?: boolean
  onStatus?: (message: string) => void
}

async function waitForPtyExit(client: DirectorySDK["client"], ptyId: string, directory: string) {
  const started = Date.now()
  while (Date.now() - started < MAX_WAIT_MS) {
    const response = await client.pty.get({ ptyID: ptyId, directory }).catch(() => undefined)
    const info = response?.data
    if (!info) {
      if (Date.now() - started >= PTY_MISSING_GRACE_MS) return { exitCode: 0 }
    } else if (info.status === "exited") {
      return { exitCode: info.exitCode ?? 0 }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  await client.pty.remove({ ptyID: ptyId, directory }).catch(() => {})
  throw new Error("远程操作超时")
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer)
  const chunk = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function fetchDeployCliBundle() {
  // Cache-bust so a rebuilt smaller/larger bundle is never mixed with a stale cached copy.
  const response = await fetch(`${BUNDLE_URL}?v=${Date.now()}`, { cache: "reload" })
  if (!response.ok) {
    throw new Error(
      `无法加载发布 CLI 包（${response.status}）。请先在仓库根目录执行 bun run build:deploy`,
    )
  }
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength < MIN_BUNDLE_BYTES) {
    throw new Error(`发布 CLI 包异常过小（${buffer.byteLength} bytes），请重新执行 bun run build:deploy`)
  }
  return buffer
}

async function runRemoteNodeScript(
  input: DeployCliBootstrapInput,
  script: string,
  errorMessage: string,
  title: string,
) {
  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", script],
      cwd: input.directory,
      title,
    })
    .catch((error) => {
      throw new Error(`${errorMessage}: ${formatServerError(error)}`)
    })

  const pty = created?.data
  if (!pty) throw new Error(errorMessage)

  try {
    const exit = await waitForPtyExit(input.client, pty.id, input.directory)
    if (exit.exitCode !== 0 && exit.exitCode !== undefined) {
      const detail = await readProjectTextFile(input, ERROR_MARKER_FILE).catch(() => undefined)
      throw new Error(detail ? `${errorMessage}: ${detail}` : `${errorMessage} (exit ${exit.exitCode})`)
    }
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
  }
}

async function readProjectTextFile(input: DeployCliBootstrapInput, relativePath: string) {
  const result = await input.client.file
    .read({ directory: input.directory, path: relativePath })
    .catch(() => undefined)
  return fileText(result?.data)?.trim() || undefined
}

async function clearProjectMarker(input: DeployCliBootstrapInput, relativePath: string) {
  const script = [
    "const fs=require('fs')",
    "const path=require('path')",
    `try{fs.unlinkSync(path.join(process.cwd(),${JSON.stringify(relativePath)}))}catch{}`,
  ].join(";")
  await runRemoteNodeScript(input, script, "清理标记文件失败", "__opencode_deploy_cli_cleanup__").catch(
    () => undefined,
  )
}

/**
 * Probe remote CLI. When expectedBytes is set, require exact size match so stale
 * (e.g. typescript-bloated) bundles get replaced after UI rebuild.
 */
async function probeRemoteCliPath(
  input: DeployCliBootstrapInput,
  expectedBytes?: number,
): Promise<string | undefined> {
  await clearProjectMarker(input, PATH_MARKER_FILE)
  await clearProjectMarker(input, META_MARKER_FILE)
  await clearProjectMarker(input, ERROR_MARKER_FILE)

  const sizeCheck =
    expectedBytes !== undefined
      ? `fs.statSync(target).size===${expectedBytes}`
      : `fs.statSync(target).size>=${MIN_BUNDLE_BYTES}`

  const script = [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    "const target=path.join(os.homedir(),'.opencode-deploy','cli','cli.mjs')",
    `const marker=path.join(process.cwd(),${JSON.stringify(PATH_MARKER_FILE)})`,
    `const meta=path.join(process.cwd(),${JSON.stringify(META_MARKER_FILE)})`,
    `if(fs.existsSync(target)&&${sizeCheck}){`,
    "  fs.writeFileSync(marker,target,'utf8')",
    "  fs.writeFileSync(meta,String(fs.statSync(target).size),'utf8')",
    "  process.exit(0)",
    "}",
    "process.exit(2)",
  ].join(";")

  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", script],
      cwd: input.directory,
      title: "__opencode_deploy_cli_probe__",
    })
    .catch(() => undefined)

  const pty = created?.data
  if (!pty) return undefined

  try {
    const exit = await waitForPtyExit(input.client, pty.id, input.directory)
    if (exit.exitCode !== 0 && exit.exitCode !== undefined) return undefined
    const path = await readProjectTextFile(input, PATH_MARKER_FILE)
    return path || undefined
  } catch {
    return undefined
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
    await clearProjectMarker(input, PATH_MARKER_FILE)
    await clearProjectMarker(input, META_MARKER_FILE)
  }
}

function bootstrapLockKey(input: DeployCliBootstrapInput) {
  return `${input.serverUrl}::${input.directory}`
}

async function ensureRemoteDeployCliUnlocked(input: DeployCliBootstrapInput): Promise<string> {
  input.onStatus?.("正在准备发布 CLI 包…")
  const raw = await fetchDeployCliBundle()
  const expectedBytes = raw.byteLength

  input.onStatus?.("正在检测远程发布 CLI…")
  const existing = await probeRemoteCliPath(input, expectedBytes)
  if (existing) {
    input.onStatus?.("远程发布 CLI 已就绪")
    return existing.replace(/\\/g, "/")
  }

  const base64 = arrayBufferToBase64(raw)
  const expectedBase64Length = base64.length
  const chunks: string[] = []
  for (let i = 0; i < base64.length; i += CHUNK_SIZE) {
    chunks.push(base64.slice(i, i + CHUNK_SIZE))
  }

  // Unique stage file avoids races with a concurrent/old upload still appending to cli.mjs.b64.
  const stageName = `cli.mjs.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.b64`

  await clearProjectMarker(input, PATH_MARKER_FILE)
  await clearProjectMarker(input, ERROR_MARKER_FILE)

  const stageScript = [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    "const dir=path.join(os.homedir(),'.opencode-deploy','cli')",
    "fs.mkdirSync(dir,{recursive:true})",
    // Remove leftover staging files from failed/interrupted installs (common size-mismatch cause).
    "for(const name of fs.readdirSync(dir)){",
    "  if(name==='cli.mjs.b64'||(/^cli\\.mjs\\..*\\.b64$/.test(name))){",
    "    try{fs.unlinkSync(path.join(dir,name))}catch{}",
    "  }",
    "}",
    `const stage=path.join(dir,${JSON.stringify(stageName)})`,
    "const target=path.join(dir,'cli.mjs')",
    "fs.writeFileSync(stage,'')",
    "try{fs.unlinkSync(target)}catch{}",
    `try{fs.unlinkSync(path.join(process.cwd(),${JSON.stringify(ERROR_MARKER_FILE)}))}catch{}`,
  ].join(";")

  await runRemoteNodeScript(input, stageScript, "无法在远程准备 CLI 目录", "__opencode_deploy_cli_stage__")

  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index]!
    const percent = Math.min(99, Math.round(((index + 1) / chunks.length) * 100))
    input.onStatus?.(`正在上传发布 CLI… ${percent}%（${index + 1}/${chunks.length}）`)

    const appendScript = [
      "const fs=require('fs')",
      "const os=require('os')",
      "const path=require('path')",
      `const stage=path.join(os.homedir(),'.opencode-deploy','cli',${JSON.stringify(stageName)})`,
      "if(!fs.existsSync(stage))throw new Error('stage missing: '+stage)",
      `fs.appendFileSync(stage,${JSON.stringify(chunk)})`,
    ].join(";")

    await runRemoteNodeScript(
      input,
      appendScript,
      `无法上传发布 CLI 分片 ${index + 1}/${chunks.length}`,
      "__opencode_deploy_cli_append__",
    )
  }

  input.onStatus?.("正在解码安装发布 CLI…")
  const finalizeScript = [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    "const dir=path.join(os.homedir(),'.opencode-deploy','cli')",
    `const stage=path.join(dir,${JSON.stringify(stageName)})`,
    "const target=path.join(dir,'cli.mjs')",
    `const marker=path.join(process.cwd(),${JSON.stringify(PATH_MARKER_FILE)})`,
    `const errFile=path.join(process.cwd(),${JSON.stringify(ERROR_MARKER_FILE)})`,
    "try{",
    "  if(!fs.existsSync(stage))throw new Error('stage missing')",
    "  const payload=fs.readFileSync(stage,'utf8').replace(/\\s+/g,'')",
    "  if(!payload)throw new Error('empty payload')",
    `  if(payload.length!==${expectedBase64Length})throw new Error('b64 length mismatch: '+payload.length+' !== ${expectedBase64Length} (stale stage or concurrent upload; retry after: rm -rf ~/.opencode-deploy/cli)')`,
    "  const bytes=Buffer.from(payload,'base64')",
    `  if(bytes.length!==${expectedBytes})throw new Error('size mismatch: '+bytes.length+' !== ${expectedBytes} (stale stage or concurrent upload; retry after: rm -rf ~/.opencode-deploy/cli)')`,
    "  fs.writeFileSync(target,bytes)",
    "  try{fs.unlinkSync(stage)}catch{}",
    "  fs.writeFileSync(marker,target,'utf8')",
    "  process.exit(0)",
    "}catch(error){",
    "  try{fs.unlinkSync(stage)}catch{}",
    "  fs.writeFileSync(errFile,(error&&error.message)?error.message:String(error),'utf8')",
    "  process.exit(1)",
    "}",
  ].join(";")

  await runRemoteNodeScript(input, finalizeScript, "无法完成远程 CLI 安装", "__opencode_deploy_cli_finalize__")

  const installedPath = await readProjectTextFile(input, PATH_MARKER_FILE)
  const installError = await readProjectTextFile(input, ERROR_MARKER_FILE)
  await clearProjectMarker(input, PATH_MARKER_FILE)
  await clearProjectMarker(input, ERROR_MARKER_FILE)

  if (!installedPath) {
    throw new Error(
      installError
        ? `远程安装发布 CLI 失败：${installError}`
        : "远程安装发布 CLI 失败：未读到安装路径",
    )
  }

  input.onStatus?.("远程发布 CLI 安装完成")
  return installedPath.replace(/\\/g, "/")
}

/**
 * Ensure the served host has a usable COS deploy CLI.
 * Uploads the UI-bundled single-file CLI to ~/.opencode-deploy/cli/cli.mjs when missing or stale.
 */
export async function ensureRemoteDeployCli(input: DeployCliBootstrapInput): Promise<string> {
  const key = bootstrapLockKey(input)
  const pending = bootstrapLocks.get(key)
  if (pending) {
    input.onStatus?.("正在等待另一发布 CLI 安装完成…")
    return pending
  }

  const run = ensureRemoteDeployCliUnlocked(input).finally(() => {
    if (bootstrapLocks.get(key) === run) bootstrapLocks.delete(key)
  })
  bootstrapLocks.set(key, run)
  return run
}
