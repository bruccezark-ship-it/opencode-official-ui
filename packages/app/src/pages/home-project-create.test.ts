import { describe, expect, test } from "bun:test"
import {
  homeProjectsParent,
  isDeletableHomeProjectPath,
  isHomeRoute,
  normalizeProjectsFolder,
  resolveCreatePtyContextDirectories,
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

  test("slugifies prompt text into ASCII English project names", () => {
    expect(slugifyHomeProjectName("  Build a Todo App!  ")).toBe("build-a-todo-app")
    expect(slugifyHomeProjectName("做一个 Todo 应用")).toBe("todo")
    expect(slugifyHomeProjectName("做一个待办应用")).toMatch(/^[a-z]+-[a-z]+$/)
    expect(slugifyHomeProjectName("   ")).toMatch(/^[a-z]+-[a-z]+$/)
  })

  test("normalizeProjectsFolder keeps nested relative paths", () => {
    expect(normalizeProjectsFolder("pnpm_workspace/packages")).toBe("pnpm_workspace/packages")
    expect(normalizeProjectsFolder("  /foo/bar/  ")).toBe("foo/bar")
    expect(normalizeProjectsFolder("../etc")).toBe("opencode-projects")
    expect(normalizeProjectsFolder("")).toBe("opencode-projects")
  })

  test("homeProjectsParent joins under $HOME", () => {
    expect(homeProjectsParent("/home/ubuntu", "pnpm_workspace/packages")).toBe(
      "/home/ubuntu/pnpm_workspace/packages",
    )
    expect(homeProjectsParent("C:\\Users\\Administrator", "opencode-projects")).toBe(
      "C:\\Users\\Administrator\\opencode-projects",
    )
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

  test("resolvePtyContextDirectory skips configured projects folder", () => {
    const worktree = resolvePtyContextDirectory(
      [{ worktree: "C:\\Users\\Administrator\\pnpm_workspace\\packages\\app", expanded: true }],
      "C:\\Users\\Administrator",
      [{ id: "huagong", worktree: "D:\\huagong" }] as any,
      "pnpm_workspace/packages",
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

  test("resolveCreatePtyContextDirectories falls back to home when no projects", () => {
    const dirs = resolveCreatePtyContextDirectories(
      [],
      "C:\\Users\\Administrator",
      [{ id: "global", worktree: "/" }] as any,
    )
    expect(dirs).toEqual(["C:\\Users\\Administrator"])
  })

  test("resolveCreatePtyContextDirectories prefers real projects over home", () => {
    const dirs = resolveCreatePtyContextDirectories(
      [],
      "C:\\Users\\Administrator",
      [
        { id: "global", worktree: "/" },
        { id: "huagong", worktree: "D:\\huagong" },
      ] as any,
    )
    expect(dirs).toEqual(["D:\\huagong"])
  })

  test("isDeletableHomeProjectPath only allows projects-folder children", () => {
    const homedir = "C:\\Users\\Administrator"
    expect(isDeletableHomeProjectPath("C:\\Users\\Administrator\\opencode-projects\\kind-tiger", homedir)).toBe(
      true,
    )
    expect(isDeletableHomeProjectPath("C:\\Users\\Administrator\\opencode-projects", homedir)).toBe(false)
    expect(isDeletableHomeProjectPath("D:\\huagong", homedir)).toBe(false)
    expect(
      isDeletableHomeProjectPath(
        "C:\\Users\\Administrator\\pnpm_workspace\\packages\\kind-tiger",
        homedir,
        "pnpm_workspace/packages",
      ),
    ).toBe(true)
  })
})
