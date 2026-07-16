import { beforeEach, describe, expect, test } from "bun:test"

const src = await Bun.file(new URL("../public/oc-theme-preload.js", import.meta.url)).text()

const run = () => Function(src)()

beforeEach(() => {
  document.head.innerHTML = ""
  document.documentElement.removeAttribute("data-theme")
  document.documentElement.removeAttribute("data-color-scheme")
  localStorage.clear()
  Object.defineProperty(window, "matchMedia", {
    value: () =>
      ({
        matches: false,
      }) as MediaQueryList,
    configurable: true,
  })
})

describe("theme preload", () => {
  test("migrates legacy theme ids to vesper before mount", () => {
    localStorage.setItem("opencode-theme-id", "oc-1")
    localStorage.setItem("opencode-theme-css-light", "--background-base:#fff;")
    localStorage.setItem("opencode-theme-css-dark", "--background-base:#000;")

    run()

    expect(document.documentElement.dataset.theme).toBe("vesper")
    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(localStorage.getItem("opencode-theme-id")).toBe("vesper")
    expect(localStorage.getItem("opencode-theme-css-light")).toBeNull()
    expect(localStorage.getItem("opencode-theme-css-dark")).toBeNull()
    expect(document.getElementById("oc-theme-preload")).toBeNull()
  })

  test("keeps cached dark css for vesper when palette rev matches", () => {
    localStorage.setItem("opencode-theme-id", "vesper")
    localStorage.setItem("opencode-theme-palette-rev", "bolt-3")
    localStorage.setItem("opencode-theme-css-dark", "--background-base:#111114;")

    run()

    expect(document.documentElement.dataset.theme).toBe("vesper")
    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(document.getElementById("oc-theme-preload")?.textContent).toContain("--background-base:#111114;")
  })

  test("clears cached css when palette rev changes", () => {
    localStorage.setItem("opencode-theme-id", "vesper")
    localStorage.setItem("opencode-theme-palette-rev", "vesper-warm")
    localStorage.setItem("opencode-theme-css-dark", "--background-base:#FFC799;")
    localStorage.setItem("opencode-color-scheme", "light")

    run()

    expect(localStorage.getItem("opencode-theme-palette-rev")).toBe("bolt-3")
    expect(localStorage.getItem("opencode-theme-css-dark")).toBeNull()
    expect(localStorage.getItem("opencode-color-scheme")).toBeNull()
    expect(document.getElementById("oc-theme-preload")).toBeNull()
  })

  test("defaults to vesper dark when unset", () => {
    run()

    expect(document.documentElement.dataset.theme).toBe("vesper")
    expect(document.documentElement.dataset.colorScheme).toBe("dark")
    expect(localStorage.getItem("opencode-theme-id")).toBeNull()
  })
})
