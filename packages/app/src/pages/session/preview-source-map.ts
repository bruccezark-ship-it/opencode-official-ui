import type { ProjectStructure } from "@/pages/session/preview-project"
import { joinPath } from "@/pages/session/preview-structure"

export type LocConfidence = "exact" | "refined" | "runtime" | "heuristic"

export type LocSpan = {
  file: string
  startLine: number
  startColumn: number
  endLine?: number
  endColumn?: number
  astPath?: string
  confidence: LocConfidence
  framework?: string
  component?: string
}

export type PreviewElementSource = {
  file: string
  line?: number
  column?: number
  endLine?: number
  endColumn?: number
  /** AST-level span when available (preferred over line/column alone). */
  loc?: LocSpan
  framework?: string
  component?: string
  confidence?: LocConfidence
}

export type PreviewElementInfo = {
  selector: string
  tag: string
  text: string
  left: number
  top: number
  width: number
  height: number
  source?: PreviewElementSource
  assetSrc?: string
  alt?: string
  backgroundImage?: string
  displayText?: string
  /** Space-separated class names from the live DOM node */
  className?: string
  elementPath?: string
  role?: "img" | "background" | "picture"
  outerHtml?: string
  /** 1-based index among same-tag siblings under the direct parent */
  siblingIndex?: number
  siblingCount?: number
  /** 1-based index among all img descendants in the nearest section-like ancestor */
  imgIndexInSection?: number
  imgCountInSection?: number
  /** src values of other imgs in the same section (for disambiguation) */
  sectionImageSrcs?: string[]
  /** Stable preview picker instance handle from data-opencode-preview-target */
  instanceId?: string
  /** Full CSS path from body to the selected element */
  domPath?: string
  /** Richer ancestor path with component hints per branch */
  ancestorPath?: string
  /** Nearest identifiable parent component or landmark */
  parentComponentHint?: string
  /** Text from parent section/card for disambiguation */
  nearbyText?: string
}

export const OPENCODE_LOC_ATTR = "data-opencode-loc"

const PATH_MARKERS = ["/src/", "/app/", "/pages/", "/components/", "/layouts/", "/views/", "/lib/"]

function projectRelativePath(structure: ProjectStructure, path: string) {
  const base = structure.rootDir || structure.packagePath || ""
  return base ? joinPath(base, path) : path
}

