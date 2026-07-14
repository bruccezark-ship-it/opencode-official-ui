import type { ProjectStructure } from "@/pages/session/preview-project"
import { joinPath } from "@/pages/session/preview-structure"
import {
  formatElementSourceLabel,
  formatLocSpanExact,
  isPreciseConfidence,
  locSpanFromSource,
  normalizeMappedSourcePath,
  resolveSelectionSourceFiles,
  type LocSpan,
  type PreviewElementInfo,
  type PreviewElementSource,
} from "@/pages/session/preview-source-map"

export type { LocSpan, PreviewElementInfo, PreviewElementSource }
export {
  formatElementSourceLabel,
  formatLocSpanExact,
  isPreciseConfidence,
  locSpanFromSource,
  normalizeMappedSourcePath,
  resolveSelectionSourceFiles,
}

export const PREVIEW_SELECT_ENABLE = "preview-select-enable"
export const PREVIEW_SELECT_DISABLE = "preview-select-disable"
export const PREVIEW_SELECT_ELEMENT = "preview-select-element"
export const PREVIEW_SELECT_LAYERS = "preview-select-layers"
export const PREVIEW_SELECT_CHOOSE_LAYER = "preview-select-choose-layer"
export const PREVIEW_SELECT_READY = "preview-select-ready"
export const PREVIEW_SELECT_PING = "preview-select-ping"

export type PreviewElementSelection = {
  element: PreviewElementInfo
  previewUrl: string
  pathname: string
  sourceFiles: string[]
  /** AST-level source span when available. */
  loc?: LocSpan
  /** Optional source snippet for precise Agent binding. */
  snippet?: string
}

const ENTRY_CANDIDATES = [
  "src/App.tsx",
  "src/App.jsx",
  "src/App.vue",
  "src/main.tsx",
  "src/main.ts",
  "src/main.jsx",
  "src/main.js",
  "src/index.tsx",
  "src/index.ts",
  "src/pages/index.tsx",
  "src/pages/index.vue",
  "app/page.tsx",
  "pages/index.tsx",
  "index.html",
] as const

function normalizePathname(pathname: string) {
  const value = pathname.replace(/\/+$/, "") || "/"
  return value.startsWith("/") ? value : `/${value}`
}

