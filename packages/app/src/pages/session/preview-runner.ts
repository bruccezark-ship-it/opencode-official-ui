import type { DirectorySDK } from "@/context/sdk"
import type { useGlobal } from "@/context/global"
import type { useLayout } from "@/context/layout"
import { ServerConnection } from "@/context/server"
import { getConfiguredServerHost } from "@/utils/dev-preview-url"
import { base64Encode } from "@opencode-ai/core/util/encode"
import { SessionRouteKey, SessionStateKey } from "@/utils/server-scope"
import { buildPreviewUrl, findAvailablePreviewPort, probePreviewUrl } from "@/pages/session/preview-url"
import {
  PREVIEW_PTY_TITLE,
  PREVIEW_START_TIMEOUT_MS,
  buildPreviewPtyLaunch,
  formatPreviewShellCommand,
  previewLaunchPlatform,
  type PreviewRunPhase,
  type PreviewStartPlan,
} from "@/pages/session/preview-project"

const PROBE_INTERVAL_MS = 2000
const PTY_STARTUP_CHECK_MS = 2000

export type PreviewStartError = {
  message: string
  command?: string
  exitCode?: number
}

export async function findPreviewPty(
  client: DirectorySDK["client"],
  input?: { ptyId?: string; directory?: string },
) {
  const list = async (directory?: string) => {
    const response = await client.pty
      .list(directory ? { directory } : undefined)
      .catch(() => undefined)
    return response?.data ?? []
  }

  const matchIn = (items: Array<{ id: string; title: string }>) => {
    if (input?.ptyId) {
      const match = items.find((item) => item.id === input.ptyId)
      if (match) return match
    }
    return items.find((item) => item.title === PREVIEW_PTY_TITLE)
  }

  const scoped = await list(input?.directory)
  const found = matchIn(scoped)
  if (found || !input?.directory) return found

  // After leaving a workspace the directory-scoped list can be empty while the
  // preview PTY is still alive — fall back to an unscoped lookup by title/id.
  return matchIn(await list())
}

async function listRunningPreviewPty(
  client: DirectorySDK["client"],
  input?: { ptyId?: string; directory?: string },
) {
  const match = await findPreviewPty(client, input)
  if (match?.status === "running") return match
}

async function verifyPreviewPty(client: DirectorySDK["client"], ptyId: string) {
  await new Promise((resolve) => setTimeout(resolve, PTY_STARTUP_CHECK_MS))
  const response = await client.pty.get({ ptyID: ptyId }).catch(() => undefined)
  const info = response?.data
  if (!info) return { ok: false as const, message: "PTY session not found" }
  if (info.status === "exited") {
    const code = info.exitCode
    return {
      ok: false as const,
      exitCode: code,
      message: code === undefined ? "Process exited immediately" : `Process exited with code ${code}`,
    }
  }
  return { ok: true as const }
}

export async function waitForPreviewUrl(url: string, signal: AbortSignal) {
  const ready = await waitForPreviewUrlResolved(() => url, signal)
  return ready !== null
}

export async function waitForPreviewUrlResolved(
  resolveUrl: () => string | undefined,
  signal: AbortSignal,
) {
  const started = Date.now()
  while (!signal.aborted) {
    const url = resolveUrl()?.trim()
    if (url && (await probePreviewUrl(url))) return url
    if (Date.now() - started >= PREVIEW_START_TIMEOUT_MS) return null
    await new Promise((resolve) => setTimeout(resolve, PROBE_INTERVAL_MS))
  }
  return null
}

function previewHostFromPlan(plan: PreviewStartPlan) {
  try {
    return new URL(plan.url).hostname
  } catch {
    return "localhost"
  }
}

