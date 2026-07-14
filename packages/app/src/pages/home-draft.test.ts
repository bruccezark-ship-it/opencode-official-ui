import { describe, expect, test } from "bun:test"
import { base64Encode } from "@opencode-ai/core/util/encode"
import type { ServerConnection } from "@/context/server"
import { sessionHref } from "@/utils/session-route"
import { resolveHomeProjectOpenTarget, workspaceHref } from "./home-draft"

const server = "https://remote.example" as ServerConnection.Key

describe("resolveHomeProjectOpenTarget", () => {
  test("opens an existing session on the project server", () => {
    expect(
      resolveHomeProjectOpenTarget({
        server,
        directory: "/repo",
        sessionId: "ses_1",
      }),
    ).toBe(sessionHref(server, "ses_1"))
  })

  test("falls back to the project workspace route", () => {
    expect(
      resolveHomeProjectOpenTarget({
        server,
        directory: "/repo",
      }),
    ).toBe(workspaceHref("/repo"))
    expect(workspaceHref("/repo")).toBe(`/${base64Encode("/repo")}/session`)
  })
})
