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
  previewSelectViteConfigChanged,
  PREVIEW_SELECT_SCRIPT_MARKER,
  resolveInjectionReadPath,
  resolveInjectionTarget,
  resolvePreviewSelectWriteContext,
} from "@/pages/session/preview-select-deploy"
import { normalizeMappedSourcePath } from "@/pages/session/preview-source-map"
import { resolvePreviewSelectDeployStrategy } from "@/pages/session/preview-project"
import { resolveServeProjectRoot } from "@/pages/session/preview-write-host-files"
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

  test("buildPreviewElementPromptPrefix includes image constraints", () => {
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
        displayText: '<img src="/assets/banner-hero.png" alt="Hero banner" />',
        elementPath: "section.hero > img.banner",
        domPath: "body > section.hero > img.banner",
        instanceId: "ops-1",
        role: "img",
        source: { file: "src/components/Hero.tsx", line: 42, framework: "react", component: "Hero" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/Hero.tsx"],
    })

    expect(prefix).toContain("媒体 URL：/assets/banner-hero.png")
    expect(prefix).toContain("禁止在项目中全局搜索并替换该 URL")
    expect(prefix).toContain("不得修改页面上任何其他未选中的图片元素")
    expect(prefix).toContain("元素标记：<img src=\"/assets/banner-hero.png\" alt=\"Hero banner\" />")
    expect(prefix).toContain("DOM 路径：section.hero > img.banner")
    expect(prefix).toContain("完整 DOM 路径：body > section.hero > img.banner")
    expect(prefix).toContain("实例 ID：ops-1")
    expect(prefix).toContain("在 Hero 组件内查找")
    expect(prefix).toContain("不要仅凭 URL 全局 grep")
    expect(prefix).not.toContain("相关候选文件")
  })

  test("buildPreviewElementPromptPrefix disambiguates multiple imgs in same section", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "[data-opencode-preview-target=\"ops-2\"]",
        tag: "img",
        text: "",
        left: 12,
        top: 24,
        width: 120,
        height: 80,
        assetSrc: "/assets/card-2.png",
        displayText: '<img src="/assets/card-2.png" />',
        elementPath: 'section.gallery > img.card:nth-of-type(2)[src="card-2.png"]',
        role: "img",
        siblingIndex: 2,
        siblingCount: 3,
        imgIndexInSection: 2,
        imgCountInSection: 3,
        sectionImageSrcs: ["/assets/card-1.png", "/assets/card-3.png"],
        source: { file: "src/components/Gallery.tsx", line: 18, framework: "react" },
      },
      previewUrl: "http://localhost:5173/gallery",
      pathname: "/gallery",
      sourceFiles: ["packages/app/src/components/Gallery.tsx"],
    })

    expect(prefix).toContain("媒体 URL：/assets/card-2.png")
    expect(prefix).toContain("禁止在项目中全局搜索并替换该 URL")
    expect(prefix).toContain("第 2/3 张图片")
    expect(prefix).toContain("父元素下第 2/3 个 <img>")
    expect(prefix).toContain("同 section 内其它图片 URL（禁止修改）：/assets/card-1.png、/assets/card-3.png")
    expect(prefix).toContain("不要修改该 section 中第 1 张或其它序号图片")
    expect(prefix).toContain('img.card:nth-of-type(2)[src="card-2.png"]')
  })

  test("buildPreviewElementPromptPrefix disambiguates shared assetSrc across components", () => {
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
        elementPath: "section.products > div.card-a > img.thumbnail:nth-of-type(1)",
        domPath: "body > section.products > div.card-a > img.thumbnail",
        ancestorPath: "section.products@ProductList > div.card-a > img.thumbnail",
        instanceId: "ops-a",
        parentComponentHint: "ProductCard (ProductCard.tsx)",
        nearbyText: "Premium Widget $29",
        siblingIndex: 1,
        siblingCount: 1,
        role: "img",
        source: { file: "src/components/ProductCard.tsx", line: 24, framework: "react", component: "ProductCard" },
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
        elementPath: "section.products > div.card-b > img.thumbnail:nth-of-type(1)",
        domPath: "body > section.products > div.card-b > img.thumbnail",
        ancestorPath: "section.products@ProductList > div.card-b > img.thumbnail",
        instanceId: "ops-b",
        parentComponentHint: "FeaturedCard (FeaturedCard.tsx)",
        nearbyText: "Limited Offer Free shipping",
        siblingIndex: 1,
        siblingCount: 1,
        role: "img",
        source: { file: "src/components/FeaturedCard.tsx", line: 31, framework: "react", component: "FeaturedCard" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/FeaturedCard.tsx"],
    })

    for (const prefix of [cardAPrefix, cardBPrefix]) {
      expect(prefix).toContain("禁止在项目中全局搜索并替换该 URL")
      expect(prefix).toContain("CDN/共享资源")
      expect(prefix).toContain(sharedSrc)
      expect(prefix).toContain("禁止全局 search-replace 该 URL")
    }

    expect(cardAPrefix).toContain("div.card-a > img.thumbnail")
    expect(cardAPrefix).toContain("ProductCard")
    expect(cardAPrefix).toContain("Premium Widget $29")
    expect(cardAPrefix).toContain("packages/app/src/components/ProductCard.tsx")

    expect(cardBPrefix).toContain("div.card-b > img.thumbnail")
    expect(cardBPrefix).toContain("FeaturedCard")
    expect(cardBPrefix).toContain("Limited Offer Free shipping")
    expect(cardBPrefix).toContain("packages/app/src/components/FeaturedCard.tsx")
  })

  test("buildPreviewElementPromptPrefix includes exact source mapping", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "#title",
        tag: "h1",
        text: "PetPick",
        left: 12,
        top: 24,
        width: 120,
        height: 32,
        source: { file: "src/App.tsx", line: 18, framework: "react", component: "App" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/App.tsx"],
    })

    expect(prefix).toContain("精确源映射：src/App.tsx:18")
    expect(prefix).toContain("框架：react")
    expect(prefix).toContain("组件：App")
  })

  test("buildPreviewElementPromptPrefix guides whole-section edits", () => {
    const prefix = buildPreviewElementPromptPrefix({
      element: {
        selector: "section.hero",
        tag: "section",
        text: "Hero headline and copy",
        left: 0,
        top: 0,
        width: 1200,
        height: 640,
        elementPath: "section.hero",
        domPath: "body > section.hero",
        source: { file: "src/components/Hero.tsx", line: 12, framework: "react", component: "Hero" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/Hero.tsx"],
    })

    expect(prefix).toContain("【区块编辑】")
    expect(prefix).toContain("整个页面区块")
    expect(prefix).toContain("区块摘要文本：Hero headline and copy")
    expect(prefix).toContain("未选中子元素")
  })

  test("buildPreviewElementPromptPrefix omits background-specific annotations", () => {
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
        displayText: '<div style="background-image:url("/assets/hero-bg.jpg")" class="hero" />',
        elementPath: "section.hero > div.hero-bg",
        source: { file: "src/components/Hero.tsx", line: 8, framework: "react", component: "Hero" },
      },
      previewUrl: "http://localhost:5173/",
      pathname: "/",
      sourceFiles: ["packages/app/src/components/Hero.tsx"],
    })

    expect(prefix).not.toContain("【背景图编辑】")
    expect(prefix).not.toContain("background-image：")
    expect(prefix).not.toContain("媒体 URL：")
    expect(prefix).not.toContain("【区块编辑】")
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

  test("resolvePreviewSelectDeployStrategy uses html injection for vite projects", async () => {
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

    expect(strategy).toBe("fallback")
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
    expect(once).toContain(PREVIEW_SELECT_VITE_PLUGIN_SOURCE ? "preview-select-proxy-plugin.js" : "")
    expect(twice).toBe(once)
  })

  test("injectPickerTag re-injects after agent removes the script", () => {
    const original =
      '<html><body><div class="hero"></div><script src="/__opencode_preview_select__.js?v=9" data-opencode-preview-select defer></script></body></html>'
    const edited = '<html><body><div class="hero"></div></body></html>'

    expect(injectPickerTag(original, "html")).toBe(original)
    const reinjected = injectPickerTag(edited, "html")
    expect(reinjected).toContain(PREVIEW_SELECT_SCRIPT_MARKER)
    expect(reinjected).toContain("/__opencode_preview_select__.js?v=9")
    expect(reinjected).toContain('<div class="hero"></div>')
  })

  test("injectPickerTag upgrades stale picker version tags", () => {
    const stale =
      '<html><body><script src="/__opencode_preview_select__.js?v=8" data-opencode-preview-select defer></script></body></html>'
    const upgraded = injectPickerTag(stale, "html")

    expect(upgraded).toContain("/__opencode_preview_select__.js?v=9")
    expect(upgraded).not.toContain("?v=8")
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

    expect(strategy).toBe("fallback")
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
          return 'var PICKER_VERSION = "9"'
        }
        if (path === "packages/app/index.html") {
          return `<html><body><script src="/__opencode_preview_select__.js?v=9" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script></body></html>`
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
          return 'var PICKER_VERSION = "9"'
        }
        if (path === "index.html") {
          return `<html><body><script src="/__opencode_preview_select__.js?v=9" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script></body></html>`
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
          return 'var PICKER_VERSION = "9"'
        }
        if (path === "index.html") {
          return `<html><body><script src="/__opencode_preview_select__.js?v=9" ${PREVIEW_SELECT_SCRIPT_MARKER} defer></script></body></html>`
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

    const readFile = createInjectionReadFile({
      structure,
      worktreeScoped: true,
      readFile: async (path) => (path === "index.html" ? "<html><body></body></html>" : undefined),
    })

    const target = await resolveInjectionTarget({
      structure,
      readFile,
      strategy: "fallback",
      worktreeScoped: true,
    })

    expect(target?.path).toBe("packages/app/index.html")
    expect(target?.content).toContain("<html>")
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

    const readFile = createInjectionReadFile({
      structure,
      worktreeScoped: false,
      readFile: async (path) =>
        path === "../web/index.html" ? "<html><body></body></html>" : undefined,
    })

    const target = await resolveInjectionTarget({
      structure,
      readFile,
      strategy: "fallback",
      worktreeScoped: false,
    })

    expect(target?.path).toBe("packages/web/index.html")
    expect(target?.content).toContain("<html>")
  })
})
