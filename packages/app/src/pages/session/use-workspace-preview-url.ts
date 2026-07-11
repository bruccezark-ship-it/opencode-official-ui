import type { Part, ToolPart } from "@opencode-ai/sdk/v2"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { useLayout } from "@/context/layout"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import {
  getConfiguredServerHost,
  isBlockedWorkspacePreviewUrl,
  isLoopbackPreviewHost,
  latestDevPreviewUrl,
  resolveWorkspacePreviewUrl,
} from "@/utils/dev-preview-url"

function bashOutput(part: ToolPart) {
  const state = part.state
  if (state.status === "completed") return state.output
  if (state.status === "running") {
    const output = state.metadata?.output
    return typeof output === "string" ? output : undefined
  }
  return undefined
}

function scanParts(parts: Part[] | undefined, serverUrl: string, serverHost?: string) {
  if (!parts) return

  let latest: { url: string; time: number } | undefined

  for (const part of parts) {
    if (part.type !== "tool" || part.tool !== "bash") continue

    const raw = latestDevPreviewUrl(bashOutput(part), true)
    if (!raw) continue

    const url = resolveWorkspacePreviewUrl({ raw, serverUrl, serverHost })
    if (!url) continue

    const time = part.state.time?.end ?? part.state.time?.start ?? 0
    if (!latest || time >= latest.time) latest = { url, time }
  }

  return latest?.url
}

export function useWorkspacePreviewUrl(input: {
  workspaceKey: () => string
  sessionID: () => string | undefined
}) {
  const layout = useLayout()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const sync = useSync()
  const preview = createMemo(() => layout.workspacePreview(input.workspaceKey()))

  const [draft, setDraft] = createSignal("")

  const url = createMemo(() => preview().url())
  const manual = createMemo(() => preview().manual())

  const serverHost = createMemo(() => getConfiguredServerHost())

  const resolvePreviewUrl = (raw: string) =>
    resolveWorkspacePreviewUrl({
      raw,
      serverUrl: serverSDK().url,
      serverHost: serverHost(),
    })

  createEffect(() => {
    const current = preview().url()
    if (!current) return
    if (isBlockedWorkspacePreviewUrl(current)) {
      preview().clear()
      return
    }

    try {
      if (!isLoopbackPreviewHost(new URL(current).hostname)) return
      const resolved = resolvePreviewUrl(current)
      if (resolved && resolved !== current) preview().set(resolved, preview().manual())
    } catch {
      // ignore invalid persisted url
    }
  })

  createEffect(() => {
    if (manual()) return

    const sessionID = input.sessionID()
    if (!sessionID) return

    const messages = sync().data.message[sessionID] ?? []
    const parts = sync().data.part
    const serverUrl = serverSDK().url
    const host = serverHost()

    let latest: { url: string; time: number } | undefined

    for (const message of messages) {
      const found = scanParts(parts[message.id], serverUrl, host)
      if (!found) continue

      const time = Number.parseInt(message.id, 10)
      const safeTime = Number.isFinite(time) ? time : 0
      if (!latest || safeTime >= latest.time) latest = { url: found, time: safeTime }
    }

    if (!latest?.url || latest.url === url()) return
    preview().set(latest.url, false)
  })

  createEffect(() => {
    setDraft(url() ?? "")
  })

  const commitDraft = () => {
    const next = resolvePreviewUrl(draft())
    preview().set(next, true)
    if (next) setDraft(next)
  }

  createEffect(() => {
    if (manual()) return
    const sessionID = input.sessionID()
    if (!sessionID) return

    const unsub = sdk().event.on("session.next.shell.ended", (event) => {
      if (event.properties.sessionID !== sessionID) return
      const raw = latestDevPreviewUrl(event.properties.output, true)
      if (!raw) return
      const found = resolvePreviewUrl(raw)
      if (!found || found === url()) return
      preview().set(found, false)
    })

    onCleanup(unsub)
  })

  return {
    url,
    manual,
    draft,
    setDraft,
    commitDraft,
    clear: () => preview().clear(),
    setUrl: (next: string, manualValue: boolean) => {
      const value = resolvePreviewUrl(next)
      if (!value) return
      preview().set(value, manualValue)
    },
  }
}
