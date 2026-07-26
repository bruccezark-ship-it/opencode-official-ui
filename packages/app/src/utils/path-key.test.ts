import { describe, expect, test } from "bun:test"
import { isFilesystemRootWorktree, isPosixRootWorktree, pathKey } from "./path-key"

describe("isPosixRootWorktree", () => {
  test("only excludes the / root project", () => {
    expect(isPosixRootWorktree("/")).toBe(true)
    expect(isPosixRootWorktree("")).toBe(false)
    expect(isPosixRootWorktree("C:")).toBe(false)
    expect(isPosixRootWorktree("C:\\")).toBe(false)
    expect(isPosixRootWorktree("D:/")).toBe(false)
    expect(isPosixRootWorktree("D:\\huagong")).toBe(false)
    expect(isPosixRootWorktree("/home/ubuntu/app")).toBe(false)
  })

  test("pathKey keeps drive roots distinct from /", () => {
    expect(pathKey("C:\\")).toBe("C:/")
    expect(isPosixRootWorktree(pathKey("C:\\"))).toBe(false)
    expect(isFilesystemRootWorktree("/")).toBe(true)
  })
})