function routeSegment(pathname: string) {
  const normalized = normalizePathname(pathname)
  if (normalized === "/") return ""
  return normalized.replace(/^\//, "")
}

function routeCandidates(segment: string) {
  if (!segment) return [] as string[]
  const clean = segment.split("?")[0]?.split("#")[0] ?? segment
  const parts = clean.split("/").filter(Boolean)
  const last = parts[parts.length - 1] ?? clean
  return [
    `src/pages/${clean}.tsx`,
    `src/pages/${clean}.jsx`,
    `src/pages/${clean}.vue`,
    `src/pages/${clean}/index.tsx`,
    `src/pages/${clean}/index.jsx`,
    `src/pages/${clean}/index.vue`,
    `src/routes/${clean}.tsx`,
    `src/routes/${clean}.jsx`,
    `pages/${clean}.tsx`,
    `pages/${clean}.jsx`,
    `pages/${clean}.vue`,
    `pages/${clean}/index.tsx`,
    `app/${clean}/page.tsx`,
    `app/${clean}/page.tsx`,
    `app/${last}/page.tsx`,
    `pages/${last}.tsx`,
    `${clean}.html`,
    `${clean}/index.html`,
  ]
}

export function projectRelativePath(structure: ProjectStructure, path: string) {
  const base = structure.rootDir || structure.packagePath || ""
  return base ? joinPath(base, path) : path
}

export function resolvePreviewSourceFiles(input: { url: string; structure: ProjectStructure }) {
  let pathname = "/"
  try {
    pathname = normalizePathname(new URL(input.url).pathname)
  } catch {
    pathname = "/"
  }

  const segment = routeSegment(pathname)
  const ordered = new Set<string>()

  for (const candidate of routeCandidates(segment)) {
    ordered.add(projectRelativePath(input.structure, candidate))
  }

  for (const candidate of ENTRY_CANDIDATES) {
    ordered.add(projectRelativePath(input.structure, candidate))
  }

  if (input.structure.kind === "static") {
    if (segment) ordered.add(projectRelativePath(input.structure, `${segment}.html`))
    ordered.add(projectRelativePath(input.structure, "index.html"))
  }

  return [...ordered]
}

function assetFilename(assetSrc: string) {
  try {
    const url = new URL(assetSrc, "http://local")
    const filename = url.pathname.split("/").pop()
    if (filename) return filename.split("?")[0]
  } catch {
    const parts = assetSrc.split("/")
    const filename = parts[parts.length - 1]?.split("?")[0]
    if (filename) return filename
  }
  return undefined
}

export function elementChipLabel(element: PreviewElementInfo) {
  if (element.assetSrc) {
    const filename = assetFilename(element.assetSrc)
    if (filename) return filename
  }

  const source = formatElementSourceLabel(element.source)
  if (source) return source

  const text = element.text.trim()
  if (text) return text.length > 28 ? `${text.slice(0, 28)}…` : text
  return `<${element.tag}>`
}

function formatFrameworkLabel(framework?: string) {
  if (!framework) return ""
  const key = framework.toLowerCase()
  if (key === "react" || key === "annotated") return "React"
  if (key === "vue") return "Vue"
  if (key === "svelte") return "Svelte"
  if (key === "angular") return "Angular"
  if (key === "html") return "HTML"
  return framework.charAt(0).toUpperCase() + framework.slice(1)
}

function formatSourceSpan(loc?: ReturnType<typeof locSpanFromSource>, source?: PreviewElementSource) {
  if (loc) return `${loc.startLine}:${loc.startColumn}`
  if (source?.line != null) return `${source.line}:${source.column ?? 1}`
  return ""
}

function formatSourceRef(loc?: ReturnType<typeof locSpanFromSource>, source?: PreviewElementSource, fallbackFile?: string) {
  const file = (loc?.file || source?.file || fallbackFile || "").replace(/\\/g, "/")
  if (!file) return formatSourceSpan(loc, source)
  const span = formatSourceSpan(loc, source)
  return span ? `${file}:${span}` : file
}

function indentElementBody(html: string) {
  const lines = html.split(/\r?\n/)
  if (lines.length < 3) return html
  // Indent middle content lines with 2 spaces (opening/closing tags stay flush)
  return lines
    .map((line, index) => {
      if (index === 0 || index === lines.length - 1) return line
      if (!line.trim()) return line
      return line.startsWith("  ") ? line : `  ${line}`
    })
    .join("\n")
}

function formatTargetNode(element: PreviewElementInfo) {
  const display = element.displayText?.trim()
  // Prefer picker-built multiline snippet: <h2 class="…">\ntext\n</h2>
  if (display && display.includes("\n")) return indentElementBody(display)

  const tag = element.tag
  const voidLike =
    tag === "img" ||
    tag === "video" ||
    tag === "source" ||
    tag === "br" ||
    tag === "hr" ||
    tag === "input" ||
    tag === "meta" ||
    tag === "link"

  if (voidLike) {
    if (display) return display
    if (element.outerHtml?.trim()) return element.outerHtml.trim()
    return `<${tag} />`
  }

  const attrs: string[] = []
  const className =
    element.className?.trim() ||
    display?.match(/\bclass="([^"]*)"/)?.[1] ||
    element.outerHtml?.match(/\bclass="([^"]*)"/)?.[1]
  if (className) attrs.push(`class="${className}"`)
  const id = display?.match(/\bid="([^"]*)"/)?.[1]
  if (id) attrs.push(`id="${id}"`)

  const open = attrs.length > 0 ? `<${tag} ${attrs.join(" ")}>` : `<${tag}>`
  const text = element.text.trim()
  if (!text) {
    if (display && display.startsWith("<")) return indentElementBody(display)
    return `${open}\n</${tag}>`
  }
  const clipped = text.length > 160 ? `${text.slice(0, 160)}…` : text
  return `${open}\n  ${clipped}\n</${tag}>`
}

/**
 * Compact structured prefix prepended before the user's message:
 *
 * Framework: React
 *
 * Source:
 * pages/HomePage.tsx:108:15
 *
 * Runtime ID:
 * ops-6
 *
 * Element:
 * <h2 class="section-title">
 *   更提供完整地面系统
 * </h2>
 *
 * Instruction:
 *
 * {user input follows}
 */
export function buildPreviewElementPromptPrefix(selection: PreviewElementSelection) {
  const { element, sourceFiles } = selection
  const source = element.source
  const loc = selection.loc ?? locSpanFromSource(source)
  const framework = formatFrameworkLabel(loc?.framework ?? source?.framework)
  const sourceRef = formatSourceRef(loc, source, sourceFiles[0])
  const runtimeId = element.instanceId ?? ""
  const target = formatTargetNode(element)

  return [
    `Framework: ${framework}`,
    "",
    "Source:",
    sourceRef,
    "",
    "Runtime ID:",
    runtimeId,
    "",
    "Element:",
    target,
    "",
    "Instruction:",
    "",
  ].join("\n")
}

