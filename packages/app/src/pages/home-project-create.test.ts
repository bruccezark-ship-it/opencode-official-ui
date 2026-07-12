import { describe, expect, test } from "bun:test"
import {
  isDeletableHomeProjectPath,
  isHomeRoute,
  resolveHomeTemplateProjectID,
  resolvePtyContextDirectory,
  slugifyHomeProjectName,
} from "./home-project-create"

describe("home project create", () => {
  test("detects home route", () => {
    expect(isHomeRoute("/")).toBe(true)
    expect(isHomeRoute("")).toBe(true)
    expect(isHomeRoute("/server/foo/session/bar")).toBe(false)
  })

  test("slugifies prompt text into project names", () => {
    expect(slugifyHomeProjectName("  Build a Todo App!  ")).toBe("build-a-todo-app")
    expect(slugifyHomeProjectName("   ")).toMatch(/^project-\d+$/)
  })

  test("resolveHomeTemplateProjectID picks a usable server project", () => {
    const id = resolveHomeTemplateProjectID(
      [],
      "C:\\Users\\Administrator",
      [
        { id: "global", worktree: "/" },
        { id: "huagong", worktree: "D:\\huagong" },
      ] as any,
    )
    expect(id).toBe("huagong")
  })

  test("resolvePtyContextDirectory skips home auto-project paths", () => {
    const worktree = resolvePtyContextDirectory(
      [{ worktree: "C:\\Users\\Administrator\\opencode-projects\\witty-wizard", expanded: true }],
      "C:\\Users\\Administrator",
      [{ id: "huagong", worktree: "D:\\huagong" }] as any,
    )
    expect(worktree).toBe("D:\\huagong")
  })

  test("resolvePtyContextDirectory can use project sandboxes", () => {
    const worktree = resolvePtyContextDirectory(
      [],
      "C:\\Users\\Administrator",
      [
        { id: "global", worktree: "/" },
        {
          id: "huagong",
          worktree: "D:\\",
          sandboxes: ["D:\\test"],
        },
      ] as any,
    )
    expect(worktree).toBe("D:\\test")
  })

  test("isDeletableHomeProjectPath only allows opencode-projects children", () => {
    const homedir = "C:\\Users\\Administrator"
    expect(isDeletableHomeProjectPath("C:\\Users\\Administrator\\opencode-projects\\kind-tiger", homedir)).toBe(
      true,
    )
    expect(isDeletableHomeProjectPath("C:\\Users\\Administrator\\opencode-projects", homedir)).toBe(false)
    expect(isDeletableHomeProjectPath("D:\\huagong", homedir)).toBe(false)
  })
})
