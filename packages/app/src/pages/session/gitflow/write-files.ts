import type { DirectorySDK } from "@/context/sdk"
import { writeHostTextFiles } from "@/pages/session/preview-write-host-files"

/**
 * 通过 opencode serve 的 PTY 在服务端机器写入 GitFlow 生成文件。
 * 复用预览页已有的宿主机文本写入通道。
 */
export async function writeGitflowFiles(input: {
  client: DirectorySDK["client"]
  directory: string
  projectRoot: string
  projectRelativeDir?: string
  files: Record<string, string>
}) {
  await writeHostTextFiles({
    client: input.client,
    directory: input.directory,
    projectRoot: input.projectRoot,
    projectRelativeDir: input.projectRelativeDir,
    files: input.files,
    finalizeErrorMessage: `无法写入文件 (${Object.keys(input.files).join(", ")})`,
  })
}
