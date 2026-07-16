import type { DirectorySDK } from "@/context/sdk"
import type { ServerConnection } from "@/context/server"
import { ensureRemoteDeployCli } from "@/pages/session/deploy-cli-bootstrap"
import {
  buildDeployCliArgs,
  runDeployCli,
  sendDeployInput,
  setActiveDeployInputSender,
} from "@/pages/session/cos-deploy-runner"

export type DeployMode = "subdomain" | "domain"

export type DeploySettings = {
  protocol: "http" | "https"
  cdnHttps: boolean
  certId?: string
}

export type DeployStatus = {
  configured: boolean
  baseDomain?: string
  cosPrefix?: string
  protocol?: "http" | "https"
  cdnHttps?: boolean
  certId?: string
  project?: { name: string; version: string }
  error?: string
}

export type DeployPreview = {
  urls: string[]
  cdnDomains: string[]
  cosPrefix: string
  skipCdnAndDns: boolean
  expandedDomains?: string[]
  blockedDomains?: string[]
  dnsStatus: Array<{
    domain: string
    managedDns: boolean
    dnsZone?: string
    inAccount: boolean
    effective: boolean
  }>
  settings: DeploySettings
}

export type CdnVerifyRecord = {
  domain: string
  rootDomain: string
  host: string
  recordType: string
  value: string
  fqdn: string
}

export type RouteDiscoveryOptionSummary = {
  id: string
  label: string
  routeCount: number
  routePreview: string
}

export type DeploySseEvent =
  | { type: "step-start"; step: number; total: number; name: string }
  | { type: "step-complete"; step: number; total: number; name: string; message: string }
  | { type: "status"; message: string }
  | { type: "route-discovery"; sessionId: string; options: RouteDiscoveryOptionSummary[] }
  | { type: "cdn-verification"; sessionId: string; record: CdnVerifyRecord }
  | {
      type: "complete"
      result: {
        url: string
        urls: string[]
        cosPath: string
        cdnEntries: Array<{ domain: string; cname: string; created: boolean }>
      }
    }
  | { type: "error"; message: string }

export type PublishedDomainSummary = {
  domain: string
  url: string
  cosPath: string
  publishedAt: string
}

export type DomainRegistryResult = {
  domains: PublishedDomainSummary[]
}

export type UndeployResult = {
  domain: string
  cdnStatus: "removed" | "not_found"
  dnsStatus: "deleted" | "not_found" | "skipped"
  dnsSkipReason?: string
  cosPrefix: string
  cosDeleted: number
  cosSkipped: boolean
  cosSkipReason?: string
}

export type UndeploySseEvent =
  | { type: "step-start"; step: number; total: number; name: string }
  | { type: "step-complete"; step: number; total: number; name: string; message: string }
  | { type: "status"; message: string }
  | { type: "complete"; result: UndeployResult }
  | { type: "error"; message: string }

export type DeployPtyAuth = {
  username?: string
  password?: string
  sameOrigin?: boolean
  authToken?: boolean
}

export type DeployClient = {
  client: DirectorySDK["client"]
  serverUrl: string
  directory: string
  projectRoot: string
  /** Absolute CLI path on the connected opencode serve host. */
  cliScript?: string
} & DeployPtyAuth

export function resolveDeployPtyAuth(
  connection: ServerConnection.Any | undefined,
  serverUrl: string,
): DeployPtyAuth {
  const http = connection?.type === "http" || connection?.type === "sidecar" ? connection.http : undefined
  const pageOrigin = typeof location !== "undefined" ? location.origin : undefined
  const serverOrigin = (() => {
    try {
      return new URL(serverUrl, typeof location !== "undefined" ? location.href : undefined).origin
    } catch {
      return serverUrl
    }
  })()
  return {
    username: http?.username ?? "opencode",
    password: http?.password ?? "",
    sameOrigin: Boolean(pageOrigin && serverOrigin === pageOrigin),
    authToken: connection?.type === "http" ? connection.authToken : false,
  }
}

export function resolveDeployCliScriptFromConnection(connection: ServerConnection.Any | undefined) {
  if (connection?.type === "http" && connection.deployCliScript?.trim()) {
    return connection.deployCliScript.trim()
  }
  return undefined
}

function isMissingDeployCliError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /MODULE_NOT_FOUND|Cannot find module|ENOENT|发布 CLI 未找到|未配置发布 CLI 路径/i.test(message)
}

async function withAutoBootstrap(
  ctx: DeployClient,
  run: (cliScript?: string) => Promise<Awaited<ReturnType<typeof runDeployCli>>>,
  onStatus?: (message: string) => void,
) {
  const bootstrap = async () => {
    const installed = await ensureRemoteDeployCli({
      client: ctx.client,
      serverUrl: ctx.serverUrl,
      directory: ctx.directory,
      username: ctx.username,
      password: ctx.password,
      sameOrigin: ctx.sameOrigin,
      authToken: ctx.authToken,
      onStatus,
    })
    ctx.cliScript = installed
    return installed
  }

  // Always probe/sync against the UI bundle so stale remotes (e.g. typescript-bloated) get replaced.
  try {
    const installed = await bootstrap()
    return await run(installed)
  } catch (bootstrapError) {
    if (ctx.cliScript) {
      try {
        return await run(ctx.cliScript)
      } catch (runError) {
        if (!isMissingDeployCliError(runError)) throw runError
      }
    }
    try {
      return await run(undefined)
    } catch {
      throw bootstrapError
    }
  }
}

