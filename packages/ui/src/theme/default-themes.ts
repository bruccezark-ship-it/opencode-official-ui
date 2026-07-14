import type { DesktopTheme } from "./types"
import vesperThemeJson from "./themes/vesper.json"

export const vesperTheme = vesperThemeJson as DesktopTheme

export const DEFAULT_THEMES: Record<string, DesktopTheme> = {
  vesper: vesperTheme,
}
