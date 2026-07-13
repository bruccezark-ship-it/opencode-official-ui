export const PREVIEW_SELECT_VITE_PLUGIN_FILENAME = "preview-select-proxy-plugin.js"
export const PREVIEW_SELECT_VITE_PLUGIN_MARKER = "previewSelectProxyPlugin"

// Vite reads transformIndexHtml plugins at dev-server startup — restart required after patching vite.config.
export const PREVIEW_SELECT_VITE_PLUGIN_SOURCE = `const PREVIEW_SELECT_SCRIPT_URL = "/__opencode_preview_select__.js"
const PREVIEW_SELECT_SCRIPT_MARKER = "data-opencode-preview-select"
const PREVIEW_SELECT_PICKER_VERSION = "6"
const PREVIEW_SELECT_SCRIPT_TAG = \`<script src="\${PREVIEW_SELECT_SCRIPT_URL}?v=\${PREVIEW_SELECT_PICKER_VERSION}" \${PREVIEW_SELECT_SCRIPT_MARKER} defer></script>\`

export function previewSelectProxyPlugin() {
  return {
    name: "opencode-preview-select",
    transformIndexHtml(html) {
      if (html.includes(PREVIEW_SELECT_SCRIPT_MARKER)) return html
      if (html.includes("</body>")) return html.replace("</body>", \`  \${PREVIEW_SELECT_SCRIPT_TAG}\\n</body>\`)
      if (html.includes("</head>")) return html.replace("</head>", \`  \${PREVIEW_SELECT_SCRIPT_TAG}\\n</head>\`)
      return \`\${html}\\n\${PREVIEW_SELECT_SCRIPT_TAG}\\n\`
    },
  }
}
`

const IMPORT_LINE = `import { previewSelectProxyPlugin } from "./${PREVIEW_SELECT_VITE_PLUGIN_FILENAME}"`

export function patchViteConfig(content: string) {
  if (content.includes(PREVIEW_SELECT_VITE_PLUGIN_MARKER)) return content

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
    return `${next.slice(0, insertAt)}\n    previewSelectProxyPlugin(),${next.slice(insertAt)}`
  }

  const arrayMatch = next.match(/export\s+default\s*\[/)
  if (arrayMatch?.index !== undefined) {
    const insertAt = arrayMatch.index + arrayMatch[0].length
    return `${next.slice(0, insertAt)}\n  previewSelectProxyPlugin(),${next.slice(insertAt)}`
  }

  return next
}
