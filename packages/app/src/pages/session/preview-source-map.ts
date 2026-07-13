import type { ProjectStructure } from "@/pages/session/preview-project"
import { joinPath } from "@/pages/session/preview-structure"

export type PreviewElementSource = {
  file: string
  line?: number
  column?: number
  framework?: string
  component?: string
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
  const file = source.file.split("/").pop() || source.file
  if (source.line) return `${file}:${source.line}`
  return file
}
