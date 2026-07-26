import type { DirectorySDK } from "@/context/sdk"
import type { DeploySseEvent, UndeploySseEvent } from "@/pages/session/cos-deploy"
import type { ServerDeploySseEvent } from "@/pages/session/server-deploy"
import { fileText } from "@/pages/session/preview-structure"
import { formatServerError } from "@/utils/server-errors"
import { terminalWebSocketURL } from "@/utils/terminal-websocket-url"

const DEPLOY_EVENT_MARKER = "@@DEPLOY@@"
const DEPLOY_INPUT_MARKER = "@@DEPLOY_INPUT@@"
const DEPLOY_RESULT_FILE = ".opencode-deploy-cli-result.json"
const DEPLOY_PTY_TITLE = "__opencode_cos_deploy__"
const DEPLOY_INPUT_FILE = ".opencode-deploy-input"
const SERVER_DEPLOY_CREDS_FILE = ".opencode-server-deploy-creds.json"
const POLL_INTERVAL_MS = 500

export type DeployInputPayload =
  | { action: "verify" | "refresh" | "cancel" }
  | { action: "route-discovery-select"; sessionId: string; optionId: string }
  | { action: "route-discovery-browser"; sessionId: string }
  | { action: "route-discovery-cancel"; sessionId: string }

type DeployCliCommand = {
  subcommand:
    | "status"
    | "preview"
    | "deploy"
    | "domains"
    | "cdn-domains"
    | "suspend"
    | "resume"
    | "undeploy"
    | "server-config"
    | "server-deploy"
  args: string[]
}

type RunDeployCliInput = {
  client: DirectorySDK["client"]
  serverUrl: string
  directory: string
  projectRoot: string
  command: DeployCliCommand
  /** Absolute CLI path on the opencode serve host (overrides VITE_DEPLOY_CLI_SCRIPT). */
  cliScript?: string
  username?: string
  password?: string
  sameOrigin?: boolean
  authToken?: boolean
  extraEnv?: Record<string, string>
  onEvent?: (
    event:
      | DeploySseEvent
      | UndeploySseEvent
      | ServerDeploySseEvent
      | { type: "result"; data: unknown }
  ) => void
  onReady?: (send: (payload: DeployInputPayload) => Promise<boolean>) => void
  signal?: AbortSignal
}

const STREAMING_DEPLOY_COMMANDS = new Set<DeployCliCommand["subcommand"]>([
  "deploy",
  "suspend",
  "resume",
  "undeploy",
  "server-deploy",
])

const RESULT_DEPLOY_COMMANDS = new Set<DeployCliCommand["subcommand"]>([
  "status",
  "preview",
  "domains",
  "cdn-domains",
  "server-config",
])

const INTERACTIVE_DEPLOY_COMMANDS = new Set<DeployCliCommand["subcommand"]>(["deploy", "server-deploy"])

type RunDeployCliResult = {
  data?: unknown
  exitCode?: number
}

let activeSendDeployInput: ((payload: DeployInputPayload) => Promise<boolean>) | undefined

export function setActiveDeployInputSender(
  sender: ((payload: DeployInputPayload) => Promise<boolean>) | undefined,
) {
  activeSendDeployInput = sender
}

export async function sendDeployInput(payload: DeployInputPayload) {
  if (!activeSendDeployInput) throw new Error("当前没有进行中的发布交互会话")
  const sent = await activeSendDeployInput(payload)
  if (!sent) throw new Error("发布进程连接已断开，无法发送指令")
}

/** Home-relative path returned by remote bootstrap — expanded on the serve host at launch. */
export const REMOTE_BOOTSTRAP_DEPLOY_CLI = "~/.opencode-deploy/cli/cli.mjs"

