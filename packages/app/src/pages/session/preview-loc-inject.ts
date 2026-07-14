import { parse } from "@babel/parser"
import type { Node } from "@babel/types"
import { formatOpencodeLocAttr, OPENCODE_LOC_ATTR } from "@/pages/session/preview-source-map"

export type JsxLocInjectResult = {
  code: string
  injected: number
}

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

function jsxName(node: Node): string | undefined {
  if (node.type === "JSXIdentifier") return node.name
  if (node.type === "JSXMemberExpression") {
    const obj = jsxName(node.object)
    const prop = jsxName(node.property)
    if (obj && prop) return `${obj}.${prop}`
  }
  if (node.type === "JSXNamespacedName") {
    return `${node.namespace.name}:${node.name.name}`
  }
  return undefined
}

function hasLocAttr(opening: Extract<Node, { type: "JSXOpeningElement" }>) {
  return opening.attributes.some((attr) => {
    if (attr.type !== "JSXAttribute") return false
    if (attr.name.type !== "JSXIdentifier") return false
    return attr.name.name === OPENCODE_LOC_ATTR || attr.name.name === "data-opencode-source"
  })
}

function walkJsxOpenings(node: Node, visit: (opening: Extract<Node, { type: "JSXOpeningElement" }>) => void) {
  if (!node || typeof node !== "object") return
  if (node.type === "JSXOpeningElement") {
    visit(node)
  }
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "loc" || key === "start" || key === "end" || key === "range") continue
    const value = (node as Record<string, unknown>)[key]
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === "object" && "type" in child) walkJsxOpenings(child as Node, visit)
      }
    } else if (value && typeof value === "object" && "type" in value) {
      walkJsxOpenings(value as Node, visit)
    }
  }
}

/**
 * Inject `data-opencode-loc` onto every JSXOpeningElement that lacks one.
 * Uses Babel parse (browser + Node safe). Does not rewrite Fragments' short form `<>`.
 */
export function injectJsxLocAttributes(code: string, relativeFile: string): JsxLocInjectResult {
  const file = relativeFile.replace(/\\/g, "/")
  let ast: ReturnType<typeof parse>
  try {
    ast = parse(code, {
      sourceType: "module",
      sourceFilename: file,
      plugins: ["jsx", "typescript", "classProperties", "decorators-legacy"],
      errorRecovery: true,
    })
  } catch {
    return { code, injected: 0 }
  }

  type Insertion = { index: number; text: string }
  const insertions: Insertion[] = []

  walkJsxOpenings(ast.program, (opening) => {
    const name = jsxName(opening.name)
    if (!name || name === "Fragment" || name.endsWith(".Fragment")) return
    if (hasLocAttr(opening)) return
    if (opening.start == null || opening.end == null) return

    const start = offsetToLineCol(code, opening.start)
    const end = offsetToLineCol(code, opening.end)
    const value = formatOpencodeLocAttr({
      file,
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
    })
    const attr = ` ${OPENCODE_LOC_ATTR}="${value}"`

    // Insert before `>` or `/>`
    const slice = code.slice(opening.start, opening.end)
    const gt = slice.lastIndexOf(">")
    if (gt < 0) return
    let insertAt = opening.start + gt
    if (gt > 0 && slice[gt - 1] === "/") insertAt = opening.start + gt - 1
    insertions.push({ index: insertAt, text: attr })
  })

  if (insertions.length === 0) return { code, injected: 0 }

  insertions.sort((a, b) => b.index - a.index)
  let next = code
  for (const item of insertions) {
    next = `${next.slice(0, item.index)}${item.text}${next.slice(item.index)}`
  }
  return { code: next, injected: insertions.length }
}

