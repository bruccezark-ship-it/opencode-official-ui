import { describe, expect, test } from "bun:test"
import {
  buildPreviewElementPromptPrefix,
  elementChipLabel,
  resolveSelectionSourceFiles,
} from "@/pages/session/preview-element-select"
import {
  canSupportPreviewSelect,
  createInjectionReadFile,
  injectPickerTag,
  injectionReadPathCandidates,
  isPreviewSelectAlreadyDeployed,
  isPreviewSelectFilesReady,
  listInjectionTargets,
  previewSelectDeployNeedsServerRestart,
  previewSelectPickerNotLoadedError,
  previewSelectViteConfigChanged,
  PREVIEW_SELECT_SCRIPT_MARKER,
  resolveDeployRelativePath,
  resolveInjectionReadPath,
  resolveInjectionTarget,
  resolvePreviewSelectDeployError,
  resolvePreviewSelectWriteContext,
} from "@/pages/session/preview-select-deploy"
import { normalizeMappedSourcePath, sdkRelativeSourcePath } from "@/pages/session/preview-source-map"
import { resolvePreviewSelectDeployStrategy } from "@/pages/session/preview-project"
import { resolvePreviewWorktree, resolveServeProjectRoot } from "@/pages/session/preview-write-host-files"
import {
  patchViteConfig,
  PREVIEW_SELECT_VITE_PLUGIN_MARKER,
  PREVIEW_SELECT_VITE_PLUGIN_SOURCE,
} from "@/pages/session/preview-select-vite-plugin"