function deployCliPath(cliScript?: string) {
  const script = cliScript?.trim() || import.meta.env.VITE_DEPLOY_CLI_SCRIPT?.trim()
  if (!script) {
    throw new Error(
      "未配置发布 CLI 路径。请在服务器设置中填写该机上的 deploy CLI 绝对路径，或设置 VITE_DEPLOY_CLI_SCRIPT",
    )
  }
  return script
}

export function isHomeRelativeDeployCli(cliScript?: string) {
  const script = normalizeDeployPath(cliScript?.trim() || "")
  if (!script) return false
  if (script === REMOTE_BOOTSTRAP_DEPLOY_CLI) return true
  if (script.startsWith("~/") && script.endsWith("/.opencode-deploy/cli/cli.mjs")) return true
  return /\/\.opencode-deploy\/cli\/cli\.mjs$/.test(script) && script.includes("~")
}

export function isRemoteBootstrappedDeployCli(cliScript?: string) {
  const script = normalizeDeployPath(resolveDeployCliScript(cliScript))
  return isHomeRelativeDeployCli(script) || /\/\.opencode-deploy\/cli\/cli\.mjs$/.test(script)
}

export function resolveDeployBrowsersPath(cliScript?: string) {
  const override = import.meta.env.VITE_PLAYWRIGHT_BROWSERS_PATH
  if (override) return override.replace(/\\/g, "/")

  const script = normalizeDeployPath(resolveDeployCliScript(cliScript))
  if (isHomeRelativeDeployCli(script) || script === REMOTE_BOOTSTRAP_DEPLOY_CLI) {
    // Expanded on the serve host inside the home-cli launcher (see buildDeployPtyLaunch).
    return "~/.opencode-deploy/browsers"
  }
  const match = script.match(/^(.*)\/(?:src\/cli\.ts|dist\/cli\.js|bundle\/cli\.mjs|cli\/cli\.mjs)$/)
  if (match) return `${match[1]}/browsers`

  // Remote bootstrap installs under ~/.opencode-deploy/cli/cli.mjs — browsers optional for COS upload.
  return `${script.replace(/\/[^/]+$/, "")}/../browsers`.replace(/\/+/g, "/")
}

export function resolveDeployCliScript(cliScript?: string) {
  const configured = normalizeDeployPath(deployCliPath(cliScript))
  if (configured.endsWith("/src/cli.ts")) {
    return configured.replace(/\/src\/cli\.ts$/, "/dist/cli.js")
  }
  if (configured.endsWith("/src/cli-bundle.ts")) {
    return configured.replace(/\/src\/cli-bundle\.ts$/, "/bundle/cli.mjs")
  }
  return configured
}

export function resolveDeployNodeRuntime() {
  return import.meta.env.VITE_DEPLOY_NODE_RUNTIME?.trim() || "node"
}

export function deployBrowserEnv(cliScript?: string): Record<string, string> {
  const env: Record<string, string> = {
    PLAYWRIGHT_BROWSERS_PATH: resolveDeployBrowsersPath(cliScript),
  }
  // Local package installs ship Chromium under packages/deploy-server/browsers.
  // Remote single-file CLI has no browsers yet — allow first-time download when crawling.
  // Do NOT set PLAYWRIGHT_DOWNLOAD_HOST to npmmirror playwright — builds/cft/* returns 404 there.
  if (!isRemoteBootstrappedDeployCli(cliScript)) {
    env.OPENCODE_DEPLOY_SKIP_BROWSER_INSTALL = "1"
  }
  return env
}

function normalizeDeployPath(path: string) {
  return path.replace(/\\/g, "/")
}

/** Reject filesystem-root / empty roots that would write markers to `/.opencode-*`. */
export function sanitizeDeployProjectRoot(projectRoot: string | undefined, fallback?: string) {
  const clean = (value: string | undefined) => {
    const normalized = normalizeDeployPath(value?.trim() || "").replace(/\/+$/, "")
    if (!normalized || normalized === "/" || normalized === ".") return undefined
    return normalized
  }
  return clean(projectRoot) || clean(fallback) || undefined
}