/** Inject loc attrs into Vue SFC `<template>` blocks (simple attribute inject on tags). */
export function injectVueTemplateLocAttributes(code: string, relativeFile: string): JsxLocInjectResult {
  const file = relativeFile.replace(/\\/g, "/")
  const templateMatch = code.match(/<template(\s[^>]*)?>[\s\S]*?<\/template>/i)
  if (!templateMatch || templateMatch.index == null) return { code, injected: 0 }

  const blockStart = templateMatch.index
  const openTagEnd = code.indexOf(">", blockStart)
  if (openTagEnd < 0) return { code, injected: 0 }
  const contentStart = openTagEnd + 1
  const contentEnd = blockStart + templateMatch[0].length - "</template>".length
  const template = code.slice(contentStart, contentEnd)

  type Insertion = { index: number; text: string }
  const insertions: Insertion[] = []
  const tagRe = /<([A-Za-z][\w.-]*)(\s[^>]*?)?(\/?)>/g
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(template))) {
    const full = match[0]
    const tag = match[1] ?? ""
    if (tag === "template" || tag.startsWith("slot")) continue
    if (full.includes(OPENCODE_LOC_ATTR) || full.includes("data-opencode-source")) continue
    if (full.startsWith("</")) continue

    const absStart = contentStart + match.index
    const start = offsetToLineCol(code, absStart)
    const absEnd = absStart + full.length
    const end = offsetToLineCol(code, absEnd)
    const value = formatOpencodeLocAttr({
      file,
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
    })
    const attr = ` ${OPENCODE_LOC_ATTR}="${value}"`
    let insertAt = absEnd - 1
    if (full.endsWith("/>")) insertAt = absEnd - 2
    insertions.push({ index: insertAt, text: attr })
  }

  if (insertions.length === 0) return { code, injected: 0 }
  insertions.sort((a, b) => b.index - a.index)
  let next = code
  for (const item of insertions) {
    next = `${next.slice(0, item.index)}${item.text}${next.slice(item.index)}`
  }
  return { code: next, injected: insertions.length }
}

/** Inject loc attrs into Svelte markup (before `<script>` / `<style>` regions loosely). */
export function injectSvelteLocAttributes(code: string, relativeFile: string): JsxLocInjectResult {
  const file = relativeFile.replace(/\\/g, "/")
  // Apply only outside script/style blocks
  const segments: { start: number; end: number; markup: boolean }[] = []
  const blockRe = /<\/?(script|style)(\s[^>]*)?>/gi
  let last = 0
  let inBlock = false
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(code))) {
    const isClose = match[0].startsWith("</")
    if (!inBlock && !isClose) {
      segments.push({ start: last, end: match.index, markup: true })
      inBlock = true
      last = match.index
    } else if (inBlock && isClose) {
      const end = match.index + match[0].length
      segments.push({ start: last, end, markup: false })
      inBlock = false
      last = end
    }
  }
  segments.push({ start: last, end: code.length, markup: !inBlock })

  type Insertion = { index: number; text: string }
  const insertions: Insertion[] = []
  for (const seg of segments) {
    if (!seg.markup) continue
    const slice = code.slice(seg.start, seg.end)
    const tagRe = /<([A-Za-z][\w.-]*)(\s[^>]*?)?(\/?)>/g
    let m: RegExpExecArray | null
    while ((m = tagRe.exec(slice))) {
      const full = m[0]
      const tag = m[1] ?? ""
      if (tag === "svelte" || tag === "slot") continue
      if (full.includes(OPENCODE_LOC_ATTR) || full.includes("data-opencode-source")) continue
      if (full.startsWith("</")) continue
      const absStart = seg.start + m.index
      const start = offsetToLineCol(code, absStart)
      const absEnd = absStart + full.length
      const end = offsetToLineCol(code, absEnd)
      const value = formatOpencodeLocAttr({
        file,
        startLine: start.line,
        startColumn: start.column,
        endLine: end.line,
        endColumn: end.column,
      })
      const attr = ` ${OPENCODE_LOC_ATTR}="${value}"`
      let insertAt = absEnd - 1
      if (full.endsWith("/>")) insertAt = absEnd - 2
      insertions.push({ index: insertAt, text: attr })
    }
  }

  if (insertions.length === 0) return { code, injected: 0 }
  insertions.sort((a, b) => b.index - a.index)
  let next = code
  for (const item of insertions) {
    next = `${next.slice(0, item.index)}${item.text}${next.slice(item.index)}`
  }
  return { code: next, injected: insertions.length }
}

export function injectLocByFilename(code: string, relativeFile: string): JsxLocInjectResult {
  const file = relativeFile.replace(/\\/g, "/")
  if (/\.vue$/i.test(file)) return injectVueTemplateLocAttributes(code, file)
  if (/\.svelte$/i.test(file)) return injectSvelteLocAttributes(code, file)
  if (/\.[jt]sx$/i.test(file)) return injectJsxLocAttributes(code, file)
  return { code, injected: 0 }
}
