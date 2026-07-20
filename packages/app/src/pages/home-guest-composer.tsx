import { createSignal } from "solid-js"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { Icon } from "@opencode-ai/ui/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { HomeComposerView } from "@/components/home-composer-view"
import { showServerConnectDialog } from "@/components/dialog-server-connect"
import { useLanguage } from "@/context/language"

/** Home composer shown before the user has connected to a server. */
export function HomeGuestComposer() {
  const language = useLanguage()
  const dialog = useDialog()
  const [text, setText] = createSignal("")
  let inputRef: HTMLTextAreaElement | undefined

  const send = () => {
    if (!text().trim()) return
    showServerConnectDialog(dialog)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
    event.preventDefault()
    send()
  }

  return (
    <div class="m-2 flex min-h-0 w-full flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]">
      <HomeComposerView title={language.t("home.hero.title")} subtitle={language.t("home.hero.subtitle")}>
        <form
          data-component="session-new-composer"
          class="group/prompt-input flex min-h-[96px] w-full flex-col rounded-xl border border-transparent bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]"
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        >
          <textarea
            ref={(el) => {
              inputRef = el
              requestAnimationFrame(() => inputRef?.focus())
            }}
            rows={3}
            class="min-h-20 w-full resize-none bg-transparent px-4 pt-3 pb-2 text-[15px] leading-6 text-v2-text-text-base outline-none placeholder:text-v2-text-text-muted [font-weight:440]"
            placeholder={language.t("prompt.placeholder.simple")}
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
            onKeyDown={onKeyDown}
          />
          <div class="flex items-center justify-end gap-1 px-2 pb-2">
            <IconButtonV2
              type="submit"
              variant={text().trim() ? "contrast" : "ghost-muted"}
              size="large"
              class="size-7! shrink-0"
              icon={<Icon name="arrow-up" size="small" />}
              disabled={!text().trim()}
              aria-label={language.t("prompt.action.send")}
            />
          </div>
        </form>
      </HomeComposerView>
    </div>
  )
}