function quoteCmdArg(value: string) {
  if (!/[\s"&|^<>]/.test(value)) return value
  return `"${value.replace(/"/g, '""')}"`
}

function quoteShArg(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function formatDeployShellCommand(command: DeployCliCommand, projectRoot: string, scriptPath?: string) {
  const script = resolveDeployCliScript(scriptPath)
  const parts = [
    resolveDeployNodeRuntime(),
    script,
    command.subcommand,
    ...command.args.map((arg) => normalizeDeployPath(arg)),
  ]
  const run = parts.map(quoteCmdArg).join(" ")
  const cwd = quoteCmdArg(normalizeDeployPath(projectRoot))
  return { run, cwd }
}

/**
 * Launch ~/.opencode-deploy/cli/cli.mjs by resolving os.homedir() on the serve host.
 * Avoids brittle absolute-path round-trips through project marker file.read.
 */
function buildHomeDeployCliLauncher(cliArgs: string[]) {
  return [
    "const {spawn}=require('child_process')",
    "const path=require('path')",
    "const os=require('os')",
    "const fs=require('fs')",
    "const dir=path.join(os.homedir(),'.opencode-deploy')",
    "const cli=path.join(dir,'cli','cli.mjs')",
    "if(!fs.existsSync(cli)){console.error('发布 CLI 未找到: '+cli);process.exit(127)}",
    "process.env.PLAYWRIGHT_BROWSERS_PATH=process.env.PLAYWRIGHT_BROWSERS_PATH&&!String(process.env.PLAYWRIGHT_BROWSERS_PATH).startsWith('~')?process.env.PLAYWRIGHT_BROWSERS_PATH:path.join(dir,'browsers')",
    `const args=${JSON.stringify(cliArgs)}`,
    "const idx=args.indexOf('--project-root')",
    "const root=idx>=0&&args[idx+1]?String(args[idx+1]).replace(/\\\\/g,'/').replace(/\\/+$/,''):''",
    "if(!root||root==='/'||root==='.'){console.error('无效的 --project-root: '+JSON.stringify(args[idx+1]||''));process.exit(2)}",
    "const child=spawn(process.execPath,[cli].concat(args),{stdio:'inherit',env:process.env,cwd:root})",
    "child.on('exit',(code,signal)=>process.exit(code??(signal?1:0)))",
  ].join(";")
}

export function buildDeployPtyLaunch(
  command: DeployCliCommand,
  projectRoot: string,
  _serverUrl: string,
  cliScript?: string,
) {
  const script = resolveDeployCliScript(cliScript)
  const runtime = resolveDeployNodeRuntime()
  const root = sanitizeDeployProjectRoot(projectRoot)
  if (!root) {
    throw new Error(`无效的项目根目录: ${JSON.stringify(projectRoot)}`)
  }

  // Ensure --project-root is always a sanitized absolute project path (never "/").
  const cliArgs = [command.subcommand, ...command.args.map((arg) => normalizeDeployPath(arg))]
  const prIdx = cliArgs.indexOf("--project-root")
  if (prIdx >= 0) {
    const sanitizedArg = sanitizeDeployProjectRoot(cliArgs[prIdx + 1], root)
    if (!sanitizedArg) throw new Error(`无效的 --project-root: ${JSON.stringify(cliArgs[prIdx + 1])}`)
    cliArgs[prIdx + 1] = sanitizedArg
  }

  // Home-relative bootstrap path is expanded on the serve host (no absolute path round-trip).
  if (isHomeRelativeDeployCli(script)) {
    return { command: runtime, args: ["-e", buildHomeDeployCliLauncher(cliArgs)], cwd: root }
  }

  // 直接启动 node，避免 shell 包装导致 stdin 无法送达（CDN 验证会卡住）
  return { command: runtime, args: [script, ...cliArgs], cwd: root }
}

function buildLaunch(command: DeployCliCommand, projectRoot: string, serverUrl: string, cliScript?: string) {
  return buildDeployPtyLaunch(command, projectRoot, serverUrl, cliScript)
}

function stripTerminalControl(value: string) {
  return value
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\u001b[@-_]/g, "")
    // Windows PTY soft-wrap inserts backspace + spaces into long lines (breaks JSON).
    .replace(/\u0008 */g, "")
}

type DeployStreamEvent =
  | DeploySseEvent
  | UndeploySseEvent
  | ServerDeploySseEvent
  | { type: "result"; data: unknown }

function sanitizeDeployJsonText(value: string) {
  return stripTerminalControl(value).replace(/[\r\n]+/g, "")
}

function parseEventPayload(payload: string): DeployStreamEvent | undefined {
  const candidates = [payload.trim(), sanitizeDeployJsonText(payload)]
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      return JSON.parse(candidate) as DeployStreamEvent
    } catch {
      continue
    }
  }
}

