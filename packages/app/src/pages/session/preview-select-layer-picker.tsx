import { Component, For, Show } from "solid-js"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon } from "@opencode-ai/ui/v2/icon"
import { formatElementSourceLabel, type PreviewElementInfo } from "@/pages/session/preview-element-select"

export const PreviewSelectLayerPicker: Component<{
  layers: PreviewElementInfo[]
  title: string
  cancelLabel: string
  onChoose: (layer: PreviewElementInfo) => void
  onCancel: () => void
}> = (props) => {
  return (
    <div class="absolute inset-x-3 bottom-3 z-20 rounded-lg border border-border-weaker-base bg-background-base shadow-lg p-3">
      <div class="flex items-center justify-between gap-2 mb-2">
        <span class="text-12-medium text-text-strong">{props.title}</span>
        <IconButtonV2
          variant="ghost"
          size="small"
          icon={<Icon name="close" />}
          aria-label={props.cancelLabel}
          onClick={props.onCancel}
        />
      </div>
      <div class="flex flex-col gap-1 max-h-48 overflow-y-auto">
        <For each={props.layers}>
          {(layer) => (
            <ButtonV2
              variant="ghost"
              size="small"
              class="justify-start h-auto py-2 px-2"
              onClick={() => props.onChoose(layer)}
            >
              <span class="text-12-regular text-text-strong truncate">
                <span class="text-text-weak">&lt;{layer.tag}&gt;</span>
                <Show when={layer.text}>
                  <span class="ml-1">{layer.text}</span>
                </Show>
              </span>
              <span class="ml-auto text-11-regular text-text-weaker truncate max-w-[45%]">
                {formatElementSourceLabel(layer.source) || layer.selector}
              </span>
            </ButtonV2>
          )}
        </For>
      </div>
    </div>
  )
}
