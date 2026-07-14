import { parse } from "@babel/parser"
import type { Node } from "@babel/types"
import {
  enrichSourceWithLoc,
  isPreciseConfidence,
  normalizeMappedSourcePath,
  type LocSpan,
  type PreviewElementInfo,
} from "@/pages/session/preview-source-map"
import type { ProjectStructure } from "@/pages/session/preview-project"

function offsetToLineCol(code: string, offset: number) {
  let line = 1
  let column = 0
  for (let i = 0; i < offset && i < code.length; i++) {
    if (code[i] === "\n") {
      line++
      column = 0
    } else {
      column++
    }
  }
  return { line, column: column + 1 }
}

function jsxTagName(node: Node): string | undefined {
  if (node.type === "JSXIdentifier") return node.name.toLowerCase()
  if (node.type === "JSXMemberExpression") return jsxTagName(node.property)
  if (node.type === "JSXNamespacedName") return node.name.name.toLowerCase()
  return undefined
}

function walk(node: Node, visit: (n: Node) => void) {
  if (!node || typeof node !== "object") return
  visit(node)
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "loc" || key === "start" || key === "end" || key === "range") continue
    const value = (node as Record<string, unknown>)[key]
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === "object" && "type" in child) walk(child as Node, visit)
      }
    } else if (value && typeof value === "object" && "type" in value) {
      walk(value as Node, visit)
    }
  }
}

type OpeningHit = {
  tag: string
  start: number
  end: number
  startLine: number
  startColumn: number
  endLine: number
  endColumn: number
}

function collectOpenings(code: string, file: string): OpeningHit[] {
  let ast: ReturnType<typeof parse>
  try {
    ast = parse(code, {
      sourceType: "module",
      sourceFilename: file,
      plugins: ["jsx", "typescript", "classProperties", "decorators-legacy"],
      errorRecovery: true,
    })
  } catch {
    return []
  }

  const hits: OpeningHit[] = []
  walk(ast.program, (node) => {
    if (node.type !== "JSXOpeningElement") return
    if (node.start == null || node.end == null) return
    const tag = jsxTagName(node.name)
    if (!tag || tag === "fragment") return
    const start = offsetToLineCol(code, node.start)
    const end = offsetToLineCol(code, node.end)
    hits.push({
      tag,
      start: node.start,
      end: node.end,
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
    })
  })
  return hits
}

function scoreHit(hit: OpeningHit, element: PreviewElementInfo, preferLine?: number) {
  let score = 0
  if (hit.tag === element.tag.toLowerCase()) score += 10
  if (preferLine != null) {
    const dist = Math.abs(hit.startLine - preferLine)
    score += Math.max(0, 20 - dist)
  }
  if (element.siblingIndex != null) {
    // soft signal only; exact ordinal applied during filtering
    score += 1
  }
  return score
}

/**
 * Given a file's source and a selected element, refine LocSpan to the best JSXOpeningElement.
 * When multiple map() instances share one template node, returns that template with confidence refined
 * and leaves siblingIndex in the element for the agent.
 */
export function refineLocSpanFromAst(input: {
  code: string
  file: string
  element: PreviewElementInfo
  structure?: ProjectStructure
}): LocSpan | undefined {
  const file = input.structure
    ? normalizeMappedSourcePath(input.file, input.structure)
    : input.file.replace(/\\/g, "/")

  const preferLine = input.element.source?.line ?? input.element.source?.loc?.startLine
  const openings = collectOpenings(input.code, file)
  if (openings.length === 0) return undefined

  const sameTag = openings.filter((h) => h.tag === input.element.tag.toLowerCase())
  const pool = sameTag.length > 0 ? sameTag : openings

  let candidates = pool
  if (preferLine != null) {
    const near = pool.filter((h) => Math.abs(h.startLine - preferLine) <= 8)
    if (near.length > 0) candidates = near
  }

  // Among same-line / near-line same tags, pick by sibling ordinal when available
  if (input.element.siblingIndex != null && candidates.length > 1) {
    const ordered = [...candidates].sort((a, b) => a.start - b.start)
    const idx = Math.min(Math.max(input.element.siblingIndex - 1, 0), ordered.length - 1)
    const picked = ordered[idx]!
    return {
      file,
      startLine: picked.startLine,
      startColumn: picked.startColumn,
      endLine: picked.endLine,
      endColumn: picked.endColumn,
      confidence: "refined",
      framework: input.element.source?.framework ?? "react",
      component: input.element.source?.component,
    }
  }

  const ranked = [...candidates].sort(
    (a, b) => scoreHit(b, input.element, preferLine) - scoreHit(a, input.element, preferLine),
  )
  const best = ranked[0]
  if (!best) return undefined

  const confidence =
    input.element.source?.confidence && isPreciseConfidence(input.element.source.confidence)
      ? "exact"
      : "refined"

  return {
    file,
    startLine: best.startLine,
    startColumn: best.startColumn,
    endLine: best.endLine,
    endColumn: best.endColumn,
    confidence: confidence === "exact" && preferLine === best.startLine ? "exact" : "refined",
    framework: input.element.source?.framework ?? "react",
    component: input.element.source?.component,
  }
}

export function applyRefinedLocToElement(
  element: PreviewElementInfo,
  loc: LocSpan,
): PreviewElementInfo {
  const source = enrichSourceWithLoc(
    {
      file: loc.file,
      line: loc.startLine,
      column: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      framework: loc.framework,
      component: loc.component,
      confidence: loc.confidence,
      loc,
    },
    loc.confidence,
  )
  return { ...element, source }
}

export function extractSourceSnippet(code: string, loc: LocSpan, radius = 10) {
  const lines = code.split(/\r?\n/)
  const start = Math.max(0, loc.startLine - 1 - radius)
  const end = Math.min(lines.length, (loc.endLine ?? loc.startLine) + radius)
  return lines
    .slice(start, end)
    .map((line, i) => `${start + i + 1}|${line}`)
    .join("\n")
}
