import { describe, expect, test } from "bun:test"
import { PREVIEW_PTY_TITLE } from "./preview-project"
import { findPreviewPty, stopPreviewDevServer, waitForPreviewUrl, waitForPreviewUrlResolved } from "./preview-runner"

describe("findPreviewPty", () => {
  test("finds preview pty by title or id", async () => {
    const client = {
      pty: {
        list: async () => ({
          data: [
            { id: "other", title: "shell", status: "running" as const },
            { id: "preview-1", title: PREVIEW_PTY_TITLE, status: "running" as const },
          ],
        }),
      },
    }

    expect((await findPreviewPty(client as never))?.id).toBe("preview-1")
    expect((await findPreviewPty(client as never, { ptyId: "other" }))?.id).toBe("other")
  })

  test("falls back to unscoped list when directory filter misses", async () => {
    const calls: Array<string | undefined> = []
    const client = {
      pty: {
        list: async (input?: { directory?: string }) => {
          calls.push(input?.directory)
          if (input?.directory) return { data: [] }
          return {
            data: [{ id: "preview-1", title: PREVIEW_PTY_TITLE, status: "running" as const }],
          }
        },
      },
    }

    expect((await findPreviewPty(client as never, { directory: "/proj" }))?.id).toBe("preview-1")
    expect(calls).toEqual(["/proj", undefined])
  })
})

describe("stopPreviewDevServer", () => {
  test("removes preview pty session", async () => {
    let removed: string | undefined
    const client = {
      pty: {
        list: async () => ({
          data: [{ id: "preview-1", title: PREVIEW_PTY_TITLE, status: "running" as const }],
        }),
        remove: async ({ ptyID }: { ptyID: string }) => {
          removed = ptyID
        },
      },
    }

    expect(await stopPreviewDevServer({ client: client as never })).toBe(true)
    expect(removed).toBe("preview-1")
  })

  test("returns false when no preview pty exists", async () => {
    const client = {
      pty: {
        list: async () => ({ data: [] }),
        remove: async () => {},
      },
    }

    expect(await stopPreviewDevServer({ client: client as never })).toBe(false)
  })
})

describe("waitForPreviewUrlResolved", () => {
  test("returns null when aborted before a probe succeeds", async () => {
    const controller = new AbortController()
    controller.abort()

    const result = await waitForPreviewUrlResolved(() => "http://localhost:5173", controller.signal)
    expect(result).toBe(null)
  })

  test("waitForPreviewUrl returns false when aborted immediately", async () => {
    const controller = new AbortController()
    controller.abort()

    expect(await waitForPreviewUrl("http://localhost:5173", controller.signal)).toBe(false)
  })
})
