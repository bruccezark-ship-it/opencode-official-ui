import type { OpencodeClient, Project } from "@opencode-ai/sdk/v2/client"
import type { LocalProject } from "@/context/layout"
import {
  DEFAULT_PROJECTS_FOLDER,
  readProjectsFolderFromServer,
  resolveProjectsFolderPtyDirectory,
  writeProjectsFolderToServer,
} from "@/pages/projects-folder-server"
import { normalizeProjectsFolder } from "@/pages/home-project-create"

export async function syncProjectsFolderFromServer(input: {
  client: OpencodeClient
  homedir?: string
  projects: LocalProject[]
  serverProjects?: Project[]
  fallbackDirectory?: string
  /** Current local draft — if different from saved, remote will not overwrite it. */
  draft?: string
  saved: string
  setProjectsFolder: (value: string) => void
}) {
  const directory = resolveProjectsFolderPtyDirectory({
    homedir: input.homedir,
    projects: input.projects,
    serverProjects: input.serverProjects,
    fallbackDirectory: input.fallbackDirectory,
  })
  if (!directory) return

  const remote = await readProjectsFolderFromServer({
    client: input.client,
    directory,
  })
  if (!remote) return

  input.setProjectsFolder(remote)

  const draft = input.draft
  if (
    draft !== undefined &&
    normalizeProjectsFolder(draft) !== normalizeProjectsFolder(input.saved)
  ) {
    // Keep in-progress edits; still refresh the saved cache above.
    return
  }

  return remote
}

export async function saveProjectsFolderToServer(input: {
  client: OpencodeClient
  homedir?: string
  projects: LocalProject[]
  serverProjects?: Project[]
  fallbackDirectory?: string
  projectsFolder: string
  setProjectsFolder: (value: string) => void
}) {
  const projectsFolder = normalizeProjectsFolder(input.projectsFolder)
  const directory = resolveProjectsFolderPtyDirectory({
    homedir: input.homedir,
    projects: input.projects,
    serverProjects: input.serverProjects,
    projectsFolder,
    fallbackDirectory: input.fallbackDirectory,
  })
  if (!directory) throw new Error("missingPtyDirectory")

  const saved = await writeProjectsFolderToServer({
    client: input.client,
    directory,
    projectsFolder,
  })
  input.setProjectsFolder(saved)
  return saved
}

export { DEFAULT_PROJECTS_FOLDER }