function extractBalancedJson(text: string, start: number, end: number): string | undefined {
  let depth = 0
  let inString = false
  let escaped = false

  for (let i = start; i < end; i++) {
    const char = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
        continue
      }
      if (char === "\\") {
        escaped = true
        continue
      }
      if (char === '"') {
        inString = false
      }
      continue
    }

    if (char === '"') {
      inString = true
      continue
    }
    if (char === "{") {
      depth++
    } else if (char === "}") {
      depth--
      if (depth === 0) {
        return text.slice(start, i + 1)
      }
    }
  }

  return undefined
}

function extractEventAfterMarker(cleaned: string, markerAt: number) {
  const jsonStart = cleaned.indexOf("{", markerAt + DEPLOY_EVENT_MARKER.length)
  if (jsonStart === -1) return

  const nextMarker = cleaned.indexOf(DEPLOY_EVENT_MARKER, markerAt + DEPLOY_EVENT_MARKER.length)
  const searchEnd = nextMarker === -1 ? cleaned.length : nextMarker
  const jsonText = extractBalancedJson(cleaned, jsonStart, searchEnd)
  if (!jsonText) return

  const parsed = parseEventPayload(jsonText)
  if (!parsed) return

  return { event: parsed, end: jsonStart + jsonText.length }
}

export function consumeDeployBuffer(buffer: string) {
  const events: DeployStreamEvent[] = []
  const cleaned = stripTerminalControl(buffer)
  let cursor = 0

  while (cursor < cleaned.length) {
    const markerAt = cleaned.indexOf(DEPLOY_EVENT_MARKER, cursor)
    if (markerAt === -1) break

    const extracted = extractEventAfterMarker(cleaned, markerAt)
    if (!extracted) {
      const nextMarker = cleaned.indexOf(DEPLOY_EVENT_MARKER, markerAt + DEPLOY_EVENT_MARKER.length)
      if (nextMarker === -1) {
        return { events, rest: cleaned.slice(markerAt) }
      }
      cursor = nextMarker
      continue
    }

    events.push(extracted.event)
    cursor = Math.max(extracted.end, markerAt + DEPLOY_EVENT_MARKER.length)
  }

  return { events, rest: "" }
}

function collectDeployEventsFromRawOutput(rawOutput: string) {
  const events: DeployStreamEvent[] = []
  const cleaned = stripTerminalControl(rawOutput)
  let cursor = 0

  while (cursor < cleaned.length) {
    const markerAt = cleaned.indexOf(DEPLOY_EVENT_MARKER, cursor)
    if (markerAt === -1) break

    const extracted = extractEventAfterMarker(cleaned, markerAt)
    if (!extracted) {
      cursor = markerAt + DEPLOY_EVENT_MARKER.length
      continue
    }

    events.push(extracted.event)
    cursor = Math.max(extracted.end, markerAt + DEPLOY_EVENT_MARKER.length)
  }

  return events
}