function runDeployCliFromCtx(
  ctx: DeployClient,
  input: Parameters<typeof runDeployCli>[0] extends infer T
    ? Omit<
        T,
        | "client"
        | "serverUrl"
        | "directory"
        | "projectRoot"
        | "cliScript"
        | "username"
        | "password"
        | "sameOrigin"
        | "authToken"
      >
    : never,
  onStatus?: (message: string) => void,
) {
  return withAutoBootstrap(
    ctx,
    (cliScript) =>
      runDeployCli({
        client: ctx.client,
        serverUrl: ctx.serverUrl,
        directory: ctx.directory,
        projectRoot: ctx.projectRoot,
        cliScript,
        username: ctx.username,
        password: ctx.password,
        sameOrigin: ctx.sameOrigin,
        authToken: ctx.authToken,
        ...input,
      }),
    onStatus,
  )
}

function deployArgs(input: {
  projectRoot: string
  mode: DeployMode
  target: string
  protocol?: "http" | "https"
  cdnHttps?: boolean
  certId?: string
  noClean?: boolean
}) {
  return buildDeployCliArgs({
    "project-root": input.projectRoot.replace(/\\/g, "/"),
    mode: input.mode,
    target: input.target,
    protocol: input.protocol,
    "cdn-https": input.cdnHttps,
    "cert-id": input.certId,
    "no-clean": input.noClean,
  })
}

function assertDeployResult<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`发布 CLI 未返回${label}`)
  }
  return value
}

export async function fetchDeployStatus(ctx: DeployClient, onStatus?: (message: string) => void) {
  const result = await runDeployCliFromCtx(
    ctx,
    {
      command: {
        subcommand: "status",
        args: ["--project-root", ctx.projectRoot.replace(/\\/g, "/")],
      },
    },
    onStatus,
  )
  return assertDeployResult(result.data as DeployStatus | undefined, "状态")
}

export async function previewCosDeploy(
  ctx: DeployClient,
  input: {
    projectRoot: string
    mode: DeployMode
    target: string
    protocol?: "http" | "https"
    cdnHttps?: boolean
    certId?: string
  },
) {
  const result = await runDeployCliFromCtx(ctx, {
    command: {
      subcommand: "preview",
      args: deployArgs(input),
    },
  })
  return assertDeployResult(result.data as DeployPreview | undefined, "预览结果")
}

export async function verifyCdnOwnership(input: { action: "verify" | "refresh" | "cancel" }) {
  sendDeployInput({ action: input.action })
  return { ok: input.action === "verify" }
}

export async function selectRouteDiscoveryOption(input: { sessionId: string; optionId: string }) {
  sendDeployInput({
    action: "route-discovery-select",
    sessionId: input.sessionId,
    optionId: input.optionId,
  })
}

export async function chooseBrowserRouteDiscovery(input: { sessionId: string }) {
  sendDeployInput({ action: "route-discovery-browser", sessionId: input.sessionId })
}

export async function cancelRouteDiscovery(input: { sessionId: string }) {
  sendDeployInput({ action: "route-discovery-cancel", sessionId: input.sessionId })
}

export async function startCosDeploy(
  ctx: DeployClient,
  input: {
    projectRoot: string
    mode: DeployMode
    target: string
    protocol?: "http" | "https"
    cdnHttps?: boolean
    certId?: string
    noClean?: boolean
  },
  onEvent: (event: DeploySseEvent) => void,
  signal?: AbortSignal,
) {
  await runDeployCliFromCtx(ctx, {
    command: {
      subcommand: "deploy",
      args: deployArgs(input),
    },
    onEvent,
    onReady: (send) => setActiveDeployInputSender(send),
    signal,
  }).finally(() => setActiveDeployInputSender(undefined))
}

export async function fetchDomainRegistry(ctx: DeployClient) {
  const result = await runDeployCliFromCtx(ctx, {
    command: {
      subcommand: "domains",
      args: ["--project-root", ctx.projectRoot.replace(/\\/g, "/")],
    },
  })
  return assertDeployResult(result.data as DomainRegistryResult | undefined, "域名表")
}

export async function startCosUndeploy(
  ctx: DeployClient,
  input: {
    projectRoot: string
    domain: string
  },
  onEvent: (event: UndeploySseEvent) => void,
  signal?: AbortSignal,
) {
  await runDeployCliFromCtx(ctx, {
    command: {
      subcommand: "undeploy",
      args: [
        "--project-root",
        input.projectRoot.replace(/\\/g, "/"),
        "--domain",
        input.domain,
      ],
    },
    onEvent,
    signal,
  })
}
