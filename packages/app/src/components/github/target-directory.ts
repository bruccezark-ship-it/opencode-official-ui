import type { Project } from "@opencode-ai/sdk/v2/client"
import type { LocalProject } from "@/context/layout"
import type { ServerSDK } from "@/context/server-sdk"
import type { useServerSync } from "@/context/server-sync"
import { resolvePtyContextDirectory } from "@/pages/home-project-create"
import { decode64 } from "@/utils/base64"
import { GITHUB_PROJECTS_FOLDER } from "./constants"

export type GitHubWorkingDirectory = {
  contextDirectory: string
  targetDirectory: string
}

function isWindowsPath(path: string) {
  return path.includes("\\") || /^[a-zA-Z]:/.test(path)
}

function joinPath(base: string, segment: string) {
  const sep = isWindowsPath(base) ? "\\" : "/"
  const trimmed = base.replace(/[\\/]+$/, "")
  return `${trimmed}${sep}${segment}`
}

export async function resolveGitHubWorkingDirectory(input: {
  slug?: string
  fallbackDirectory?: string
  serverSync: ReturnType<typeof useServerSync>
  serverSDK: ServerSDK
}): Promise<GitHubWorkingDirectory | undefined> {
  const decoded = (input.slug ? decode64(input.slug) : input.fallbackDirectory)?.trim()
  if (!decoded) return

  const store = input.serverSync().peek(decoded, { bootstrap: false })
  const synced = store[0]?.path?.directory?.trim()
  if (synced) {
    return {
      contextDirectory: decoded,
      targetDirectory: synced,
    }
  }

  const pathResult = await input.serverSDK
    .ensureDirSdkContext(decoded)
    .client.path.get()
    .catch(() => undefined)

  return {
    contextDirectory: decoded,
    targetDirectory: pathResult?.data?.directory?.trim() || decoded,
  }
}

/** Resolve clone target under ~/opencode-projects for the homepage. */
export function resolveHomeGitHubWorkingDirectory(input: {
  homedir?: string
  projects: LocalProject[]
  serverProjects?: Project[]
}): GitHubWorkingDirectory | undefined {
  const home = input.homedir?.trim()
  if (!home) return

  const contextDirectory =
    resolvePtyContextDirectory(input.projects, home, input.serverProjects ?? []) ?? home

  return {
    contextDirectory,
    targetDirectory: joinPath(home, GITHUB_PROJECTS_FOLDER),
  }
}
