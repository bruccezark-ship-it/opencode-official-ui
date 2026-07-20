import { useDialog } from "@opencode-ai/ui/context/dialog"
import { Dialog } from "@opencode-ai/ui/dialog"
import { FileIcon } from "@opencode-ai/ui/file-icon"
import { List } from "@opencode-ai/ui/list"
import { getDirectory, getFilename } from "@opencode-ai/core/util/path"
import { useFile } from "@/context/file"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { normalizeUploadDir } from "@/pages/session/file-tree-upload"

type Row = {
  path: string
  search: string
}

function toRow(path: string): Row {
  const normalized = normalizeUploadDir(path)
  const name = getFilename(normalized) || normalized
  const parent = getDirectory(normalized)
  return {
    path: normalized,
    search: [normalized, name, parent].filter(Boolean).join("\n"),
  }
}

/**
 * Pick a directory relative to the current workspace (file tree root).
 * Selecting an item confirms that directory as the upload target.
 */
export function DialogSelectWorkspaceDirectory(props: {
  title?: string
  onSelect: (relativeDir: string) => void
}) {
  const dialog = useDialog()
  const file = useFile()
  const language = useLanguage()
  const sdk = useSDK()

  const rootRow = (): Row => ({
    path: "",
    search: [language.t("dialog.directory.root"), ".", "/"].join("\n"),
  })

  const items = async (query: string) => {
    const text = query.trim()
    if (!text) {
      const loaded = file.tree.state("")?.loaded
      if (!loaded) await file.tree.list("")
      const dirs = file.tree
        .children("")
        .filter((node) => node.type === "directory")
        .map((node) => toRow(node.path))
      return [rootRow(), ...dirs]
    }

    const found = await sdk()
      .client.find.files({ query: text, type: "directory", limit: 50 })
      .then((result) => result.data ?? [])
      .catch(() => [] as string[])

    const rows = found.map((path) => toRow(file.normalize(path))).filter((row) => row.path)
    const unique = new Map<string, Row>()
    unique.set("", rootRow())
    for (const row of rows) unique.set(row.path, row)
    return [...unique.values()]
  }

  function resolve(path: string) {
    props.onSelect(normalizeUploadDir(path))
    dialog.close()
  }

  return (
    <Dialog title={props.title ?? language.t("session.files.upload.selectDirectory")} class="pt-3 pb-0 !max-h-[480px]">
      <List
        class="px-3"
        search={{
          placeholder: language.t("dialog.directory.search.placeholder"),
          autofocus: true,
        }}
        emptyMessage={language.t("dialog.directory.empty")}
        loadingMessage={language.t("common.loading")}
        items={items}
        key={(row) => row.path || "__root__"}
        filterKeys={["search"]}
        onSelect={(row) => {
          if (!row) return
          resolve(row.path)
        }}
      >
        {(row) => {
          if (!row.path) {
            return (
              <div class="w-full flex items-center gap-x-3 rounded-md">
                <FileIcon node={{ path: ".", type: "directory" }} class="shrink-0 size-4" />
                <span class="text-14-regular text-text-strong">{language.t("dialog.directory.root")}</span>
              </div>
            )
          }
          return (
            <div class="w-full flex items-center gap-x-3 rounded-md min-w-0">
              <FileIcon node={{ path: row.path, type: "directory" }} class="shrink-0 size-4" />
              <div class="flex items-center text-14-regular min-w-0">
                <span class="text-text-weak whitespace-nowrap overflow-hidden overflow-ellipsis truncate min-w-0">
                  {getDirectory(row.path)}
                </span>
                <span class="text-text-strong whitespace-nowrap">{getFilename(row.path)}</span>
                <span class="text-text-weak whitespace-nowrap">/</span>
              </div>
            </div>
          )
        }}
      </List>
    </Dialog>
  )
}
