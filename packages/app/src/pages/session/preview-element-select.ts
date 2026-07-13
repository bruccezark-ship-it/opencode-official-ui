import type { ProjectStructure } from "@/pages/session/preview-project"
import { joinPath } from "@/pages/session/preview-structure"
import {
  formatElementSourceLabel,
  normalizeMappedSourcePath,
  resolveSelectionSourceFiles,
  type PreviewElementInfo,
  type PreviewElementSource,
} from "@/pages/session/preview-source-map"

export type { PreviewElementInfo, PreviewElementSource }
export { formatElementSourceLabel, normalizeMappedSourcePath, resolveSelectionSourceFiles }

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

function isMediaElement(element: PreviewElementInfo) {
  return (
    element.role === "img" ||
    element.role === "picture" ||
    element.role === "background" ||
    element.tag === "img" ||
    element.tag === "video" ||
    element.tag === "picture"
  )
}

function looksLikeSharedCdnUrl(url: string) {
  return /(?:cdn\.|\.cdn\.|bcebos\.com|cloudfront\.net|akamai|imgix|unsplash|picsum|placeholder)/i.test(url)
}

function isLandmarkElement(element: PreviewElementInfo) {
  return (
    element.tag === "section" ||
    element.tag === "article" ||
    element.tag === "header" ||
    element.tag === "footer" ||
    element.tag === "main" ||
    element.tag === "aside" ||
    element.tag === "nav" ||
    element.tag === "form"
  )
}