function recoverServerDeployCompleteFromRawOutput(rawOutput: string): ServerDeploySseEvent | undefined {
  const normalized = stripTerminalControl(rawOutput).replace(/[\r\n]+/g, "")
  const marker = '"type":"complete"'
  const markerAt = normalized.lastIndexOf(marker)
  if (markerAt === -1) return undefined

  const jsonStart = normalized.lastIndexOf("{", markerAt)
  if (jsonStart === -1) return undefined

  const jsonText = extractBalancedJson(normalized, jsonStart, normalized.length)
  if (!jsonText) return undefined

  const parsed = parseEventPayload(jsonText)
  if (parsed?.type !== "complete" || !("result" in parsed)) return undefined
  if (!parsed.result || typeof parsed.result !== "object" || !("host" in parsed.result)) return undefined
  return parsed as ServerDeploySseEvent
}

function recoverMissingDeployEvents(
  rawOutput: string,
  input: RunDeployCliInput,
  result: RunDeployCliResult,
  state: { sawComplete: boolean; lastError?: Error; uploadStepDone?: boolean },
) {
  const recovered = collectDeployEventsFromRawOutput(rawOutput)
  const missing = recovered.filter((event) => {
    if (event.type === "result" && result.data === undefined) return true
    if (event.type === "error" && !state.lastError) return true
    if (state.sawComplete) return false
    if (event.type === "complete") return true
    if (
      event.type === "step-complete" &&
      input.command.subcommand === "server-deploy" &&
      event.name === "上传到服务器" &&
      (event.message.includes("同步完成") || event.message.includes("上传完成"))
    ) {
      return true
    }
    return false
  })

  if (missing.length > 0) {
    applyDeployEvents(missing, input, result, state)
  }

  if (state.sawComplete || result.data !== undefined) return

  const complete = recoverServerDeployCompleteFromRawOutput(rawOutput)
  if (complete) {
    applyDeployEvents([complete], input, result, state)
  }
}

function applyDeployEvents(
  events: DeployStreamEvent[],
  input: RunDeployCliInput,
  result: RunDeployCliResult,
  state: { sawComplete: boolean; lastError?: Error; uploadStepDone?: boolean },
  reject?: (error: Error) => void,
) {
  for (const payload of events) {
    if (payload.type === "result") {
      result.data = payload.data
      continue
    }

    if (payload.type === "complete") {
      state.sawComplete = true
    }

    if (
      payload.type === "step-complete" &&
      input.command.subcommand === "server-deploy" &&
      payload.name === "上传到服务器" &&
      (payload.message.includes("同步完成") || payload.message.includes("上传完成"))
    ) {
      state.uploadStepDone = true
    }

    input.onEvent?.(payload)
    if (payload.type === "error") {
      state.lastError = new Error(payload.message)
      reject?.(state.lastError)
      return false
    }
  }

  return true
}

function isDeployResultFileRef(data: unknown): data is { __deployResultFile: string } {
  if (!data || typeof data !== "object") return false
  const file = (data as { __deployResultFile?: unknown }).__deployResultFile
  return typeof file === "string" && file.length > 0
}