describe("preview element select", () => {
  test("elementChipLabel prefers mapped source", () => {
    expect(
      elementChipLabel({
        selector: "button",
        tag: "button",
        text: "Save",
        left: 0,
        top: 0,
        width: 10,
        height: 10,
        source: { file: "src/components/Header.tsx", line: 42, framework: "react" },
      }),
    ).toBe("Header.tsx:42")
  })

  test("elementChipLabel prefers asset filename", () => {
    expect(
      elementChipLabel({
        selector: "img",
        tag: "img",
        text: "",
        left: 0,
        top: 0,
        width: 10,
        height: 10,
        assetSrc: "/assets/banner-hero.png?v=2",
      }),
    ).toBe("banner-hero.png")
  })

    test("buildPreviewElementPromptPrefix uses compact structured format", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "[data-opencode-preview-target=\"ops-1\"]",
        tag: "img",
        text: "",
        left: 12,
        top: 24,
        width: 120,
        height: 80,
        assetSrc: "/assets/banner-hero.png",
        alt: "Hero banner",
        displayText: '<h2 class="section-title">\n更提供完整地面系统\n</h2>',
        className: "section-title",
        elementPath: "section.hero > img.banner",
        domPath: "body > section.hero > img.banner",
        instanceId: "ops-1",
        role: "img",
        source: { file: "src/components/Hero.tsx", line: 42, column: 15, framework: "react", component: "Hero" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/Hero.tsx"],
    })

    expect(prefix).toBe(
      [
        "Framework: React",
        "",
        "Source:",
        "src/components/Hero.tsx:42:15",
        "",
        "Runtime ID:",
        "ops-1",
        "",
        "Element:",
        '<h2 class="section-title">',
        "  更提供完整地面系统",
        "</h2>",
        "",
        "Instruction:",
        "",
      ].join("\n"),
    )
    expect(prefix).not.toContain("媒体 URL")
    expect(prefix).not.toContain("禁止在项目中全局搜索")
    expect(prefix).not.toContain("DOM 路径")
  })

  test("buildPreviewElementPromptPrefix keeps distinct instance and file per selection", () => {
    const sharedSrc =
      "https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_ee70fdf1-5613-47ca-87ec-2d0702a60a30.jpg"

    const cardAPrefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "[data-opencode-preview-target=\"ops-a\"]",
        tag: "img",
        text: "",
        left: 10,
        top: 20,
        width: 100,
        height: 80,
        assetSrc: sharedSrc,
        displayText: `<img src="${sharedSrc}" />`,
        instanceId: "ops-a",
        role: "img",
        source: { file: "src/components/ProductCard.tsx", line: 24, column: 1, framework: "react", component: "ProductCard" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/ProductCard.tsx"],
    })

    const cardBPrefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "[data-opencode-preview-target=\"ops-b\"]",
        tag: "img",
        text: "",
        left: 10,
        top: 220,
        width: 100,
        height: 80,
        assetSrc: sharedSrc,
        displayText: `<img src="${sharedSrc}" />`,
        instanceId: "ops-b",
        role: "img",
        source: { file: "src/components/FeaturedCard.tsx", line: 31, column: 1, framework: "react", component: "FeaturedCard" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/FeaturedCard.tsx"],
    })

    expect(cardAPrefix).toContain("Source:\nsrc/components/ProductCard.tsx:24:1")
    expect(cardAPrefix).toContain("Runtime ID:\nops-a")

    expect(cardBPrefix).toContain("Source:\nsrc/components/FeaturedCard.tsx:31:1")
    expect(cardBPrefix).toContain("Runtime ID:\nops-b")
  })

  test("buildPreviewElementPromptPrefix includes Source from loc", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "#title",
        tag: "h1",
        text: "PetPick",
        left: 12,
        top: 24,
        width: 120,
        height: 32,
        source: { file: "pages/HomePage.tsx", line: 108, column: 15, framework: "react", component: "HomePage" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["pages/HomePage.tsx"],
      loc: {
        file: "pages/HomePage.tsx",
        startLine: 108,
        startColumn: 15,
        confidence: "exact",
        framework: "react",
      },
    })

    expect(prefix).toContain("Framework: React")
    expect(prefix).toContain("Source:\npages/HomePage.tsx:108:15")
    expect(prefix).toContain("Element:\n<h1>\n  PetPick\n</h1>")
    expect(prefix).toContain("Instruction:\n")
    expect(prefix).not.toContain("精确源码位置")
  })

  test("buildPreviewElementPromptPrefix formats Element with class multiline", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "h2.section-title",
        tag: "h2",
        text: "更提供完整地面系统",
        left: 0,
        top: 0,
        width: 200,
        height: 40,
        className: "section-title",
        source: { file: "pages/HomePage.tsx", line: 108, column: 15, framework: "react" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["pages/HomePage.tsx"],
    })

    expect(prefix).toContain(
      ["Element:", '<h2 class="section-title">', "  更提供完整地面系统", "</h2>"].join("\n"),
    )
  })

  test("buildPreviewElementPromptPrefix allows empty runtime id", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "section.hero",
        tag: "section",
        text: "Hero headline and copy",
        left: 0,
        top: 0,
        width: 1200,
        height: 640,
        source: { file: "src/components/Hero.tsx", line: 12, framework: "react", component: "Hero" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/Hero.tsx"],
    })

    expect(prefix).toContain("Runtime ID:\n\n\nElement:")
    expect(prefix).toContain("Element:\n<section>\n  Hero headline and copy\n</section>")
  })

  test("buildPreviewElementPromptPrefix omits legacy verbose fields", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "div.hero",
        tag: "div",
        text: "",
        left: 0,
        top: 0,
        width: 1200,
        height: 640,
        role: "background",
        assetSrc: "/assets/hero-bg.jpg",
        backgroundImage: 'url("/assets/hero-bg.jpg")',
        displayText: '<div style="background-image:url(\'/assets/hero-bg.jpg\')" class="hero" />',
        elementPath: "section.hero > div.hero-bg",
        source: { file: "src/components/Hero.tsx", line: 8, framework: "react", component: "Hero" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/Hero.tsx"],
    })

    expect(prefix).toContain("Framework: React")
    expect(prefix).toContain("Source:\nsrc/components/Hero.tsx:8:1")
    expect(prefix).not.toContain("【背景图编辑】")
    expect(prefix).not.toContain("background-image：")
    expect(prefix).not.toContain("预览 URL")
    expect(prefix).not.toContain("相关候选文件")
  })
})

