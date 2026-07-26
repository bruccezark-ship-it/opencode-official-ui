import { describe, expect, test } from "bun:test"
import { isFilesystemRootWorktree, pathKey } from "./path-key"

describe("isFilesystemRootWorktree", () => {
  test("detects posix and windows roots", () => {
    expect(isFilesystemRootWorktree("/")).toBe(true)
    expect(isFilesystemRootWorktree("")).toBe(true)
    expect(isFilesystemRootWorktree("C:")).toBe(true)
    expect(isFilesystemRootWorktree("C:\\")).toBe(true)
    expect(isFilesystemRootWorktree("D:/")).toBe(true)
    expect(isFilesystemRootWorktree("D:\\huagong")).toBe(false)
    expect(isFilesystemRootWorktree("/home/ubuntu/app")).toBe(false)
  })

  test("pathKey normalizes drive roots with trailing slash", () => {
    expect(pathKey("C:\\")).toBe("C:/")
    expect(isFilesystemRootWorktree(pathKey("C:\\"))).toBe(true)
  })
})
