import { describe, expect, test } from "bun:test"
import {
  enrichSourceWithLoc,
  formatOpencodeLocAttr,
  locSpanFromSource,
  parseOpencodeLocAttr,
} from "@/pages/session/preview-source-map"
import { injectJsxLocAttributes, injectLocByFilename } from "@/pages/session/preview-loc-inject"
import {
  applyRefinedLocToElement,
  extractSourceSnippet,
  refineLocSpanFromAst,
} from "@/pages/session/preview-ast-refine"
import { buildPreviewElementPromptPrefix } from "@/pages/session/preview-element-select"
import { OPENCODE_LOC_ATTR } from "@/pages/session/preview-source-map"

describe("LocSpan contract", () => {
  test("parseOpencodeLocAttr reads start and end", () => {
    const span = parseOpencodeLocAttr("src/components/Hero.tsx:12:5:14:20")
    expect(span).toEqual({
      file: "src/components/Hero.tsx",
      startLine: 12,
      startColumn: 5,
      endLine: 14,
      endColumn: 20,
    })
  })

  test("parseOpencodeLocAttr reads file:line:col", () => {
    const span = parseOpencodeLocAttr("src/App.tsx:3:1")
    expect(span).toEqual({
      file: "src/App.tsx",
      startLine: 3,
      startColumn: 1,
    })
  })

  test("formatOpencodeLocAttr round-trips", () => {
    const formatted = formatOpencodeLocAttr({
      file: "src/Button.tsx",
      startLine: 10,
      startColumn: 2,
      endLine: 10,
      endColumn: 40,
    })
    expect(formatted).toBe("src/Button.tsx:10:2:10:40")
    expect(parseOpencodeLocAttr(formatted)?.startLine).toBe(10)
  })

  test("locSpanFromSource prefers nested loc", () => {
    const loc = locSpanFromSource({
      file: "src/A.tsx",
      line: 1,
      loc: {
        file: "src/A.tsx",
        startLine: 8,
        startColumn: 3,
        confidence: "exact",
      },
      confidence: "exact",
    })
    expect(loc?.startLine).toBe(8)
    expect(loc?.confidence).toBe("exact")
  })

  test("buildPreviewElementPromptPrefix prefers exact LocSpan", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "[data-opencode-preview-target=\"ops-1\"]",
        tag: "button",
        text: "Save",
        left: 0,
        top: 0,
        width: 40,
        height: 20,
        source: enrichSourceWithLoc({
          file: "src/components/Hero.tsx",
          line: 12,
          column: 5,
          framework: "annotated",
          confidence: "exact",
        }),
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["src/components/Hero.tsx"],
      loc: {
        file: "src/components/Hero.tsx",
        startLine: 12,
        startColumn: 5,
        endLine: 12,
        endColumn: 40,
        confidence: "exact",
        framework: "react",
      },
    })

    expect(prefix).toContain("Framework: React")
    expect(prefix).toContain("Source:\nsrc/components/Hero.tsx:12:5")
    expect(prefix).toContain("Element:\n<button>\n  Save\n</button>")
    expect(prefix).toContain("Instruction:\n")
    expect(prefix).not.toContain("精确源码位置")
    expect(prefix).not.toContain("定位置信度")
    expect(prefix).not.toContain("源码摘录")
  })
})

describe("JSX loc inject", () => {
  test("injectJsxLocAttributes stamps every opening element", () => {
    const code = `export function Hero() {
  return (
    <section className="hero">
      <button type="button">Save</button>
      <img src="/a.png" alt="a" />
    </section>
  )
}
`
    const result = injectJsxLocAttributes(code, "src/components/Hero.tsx")
    expect(result.injected).toBe(3)
    expect(result.code).toContain(OPENCODE_LOC_ATTR)
    expect(result.code).toContain('data-opencode-loc="src/components/Hero.tsx:')
    expect(result.code.match(/data-opencode-loc=/g)?.length).toBe(3)
  })

  test("injectJsxLocAttributes is idempotent", () => {
    const code = `export const A = () => <button>Ok</button>\n`
    const once = injectJsxLocAttributes(code, "src/A.tsx")
    const twice = injectJsxLocAttributes(once.code, "src/A.tsx")
    expect(twice.injected).toBe(0)
    expect(twice.code).toBe(once.code)
  })

  test("injectLocByFilename handles vue templates", () => {
    const code = `<template>
  <section>
    <button>Save</button>
  </section>
</template>
<script setup lang="ts">
const x = 1
</script>
`
    const result = injectLocByFilename(code, "src/Hero.vue")
    expect(result.injected).toBeGreaterThan(0)
    expect(result.code).toContain(OPENCODE_LOC_ATTR)
    expect(result.code).toContain("<script")
  })

  test("injectLocByFilename handles svelte markup", () => {
    const code = `<section>
  <button>Save</button>
</section>
<script>
  let x = 1
</script>
`
    const result = injectLocByFilename(code, "src/Hero.svelte")
    expect(result.injected).toBeGreaterThan(0)
    expect(result.code).toContain(OPENCODE_LOC_ATTR)
    expect(result.code).toContain("<script>")
  })
})

describe("Host AST refine", () => {
  test("refineLocSpanFromAst picks matching JSX opening", () => {
    const code = `export function Gallery() {
  return (
    <section>
      <img src="/a.png" />
      <img src="/b.png" />
    </section>
  )
}
`
    const refined = refineLocSpanFromAst({
      code,
      file: "src/Gallery.tsx",
      element: {
        selector: "img",
        tag: "img",
        text: "",
        left: 0,
        top: 0,
        width: 10,
        height: 10,
        siblingIndex: 2,
        siblingCount: 2,
        source: { file: "src/Gallery.tsx", line: 4, framework: "react" },
      },
    })

    expect(refined?.confidence).toBe("refined")
    expect(refined?.file).toBe("src/Gallery.tsx")
    expect(refined?.startLine).toBeGreaterThanOrEqual(4)

    const applied = applyRefinedLocToElement(
      {
        selector: "img",
        tag: "img",
        text: "",
        left: 0,
        top: 0,
        width: 10,
        height: 10,
        source: { file: "src/Gallery.tsx", line: 4 },
      },
      refined!,
    )
    expect(applied.source?.loc?.startLine).toBe(refined?.startLine)

    const snippet = extractSourceSnippet(code, refined!, 2)
    expect(snippet).toContain("img")
  })
})
