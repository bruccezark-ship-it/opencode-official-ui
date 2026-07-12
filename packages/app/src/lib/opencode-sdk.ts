import { createOpencodeClient, type OpencodeClient, type Path, type Project } from "@opencode-ai/sdk/v2/client"
import type { ServerCtx } from "@/context/global"
import { pathKey } from "@/utils/path-key"
import { createSdkForServer } from "@/utils/server"
import type { ServerConnection } from "@/context/server"

export type OpencodeServerConfig = {
  baseUrl: string
  directory?: string
  username?: string
  password?: string
}

export function createOpencodeServerClient(config: OpencodeServerConfig): OpencodeClient {
  const url = new URL(config.baseUrl)
  return createSdkForServer({
    server: {
      url: url.origin,
      username: config.username,
      password: config.password,
    },
    directory: config.directory,
  })
}

export async function checkServerHealth(client: OpencodeClient) {
  const result = await client.global.health()
  return result.data ?? { healthy: false, version: "" }
}

export async function listServerProjects(client: OpencodeClient, directory?: string) {
  const result = await client.project.list(directory ? { directory } : undefined)
  return result.data ?? []
}

export async function getServerPath(client: OpencodeClient) {
  const result = await client.path.get()
  return result.data
}

export function resolveProjectWorktree(projects: Project[], directory: string) {
  const key = pathKey(directory)
  const exact = projects.find(
    (project) =>
      pathKey(project.worktree) === key || project.sandboxes?.some((sandbox) => pathKey(sandbox) === key),
  )
  if (exact) return exact.worktree
  return
}

export function resolveScopedDirectory(path: Path, directory: string) {
  // SDK path.get() may return worktree as the git root while directory is the scoped folder.
  if (path.directory) return path.directory
  return path.worktree || directory
}

export async function canonicalDirectory(ctx: ServerCtx, directory: string) {
  const dirClient = ctx.sdk.createClient({ directory, throwOnError: false })
  const path = await getServerPath(dirClient)
  if (!path?.directory && !path?.worktree) return
  return resolveScopedDirectory(path, directory)
}

/**
 * Per SDK docs, "opening" a project means scoping API calls to a directory
 * (x-opencode-directory header) and verifying the server via path.get().
 * Always prefer path.directory — never collapse to parent git worktree.
 */
export async function ensureProjectDirectory(
  ctx: ServerCtx,
  directory: string,
): Promise<{ worktree: string; path: Path } | undefined> {
  const dirClient = ctx.sdk.createClient({ directory, throwOnError: false })

  const path = await getServerPath(dirClient)
  if (!path?.directory && !path?.worktree) return

  const worktree = resolveScopedDirectory(path, directory)

  return { worktree, path }
}

export async function ensureProjectDirectoryFromUrl(
  config: OpencodeServerConfig,
  directory: string,
): Promise<{ worktree: string; path: Path; projects: Project[] } | undefined> {
  const client = createOpencodeServerClient({ ...config, directory })
  const path = await getServerPath(client)
  if (!path?.directory && !path?.worktree) return

  const globalClient = createOpencodeServerClient(config)
  const projects = await listServerProjects(globalClient)
  const worktree = resolveScopedDirectory(path, directory)

  return { worktree, path, projects }
}

export function serverConfigFromConnection(conn: ServerConnection.Any, directory?: string): OpencodeServerConfig {
  if (conn.type !== "http") {
    return { baseUrl: "http://127.0.0.1:4096", directory }
  }
  return {
    baseUrl: conn.http.url,
    username: conn.http.username,
    password: conn.http.password,
    directory,
  }
}
