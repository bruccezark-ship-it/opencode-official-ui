export const PREVIEW_SELECT_VITE_PLUGIN_FILENAME = "preview-select-proxy-plugin.js"
export const PREVIEW_SELECT_VITE_PLUGIN_MARKER = "previewSelectProxyPlugin"
export const PREVIEW_LOC_INJECT_MARKER = "opencodePreviewLocInject"

// Vite reads transformIndexHtml plugins at dev-server startup — restart required after patching vite.config.
export const PREVIEW_SELECT_VITE_PLUGIN_SOURCE = `const PREVIEW_SELECT_SCRIPT_URL = "/__opencode_preview_select__.js"
const PREVIEW_SELECT_SCRIPT_MARKER = "data-opencode-preview-select"
const PREVIEW_SELECT_PICKER_VERSION = "13"
const PREVIEW_SELECT_SCRIPT_TAG = \`<script src="\${PREVIEW_SELECT_SCRIPT_URL}?v=\${PREVIEW_SELECT_PICKER_VERSION}" \${PREVIEW_SELECT_SCRIPT_MARKER} defer></script>\`
const OPENCODE_LOC_ATTR = "data-opencode-loc"
const PREVIEW_LOC_INJECT_MARKER = "opencodePreviewLocInject"

function toPos(code, offset) {
  let line = 1
  let column = 0
  for (let i = 0; i < offset && i < code.length; i++) {
    if (code[i] === "\\n") {
      line++
      column = 0
    } else {
      column++
    }
  }
  return { line, column: column + 1 }
}

function formatLoc(file, start, end) {
  return \`\${file}:\${start.line}:\${start.column}:\${end.line}:\${end.column}\`
}

function jsxName(node) {
  if (!node) return
  if (node.type === "JSXIdentifier") return node.name
  if (node.type === "JSXMemberExpression") {
    const obj = jsxName(node.object)
    const prop = jsxName(node.property)
    if (obj && prop) return obj + "." + prop
  }
  if (node.type === "JSXNamespacedName") return node.namespace.name + ":" + node.name.name
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return
  visit(node)
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "loc" || key === "start" || key === "end" || key === "range") continue
    const value = node[key]
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === "object" && child.type) walk(child, visit)
      }
    } else if (value && typeof value === "object" && value.type) {
      walk(value, visit)
    }
  }
}

function hasLoc(opening) {
  return (opening.attributes || []).some((attr) => {
    if (attr.type !== "JSXAttribute") return false
    if (!attr.name || attr.name.type !== "JSXIdentifier") return false
    return attr.name.name === OPENCODE_LOC_ATTR || attr.name.name === "data-opencode-source"
  })
}

async function loadBabelParser() {
  try {
    return await import("@babel/parser")
  } catch {
    try {
      const { createRequire } = await import("node:module")
      const require = createRequire(import.meta.url)
      return require("@babel/parser")
    } catch {
      return null
    }
  }
}

async function injectJsxLoc(code, relativeFile) {
  const babel = await loadBabelParser()
  if (!babel) return null
  const parse = babel.parse || babel.default?.parse || babel.parseSync
  if (!parse) return null

  let ast
  try {
    ast = parse(code, {
      sourceType: "module",
      sourceFilename: relativeFile,
      plugins: ["jsx", "typescript", "classProperties", "decorators-legacy"],
      errorRecovery: true,
    })
  } catch {
    return null
  }

  const insertions = []
  walk(ast.program, (node) => {
    if (node.type !== "JSXOpeningElement") return
    const name = jsxName(node.name)
    if (!name || name === "Fragment" || name.endsWith(".Fragment")) return
    if (hasLoc(node)) return
    if (node.start == null || node.end == null) return
    const start = toPos(code, node.start)
    const end = toPos(code, node.end)
    const value = formatLoc(relativeFile.replace(/\\\\/g, "/"), start, end)
    const attr = " " + OPENCODE_LOC_ATTR + '="' + value + '"'
    const slice = code.slice(node.start, node.end)
    const gt = slice.lastIndexOf(">")
    if (gt < 0) return
    let insertAt = node.start + gt
    if (gt > 0 && slice[gt - 1] === "/") insertAt = node.start + gt - 1
    insertions.push({ index: insertAt, text: attr })
  })

  if (!insertions.length) return { code, injected: 0 }
  insertions.sort((a, b) => b.index - a.index)
  let next = code
  for (const item of insertions) {
    next = next.slice(0, item.index) + item.text + next.slice(item.index)
  }
  return { code: next, injected: insertions.length }
}

function projectRelative(id, root) {
  const normalized = id.split("?")[0].replace(/\\\\/g, "/")
  const base = (root || "").replace(/\\\\/g, "/").replace(/\\/$/, "")
  if (base && normalized.startsWith(base + "/")) return normalized.slice(base.length + 1)
  const markers = ["/src/", "/app/", "/pages/", "/components/"]
  for (const marker of markers) {
    const idx = normalized.indexOf(marker)
    if (idx >= 0) return normalized.slice(idx + 1)
  }
  const parts = normalized.split("/")
  return parts[parts.length - 1] || normalized
}

/** ${PREVIEW_LOC_INJECT_MARKER}: JSX loc inject + picker script tag */
export function previewSelectProxyPlugin(options = {}) {
  const root = options.root || process.cwd()
  return {
    name: "opencode-preview-select",
    transformIndexHtml(html) {
      if (html.includes(PREVIEW_SELECT_SCRIPT_MARKER)) return html
      if (html.includes("</body>")) return html.replace("</body>", \`  \${PREVIEW_SELECT_SCRIPT_TAG}\\n</body>\`)
      if (html.includes("</head>")) return html.replace("</head>", \`  \${PREVIEW_SELECT_SCRIPT_TAG}\\n</head>\`)
      return \`\${html}\\n\${PREVIEW_SELECT_SCRIPT_TAG}\\n\`
    },
    async transform(code, id) {
      if (!/\\.[jt]sx([?#].*)?$/.test(id)) return null
      if (id.includes("node_modules")) return null
      const relative = projectRelative(id, root)
      const result = await injectJsxLoc(code, relative)
      if (!result || !result.injected) return null
      return { code: result.code, map: null }
    },
  }
}
`

