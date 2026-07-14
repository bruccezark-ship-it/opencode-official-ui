import { Component, Show } from "solid-js"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { elementChipLabel, type PreviewElementSelection } from "@/pages/session/preview-element-select"
import { formatLocSpanLabel, locSpanFromSource } from "@/pages/session/preview-source-map"

export const PreviewElementChip: Component<{
  selection: PreviewElementSelection
  removeLabel: string
  onRemove: () => void
  onJump?: (selection: PreviewElementSelection) => void
}> = (props) => {
  const loc = () => props.selection.loc ?? locSpanFromSource(props.selection.element.source)
  const label = () => {
    const fromLoc = formatLocSpanLabel(loc())
    if (fromLoc) return fromLoc
    return elementChipLabel(props.selection.element)
  }
  const subtitle = () => {
    const el = props.selection.element
    const source = el.source
    const confidence = loc()?.confidence
    if (confidence && source?.component) {
      return `${confidence} · ${source.framework || "component"} · ${source.component}`
    }
    if (confidence) return confidence
    if (source?.component) return `${source.framework || "component"} · ${source.component}`
    if (source?.framework) return source.framework
    return `<${el.tag}>`
  }

  return (
    <Show when={props.selection}>
      <div
        class="shrink-0 flex items-center gap-1.5 rounded-[6px] pl-2 pr-1 py-1 max-w-[240px] h-10 bg-background-stronger shadow-xs-border cursor-pointer"
        role="button"
        tabIndex={0}
        onClick={() => props.onJump?.(props.selection)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault()
            props.onJump?.(props.selection)
          }
        }}
      >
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
