import type { DirectorySDK } from "@/context/sdk"
import type { DirectorySync } from "@/context/sync"
import type { ServerSync } from "@/context/server-sync"
import { sendFollowupDraft } from "@/components/prompt-input/submit"
import type { PreviewStartPlan } from "@/pages/session/preview-project"
import type { PreviewStartError } from "@/pages/session/preview-runner"
import { buildPreviewAgentStartDraft } from "@/pages/session/preview-agent-start-prompt"

type Translate = (key: string, params?: Record<string, string | number>) => string

export { buildPreviewAgentStartDraft, buildPreviewAgentStartPrompt } from "@/pages/session/preview-agent-start-prompt"

export async function requestAgentStartPreviewServer(input: {
  client: DirectorySDK["client"]
  sync: DirectorySync
  serverSync: ServerSync
  sessionID: string
  sessionDirectory: string
  plan: PreviewStartPlan
  error?: PreviewStartError
  agent?: string
  model?: { providerID: string; modelID: string }
  variant?: string
  t: Translate
}) {
  if (!input.agent || !input.model) return false

  const draft = buildPreviewAgentStartDraft({
    sessionID: input.sessionID,
    sessionDirectory: input.sessionDirectory,
    plan: input.plan,
    error: input.error,
    agent: input.agent,
    model: input.model,
    variant: input.variant,
    t: input.t,
  })

  return sendFollowupDraft({
    client: input.client,
    sync: input.sync,
    serverSync: input.serverSync,
    draft,
    optimisticBusy: true,
  })
}