describe("preview source map", () => {
  const structure = {
    kind: "node" as const,
    rootDir: "",
    rootFiles: ["package.json"],
    workspaceRootFiles: [],
    packageJson: { devDependencies: { vite: "1.0.0" } },
    workspacePackageJson: null,
    viteConfig: "vite.config.ts",
    workspaceRootDir: "",
    packagePath: "packages/app",
  }

  test("normalizeMappedSourcePath keeps project-relative src path", () => {
    expect(
      normalizeMappedSourcePath("D:/repo/packages/app/src/App.tsx", structure),
    ).toBe("packages/app/src/App.tsx")
  })

  test("sdkRelativeSourcePath strips packagePath when session is inside the package", () => {
    expect(sdkRelativeSourcePath("packages/app/src/App.tsx", structure)).toBe("src/App.tsx")
    expect(sdkRelativeSourcePath("src/App.tsx", structure)).toBe("src/App.tsx")
  })

  test("sdkRelativeSourcePath keeps worktree path when rootDir is set", () => {
    const monorepoRoot = { ...structure, rootDir: "packages/app" }
    expect(sdkRelativeSourcePath("packages/app/src/App.tsx", monorepoRoot)).toBe("packages/app/src/App.tsx")
  })

  test("resolveSelectionSourceFiles prioritizes mapped source", () => {
    const files = resolveSelectionSourceFiles({
      structure,
      element: {
        selector: "button",
        tag: "button",
        text: "",
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        source: { file: "src/Button.tsx", line: 3 },
      },
      fallbackFiles: ["packages/app/src/App.tsx", "packages/app/index.html"],
    })

    expect(files[0]).toBe("packages/app/src/Button.tsx")
  })

  test("resolveSelectionSourceFiles drops fallbacks when assetSrc present", () => {
    const files = resolveSelectionSourceFiles({
      structure,
      element: {
        selector: "img",
        tag: "img",
        text: "",
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        assetSrc: "/assets/logo.png",
        source: { file: "src/Hero.tsx", line: 8 },
      },
      fallbackFiles: ["packages/app/src/App.tsx", "packages/app/index.html"],
    })

    expect(files).toEqual(["packages/app/src/Hero.tsx"])
  })
})

