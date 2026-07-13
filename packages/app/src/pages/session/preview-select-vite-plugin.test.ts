import { describe, expect, test } from "bun:test"
import { patchViteConfig, PREVIEW_SELECT_VITE_PLUGIN_MARKER } from "@/pages/session/preview-select-vite-plugin"

describe("patchViteConfig edge cases", () => {
  test("defineConfig callback form", () => {
    const original = `import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"

export default defineConfig(({ mode }) => ({
  plugins: [react()],
}))`
    const patched = patchViteConfig(original)
    expect(patched).toContain(PREVIEW_SELECT_VITE_PLUGIN_MARKER)
    expect(patched).toContain("previewSelectProxyPlugin(),")
  })

  test("array default export", () => {
    const original = `export default [
  { name: "test" },
]`
    const patched = patchViteConfig(original)
    expect(patched).toContain(PREVIEW_SELECT_VITE_PLUGIN_MARKER)
    expect(patched).toContain("previewSelectProxyPlugin(),")
  })

  test("defineConfig array export", () => {
    const original = `import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig([
  react(),
])`
    const patched = patchViteConfig(original)
    expect(patched).toContain(PREVIEW_SELECT_VITE_PLUGIN_MARKER)
  })
})
