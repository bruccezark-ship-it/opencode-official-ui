import type { LocSpan } from "@/pages/session/preview-source-map"

export type PreviewLocJumpApi = {
  tab: (path: string) => string
  load: (path: string, opts?: { force?: boolean }) => unknown | Promise<unknown>
  setSelectedLines: (path: string, range: { start: number; end: number } | null) => void
  openTab: (tab: string) => void
  setActiveTab: (tab: string) => void
}

/** Open the workspace file tab and highlight the LocSpan line range. */
export function jumpToPreviewLoc(api: PreviewLocJumpApi, loc: LocSpan) {
  const path = loc.file
  if (!path) return

  const tab = api.tab(path)
  api.openTab(tab)
  api.setActiveTab(tab)

  const range = {
    start: loc.startLine,
    end: loc.endLine ?? loc.startLine,
  }

  const applySelection = () => {
    api.setSelectedLines(path, range)
  }

  const loaded = api.load(path)
  if (loaded instanceof Promise) {
    void loaded.finally(applySelection)
  } else {
    applySelection()
  }
}