export function normalizeMappedSourcePath(raw: string, structure: ProjectStructure) {
  let path = raw.trim().replace(/\\/g, "/")
  path = path.replace(/^file:\/\//, "")
  path = path.split("?")[0]?.split("#")[0] ?? path

  if (path.includes("webpack://")) {
    path = path.replace(/^webpack:\/\/[^/]*\/?/, "")
  }
  if (path.includes("vite://")) {
    path = path.replace(/^vite:\/\/[^/]*\/?/, "")
  }

  for (const marker of PATH_MARKERS) {
    const idx = path.indexOf(marker)
    if (idx >= 0) {
      return projectRelativePath(structure, path.slice(idx + 1))
    }
  }

  const relative = path
    .replace(/^\/+/, "")
    .replace(/^[A-Za-z]:\//, "")
    .replace(/^.*?\/node_modules\//, "")

  if (relative && !relative.includes("://") && !relative.startsWith("/")) {
    return projectRelativePath(structure, relative)
  }

  const base = structure.packagePath || structure.rootDir || ""
  const basename = path.split("/").pop() || path
  return base ? joinPath(base, basename) : basename
}

/** Map a worktree-relative source path into the active SDK/session directory. */
export function sdkRelativeSourcePath(path: string, structure: ProjectStructure) {
  const normalized = path.replace(/\\/g, "/").replace(/^\/+/, "")
  // When the session already lives inside the package, strip the package prefix.
  if (!structure.rootDir && structure.packagePath) {
    const prefix = structure.packagePath.replace(/\\/g, "/").replace(/\/+$/, "")
    if (normalized === prefix) return ""
    if (normalized.startsWith(`${prefix}/`)) return normalized.slice(prefix.length + 1)
  }
  return normalized
}

/** Encode `file:startLine:startCol:endLine:endCol` (end optional). */
export function formatOpencodeLocAttr(span: Pick<LocSpan, "file" | "startLine" | "startColumn" | "endLine" | "endColumn">) {
  const file = span.file.replace(/\\/g, "/")
  const base = `${file}:${span.startLine}:${span.startColumn}`
  if (span.endLine != null && span.endColumn != null) {
    return `${base}:${span.endLine}:${span.endColumn}`
  }
  return base
}

/**
 * Parse `data-opencode-loc` values:
 * - file:line:col
 * - file:startLine:startCol:endLine:endCol
 * Windows drive letters (C:/...) keep the colon after the drive letter.
 */
export function parseOpencodeLocAttr(value: string): Omit<LocSpan, "confidence"> | undefined {
  const raw = value.trim()
  if (!raw) return undefined

  const parts = raw.split(":")
  if (parts.length < 3) {
    if (parts.length === 2) {
      const line = Number(parts[1])
      if (!parts[0] || !Number.isFinite(line)) return undefined
      return { file: parts[0], startLine: line, startColumn: 1 }
    }
    return undefined
  }

  // file:line:col  OR  C:/path:line:col  OR  file:sL:sC:eL:eC
  let file: string
  let nums: number[]

  if (/^[A-Za-z]$/.test(parts[0] ?? "") && parts[1]?.startsWith("/")) {
    // Windows absolute: C:/foo/bar.tsx:12:5
    const drive = parts[0]
    const rest = parts.slice(1)
    const numericIdx = rest.findIndex((p, i) => i > 0 && /^\d+$/.test(p) && rest.slice(i).every((x) => /^\d+$/.test(x)))
    if (numericIdx < 0) return undefined
    file = `${drive}:${rest.slice(0, numericIdx).join(":")}`
    nums = rest.slice(numericIdx).map(Number)
  } else {
    // Find trailing numeric segments (2 or 4)
    let splitAt = -1
    if (parts.length >= 5 && parts.slice(-4).every((p) => /^\d+$/.test(p))) {
      splitAt = parts.length - 4
    } else if (parts.length >= 3 && parts.slice(-2).every((p) => /^\d+$/.test(p))) {
      splitAt = parts.length - 2
    }
    if (splitAt < 1) return undefined
    file = parts.slice(0, splitAt).join(":")
    nums = parts.slice(splitAt).map(Number)
  }

  if (!file || nums.some((n) => !Number.isFinite(n))) return undefined

  if (nums.length >= 4) {
    return {
      file,
      startLine: nums[0]!,
      startColumn: nums[1]!,
      endLine: nums[2],
      endColumn: nums[3],
    }
  }

  return {
    file,
    startLine: nums[0]!,
    startColumn: nums[1] ?? 1,
  }
}

export function locSpanFromSource(source?: PreviewElementSource, structure?: ProjectStructure): LocSpan | undefined {
  if (!source?.file) return undefined

  if (source.loc) {
    const file = structure ? normalizeMappedSourcePath(source.loc.file, structure) : source.loc.file
    return { ...source.loc, file }
  }

  const file = structure ? normalizeMappedSourcePath(source.file, structure) : source.file
  const startLine = source.line ?? 1
  const startColumn = source.column ?? 1
  const confidence: LocConfidence =
    source.confidence ??
    (source.framework === "annotated" ? "exact" : source.line ? "runtime" : "heuristic")

  return {
    file,
    startLine,
    startColumn,
    endLine: source.endLine,
    endColumn: source.endColumn,
    confidence,
    framework: source.framework,
    component: source.component,
  }
}

export function enrichSourceWithLoc(source: PreviewElementSource, confidence?: LocConfidence): PreviewElementSource {
  const conf =
    confidence ??
    source.confidence ??
    (source.framework === "annotated" ? "exact" : source.line ? "runtime" : "heuristic")

  const loc: LocSpan =
    source.loc ??
    ({
      file: source.file,
      startLine: source.line ?? 1,
      startColumn: source.column ?? 1,
      endLine: source.endLine,
      endColumn: source.endColumn,
      confidence: conf,
      framework: source.framework,
      component: source.component,
    } satisfies LocSpan)

  return {
    ...source,
    confidence: conf,
    loc: { ...loc, confidence: conf },
    line: source.line ?? loc.startLine,
    column: source.column ?? loc.startColumn,
    endLine: source.endLine ?? loc.endLine,
    endColumn: source.endColumn ?? loc.endColumn,
  }
}

export function formatLocSpanLabel(loc?: LocSpan) {
  if (!loc?.file) return undefined
  const file = loc.file.split("/").pop() || loc.file
  if (loc.endLine && loc.endLine !== loc.startLine) {
    return `${file}:${loc.startLine}-${loc.endLine}`
  }
  return `${file}:${loc.startLine}:${loc.startColumn}`
}

export function formatLocSpanExact(loc?: LocSpan) {
  if (!loc?.file) return undefined
  if (loc.endLine != null && loc.endColumn != null) {
    return `${loc.file}:${loc.startLine}:${loc.startColumn}–${loc.endLine}:${loc.endColumn}`
  }
  return `${loc.file}:${loc.startLine}:${loc.startColumn}`
}

export function isPreciseConfidence(confidence?: LocConfidence) {
  return confidence === "exact" || confidence === "refined"
}

export function resolveSelectionSourceFiles(input: {
  structure: ProjectStructure
  element: PreviewElementInfo
  fallbackFiles: string[]
}) {
  const mapped = input.element.source?.file
  if (!mapped) return input.element.assetSrc ? [] : input.fallbackFiles

  const normalized = normalizeMappedSourcePath(mapped, input.structure)
  // Scope to the mapped source file only — avoid suggesting global URL grep across the repo.
  return [normalized]
}

export function formatElementSourceLabel(source?: PreviewElementSource) {
  if (!source?.file) return undefined
  if (source.loc) return formatLocSpanLabel(source.loc)
  const file = source.file.split("/").pop() || source.file
  if (source.line) return `${file}:${source.line}`
  return file
}