export function buildPreviewElementPromptPrefix(selection: PreviewElementSelection) {
  const { element, previewUrl, pathname, sourceFiles } = selection
  const primary = sourceFiles[0]
  const related = sourceFiles.slice(1, 4)
  const label = element.text ? `，文本「${element.text}」` : ""
  const source = element.source

  const lines = [
    "请根据我的提示修改预览中选中的 UI 元素。",
    `预览 URL：${previewUrl}`,
    `页面路径：${pathname}`,
    `目标元素：${element.selector} [${element.tag}]${label}`,
    `元素位置：x=${Math.round(element.left)} y=${Math.round(element.top)} 宽=${Math.round(element.width)} 高=${Math.round(element.height)}`,
  ]

  if (element.elementPath) lines.push(`DOM 路径：${element.elementPath}`)
  if (element.displayText) lines.push(`元素标记：${element.displayText}`)
  if (element.alt) lines.push(`alt：${element.alt}`)

  if (element.tag === "img" && element.imgIndexInSection != null && element.imgCountInSection != null) {
    if (element.imgCountInSection > 1) {
      lines.push(
        `图片序号：该 section 内第 ${element.imgIndexInSection}/${element.imgCountInSection} 张图片（禁止修改同 section 内其它 ${element.imgCountInSection - 1} 张）。`,
      )
    }
    if (element.siblingIndex != null && element.siblingCount != null && element.siblingCount > 1) {
      lines.push(`同级序号：父元素下第 ${element.siblingIndex}/${element.siblingCount} 个 <img>。`)
    }
  }

  if (element.backgroundImage && element.role !== "background") {
    lines.push(`background-image：${element.backgroundImage}`)
  }

  if (element.instanceId) lines.push(`实例 ID：${element.instanceId}`)
  if (element.domPath) lines.push(`完整 DOM 路径：${element.domPath}`)
  if (element.ancestorPath && element.ancestorPath !== element.elementPath) {
    lines.push(`祖先路径：${element.ancestorPath}`)
  }
  if (element.parentComponentHint) lines.push(`父级组件提示：${element.parentComponentHint}`)
  if (element.nearbyText) lines.push(`邻近文本上下文：${element.nearbyText}`)

  if (isLandmarkElement(element)) {
    lines.push(
      "【区块编辑】目标是整个页面区块（如 section/article），请修改该区块的整体布局、样式、间距与内部结构，不要只改单个深层子元素。",
    )
    if (element.text) {
      lines.push(`区块摘要文本：${element.text}`)
    }
  }

  if (element.assetSrc && element.role !== "background") {
    lines.push(`媒体 URL：${element.assetSrc}`)
    lines.push(
      "【硬性约束】多个组件可能共用同一图片 URL，禁止在项目中全局搜索并替换该 URL；只修改以下这一处实例。",
    )
    if (looksLikeSharedCdnUrl(element.assetSrc)) {
      lines.push(
        "【警告】该 URL 疑似 CDN/共享资源，同一地址可能在页面多处复用，务必以实例上下文定位，禁止全局 replace。",
      )
    }
    lines.push("【定位策略】请按以下顺序定位源码中的目标元素：")
    lines.push("1. 打开下方「优先修改源文件」中的组件源文件")
    if (source?.component) {
      lines.push(`2. 在 ${source.component} 组件内查找与选中实例匹配的 JSX`)
    } else {
      lines.push("2. 在对应组件内查找与选中实例匹配的 JSX")
    }
    if (element.displayText) {
      lines.push(`3. 匹配「元素标记」：${element.displayText}`)
    } else {
      lines.push("3. 匹配 DOM 路径、父级上下文与元素结构")
    }
    if (element.elementPath) lines.push(`   DOM 路径参考：${element.elementPath}`)
    if (element.siblingIndex != null) {
      const siblingTotal = element.siblingCount != null ? `/${element.siblingCount}` : ""
      lines.push(`4. 同级序号：父元素下第 ${element.siblingIndex}${siblingTotal} 个 <${element.tag}>`)
    }
    lines.push("5. 若该 URL 在代码库多处出现，仅修改与上述实例上下文匹配的那一处")
    lines.push("6. 若仍无法唯一定位，仅在映射源文件的 indicated 位置附近修改，禁止全局 search-replace 该 URL")
    if (element.sectionImageSrcs?.length) {
      lines.push(`同 section 内其它图片 URL（禁止修改）：${element.sectionImageSrcs.join("、")}`)
      lines.push("【禁止】不得将上述其它图片 URL 替换或改动；即使源文件在同一组件内有多张 img，也只改选中实例对应的那一处。")
    }
    if (element.imgIndexInSection != null && element.imgCountInSection != null && element.imgCountInSection > 1) {
      lines.push(
        `【禁止】不要修改该 section 中第 1 张或其它序号图片（当前目标为第 ${element.imgIndexInSection}/${element.imgCountInSection} 张）。`,
      )
    }
  }

  if (element.outerHtml) lines.push(`outerHTML（截断）：${element.outerHtml}`)

  if (source?.file) {
    const exact = source.line ? `${source.file}:${source.line}` : source.file
    if (element.assetSrc) {
      lines.push(`源文件映射：${exact}`)
      if (source.framework) lines.push(`框架：${source.framework}`)
      if (source.component) lines.push(`组件：${source.component}`)
      lines.push("请优先在源文件与行号附近、结合 DOM 路径与组件上下文定位目标 JSX，不要仅凭 URL 全局 grep。")
    } else {
      lines.push(`精确源映射：${exact}`)
      if (source.framework) lines.push(`框架：${source.framework}`)
      if (source.component) lines.push(`组件：${source.component}`)
      lines.push("请优先在该源文件与行号附近修改，不要依赖猜测。")
    }
  }

  if (primary) lines.push(`优先修改源文件：${primary}`)
  if (!element.assetSrc && related.length > 0) lines.push(`相关候选文件：${related.join(", ")}`)

  if (isMediaElement(element) && element.role !== "background") {
    lines.push("【禁止】不得修改页面上任何其他未选中的图片元素。")
  }

  if (isLandmarkElement(element)) {
    lines.push("请保持区块内未选中子元素的现有样式与内容不变，除非修改它们对实现区块目标必不可少。")
  } else {
    lines.push("请只修改该元素及其直接相关的样式、文案或结构，避免改动其他区域。")
  }
  lines.push("")

  return lines.join("\n")
}