describe("preview select deploy", () => {
  test("supports node and static projects", () => {
    expect(
      canSupportPreviewSelect({
        kind: "node",
        rootDir: "",
        rootFiles: [],
        workspaceRootFiles: [],
        packageJson: { scripts: { dev: "vite" } },
        workspacePackageJson: null,
        viteConfig: null,
        workspaceRootDir: "",
        packagePath: "",
      }),
    ).toBe(true)

    expect(canSupportPreviewSelect({ kind: "static", rootDir: "", rootFiles: [], workspaceRootFiles: [], packageJson: null, workspacePackageJson: null, viteConfig: null, workspaceRootDir: "", packagePath: "" })).toBe(true)
  })

  test("resolvePreviewSelectDeployError maps each failure step for the user", () => {
    expect(resolvePreviewSelectDeployError({ ok: false, reason: "unsupported" })).toEqual({
      titleKey: "session.preview.select.unavailable",
      descriptionKey: "session.preview.select.unavailable.hint",
    })
    expect(resolvePreviewSelectDeployError({ ok: false, reason: "missing-entry" })).toEqual({
      titleKey: "session.preview.select.missingEntry",
      descriptionKey: "session.preview.select.missingEntry.hint",
      descriptionDetail: undefined,
    })
    expect(
      resolvePreviewSelectDeployError({
        ok: false,
        reason: "missing-entry",
        message: "searched under packages/app (index.html, public/index.html, src/index.html, app layout)",
      }),
    ).toEqual({
      titleKey: "session.preview.select.missingEntry",
      descriptionKey: undefined,
      descriptionDetail: "searched under packages/app (index.html, public/index.html, src/index.html, app layout)",
    })
    expect(resolvePreviewSelectDeployError({ ok: false, reason: "picker-unavailable" })).toEqual({
      titleKey: "session.preview.select.pickerUnavailable",
      descriptionKey: "session.preview.select.pickerUnavailable.hint",
    })
    expect(
      resolvePreviewSelectDeployError({
        ok: false,
        reason: "write-failed",
        message: "preview-select-deploy-verify-failed",
      }),
    ).toEqual({
      titleKey: "session.preview.select.writeFailed",
      descriptionKey: "session.preview.select.writeFailed.verify",
    })
    expect(
      resolvePreviewSelectDeployError({
        ok: false,
        reason: "write-failed",
        message: "preview-select-deploy-noop-failed",
      }),
    ).toEqual({
      titleKey: "session.preview.select.writeFailed",
      descriptionKey: "session.preview.select.writeFailed.noop",
    })
    expect(
      resolvePreviewSelectDeployError({
        ok: false,
        reason: "write-failed",
        message: "EACCES: permission denied",
      }),
    ).toEqual({
      titleKey: "session.preview.select.writeFailed",
      descriptionDetail: "EACCES: permission denied",
    })
    expect(previewSelectPickerNotLoadedError()).toEqual({
      titleKey: "session.preview.select.pickerNotLoaded",
      descriptionKey: "session.preview.select.pickerNotLoaded.hint",
    })
  })

  test("lists multiple injection targets", () => {
    const targets = listInjectionTargets({
      kind: "node",
      rootDir: "",
      rootFiles: [],
      workspaceRootFiles: [],
      packageJson: null,
      workspacePackageJson: null,
      viteConfig: null,
      workspaceRootDir: "",
      packagePath: "packages/app",
    })

    expect(targets.some((item) => item.path === "packages/app/index.html")).toBe(true)
    expect(targets.some((item) => item.path === "packages/app/app/layout.tsx")).toBe(true)
  })

  test("resolvePreviewSelectDeployStrategy prefers static html injection", async () => {
    const strategy = await resolvePreviewSelectDeployStrategy({
      structure: {
        kind: "static",
        rootDir: "",
        rootFiles: ["index.html"],
        workspaceRootFiles: [],
        packageJson: null,
        workspacePackageJson: null,
        viteConfig: null,
        workspaceRootDir: "",
        packagePath: "",
      },
      readFile: async () => "<html></html>",
    })

    expect(strategy).toBe("static")
  })

  test("resolvePreviewSelectDeployStrategy detects next app layout", async () => {
    const strategy = await resolvePreviewSelectDeployStrategy({
      structure: {
        kind: "node",
        rootDir: "",
        rootFiles: ["package.json"],
        workspaceRootFiles: [],
        packageJson: { scripts: { dev: "next dev" }, dependencies: { next: "15.0.0" } },
        workspacePackageJson: null,
        viteConfig: null,
        workspaceRootDir: "",
        packagePath: "apps/web",
      },
      readFile: async (path) => (path === "apps/web/app/layout.tsx" ? "export default function Layout(){}" : undefined),
    })

    expect(strategy).toBe("next-app")
  })

  test("resolvePreviewSelectDeployStrategy detects astro layouts", async () => {
    const strategy = await resolvePreviewSelectDeployStrategy({
      structure: {
        kind: "node",
        rootDir: "",
        rootFiles: ["package.json", "astro.config.mjs"],
        workspaceRootFiles: [],
        packageJson: { scripts: { dev: "astro dev" }, dependencies: { astro: "5.0.0" } },
        workspacePackageJson: null,
        viteConfig: "export default { server: { port: 4321 } }",
        workspaceRootDir: "",
        packagePath: "",
      },
      readFile: async (path) =>
        path.includes("src/layouts/Layout.astro") ? "<html><body><slot /></body></html>" : undefined,
    })
    expect(strategy).toBe("astro")
  })

  test("resolvePreviewSelectDeployStrategy prefers astro over vite-plugin when vite is transitive", async () => {
    const strategy = await resolvePreviewSelectDeployStrategy({
      structure: {
        kind: "node",
        rootDir: "",
        rootFiles: ["package.json", "astro.config.mjs"],
        workspaceRootFiles: [],
        packageJson: {
          scripts: { dev: "astro dev" },
          dependencies: { astro: "5.0.0" },
          devDependencies: { vite: "6.0.0" },
        },
        workspacePackageJson: null,
        viteConfig: null,
        workspaceRootDir: "",
        packagePath: "",
      },
      readFile: async () => undefined,
    })
    expect(strategy).toBe("astro")
  })

  test("injectPickerTag supports Astro slot layouts", () => {
    const withBody = `<html><body>\n  <header />\n  <slot />\n</body></html>`
    const bodyInjected = injectPickerTag(withBody, "layout", "src/layouts/Layout.astro")
    expect(bodyInjected).toContain("data-opencode-preview-select")
    expect(bodyInjected).toContain("is:inline")
    expect(bodyInjected.indexOf("data-opencode-preview-select")).toBeLessThan(bodyInjected.indexOf("</body>"))

    const slotOnly = `---\nconst title = "Home"\n---\n<header /><main><slot /></main>`
    const slotInjected = injectPickerTag(slotOnly, "layout", "src/layouts/Layout.astro")
    expect(slotInjected).toContain("data-opencode-preview-select")
    expect(slotInjected).toContain("is:inline")
    expect(slotInjected).toContain("<slot />")
    expect(slotInjected.indexOf("data-opencode-preview-select")).toBeLessThan(slotInjected.indexOf("<slot />"))
  })

  test("injectPickerTag upgrades Astro tags missing is:inline", () => {
    const stale =
      '<html><body><slot /><script src="/__opencode_preview_select__.js?v=13" data-opencode-preview-select defer></script></body></html>'
    const upgraded = injectPickerTag(stale, "layout", "src/layouts/Layout.astro")
    expect(upgraded).toContain("is:inline")
    expect(upgraded.match(/data-opencode-preview-select/g)?.length).toBe(1)
  })

  test("resolveInjectionTarget finds Astro layout for astro strategy", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["package.json", "astro.config.mjs"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "astro dev" }, dependencies: { astro: "5.0.0" } },
      workspacePackageJson: null,
      viteConfig: null,
      workspaceRootDir: "",
      packagePath: "",
    }
    const entry = await resolveInjectionTarget({
      structure,
      strategy: "astro",
      readFile: async (path) =>
        path === "src/layouts/Layout.astro" ? "<html><body><slot /></body></html>" : undefined,
    })
    expect(entry?.path).toBe("src/layouts/Layout.astro")
    expect(entry?.kind).toBe("layout")
  })

  test("resolvePreviewSelectDeployStrategy uses vite-plugin for vite projects when server is stopped", async () => {
    const strategy = await resolvePreviewSelectDeployStrategy({
      structure: {
        kind: "node",
        rootDir: "",
        rootFiles: ["package.json", "vite.config.ts"],
        workspaceRootFiles: [],
        packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "6.0.0" } },
        workspacePackageJson: null,
        viteConfig: "packages/app/vite.config.ts",
        workspaceRootDir: "",
        packagePath: "packages/app",
      },
      readFile: async (path) => (path === "packages/app/vite.config.ts" ? "export default { plugins: [] }" : undefined),
    })

    expect(strategy).toBe("vite-plugin")
  })

  test("resolvePreviewSelectDeployStrategy uses html fallback when vite server is already running", async () => {
    const strategy = await resolvePreviewSelectDeployStrategy({
      structure: {
        kind: "node",
        rootDir: "",
        rootFiles: ["package.json", "vite.config.ts", "index.html"],
        workspaceRootFiles: [],
        packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "6.0.0" } },
        workspacePackageJson: null,
        viteConfig: "vite.config.ts",
        workspaceRootDir: "",
        packagePath: "",
      },
      readFile: async (path) => (path === "vite.config.ts" ? "export default { plugins: [] }" : undefined),
      serverRunning: true,
    })

    expect(strategy).toBe("fallback")
  })

  test("patchViteConfig is idempotent", () => {
    const original = 'import react from "@vitejs/plugin-react"\nexport default { plugins: [react()] }'
    const once = patchViteConfig(original)
    const twice = patchViteConfig(once)

    expect(once).toContain(PREVIEW_SELECT_VITE_PLUGIN_MARKER)
    expect(once).toContain("preview-select-proxy-plugin.js")
    expect(once).toContain("opencodePreviewLocInject")
    expect(twice).toBe(once)
  })

  test("injectPickerTag re-injects after agent removes the script", () => {
    const original =
      '<html><body><div class="hero"></div><script src="/__opencode_preview_select__.js?v=13" data-opencode-preview-select defer></script></body></html>'
    const edited = '<html><body><div class="hero"></div></body></html>'

    expect(injectPickerTag(original, "html")).toBe(original)
    const reinjected = injectPickerTag(edited, "html")
    expect(reinjected).toContain(PREVIEW_SELECT_SCRIPT_MARKER)
    expect(reinjected).toContain("/__opencode_preview_select__.js?v=13")
    expect(reinjected).toContain('<div class="hero"></div>')
  })

  test("injectPickerTag upgrades stale picker version tags", () => {
    const stale =
      '<html><body><script src="/__opencode_preview_select__.js?v=11" data-opencode-preview-select defer></script></body></html>'
    const upgraded = injectPickerTag(stale, "html")

    expect(upgraded).toContain("/__opencode_preview_select__.js?v=13")
    expect(upgraded).not.toContain("?v=11")
    expect(upgraded.match(/data-opencode-preview-select/g)?.length).toBe(1)
  })

  test("resolvePreviewSelectDeployStrategy detects minimal vite project at repo root", async () => {
    const strategy = await resolvePreviewSelectDeployStrategy({
      structure: {
        kind: "node",
        rootDir: "",
        rootFiles: ["package.json", "vite.config.ts", "index.html"],
        workspaceRootFiles: [],
        packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "6.0.0" } },
        workspacePackageJson: null,
        viteConfig: "vite.config.ts",
        workspaceRootDir: "",
        packagePath: "",
      },
      readFile: async (path) => (path === "vite.config.ts" ? "export default { plugins: [] }" : undefined),
    })

    expect(strategy).toBe("vite-plugin")
  })

  test("previewSelectDeployNeedsServerRestart only for refreshed vite-plugin with running server and config change", () => {
    expect(
      previewSelectDeployNeedsServerRestart({
        strategy: "vite-plugin",
        refreshed: true,
        serverRunning: true,
        configChanged: true,
      }),
    ).toBe(true)

    expect(
      previewSelectDeployNeedsServerRestart({
        strategy: "vite-plugin",
        refreshed: true,
        serverRunning: true,
        configChanged: false,
      }),
    ).toBe(false)

    expect(
      previewSelectDeployNeedsServerRestart({
        strategy: "vite-plugin",
        refreshed: true,
        serverRunning: false,
        configChanged: true,
      }),
    ).toBe(false)

    expect(
      previewSelectDeployNeedsServerRestart({
        strategy: "vite-plugin",
        refreshed: false,
        serverRunning: true,
        configChanged: true,
      }),
    ).toBe(false)

    expect(
      previewSelectDeployNeedsServerRestart({
        strategy: "static",
        refreshed: true,
        serverRunning: true,
        configChanged: true,
      }),
    ).toBe(false)
  })

  test("previewSelectViteConfigChanged detects vite config and plugin writes only", () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["package.json", "vite.config.ts"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "6.0.0" } },
      workspacePackageJson: null,
      viteConfig: "packages/app/vite.config.ts",
      workspaceRootDir: "",
      packagePath: "packages/app",
    }

    expect(
      previewSelectViteConfigChanged({
        strategy: "vite-plugin",
        writtenPaths: ["packages/app/vite.config.ts"],
        structure,
      }),
    ).toBe(true)

    expect(
      previewSelectViteConfigChanged({
        strategy: "vite-plugin",
        writtenPaths: ["packages/app/preview-select-proxy-plugin.js"],
        structure,
      }),
    ).toBe(true)

    expect(
      previewSelectViteConfigChanged({
        strategy: "vite-plugin",
        writtenPaths: ["packages/app/public/__opencode_preview_select__.js"],
        structure,
      }),
    ).toBe(false)

    expect(
      previewSelectViteConfigChanged({
        strategy: "static",
        writtenPaths: ["index.html"],
        structure: { ...structure, kind: "static" },
      }),
    ).toBe(false)
  })

  test("isPreviewSelectFilesReady requires html marker for vite projects", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["package.json", "vite.config.ts", "index.html"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "6.0.0" } },
      workspacePackageJson: null,
      viteConfig: "packages/app/vite.config.ts",
      workspaceRootDir: "",
      packagePath: "packages/app",
    }

    const deployed = await isPreviewSelectFilesReady({
      structure,
      strategy: "fallback",
      readFile: async (path) => {
        if (path === "packages/app/public/__opencode_preview_select__.js") {
          return 'var PICKER_VERSION = "13"'
        }
        if (path === "packages/app/index.html") {
          return `<html><body><script src="/__opencode_preview_select__.js?v=13" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script></body></html>`
        }
        return undefined
      },
    })

    expect(deployed).toBe(true)
  })

  test("isPreviewSelectAlreadyDeployed accepts html injection for vite projects", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["package.json", "vite.config.ts", "index.html"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "6.0.0" } },
      workspacePackageJson: null,
      viteConfig: "vite.config.ts",
      workspaceRootDir: "",
      packagePath: "",
    }

    const deployed = await isPreviewSelectAlreadyDeployed({
      structure,
      strategy: "fallback",
      readFile: async (path) => {
        if (path === "public/__opencode_preview_select__.js") {
          return 'var PICKER_VERSION = "13"'
        }
        if (path === "index.html") {
          return `<html><body><script src="/__opencode_preview_select__.js?v=13" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script></body></html>`
        }
        return undefined
      },
    })

    expect(deployed).toBe(true)
  })

  test("isPreviewSelectFilesReady rejects vite projects when index.html marker missing", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["package.json", "vite.config.ts"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" }, devDependencies: { vite: "6.0.0" } },
      workspacePackageJson: null,
      viteConfig: "vite.config.ts",
      workspaceRootDir: "",
      packagePath: "",
    }

    const ready = await isPreviewSelectFilesReady({
      structure,
      strategy: "fallback",
      readFile: async (path) => {
        if (path === "vite.config.ts") {
          return `export default { plugins: [previewSelectProxyPlugin()] }`
        }
        if (path === "preview-select-proxy-plugin.js") {
          return PREVIEW_SELECT_VITE_PLUGIN_SOURCE
        }
        return undefined
      },
    })

    expect(ready).toBe(false)
  })

  test("isPreviewSelectAlreadyDeployed rejects stale picker version", async () => {
    const structure = {
      kind: "static" as const,
      rootDir: "",
      rootFiles: ["index.html"],
      workspaceRootFiles: [],
      packageJson: null,
      workspacePackageJson: null,
      viteConfig: null,
      workspaceRootDir: "",
      packagePath: "",
    }

    const deployed = await isPreviewSelectAlreadyDeployed({
      structure,
      strategy: "static",
      readFile: async (path) => {
        if (path === "public/__opencode_preview_select__.js") {
          return 'var PICKER_VERSION = "4"'
        }
        if (path === "index.html") {
          return `<html><body><script src="/__opencode_preview_select__.js?v=4" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script></body></html>`
        }
        return undefined
      },
    })

    expect(deployed).toBe(false)
  })

  test("isPreviewSelectAlreadyDeployed detects html injection", async () => {
    const structure = {
      kind: "static" as const,
      rootDir: "",
      rootFiles: ["index.html"],
      workspaceRootFiles: [],
      packageJson: null,
      workspacePackageJson: null,
      viteConfig: null,
      workspaceRootDir: "",
      packagePath: "",
    }

    const deployed = await isPreviewSelectAlreadyDeployed({
      structure,
      strategy: "static",
      readFile: async (path) => {
        if (path === "public/__opencode_preview_select__.js") {
          return 'var PICKER_VERSION = "13"'
        }
        if (path === "index.html") {
          return `<html><body><script src="/__opencode_preview_select__.js?v=13" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script></body></html>`
        }
        return undefined
      },
    })

    expect(deployed).toBe(true)
  })

  test("resolvePreviewSelectWriteContext normalizes standalone windows paths", () => {
    const context = resolvePreviewSelectWriteContext({
      directory: "D:\\huagong",
      worktree: "D:/huagong",
    })

    expect(context.projectRelativeDir).toBeUndefined()
    expect(context.serveProjectRoot).toBe("D:/huagong")
  })

  test("resolvePreviewWorktree falls back when git worktree is missing", () => {
    expect(resolvePreviewWorktree(undefined, "/project")).toBe("/project")
    expect(resolvePreviewWorktree("", "/project")).toBe("/project")
    expect(resolvePreviewWorktree("   ", "/project")).toBe("/project")
    expect(resolvePreviewWorktree("/repo", "/project")).toBe("/project")
    expect(resolvePreviewWorktree("/", "/home/ubuntu/pnpm_workspace/packages/v1")).toBe(
      "/home/ubuntu/pnpm_workspace/packages/v1",
    )
    expect(resolvePreviewWorktree("D:\\", "D:/huagong")).toBe("D:/huagong")
    expect(resolvePreviewWorktree("D:/", "D:/huagong")).toBe("D:/huagong")
    expect(resolvePreviewWorktree("/home/ubuntu/pnpm_workspace", "/home/ubuntu/pnpm_workspace/packages/v1")).toBe(
      "/home/ubuntu/pnpm_workspace",
    )
    expect(resolvePreviewWorktree("/home/ubuntu/pnpm_workspace/packages/v1", "/home/ubuntu/pnpm_workspace/packages/v1")).toBe(
      "/home/ubuntu/pnpm_workspace/packages/v1",
    )
  })

  test("resolvePreviewSelectWriteContext falls back when worktree is empty", () => {
    const context = resolvePreviewSelectWriteContext({
      directory: "/project",
      worktree: "",
    })

    expect(context.projectRoot).toBe("/project")
    expect(context.projectRelativeDir).toBeUndefined()
    expect(context.serveProjectRoot).toBe("/project")
  })

  test("resolvePreviewSelectWriteContext resolves monorepo worktree offset", () => {
    const context = resolvePreviewSelectWriteContext({
      directory: "D:/repo",
      worktree: "D:/repo/packages/app",
    })

    expect(context.projectRelativeDir).toBe("packages/app")
    expect(context.serveProjectRoot).toBe("D:/repo/packages/app")
    expect(resolveServeProjectRoot("D:/repo", "D:/repo/packages/app", "packages/app")).toBe("D:/repo/packages/app")
  })

  test("resolveInjectionReadPath strips package prefix for worktree-scoped reads", () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["index.html"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" } },
      workspacePackageJson: null,
      viteConfig: "vite.config.ts",
      workspaceRootDir: "",
      packagePath: "packages/app",
    }

    expect(
      resolveInjectionReadPath(structure, "packages/app/index.html", { worktreeScoped: true }),
    ).toBe("index.html")
    expect(
      injectionReadPathCandidates(structure, "packages/app/index.html", { worktreeScoped: true }),
    ).toEqual(["packages/app/index.html", "index.html"])
  })

  test("resolveInjectionTarget finds index.html via worktree-scoped read", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["index.html"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" } },
      workspacePackageJson: null,
      viteConfig: "vite.config.ts",
      workspaceRootDir: "",
      packagePath: "packages/app",
    }

    const readFile = async (path: string) => (path === "index.html" ? "<html><body></body></html>" : undefined)

    const target = await resolveInjectionTarget({
      structure,
      readFile,
      strategy: "fallback",
      worktreeScoped: true,
    })

    // Prefer the on-disk path that actually read successfully (worktree is already package-scoped).
    expect(target?.path).toBe("index.html")
    expect(target?.content).toContain("<html>")
  })

  test("resolveInjectionTarget finds public/index.html when root index is missing", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["public", "package.json"],
      workspaceRootFiles: [],
      packageJson: { scripts: { start: "react-scripts start" } },
      workspacePackageJson: null,
      viteConfig: null,
      workspaceRootDir: "",
      packagePath: "",
    }

    const target = await resolveInjectionTarget({
      structure,
      readFile: async (path) =>
        path === "public/index.html" ? "<html><body></body></html>" : undefined,
      strategy: "fallback",
      worktreeScoped: true,
    })

    expect(target?.path).toBe("public/index.html")
    expect(target?.content).toContain("<html>")
  })

  test("resolveInjectionTarget falls back to index.html when next layout is missing", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["index.html", "package.json"],
      workspaceRootFiles: [],
      packageJson: {
        scripts: { dev: "next dev" },
        dependencies: { next: "14.0.0" },
      },
      workspacePackageJson: null,
      viteConfig: null,
      workspaceRootDir: "",
      packagePath: "",
    }

    const target = await resolveInjectionTarget({
      structure,
      readFile: async (path) => (path === "index.html" ? "<html><body></body></html>" : undefined),
      strategy: "next-app",
      worktreeScoped: false,
    })

    expect(target?.path).toBe("index.html")
  })

  test("resolveInjectionTarget finds index.html via sdk rootDir in monorepo sibling package", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "../web",
      rootFiles: ["package.json"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" } },
      workspacePackageJson: null,
      viteConfig: "vite.config.ts",
      workspaceRootDir: "../..",
      packagePath: "packages/web",
    }

    const target = await resolveInjectionTarget({
      structure,
      readFile: async (path) =>
        path === "../web/index.html" ? "<html><body></body></html>" : undefined,
      strategy: "fallback",
      worktreeScoped: false,
    })

    expect(target?.path).toBe("../web/index.html")
    expect(target?.content).toContain("<html>")
  })

  test("resolveDeployRelativePath strips packagePath when sdk is already inside the package", () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["index.html"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" } },
      workspacePackageJson: null,
      viteConfig: "vite.config.ts",
      workspaceRootDir: "",
      packagePath: "packages/app",
    }

    expect(resolveDeployRelativePath(structure, "packages/app/index.html", { worktreeScoped: false })).toBe(
      "index.html",
    )
    expect(
      resolveDeployRelativePath(structure, "packages/app/public/__opencode_preview_select__.js", {
        worktreeScoped: false,
      }),
    ).toBe("public/__opencode_preview_select__.js")
  })

  test("resolveInjectionTarget writes index.html not nested packagePath when sdk is package root", async () => {
    const structure = {
      kind: "node" as const,
      rootDir: "",
      rootFiles: ["index.html", "package.json"],
      workspaceRootFiles: [],
      packageJson: { scripts: { dev: "vite" } },
      workspacePackageJson: null,
      viteConfig: "vite.config.ts",
      workspaceRootDir: "",
      packagePath: "packages/app",
    }

    const target = await resolveInjectionTarget({
      structure,
      readFile: async (path) => (path === "index.html" ? "<html><body></body></html>" : undefined),
      strategy: "fallback",
      worktreeScoped: false,
    })

    expect(target?.path).toBe("index.html")
  })
})