export async function ensurePreviewDevServer(input: {
  client: DirectorySDK["client"]
  plan: PreviewStartPlan
  serverUrl: string
  directory?: string
  ptyId?: string
  storedUrl?: string
  signal: AbortSignal
  onPhase: (phase: PreviewRunPhase) => void
  onPtyId: (ptyId: string) => void
  onResolvedUrl?: (url: string) => void
  resolvePlanWithPort?: (port: number) => PreviewStartPlan
  onError?: (error: PreviewStartError) => void
}) {
  input.onPhase("checking")

  let plan = input.plan
  let active = await listRunningPreviewPty(input.client, { ptyId: input.ptyId, directory: input.directory })

  if (active) {
    input.onPtyId(active.id)
    const targetUrl = input.storedUrl || plan.url
    input.onResolvedUrl?.(targetUrl)
    input.onPhase("waiting")
    const ready = await waitForPreviewUrl(targetUrl, input.signal)
    if (!ready) {
      input.onError?.({
        message: `Timed out waiting for ${targetUrl}`,
        command: formatPreviewShellCommand(plan),
      })
    }
    input.onPhase(ready ? "ready" : "failed")
    return ready
  }

  const host = previewHostFromPlan(plan)
  const availablePort = await findAvailablePreviewPort(host, plan.port)
  plan = input.resolvePlanWithPort?.(availablePort) ?? {
    ...plan,
    port: availablePort,
    url: buildPreviewUrl(host, availablePort),
  }
  input.onResolvedUrl?.(plan.url)

  const displayCommand = formatPreviewShellCommand(plan)

  input.onPhase("starting")
  const platform = previewLaunchPlatform(input.serverUrl, getConfiguredServerHost())
  const launch =
    platform === "windows"
      ? buildPreviewPtyLaunch(plan, platform)
      : {
          command: plan.command,
          args: plan.args,
          env: plan.env,
          cwd: plan.cwd,
        }

  const created = await input.client.pty
    .create({
      command: launch.command,
      args: launch.args,
      cwd: "cwd" in launch ? launch.cwd : undefined,
      title: PREVIEW_PTY_TITLE,
      env: launch.env,
    })
    .catch((error) => {
      console.error("[session-preview] failed to start dev server", error)
      input.onError?.({
        message: error instanceof Error ? error.message : "Failed to create PTY session",
        command: displayCommand,
      })
      return undefined
    })

  active = created?.data
  if (!active) {
    input.onPhase("failed")
    return false
  }
  input.onPtyId(active.id)

  const verified = await verifyPreviewPty(input.client, active.id)
  if (!verified.ok) {
    input.onError?.({
      message: verified.message,
      command: displayCommand,
      exitCode: verified.exitCode,
    })
    input.onPhase("failed")
    return false
  }

  input.onPhase("waiting")
  const ready = await waitForPreviewUrl(plan.url, input.signal)
  if (!ready) {
    input.onError?.({
      message: `Timed out waiting for ${plan.url}`,
      command: displayCommand,
    })
  }
  input.onPhase(ready ? "ready" : "failed")
  return ready
}

export async function stopPreviewDevServer(input: {
  client: DirectorySDK["client"]
  ptyId?: string
  directory?: string
}) {
  const pty = await findPreviewPty(input.client, { ptyId: input.ptyId, directory: input.directory })
  if (!pty) return false

  await input.client.pty.remove({ ptyID: pty.id }).catch((error) => {
    console.error("[session-preview] failed to stop dev server", error)
  })
  return true
}

export async function stopWorkspacePreviewDevServer(input: {
  global: ReturnType<typeof useGlobal>
  layout: ReturnType<typeof useLayout>
  server: ServerConnection.Key
  directory?: string
  ptyId?: string
}) {
  const directory = input.directory?.trim()
  if (!directory) return false

  const conn = input.global.servers.list().find((item) => ServerConnection.key(item) === input.server)
  if (!conn) return false

  const ctx = input.global.ensureServerCtx(conn)
  const client = ctx.sdk.ensureDirSdkContext(directory).client
  const stopped = await stopPreviewDevServer({
    client,
    ptyId: input.ptyId,
    directory,
  })

  const workspaceKey = SessionStateKey.from(
    ctx.sdk.scope,
    SessionRouteKey.fromRoute(base64Encode(directory)),
  )
  input.layout.workspacePreview(workspaceKey).clear()

  return stopped
}
