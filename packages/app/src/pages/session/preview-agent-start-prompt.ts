import type { Prompt } from "@/context/prompt"
import { formatPreviewShellCommand, type PreviewStartPlan } from "@/pages/session/preview-project"
import type { PreviewStartError } from "@/pages/session/preview-runner"

type Translate = (key: string, params?: Record<string, string | number>) => string

export function buildPreviewAgentStartPrompt(input: {
  plan: PreviewStartPlan
  error?: PreviewStartError
  t: Translate
}) {
  const command = formatPreviewShellCommand(input.plan)
  const lines = [input.t("session.preview.agentStartPrompt", { command })]

  if (input.error?.message) {
    lines.push(input.t("session.preview.agentStartError", { message: input.error.message }))
  }
  if (input.error?.exitCode !== undefined) {
    lines.push(input.t("session.preview.agentStartExitCode", { code: String(input.error.exitCode) }))
  }

  return lines.join("\n")
}

export function buildPreviewAgentStartDraft(input: {
  sessionID: string
  sessionDirectory: string
  plan: PreviewStartPlan
  error?: PreviewStartError
  agent: string
  model: { providerID: string; modelID: string }
  variant?: string
  t: Translate
}) {
  const text = buildPreviewAgentStartPrompt({ plan: input.plan, error: input.error, t: input.t })
  const prompt: Prompt = [{ type: "text", content: text, start: 0, end: text.length }]

  return {
    sessionID: input.sessionID,
    sessionDirectory: input.sessionDirectory,
    prompt,
    context: [],
    agent: input.agent,
    model: input.model,
    variant: input.variant,
  }
}