async function readDeployResultFile(input: RunDeployCliInput, relativePath = DEPLOY_RESULT_FILE) {
  // CLI writes the result file under projectRoot (pty cwd).
  const response = await input.client.file
    .read({ directory: input.projectRoot, path: relativePath })
    .catch(() => undefined)
  const text = fileText(response?.data)?.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

async function resolveDeployResultData(input: RunDeployCliInput, result: RunDeployCliResult) {
  if (isDeployResultFileRef(result.data)) {
    const loaded = await readDeployResultFile(input, result.data.__deployResultFile)
    result.data = loaded
  }

  if (result.data !== undefined || !RESULT_DEPLOY_COMMANDS.has(input.command.subcommand)) return

  const fallback = await readDeployResultFile(input)
  if (fallback !== undefined) {
    result.data = fallback
  }
}

function assertStreamingDeployFinished(
  command: DeployCliCommand["subcommand"],
  state: { sawComplete: boolean; lastError?: Error; uploadStepDone?: boolean },
  result: RunDeployCliResult,
  rawOutput: string,
  input: RunDeployCliInput,
) {
  if (!STREAMING_DEPLOY_COMMANDS.has(command)) return

  if (state.lastError) {
    throw state.lastError
  }

  if (
    !state.uploadStepDone &&
    command === "server-deploy" &&
    /上传到服务器/.test(rawOutput) &&
    /(同步完成|上传完成) \(\d+ 新文件/.test(rawOutput)
  ) {
    state.uploadStepDone = true
  }

  if (!state.sawComplete && state.uploadStepDone && command === "server-deploy") {
    const uploadedMatch = rawOutput.match(/(?:同步完成|上传完成) \((\d+) 新文件/)
    const hostMatch = rawOutput.match(/"host":"([^"]+)"/)
    const remotePathMatch = rawOutput.match(/"remotePath":"([^"]+)"/)
    const urlMatch = rawOutput.match(/"url":"([^"]+)"/)
    const domainMatch = rawOutput.match(/"domain":"([^"]+)"/)
    const protocolMatch = rawOutput.match(/"protocol":"(http|https)"/)
    input.onEvent?.({
      type: "complete",
      result: {
        host: hostMatch?.[1] ?? "",
        remotePath: remotePathMatch?.[1] ?? "",
        uploaded: uploadedMatch ? Number(uploadedMatch[1]) : 0,
        totalBytes: 0,
        url: urlMatch?.[1] ?? "",
        domain: domainMatch?.[1] ?? "",
        protocol: protocolMatch?.[1] === "https" ? "https" : "http",
      },
    })
    return
  }

  if (!state.sawComplete) {
    const snippet = stripTerminalControl(rawOutput).trim().slice(-800)
    throw new Error(
      `发布未正常完成（exitCode: ${result.exitCode ?? "unknown"}）${snippet ? `：${snippet}` : ""}`,
    )
  }
}

async function waitForPtyExit(client: DirectorySDK["client"], ptyId: string, signal?: AbortSignal) {
  while (!signal?.aborted) {
    const response = await client.pty.get({ ptyID: ptyId }).catch(() => undefined)
    const info = response?.data
    if (!info) return { exitCode: 1 }
    if (info.status === "exited") return { exitCode: info.exitCode }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  return { exitCode: undefined }
}

export function buildDeployCliArgs(input: Record<string, string | boolean | undefined>) {
  const args: string[] = []
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === false || value === "") continue
    if (value === true) {
      args.push(`--${key}`)
      continue
    }
    args.push(`--${key}`, String(value))
  }
  return args
}

async function appendDeployInputViaFile(
  client: DirectorySDK["client"],
  directory: string,
  projectRoot: string,
  payload: DeployInputPayload,
) {
  const line = `${DEPLOY_INPUT_MARKER}${JSON.stringify(payload)}\n`
  const cwd = normalizeDeployPath(projectRoot)
  const script = [
    "const fs=require('node:fs')",
    "const path=require('node:path')",
    `fs.appendFileSync(path.join(process.cwd(), ${JSON.stringify(DEPLOY_INPUT_FILE)}), ${JSON.stringify(line)})`,
  ].join(";")

  const created = await client.pty
    .create({
      directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", script],
      cwd,
      title: "__opencode_deploy_input__",
    })
    .catch(() => undefined)

  const pty = created?.data
  if (!pty) return false

  const exit = await waitForPtyExit(client, pty.id)
  await client.pty.remove({ ptyID: pty.id }).catch(() => {})
  return exit.exitCode === 0 || exit.exitCode === undefined
}

