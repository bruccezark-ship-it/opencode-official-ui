import type { DirectorySDK } from "@/context/sdk"
import { formatServerError } from "@/utils/server-errors"

const PREVIEW_WRITE_PTY_TITLE = "__opencode_preview_write__"
const HOST_BINARY_TEMP_DIR = ".opencode-host-write"
const HOST_TEXT_TEMP_DIR = ".opencode-preview-select"
/** Fast enough to notice exits without drowning the server in GETs. */
const POLL_INTERVAL_MS = 100
const MAX_WAIT_MS = 120_000
/**
 * Keep under common ARG_MAX / cmdline limits (aligned with deploy-cli-bootstrap).
 * Previously 1200 — each chunk spawned a full PTY lifecycle, so uploads felt minutes-long.
 */
const CHUNK_SIZE = 24_000
const PTY_MISSING_GRACE_MS = 300

export function normalizeDeployDirectory(path: string) {
  return path.replace(/\\/g, "/").replace(/\/+$/, "")
}

/**
 * Preview select writes/reads relative to the git worktree when present.
 * Non-git projects often report worktree as "" or "/" (filesystem root) — treat those
 * as invalid and fall back to the session directory so inject lands in the project.
 */
export function resolvePreviewWorktree(pathWorktree: string | undefined, directory: string) {
  const trimmed = pathWorktree?.trim()
  if (!trimmed) return directory

  const worktree = normalizeDeployDirectory(trimmed)
  const dir = normalizeDeployDirectory(directory)
  // "/" and Windows drive roots (e.g. "D:") are ancestors of every absolute path
  // but are never a real project root for preview inject writes.
  if (!worktree || worktree === "/" || /^[A-Za-z]:$/.test(worktree)) return directory
  if (dir === worktree) return trimmed
  if (dir.startsWith(`${worktree}/`)) return trimmed
  return directory
}

function normalizeDeployPath(path: string) {
  return normalizeDeployDirectory(path)
}

function normalizeRelativePath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\/+/, "")
}

export function resolveServeProjectRoot(
  directory: string,
  projectRoot: string,
  projectRelativeDir?: string,
) {
  const serveDirectory = normalizeDeployPath(directory)
  const relative = projectRelativeDir?.replace(/^\/+|\/+$/g, "")
  if (relative) return `${serveDirectory}/${relative}`

  const normalizedRoot = normalizeDeployPath(projectRoot)
  if (normalizedRoot === serveDirectory) return serveDirectory
  return normalizedRoot
}

async function waitForPtyExit(client: DirectorySDK["client"], ptyId: string, directory: string) {
  const started = Date.now()

  while (Date.now() - started < MAX_WAIT_MS) {
    const response = await client.pty.get({ ptyID: ptyId, directory }).catch(() => undefined)
    const info = response?.data

    if (!info) {
      if (Date.now() - started >= PTY_MISSING_GRACE_MS) return { exitCode: 0 }
    } else if (info.status === "exited") {
      return { exitCode: info.exitCode ?? 0 }
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }

  await client.pty.remove({ ptyID: ptyId, directory }).catch(() => {})
  throw new Error("写入文件超时")
}

function utf8ToBase64(content: string) {
  const bytes = new TextEncoder().encode(content)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function splitPayload(value: string) {
  const chunks: string[] = []
  for (let i = 0; i < value.length; i += CHUNK_SIZE) {
    chunks.push(value.slice(i, i + CHUNK_SIZE))
  }
  return chunks.length > 0 ? chunks : [""]
}

function buildBinaryManifest(files: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(files).map(([path, base64]) => [normalizeRelativePath(path), base64]),
  )
}

function buildTextManifest(files: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(files).map(([path, content]) => [normalizeRelativePath(path), utf8ToBase64(content)]),
  )
}

function buildRootedScript(projectRoot: string, body: string) {
  return [
    'const fs=require("fs")',
    'const path=require("path")',
    `const ROOT=${JSON.stringify(normalizeDeployPath(projectRoot))}`,
    body,
  ].join(";")
}

function pathExpr(tempDir: string, name: string) {
  return `path.join(ROOT, ${JSON.stringify(`${tempDir}/${name}`)})`
}

