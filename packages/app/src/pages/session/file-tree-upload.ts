import type { DirectorySDK } from "@/context/sdk"
import { writeHostBinaryFiles } from "@/pages/session/preview-write-host-files"

const CHUNK = 0x8000

export function normalizeUploadDir(path: string) {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
}

export function joinUploadPath(dir: string, name: string) {
  const base = name.replace(/\\/g, "/").split("/").filter(Boolean).pop() || "file"
  const safe = base === "." || base === ".." ? "file" : base
  const target = normalizeUploadDir(dir)
  return target ? `${target}/${safe}` : safe
}

export async function fileToBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ""
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

export async function uploadFilesToWorkspace(input: {
  client: DirectorySDK["client"]
  directory: string
  targetDir: string
  files: File[]
}) {
  const manifest: Record<string, string> = {}
  for (const file of input.files) {
    const path = joinUploadPath(input.targetDir, file.name)
    manifest[path] = await fileToBase64(file)
  }

  await writeHostBinaryFiles({
    client: input.client,
    directory: input.directory,
    projectRoot: input.directory,
    files: manifest,
  })

  return Object.keys(manifest)
}
