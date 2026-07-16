// @refresh reload

import { createEffect, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createSimpleContext } from "../context/helper"
import vesperThemeJson from "./themes/vesper.json"
import { resolveThemeVariant, themeToCss } from "./resolve"
import { resolveThemeVariantV2, themeV2ToCss } from "./v2/resolve"
import type { DesktopTheme } from "./types"

const STORAGE_KEYS = {
  THEME_ID: "opencode-theme-id",
  THEME_CSS_DARK: "opencode-theme-css-dark",
  /** @deprecated Cleared on load; light/system schemes are no longer used. */
  COLOR_SCHEME: "opencode-color-scheme",
  THEME_CSS_LIGHT: "opencode-theme-css-light",
} as const

const DEFAULT_THEME_ID = "vesper"
const THEME_STYLE_ID = "oc-theme"
const MODE = "dark" as const
let files: Record<string, () => Promise<{ default: DesktopTheme }>> | undefined
let ids: string[] | undefined
let known: Set<string> | undefined

function getFiles() {
  if (files) return files
  files = import.meta.glob<{ default: DesktopTheme }>("./themes/*.json")
  return files
}

function themeIDs() {
  if (ids) return ids
  ids = Object.keys(getFiles())
    .map((path) => path.slice("./themes/".length, -".json".length))
    .sort()
  return ids
}

function knownThemes() {
  if (known) return known
  known = new Set(themeIDs())
  return known
}

const names: Record<string, string> = {
  vesper: "Bolt",
}
const vesperTheme = vesperThemeJson as DesktopTheme

/** Migrate legacy or deleted theme IDs onto the single shipped theme. */
function normalize(id: string | null | undefined) {
  if (!id) return id
  if (id === DEFAULT_THEME_ID || knownThemes().has(id)) return id
  return DEFAULT_THEME_ID
}

function read(key: string) {
  if (typeof localStorage !== "object") return null
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string) {
  if (typeof localStorage !== "object") return
  try {
    localStorage.setItem(key, value)
  } catch {}
}

function drop(key: string) {
  if (typeof localStorage !== "object") return
  try {
    localStorage.removeItem(key)
  } catch {}
}

function clear() {
  drop(STORAGE_KEYS.THEME_CSS_DARK)
  drop(STORAGE_KEYS.THEME_CSS_LIGHT)
  drop(STORAGE_KEYS.COLOR_SCHEME)
}

function ensureThemeStyleElement(): HTMLStyleElement {
  const existing = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null
  if (existing) return existing
  const element = document.createElement("style")
  element.id = THEME_STYLE_ID
  document.head.appendChild(element)
  return element
}

function applyThemeCss(theme: DesktopTheme, themeId: string) {
  const tokens = resolveThemeVariant(theme.dark, true)
  const css = themeToCss(tokens)
  const v2 = themeV2ToCss(resolveThemeVariantV2(theme.dark, true))

  write(STORAGE_KEYS.THEME_CSS_DARK, `${css}\n  ${v2}`)

  const fullCss = `:root {
  color-scheme: dark;
  --text-mix-blend-mode: plus-lighter;
  ${css}
  ${v2}
}`

  document.getElementById("oc-theme-preload")?.remove()
  ensureThemeStyleElement().textContent = fullCss
  document.documentElement.dataset.theme = themeId
  document.documentElement.dataset.colorScheme = MODE
  document.documentElement.style.backgroundColor = "#111114"

  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute("content", "#111114")
}

function cacheTheme(theme: DesktopTheme) {
  const tokens = resolveThemeVariant(theme.dark, true)
  const css = themeToCss(tokens)
  const v2 = themeV2ToCss(resolveThemeVariantV2(theme.dark, true))
  write(STORAGE_KEYS.THEME_CSS_DARK, `${css}\n  ${v2}`)
}

