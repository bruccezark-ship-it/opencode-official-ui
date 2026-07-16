import { GITHUB_API } from "./constants"

export type GitHubRepo = {
  id: number
  name: string
  fullName: string
  cloneUrl: string
  sshUrl: string
  htmlUrl: string
  description: string | null
  updatedAt: string
  private: boolean
}

type GitHubRepoResponse = {
  id: number
  name: string
  full_name: string
  clone_url: string
  ssh_url: string
  html_url: string
  description: string | null
  updated_at: string
  private: boolean
}

type GitHubUserResponse = {
  login: string
}

function mapRepo(repo: GitHubRepoResponse): GitHubRepo {
  return {
    id: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    cloneUrl: repo.clone_url,
    sshUrl: repo.ssh_url,
    htmlUrl: repo.html_url,
    description: repo.description,
    updatedAt: repo.updated_at,
    private: repo.private,
  }
}

async function githubFetch<T>(token: string, path: string): Promise<T> {
  const response = await fetch(`${GITHUB_API}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  })

  if (!response.ok) {
    const body = await response.text().catch(() => "")
    let message = body || `GitHub API error (${response.status})`
    try {
      const parsed = JSON.parse(body) as { message?: string }
      if (parsed.message) message = parsed.message
    } catch {
      // keep raw body
    }
    throw new Error(message)
  }

  return response.json() as Promise<T>
}

export async function fetchGitHubUser(token: string) {
  return githubFetch<GitHubUserResponse>(token, "/user")
}

/** Repositories the token can see (owned, collaborator, and org member). */
export async function fetchRepos(token: string) {
  const repos: GitHubRepo[] = []
  let page = 1

  while (page <= 10) {
    const batch = await githubFetch<GitHubRepoResponse[]>(
      token,
      `/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=100&page=${page}`,
    )
    if (batch.length === 0) break
    repos.push(...batch.map(mapRepo))
    if (batch.length < 100) break
    page += 1
  }

  return repos.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** @deprecated Use fetchRepos */
export const fetchPublicRepos = fetchRepos

/**
 * Prefer GitHub's SSH URL for server-side clones (uses the server's SSH key).
 * Falls back to converting the HTTPS clone URL when ssh_url is missing.
 */
export function sshCloneUrl(repo: Pick<GitHubRepo, "sshUrl" | "cloneUrl" | "fullName">) {
  const ssh = repo.sshUrl?.trim()
  if (ssh?.startsWith("git@") || ssh?.startsWith("ssh://")) return ssh

  const https = repo.cloneUrl?.trim()
  if (https) {
    try {
      const url = new URL(https)
      if (url.hostname && (url.protocol === "https:" || url.protocol === "http:")) {
        const path = url.pathname.replace(/^\/+/, "").replace(/\.git$/i, "")
        if (path) return `git@${url.hostname}:${path}.git`
      }
    } catch {
      // fall through
    }
  }

  const fullName = repo.fullName?.trim()
  if (fullName) return `git@github.com:${fullName.replace(/\.git$/i, "")}.git`
  return repo.cloneUrl
}
