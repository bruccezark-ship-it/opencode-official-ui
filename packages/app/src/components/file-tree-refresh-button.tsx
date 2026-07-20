import { createSignal } from "solid-js"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { Tooltip } from "@opencode-ai/ui/tooltip"
import { useFile } from "@/context/file"
import { useLanguage } from "@/context/language"

/** Refresh button for the file-tree header — reloads the tree and open file contents. */
export function FileTreeRefreshButton() {
  const file = useFile()
  const language = useLanguage()
  const [refreshing, setRefreshing] = createSignal(false)

  const refresh = () => {
    if (refreshing()) return
    setRefreshing(true)
    void file.tree
      .refreshAll()
      .catch(() => {})
      .finally(() => setRefreshing(false))
  }

  return (
    <Tooltip value={language.t("session.files.refresh")} placement="bottom" gutter={8}>
      <IconButton
        icon="reset"
        variant="ghost"
        size="small"
        disabled={refreshing()}
        aria-label={language.t("session.files.refresh")}
        onClick={refresh}
      />
    </Tooltip>
  )
}
