import { Component, Show } from "solid-js"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { elementChipLabel, type PreviewElementSelection } from "@/pages/session/preview-element-select"

export const PreviewElementChip: Component<{
  selection: PreviewElementSelection
  removeLabel: string
  onRemove: () => void
}> = (props) => {
  const label = () => elementChipLabel(props.selection.element)
  const subtitle = () => {
    const el = props.selection.element
    const source = el.source
    if (source?.component) return `${source.framework || "component"} · ${source.component}`
    if (source?.framework) return source.framework
    return `<${el.tag}>`
  }

  return (
    <Show when={props.selection}>
      <div class="shrink-0 flex items-center gap-1.5 rounded-[6px] pl-2 pr-1 py-1 max-w-[240px] h-10 bg-background-stronger shadow-xs-border">
        <div class="shrink-0 size-3.5 rounded border border-[#0090FF] bg-[#0090FF]/15" />
        <div class="min-w-0 flex flex-col">
          <span class="text-12-medium text-text-strong truncate">{label()}</span>
          <span class="text-11-regular text-text-weak truncate">{subtitle()}</span>
        </div>
        <IconButton
          type="button"
          icon="close-small"
          variant="ghost"
          class="ml-auto size-3.5 text-text-weak hover:text-text-strong transition-all"
          onClick={(event) => {
            event.stopPropagation()
            props.onRemove()
          }}
          aria-label={props.removeLabel}
        />
      </div>
    </Show>
  )
}
