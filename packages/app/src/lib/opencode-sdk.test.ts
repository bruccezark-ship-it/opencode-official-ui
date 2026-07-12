import { describe, expect, test } from "bun:test"
import { resolveProjectWorktree, resolveScopedDirectory } from "./opencode-sdk"
import type { Path, Project } from "@opencode-ai/sdk/v2/client"

describe("resolveScopedDirectory", () => {
  test("prefers scoped directory over git worktree root", () => {
    const path: Path = {
      home: "C:\\Users\\demo",
      state: "C:\\Users\\demo\\.local\\state\\opencode",
      config: "C:\\Users\\demo\\.config\\opencode",
      worktree: "D:\\",
      directory: "D:\\nginx-1.26.3\\nginx-1.26.3\\html",
    }

    expect(resolveScopedDirectory(path, "D:/nginx-1.26.3/nginx-1.26.3/html")).toBe(
      "D:\\nginx-1.26.3\\nginx-1.26.3\\html",
    )
  })

  test("falls back to input directory when path has no directory", () => {
    const path: Path = {
      home: "C:\\Users\\demo",
      state: "C:\\Users\\demo\\.local\\state\\opencode",
      config: "C:\\Users\\demo\\.config\\opencode",
      worktree: "D:\\repo",
      directory: "",
    }

    expect(resolveScopedDirectory(path, "D:/repo")).toBe("D:\\repo")
  })
})

describe("resolveProjectWorktree", () => {
  test("matches sandbox paths", () => {
    const projects: Project[] = [
      {
        id: "a",
        worktree: "D:\\repo",
        sandboxes: ["D:\\repo\\apps\\web"],
      } as Project,
    ]

    expect(resolveProjectWorktree(projects, "D:/repo/apps/web")).toBe("D:\\repo")
  })
})
