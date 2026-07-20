import { describe, expect, test } from "bun:test"
import { joinUploadPath, normalizeUploadDir } from "./file-tree-upload"

describe("normalizeUploadDir", () => {
  test("strips slashes and normalizes separators", () => {
    expect(normalizeUploadDir("\\src\\lib\\")).toBe("src/lib")
    expect(normalizeUploadDir("/src/lib/")).toBe("src/lib")
    expect(normalizeUploadDir("")).toBe("")
  })
})

describe("joinUploadPath", () => {
  test("joins directory and filename", () => {
    expect(joinUploadPath("src", "a.png")).toBe("src/a.png")
    expect(joinUploadPath("", "a.png")).toBe("a.png")
  })

  test("uses only the basename from nested names", () => {
    expect(joinUploadPath("src", "nested/evil.txt")).toBe("src/evil.txt")
    expect(joinUploadPath("src", "../evil.txt")).toBe("src/evil.txt")
    expect(joinUploadPath("src", ".env")).toBe("src/.env")
  })
})
