import { describe, expect, test } from "bun:test"
import {
  extractDevPreviewUrls,
  getServerPreviewHost,
  isBlockedWorkspacePreviewUrl,
  latestDevPreviewUrl,
  normalizeDevPreviewUrl,
  resolveWorkspacePreviewUrl,
} from "./dev-preview-url"

describe("normalizeDevPreviewUrl", () => {
  test("accepts local dev server urls", () => {
    expect(normalizeDevPreviewUrl("http://localhost:5173/")).toBe("http://localhost:5173/")
    expect(normalizeDevPreviewUrl("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173/")
  })

  test("accepts private network urls", () => {
    expect(normalizeDevPreviewUrl("http://192.168.1.8:5173/")).toBe("http://192.168.1.8:5173/")
  })

  test("accepts public network urls", () => {
    expect(normalizeDevPreviewUrl("http://203.0.113.5:5173/")).toBe("http://203.0.113.5:5173/")
  })

  test("rejects opencode server port", () => {
    expect(normalizeDevPreviewUrl("http://localhost:4096")).toBeUndefined()
    expect(normalizeDevPreviewUrl("http://127.0.0.1:4096")).toBeUndefined()
  })

  test("accepts dns hostnames for address-bar navigation", () => {
    expect(normalizeDevPreviewUrl("https://example.com")).toBe("https://example.com/")
    expect(normalizeDevPreviewUrl("http://app.example.com:8080/path")).toBe("http://app.example.com:8080/path")
  })
})

describe("getServerPreviewHost", () => {
  test("uses server url host when not loopback", () => {
    expect(getServerPreviewHost("http://192.168.1.8:4096")).toBe("192.168.1.8")
    expect(getServerPreviewHost("http://203.0.113.5:4096")).toBe("203.0.113.5")
  })

  test("falls back to configured host for loopback server", () => {
    expect(getServerPreviewHost("http://localhost:4096", "192.168.1.8")).toBe("192.168.1.8")
  })
})

describe("resolveWorkspacePreviewUrl", () => {
  test("rewrites loopback to remote serve host", () => {
    expect(
      resolveWorkspacePreviewUrl({
        raw: "http://localhost:5173/",
        serverUrl: "http://192.168.1.8:4096",
        uiOrigin: "http://localhost:3000",
      }),
    ).toBe("http://192.168.1.8:5173/")
    expect(
      resolveWorkspacePreviewUrl({
        raw: "http://localhost:5173/",
        serverUrl: "http://203.0.113.5:4096",
        uiOrigin: "http://localhost:3000",
      }),
    ).toBe("http://203.0.113.5:5173/")
  })

  test("keeps public preview urls", () => {
    expect(
      resolveWorkspacePreviewUrl({
        raw: "http://203.0.113.5:5173/",
        serverUrl: "http://203.0.113.5:4096",
        uiOrigin: "http://localhost:3000",
      }),
    ).toBe("http://203.0.113.5:5173/")
  })

  test("rewrites loopback using configured server host", () => {
    expect(
      resolveWorkspacePreviewUrl({
        raw: "http://localhost:5173/",
        serverUrl: "http://localhost:4096",
        serverHost: "192.168.1.8",
        uiOrigin: "http://localhost:3000",
      }),
    ).toBe("http://192.168.1.8:5173/")
  })

  test("blocks ui origin", () => {
    expect(
      resolveWorkspacePreviewUrl({
        raw: "http://localhost:3000/",
        serverUrl: "http://localhost:4096",
        uiOrigin: "http://localhost:3000",
      }),
    ).toBeUndefined()
  })

  test("keeps dns hostnames unchanged", () => {
    expect(
      resolveWorkspacePreviewUrl({
        raw: "https://example.com/",
        serverUrl: "http://localhost:4096",
        uiOrigin: "http://localhost:3000",
      }),
    ).toBe("https://example.com/")
  })
})

describe("isBlockedWorkspacePreviewUrl", () => {
  test("blocks current ui origin", () => {
    expect(isBlockedWorkspacePreviewUrl("http://localhost:3000/", "http://localhost:3000")).toBe(true)
    expect(isBlockedWorkspacePreviewUrl("http://localhost:5173/", "http://localhost:3000")).toBe(false)
  })
})

describe("extractDevPreviewUrls", () => {
  test("extracts urls from vite output", () => {
    const text = `
  VITE v5.0.0  ready in 300 ms
  ➜  Local:   http://localhost:5173/
  ➜  Network: http://192.168.1.2:5173/
`
    expect(extractDevPreviewUrls(text)).toEqual(["http://localhost:5173/", "http://192.168.1.2:5173/"])
  })

  test("returns latest url in output", () => {
    const text = "http://localhost:3000\nhttp://localhost:5173/"
    expect(latestDevPreviewUrl(text)).toBe("http://localhost:5173/")
  })

  test("prefers network url for remote preview", () => {
    const text = `
  Local: http://localhost:5173/
  Network: http://192.168.1.8:5173/
`
    expect(latestDevPreviewUrl(text, true)).toBe("http://192.168.1.8:5173/")
  })

  test("extracts public network urls from vite output", () => {
    const text = `
  Local:   http://localhost:5173/
  Network: http://203.0.113.5:5173/
`
    expect(latestDevPreviewUrl(text, true)).toBe("http://203.0.113.5:5173/")
  })
})
