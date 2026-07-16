import type { DirectorySDK } from "@/context/sdk"
import type { DeployPtyAuth } from "@/pages/session/cos-deploy"
import { resolveDeployNodeRuntime } from "@/pages/session/cos-deploy-runner"
import { fileText } from "@/pages/session/preview-structure"
import { formatServerError } from "@/utils/server-errors"

const WRITE_PTY_TITLE = "__opencode_deploy_config_write__"
const POLL_INTERVAL_MS = 400
const PTY_MISSING_GRACE_MS = 300
const MAX_WAIT_MS = 60_000
const PATH_MARKER_FILE = ".opencode-deploy-config-path"
const ERROR_MARKER_FILE = ".opencode-deploy-config-error"

export type RemoteDeployConfigInput = {
  secretId: string
  secretKey: string
  region: string
  bucket: string
  baseDomain: string
  prefix?: string
  protocol?: "http" | "https"
  cdnHttps?: boolean
  certId?: string
  area?: "mainland" | "overseas" | "global"
}

export type WriteRemoteDeployConfigInput = DeployPtyAuth & {
  client: DirectorySDK["client"]
  serverUrl: string
  directory: string
  config: RemoteDeployConfigInput
}

const DEFAULT_CACHE_RULES = [
  { type: "file", rule: "html", ttl: 0 },
  { type: "file", rule: "js,css", ttl: 2592000 },
  { type: "file", rule: "jpg,png,svg,webp,ico,woff,woff2", ttl: 2592000 },
]

export function buildRemoteDeployConfigDocument(input: RemoteDeployConfigInput) {
  const region = input.region.trim() || "ap-guangzhou"
  const baseDomain = input.baseDomain.trim()
  const prefix = input.prefix?.trim() || "sites"
  const protocol = input.protocol === "https" ? "https" : "http"
  const cdnHttps = Boolean(input.cdnHttps)
  const mainlandRegions = ["ap-guangzhou", "ap-shanghai", "ap-beijing", "ap-nanjing", "ap-chengdu", "ap-chongqing"]
  const area =
    input.area && ["mainland", "overseas", "global"].includes(input.area)
      ? input.area
      : mainlandRegions.includes(region)
        ? "mainland"
        : "overseas"

  return {
    tencent: {
      secretId: input.secretId.trim(),
      secretKey: input.secretKey.trim(),
      region,
    },
    cos: {
      bucket: input.bucket.trim(),
      prefix,
    },
    cdn: {
      serviceType: "web",
      area,
      https: cdnHttps,
      ...(cdnHttps && input.certId?.trim() ? { certId: input.certId.trim() } : {}),
      defaultCacheRules: DEFAULT_CACHE_RULES,
    },
    dns: {
      domain: baseDomain,
      recordLine: "默认",
      ttl: 600,
    },
    domain: {
      baseDomain,
      protocol,
    },
  }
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
  throw new Error("写入远程配置超时")
}

async function readProjectTextFile(input: WriteRemoteDeployConfigInput, relativePath: string) {
  const result = await input.client.file
    .read({ directory: input.directory, path: relativePath })
    .catch(() => undefined)
  return fileText(result?.data)?.trim() || undefined
}

async function clearProjectMarker(input: WriteRemoteDeployConfigInput, relativePath: string) {
  const script = [
    "const fs=require('fs')",
    "const path=require('path')",
    `try{fs.unlinkSync(path.join(process.cwd(),${JSON.stringify(relativePath)}))}catch{}`,
  ].join(";")
  await input.client.pty
    .create({
      directory: input.directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", script],
      cwd: input.directory,
      title: "__opencode_deploy_config_cleanup__",
    })
    .then(async (created) => {
      const pty = created?.data
      if (!pty) return
      try {
        await waitForPtyExit(input.client, pty.id, input.directory)
      } finally {
        await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
      }
    })
    .catch(() => undefined)
}

/**
 * Write COS deploy config to the serve host: ~/.opencode-deploy/config.json
 * Secrets are not stored in the Web UI; they are only sent to opencode serve.
 *
 * Uses short-lived `node -e` + project marker files (no PTY WebSocket).
 */
export async function writeRemoteDeployConfig(input: WriteRemoteDeployConfigInput): Promise<string> {
  if (!input.config.secretId.trim() || !input.config.secretKey.trim()) {
    throw new Error("请填写腾讯云 SecretId / SecretKey")
  }
  if (!input.config.bucket.trim() || !input.config.baseDomain.trim()) {
    throw new Error("请填写 COS 存储桶与主域名")
  }
  if (input.config.cdnHttps && !input.config.certId?.trim()) {
    throw new Error("开启 CDN HTTPS 时必须填写证书 ID")
  }

  const document = buildRemoteDeployConfigDocument(input.config)
  const payload = btoa(unescape(encodeURIComponent(JSON.stringify(document, null, 2))))

  await clearProjectMarker(input, PATH_MARKER_FILE)
  await clearProjectMarker(input, ERROR_MARKER_FILE)

  const script = [
    "const fs=require('fs')",
    "const os=require('os')",
    "const path=require('path')",
    "const dir=path.join(os.homedir(),'.opencode-deploy')",
    "const target=path.join(dir,'config.json')",
    `const marker=path.join(process.cwd(),${JSON.stringify(PATH_MARKER_FILE)})`,
    `const errFile=path.join(process.cwd(),${JSON.stringify(ERROR_MARKER_FILE)})`,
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

  const created = await input.client.pty
    .create({
      directory: input.directory,
      command: resolveDeployNodeRuntime(),
      args: ["-e", script],
      cwd: input.directory,
      title: WRITE_PTY_TITLE,
    })
    .catch((error) => {
      throw new Error(formatServerError(error, undefined, "无法写入远程发布配置"))
    })

  const pty = created.data
  if (!pty) throw new Error("无法写入远程发布配置")

  try {
    const exit = await waitForPtyExit(input.client, pty.id, input.directory)
    const savedPath = await readProjectTextFile(input, PATH_MARKER_FILE)
    const writeError = await readProjectTextFile(input, ERROR_MARKER_FILE)

    if ((exit.exitCode ?? 0) !== 0 || !savedPath) {
      throw new Error(
        writeError
          ? `写入远程配置失败：${writeError}`
          : `写入远程配置失败（exitCode: ${exit.exitCode ?? "unknown"}）`,
      )
    }

    return savedPath.replace(/\\/g, "/")
  } finally {
    await input.client.pty.remove({ ptyID: pty.id, directory: input.directory }).catch(() => {})
    await clearProjectMarker(input, PATH_MARKER_FILE)
    await clearProjectMarker(input, ERROR_MARKER_FILE)
  }
}