export async function writeServerDeployCredentials(
  client: DirectorySDK["client"],
  directory: string,
  projectRoot: string,
  password: string,
) {
  const payload = JSON.stringify({ password })
  const cwd = normalizeDeployPath(projectRoot)
  const script = [
    "const fs=require('node:fs')",
    "const path=require('node:path')",
    `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(SERVER_DEPLOY_CREDS_FILE)}), ${JSON.stringify(payload)}, { mode: 0o600 })`,
  ].join(";")

  const created = await client.pty
    .create({
      directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", script],
      cwd,
      title: "__opencode_server_deploy_creds__",
    })
    .catch(() => undefined)

  const pty = created?.data
  if (!pty) return false

  const exit = await waitForPtyExit(client, pty.id)
  await client.pty.remove({ ptyID: pty.id }).catch(() => {})
  return exit.exitCode === 0 || exit.exitCode === undefined
}

function formatDeployCliFailure(rawOutput: string, exitCode: number | undefined, cliScript: string) {
  const snippet = stripTerminalControl(rawOutput).trim().slice(-800)
  if (/MODULE_NOT_FOUND|Cannot find module|ENOENT/i.test(snippet)) {
    return (
      `发布 CLI 未找到（须安装在 opencode serve 所在机器上）\n` +
      `当前尝试路径: ${cliScript}\n` +
      `请在「服务器设置」中填写该远程机上的 deploy CLI 绝对路径（如 /opt/opencode-ui/packages/deploy-server/dist/cli.js），` +
      `并在该机器上先 bun run build:deploy`
    )
  }
  if (/Usage:/i.test(snippet)) {
    return (
      `发布 CLI 版本过旧或不支持当前命令（exitCode: ${exitCode ?? "unknown"}）。\n` +
      `当前路径: ${cliScript}\n` +
      `请重新打开「域名管理」以自动同步 CLI，或在仓库根目录执行 bun run build:deploy 后重试。` +
      (snippet ? `\n${snippet}` : "")
    )
  }
  return `发布 CLI 未返回结果（exitCode: ${exitCode ?? "unknown"}）${snippet ? `：${snippet}` : ""}`
}

