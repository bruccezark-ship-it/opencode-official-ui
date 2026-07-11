import { describe, expect, test } from "bun:test"
import { packageManagerFromLockfiles, resolveProjectDevPlan, scriptPlan, staticHtmlPlan } from "./project-dev-command"

describe("packageManagerFromLockfiles", () => {
  test("prefers bun over npm", () => {
    expect(packageManagerFromLockfiles(["bun.lock", "package-lock.json"])).toBe("bun")
  })
})

describe("resolveProjectDevPlan", () => {
  test("uses configured project start command", () => {
    expect(resolveProjectDevPlan({ startCommand: "bun run dev" })?.label).toBe("project start")
  })

  test("prefers dev script for vite projects", () => {
    const plan = resolveProjectDevPlan({
      scripts: { dev: "vite", start: "node server.js" },
      lockfiles: ["bun.lock"],
    })
    expect(plan).toEqual(scriptPlan("bun", "dev", "bun dev"))
  })

  test("falls back to static html server", () => {
    expect(resolveProjectDevPlan({ hasIndexHtml: true })).toEqual(staticHtmlPlan())
  })
})
