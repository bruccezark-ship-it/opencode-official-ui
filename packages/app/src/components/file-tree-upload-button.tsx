import { createSignal } from "solid-js"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { Tooltip } from "@opencode-ai/ui/tooltip"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { DialogSelectWorkspaceDirectory } from "@/components/dialog-select-workspace-directory"
import { useFile } from "@/context/file"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { normalizeUploadDir, uploadFilesToWorkspace } from "@/pages/session/file-tree-upload"
import { showToast } from "@/utils/toast"

/**
 * Upload button for the file-tree header: pick a workspace directory, then any files.
 */
export function FileTreeUploadButton() {
  const dialog = useDialog()
  const file = useFile()
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useSDK()
  const [uploading, setUploading] = createSignal(false)
  let inputRef: HTMLInputElement | undefined
  let pendingDir = ""

  const refreshTarget = async (targetDir: string) => {
    const dir = normalizeUploadDir(targetDir)
    await file.tree.refresh(dir)
    if (!dir) return
    const parent = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : ""
    await file.tree.refresh(parent)
    file.tree.expand(dir)
  }

  const upload = async (targetDir: string, files: File[]) => {
    if (files.length === 0) return
    setUploading(true)
    try {
      const written = await uploadFilesToWorkspace({
        client: sdk().client,
        directory: sdk().directory,
        targetDir,
        files,
      })
      await refreshTarget(targetDir)
      showToast({
        variant: "success",
        title: language.t("session.files.upload.success.title"),
        description: language.t("session.files.upload.success.description", {
          count: written.length,
          path: targetDir || language.t("dialog.directory.root"),
        }),
      })
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("session.files.upload.failed.title"),
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setUploading(false)
    }
  }

  const pickFiles = (targetDir: string) => {
    if (platform.openAttachmentPickerDialog) {
      const collected: File[] = []
      void platform
        .openAttachmentPickerDialog(
          {
            title: language.t("session.files.upload"),
            multiple: true,
            defaultPath: sdk().directory,
          },
          async (picked) => {
            collected.push(picked)
          },
        )
        .then(() => upload(targetDir, collected))
        .catch((error) => {
          showToast({
            variant: "error",
            title: language.t("session.files.upload.failed.title"),
            description: error instanceof Error ? error.message : String(error),
          })
        })
      return
    }

    pendingDir = targetDir
    inputRef?.click()
  }

  const start = () => {
    if (uploading()) return
    dialog.show(() => <DialogSelectWorkspaceDirectory onSelect={pickFiles} />)
  }

  return (
    <>
      <input
        ref={(el) => (inputRef = el)}
        type="file"
        multiple
        class="hidden"
        onChange={(event) => {
          const list = event.currentTarget.files
          const files = list ? Array.from(list) : []
          event.currentTarget.value = ""
          const dir = pendingDir
          pendingDir = ""
          void upload(dir, files)
        }}
      />
      <Tooltip value={language.t("session.files.upload")} placement="bottom" gutter={8}>
        <IconButton
          icon="cloud-upload"
          variant="ghost"
          size="small"
          disabled={uploading()}
          aria-label={language.t("session.files.upload")}
          onClick={start}
        />
      </Tooltip>
    </>
  )
}