const IMPORT_LINE = `import { previewSelectProxyPlugin } from "./${PREVIEW_SELECT_VITE_PLUGIN_FILENAME}"`

export function patchViteConfig(content: string) {
  if (content.includes(PREVIEW_SELECT_VITE_PLUGIN_MARKER)) {
    // Ensure loc marker commentary for deploy freshness checks
    if (!content.includes(PREVIEW_LOC_INJECT_MARKER) && content.includes(PREVIEW_SELECT_VITE_PLUGIN_FILENAME)) {
      return content.replace(
        PREVIEW_SELECT_VITE_PLUGIN_MARKER,
        `${PREVIEW_SELECT_VITE_PLUGIN_MARKER} /* ${PREVIEW_LOC_INJECT_MARKER} */`,
      )
    }
    return content
  }

  let next = content
  if (!next.includes(PREVIEW_SELECT_VITE_PLUGIN_FILENAME)) {
    const imports = [...next.matchAll(/^import .+$/gm)]
    const lastImport = imports.at(-1)
    if (lastImport?.index !== undefined) {
      const insertAt = lastImport.index + lastImport[0].length
      next = `${next.slice(0, insertAt)}\n${IMPORT_LINE}${next.slice(insertAt)}`
    } else {
      next = `${IMPORT_LINE}\n${next}`
    }
  }

  const pluginsMatch = next.match(/plugins\s*:\s*\[/)
  if (pluginsMatch?.index !== undefined) {
    const insertAt = pluginsMatch.index + pluginsMatch[0].length
    return `${next.slice(0, insertAt)}\n    previewSelectProxyPlugin(), /* ${PREVIEW_LOC_INJECT_MARKER} */${next.slice(insertAt)}`
  }

  const arrayMatch = next.match(/export\s+default\s*\[/)
  if (arrayMatch?.index !== undefined) {
    const insertAt = arrayMatch.index + arrayMatch[0].length
    return `${next.slice(0, insertAt)}\n  previewSelectProxyPlugin(), /* ${PREVIEW_LOC_INJECT_MARKER} */${next.slice(insertAt)}`
  }

  return next
}