export const { use: useTheme, provider: ThemeProvider } = createSimpleContext({
  name: "Theme",
  init: (props: { defaultTheme?: string; onThemeApplied?: (theme: DesktopTheme, mode: "dark") => void }) => {
    const themeId = normalize(read(STORAGE_KEYS.THEME_ID) ?? props.defaultTheme) ?? DEFAULT_THEME_ID
    const [store, setStore] = createStore({
      themes: {
        [DEFAULT_THEME_ID]: vesperTheme,
      } as Record<string, DesktopTheme>,
      themeId,
      previewThemeId: null as string | null,
    })

    const loads = new Map<string, Promise<DesktopTheme | undefined>>()

    const load = (id: string) => {
      const next = normalize(id)
      if (!next) return Promise.resolve(undefined)
      const hit = store.themes[next]
      if (hit) return Promise.resolve(hit)
      const pending = loads.get(next)
      if (pending) return pending
      const file = getFiles()[`./themes/${next}.json`]
      if (!file) return Promise.resolve(undefined)
      const task = file()
        .then((mod) => {
          const theme = mod.default
          setStore("themes", next, theme)
          return theme
        })
        .finally(() => {
          loads.delete(next)
        })
      loads.set(next, task)
      return task
    }

    const applyTheme = (theme: DesktopTheme, id: string) => {
      applyThemeCss(theme, id)
      props.onThemeApplied?.(theme, MODE)
    }

    const ids = () => themeIDs()

    const loadThemes = () => Promise.all(themeIDs().map(load)).then(() => store.themes)

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.THEME_ID && e.newValue) {
        const next = normalize(e.newValue)
        if (!next) return
        setStore("themeId", next)
        void load(next).then((theme) => {
          if (!theme || store.themeId !== next) return
          cacheTheme(theme)
        })
      }
    }

    onMount(() => {
      makeEventListener(window, "storage", onStorage)

      // Drop deprecated color-scheme preference.
      drop(STORAGE_KEYS.COLOR_SCHEME)
      drop(STORAGE_KEYS.THEME_CSS_LIGHT)

      const rawTheme = read(STORAGE_KEYS.THEME_ID)
      const savedTheme = normalize(rawTheme ?? props.defaultTheme) ?? DEFAULT_THEME_ID
      if (rawTheme !== savedTheme) {
        write(STORAGE_KEYS.THEME_ID, savedTheme)
        if (rawTheme && rawTheme !== savedTheme) clear()
      }
      if (savedTheme !== store.themeId) setStore("themeId", savedTheme)
      void load(savedTheme).then((theme) => {
        if (!theme || store.themeId !== savedTheme) return
        cacheTheme(theme)
      })
    })

    createEffect(() => {
      const theme = store.themes[store.themeId]
      if (!theme) return
      applyTheme(theme, store.themeId)
    })

    const setTheme = (id: string) => {
      const next = normalize(id) ?? DEFAULT_THEME_ID
      setStore("themeId", next)
      void load(next).then((theme) => {
        if (!theme || store.themeId !== next) return
        cacheTheme(theme)
        write(STORAGE_KEYS.THEME_ID, next)
      })
    }

    return {
      themeId: () => store.themeId,
      mode: () => MODE,
      ids,
      name: (id: string) => store.themes[id]?.name ?? names[id] ?? id,
      loadThemes,
      themes: () => store.themes,
      setTheme,
      registerTheme: (theme: DesktopTheme) => setStore("themes", theme.id, theme),
      previewTheme: (id: string) => {
        const next = normalize(id)
        if (!next) return
        setStore("previewThemeId", next)
        void load(next).then((theme) => {
          if (!theme || store.previewThemeId !== next) return
          applyTheme(theme, next)
        })
      },
      commitPreview: () => {
        if (store.previewThemeId) {
          setTheme(store.previewThemeId)
        }
        setStore("previewThemeId", null)
      },
      cancelPreview: () => {
        setStore("previewThemeId", null)
        void load(store.themeId).then((theme) => {
          if (!theme) return
          applyTheme(theme, store.themeId)
        })
      },
    }
  },
})