export async function runDeployCli(input: RunDeployCliInput): Promise<RunDeployCliResult> {
  const cliScript = resolveDeployCliScript(input.cliScript)
  const launch = buildLaunch(input.command, input.projectRoot, input.serverUrl, input.cliScript)
  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: launch.command,
      args: launch.args,
      cwd: "cwd" in launch ? launch.cwd : normalizeDeployPath(input.projectRoot),
      title: DEPLOY_PTY_TITLE,
      env: {
        ...deployBrowserEnv(input.cliScript),
        ...input.extraEnv,
      },
    })
    .catch((error) => {
      throw new Error(formatServerError(error, undefined, "无法创建发布进程"))
    })

  const pty = created.data
  if (!pty) throw new Error("无法创建发布进程")

  let buffer = ""
  let rawOutput = ""
  let result: RunDeployCliResult = {}
  let socket: WebSocket | undefined
  let disposed = false

  const cleanup = async () => {
    if (disposed) return
    disposed = true
    if (socket && socket.readyState !== WebSocket.CLOSED && socket.readyState !== WebSocket.CLOSING) {
      socket.close(1000)
    }
    await input.client.pty.remove({ ptyID: pty.id }).catch(() => {})
  }

  const abort = () => {
    void cleanup()
  }

  input.signal?.addEventListener("abort", abort, { once: true })

  try {
    const ticket = await input.client.pty
      .connectToken(
        { ptyID: pty.id, directory: input.directory },
        { throwOnError: false, headers: { "x-opencode-ticket": "1" } },
      )
      .then((response) => response.data?.ticket)
      .catch(() => undefined)

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        if (error) reject(error)
        else resolve()
      }

      const wsUrl = terminalWebSocketURL({
        url: input.serverUrl,
        id: pty.id,
        directory: input.directory,
        cursor: 0,
        ticket,
        sameOrigin: input.sameOrigin,
        username: input.username,
        password: input.password,
        authToken: input.authToken,
      })

      socket = new WebSocket(wsUrl)
      socket.binaryType = "arraybuffer"

      socket.addEventListener("open", () => finish(), { once: true })
      socket.addEventListener(
        "error",
        () =>
          finish(
            new Error(
              ticket || input.password
                ? "发布进程连接失败（WebSocket）。请确认远程 opencode serve 已开启 CORS/WS，且服务器密码正确"
                : "发布进程连接失败（WebSocket）。远程服务器通常需要密码：请在服务器设置中填写认证信息",
            ),
          ),
        { once: true },
      )
      socket.addEventListener(
        "close",
        (event) => {
          if (event.wasClean || settled) return
          finish(
            new Error(
              `发布进程连接失败（WebSocket 关闭 code=${event.code}${event.reason ? ` ${event.reason}` : ""}）`,
            ),
          )
        },
        { once: true },
      )
    })

    const sendInput = async (payload: DeployInputPayload) => {
      let sent = false
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(`${DEPLOY_INPUT_MARKER}${JSON.stringify(payload)}\r\n`)
        sent = true
      }

      if (INTERACTIVE_DEPLOY_COMMANDS.has(input.command.subcommand)) {
        const fileSent = await appendDeployInputViaFile(
          input.client,
          input.directory,
          input.projectRoot,
          payload,
        )
        return sent || fileSent
      }

      return sent
    }

    input.onReady?.(sendInput)

    const streamState = { sawComplete: false, lastError: undefined as Error | undefined, uploadStepDone: false }

    const messagePromise = new Promise<void>((resolve, reject) => {
      if (!socket) return resolve()

      const ingest = (chunk: string, final = false) => {
        if (chunk) {
          rawOutput += chunk
          buffer += chunk
        }

        const parsed = consumeDeployBuffer(buffer)
        buffer = parsed.rest
        if (!applyDeployEvents(parsed.events, input, result, streamState, reject)) return

        if (final && buffer.trim()) {
          const trailing = consumeDeployBuffer(`${buffer}\n`)
          buffer = trailing.rest
          applyDeployEvents(trailing.events, input, result, streamState, reject)
        }
      }

      const handleMessage = (event: MessageEvent) => {
        let chunk = ""
        if (typeof event.data === "string") {
          chunk = event.data
        } else if (event.data instanceof ArrayBuffer) {
          chunk = new TextDecoder().decode(event.data)
        } else if (typeof Blob !== "undefined" && event.data instanceof Blob) {
          // binaryType is arraybuffer; Blob should be rare. Skip to avoid reordering.
          return
        }
        if (!chunk) return
        ingest(chunk)
      }

      socket.addEventListener("message", handleMessage)
      socket.addEventListener("close", () => {
        ingest("", true)
        resolve()
      }, { once: true })
    })

    const [exit] = await Promise.all([waitForPtyExit(input.client, pty.id, input.signal), messagePromise])
    result.exitCode = exit.exitCode

    if (buffer.trim()) {
      const trailing = consumeDeployBuffer(`${buffer}\n`)
      applyDeployEvents(trailing.events, input, result, streamState)
    }

    recoverMissingDeployEvents(rawOutput, input, result, streamState)

    if (streamState.lastError) {
      throw streamState.lastError
    }

    await resolveDeployResultData(input, result)

    if (RESULT_DEPLOY_COMMANDS.has(input.command.subcommand) && result.data === undefined) {
      throw new Error(formatDeployCliFailure(rawOutput, result.exitCode, cliScript))
    }

    assertStreamingDeployFinished(input.command.subcommand, streamState, result, rawOutput, input)

    return result
  } finally {
    input.signal?.removeEventListener("abort", abort)
    await cleanup()
  }
}
