import { describe, expect, test } from "bun:test"
import { buildPreviewAgentStartPrompt } from "@/pages/session/preview-agent-start-prompt"

const t = (key: string, params?: Record<string, string | number>) => {
  if (key === "session.preview.agentStartPrompt") {
    return `start:${params?.command}`
  }
  if (key === "session.preview.agentStartError") {
    return `error:${params?.message}`
  }
  if (key === "session.preview.agentStartExitCode") {
    return `exit:${params?.code}`
  }
  return key
}

describe("preview agent start", () => {
  test("buildPreviewAgentStartPrompt includes command and error details", () => {
    const prompt = buildPreviewAgentStartPrompt({
      plan: {
        kind: "node",
        label: "dev",
        url: "http://localhost:5173",
        port: 5173,
        command: "npm",
        args: ["run", "dev"],
      },
      error: {
        message: "timed out",
        command: "npm run dev",
        exitCode: 1,
      },
      t,
    })

    expect(prompt).toContain("start:npm run dev")
    expect(prompt).toContain("error:timed out")
    expect(prompt).toContain("exit:1")
  })
})