async function runPtyScript(input: {
  client: DirectorySDK["client"]
  directory: string
  script: string
  errorMessage: string
}) {
  const directory = input.directory
  const created = await input.client.pty
    .create({
      directory,
      command: "node",
      args: ["-e", input.script],
      title: PREVIEW_WRITE_PTY_TITLE,
    })
    .catch((error) => {
      throw new Error(`${input.errorMessage}: ${formatServerError(error)}`)
    })

  const pty = created?.data
  if (!pty) throw new Error(input.errorMessage)

  const exit = await waitForPtyExit(input.client, pty.id, directory)
  await input.client.pty.remove({ ptyID: pty.id, directory }).catch(() => {})

  if (exit.exitCode !== 0 && exit.exitCode !== undefined) {
    throw new Error(`${input.errorMessage} (exit ${exit.exitCode})`)
  }
}

async function writeHostManifest(input: {
  client: DirectorySDK["client"]
  directory: string
  projectRoot: string
  projectRelativeDir?: string
  manifest: Record<string, string>
  tempDirPrefix: string
  finalizeErrorMessage: string
  textEncoding?: "utf8" | "binary"
}) {
  const serveProjectRoot = resolveServeProjectRoot(
    input.directory,
    input.projectRoot,
    input.projectRelativeDir,
  )
  if (normalizeDeployPath(serveProjectRoot) === "/") {
    throw new Error("拒绝写入文件系统根目录（worktree 无效，请使用项目目录）")
  }
  const sessionId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const tempDir = `${input.tempDirPrefix}/${sessionId}`
  // Write the JSON manifest as UTF-8 chunks (no outer base64) — ~33% less payload and fewer PTYs.
  const manifestPayload = JSON.stringify(input.manifest)
  const chunks = splitPayload(manifestPayload)

  await runPtyScript({
    client: input.client,
    directory: input.directory,
    script: buildRootedScript(
      serveProjectRoot,
      `fs.mkdirSync(path.join(ROOT, ${JSON.stringify(tempDir)}), { recursive: true })`,
    ),
    errorMessage: "无法在 opencode serve 上准备写入目录",
  })

  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index]!
    const payloadPath = pathExpr(tempDir, "manifest.json")
    const script =
      index === 0
        ? buildRootedScript(serveProjectRoot, `fs.writeFileSync(${payloadPath}, ${JSON.stringify(chunk)})`)
        : buildRootedScript(serveProjectRoot, `fs.appendFileSync(${payloadPath}, ${JSON.stringify(chunk)})`)

    await runPtyScript({
      client: input.client,
      directory: input.directory,
      script,
      errorMessage: "无法上传生成文件到 opencode serve",
    })
  }

  const writeEncoding = input.textEncoding === "utf8" ? ', "utf8"' : ""
  const finalizeScript = buildRootedScript(
    serveProjectRoot,
    [
      `const raw=fs.readFileSync(${pathExpr(tempDir, "manifest.json")}, "utf8")`,
      "const manifest=JSON.parse(raw)",
      "for (const [rel, encoded] of Object.entries(manifest)) {",
      "  const full=path.join(ROOT, rel)",
      "  fs.mkdirSync(path.dirname(full), { recursive: true })",
      `  fs.writeFileSync(full, Buffer.from(encoded, "base64")${writeEncoding})`,
      "}",
      `fs.rmSync(path.join(ROOT, ${JSON.stringify(tempDir)}), { recursive: true, force: true })`,
    ].join(";"),
  )

  await runPtyScript({
    client: input.client,
    directory: input.directory,
    script: finalizeScript,
    errorMessage: input.finalizeErrorMessage,
  })
}

export async function writeHostBinaryFiles(input: {
  client: DirectorySDK["client"]
  directory: string
  projectRoot: string
  projectRelativeDir?: string
  files: Record<string, string>
}) {
  await writeHostManifest({
    client: input.client,
    directory: input.directory,
    projectRoot: input.projectRoot,
    projectRelativeDir: input.projectRelativeDir,
    manifest: buildBinaryManifest(input.files),
    tempDirPrefix: HOST_BINARY_TEMP_DIR,
    finalizeErrorMessage: `无法写入文件 (${Object.keys(input.files).join(", ")})`,
  })
}

export async function writeHostTextFiles(input: {
  client: DirectorySDK["client"]
  directory: string
  projectRoot: string
  projectRelativeDir?: string
  files: Record<string, string>
  finalizeErrorMessage?: string
}) {
  await writeHostManifest({
    client: input.client,
    directory: input.directory,
    projectRoot: input.projectRoot,
    projectRelativeDir: input.projectRelativeDir,
    manifest: buildTextManifest(input.files),
    tempDirPrefix: HOST_TEXT_TEMP_DIR,
    finalizeErrorMessage: input.finalizeErrorMessage ?? "preview-select-deploy-finalize",
    textEncoding: "utf8",
  })
}
