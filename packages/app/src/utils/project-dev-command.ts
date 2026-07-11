export type PackageManager = "bun" | "pnpm" | "yarn" | "npm"

export type ProjectDevPlan = {
  command: string
  args: string[]
  label: string
}

const SCRIPT_PRIORITY = ["dev", "serve", "start", "preview"] as const

export function shellPlan(command: string, os: "windows" | "unix" = "unix", label = command): ProjectDevPlan {
  const value = command.trim()
  if (!value) throw new Error("empty command")

  if (os === "windows") {
    return { command: "cmd.exe", args: ["/d", "/s", "/c", value], label }
  }

  return { command: "sh", args: ["-c", value], label }
}

export function packageManagerFromLockfiles(lockfiles: string[]): PackageManager {
  if (lockfiles.includes("bun.lock") || lockfiles.includes("bun.lockb")) return "bun"
  if (lockfiles.includes("pnpm-lock.yaml")) return "pnpm"
  if (lockfiles.includes("yarn.lock")) return "yarn"
  return "npm"
}

export function scriptPlan(manager: PackageManager, script: string, label = script): ProjectDevPlan {
  if (manager === "bun") {
    return { command: "bun", args: ["run", script], label: `bun run ${script}` }
  }
  if (manager === "pnpm") {
    return { command: "pnpm", args: ["run", script], label: `pnpm run ${script}` }
  }
  if (manager === "yarn") {
    return { command: "yarn", args: [script], label: `yarn ${script}` }
  }
  return { command: "npm", args: ["run", script], label: `npm run ${script}` }
}

export function staticHtmlPlan(port = 4173): ProjectDevPlan {
  return {
    command: "npx",
    args: ["--yes", "serve", "-l", String(port), "."],
    label: `serve :${port}`,
  }
}

export function resolveProjectDevPlan(input: {
  scripts?: Record<string, string | undefined>
  dependencies?: Record<string, string | undefined>
  devDependencies?: Record<string, string | undefined>
  startCommand?: string
  hasIndexHtml?: boolean
  lockfiles?: string[]
  os?: "windows" | "unix"
}): ProjectDevPlan | undefined {
  const start = input.startCommand?.trim()
  if (start) return shellPlan(start, input.os ?? "unix", "project start")

  const scripts = input.scripts ?? {}
  const manager = packageManagerFromLockfiles(input.lockfiles ?? [])
  for (const name of SCRIPT_PRIORITY) {
    if (!scripts[name]?.trim()) continue
    return scriptPlan(manager, name, `${manager} ${name}`)
  }

  if (input.hasIndexHtml) return staticHtmlPlan()

  const deps = { ...input.dependencies, ...input.devDependencies }
  if (deps.vite) return scriptPlan(manager, "dev", "vite dev")
  if (deps.next) return scriptPlan(manager, "dev", "next dev")

  return undefined
}

export function parsePackageJson(content: string | undefined) {
  if (!content?.trim()) return undefined
  try {
    const value = JSON.parse(content) as {
      scripts?: Record<string, string | undefined>
      dependencies?: Record<string, string | undefined>
      devDependencies?: Record<string, string | undefined>
    }
    return value
  } catch {
    return undefined
  }
}
