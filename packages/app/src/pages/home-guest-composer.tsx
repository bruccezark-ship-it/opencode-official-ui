import { batch, createSignal, Show } from "solid-js"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { Icon } from "@opencode-ai/ui/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { HomeComposerView } from "@/components/home-composer-view"
import { showServerConnectDialog } from "@/components/dialog-server-connect"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerAuth } from "@/context/server-auth"
import { normalizeServerUrl, ServerConnection, useServer } from "@/context/server"
import { useGlobal } from "@/context/global"
import { checkServerHealth } from "@/utils/server-health"

/** Home composer shown before the user has connected to a server. */
export function HomeGuestComposer() {
  const language = useLanguage()
  const dialog = useDialog()
  const server = useServer()
  const platform = usePlatform()
  const auth = useServerAuth()
  const global = useGlobal()
  const [text, setText] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  let inputRef: HTMLTextAreaElement | undefined

  const preferredServer = () => {
    const origin = normalizeServerUrl(typeof location !== "undefined" ? location.origin : "")
    return (
      (origin && server.list.find((conn) => normalizeServerUrl(conn.http.url) === origin)) ||
      server.list.find((conn) => ServerConnection.local(conn)) ||
      server.current
    )
  }

  const tryConnect = async (opts?: { openDialogOnFail?: boolean }) => {
    const conn = preferredServer()
    if (!conn) {
      showServerConnectDialog(dialog)
      return false
    }

    setBusy(true)
    setError("")
    try {
      const key = ServerConnection.key(conn)
      if (server.key !== key) server.setActive(key)

      const result = await checkServerHealth(conn.http, platform.fetch ?? globalThis.fetch, {
        timeoutMs: 5_000,
        retryCount: 1,
      })

      if (result.healthy) {
        batch(() => {
          global.invalidateServerContexts()
          auth.connect()
        })
        return true
      }

      if (result.unauthorized || opts?.openDialogOnFail !== false) {
        showServerConnectDialog(dialog)
        return false
      }

      setError(language.t("dialog.server.add.error"))
      return false
    } finally {
      setBusy(false)
    }
  }

  const send = () => {
    if (!text().trim() || busy()) return
    void tryConnect({ openDialogOnFail: true })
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
            disabled={busy()}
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
              disabled={!text().trim() || busy()}
              aria-label={language.t("prompt.action.send")}
            />
          </div>
        </form>
        <Show when={error()}>
          <div class="mt-3 flex flex-col items-start gap-2 px-1">
            <div class="text-12-regular text-text-critical-base">{error()}</div>
            <ButtonV2
              size="small"
              variant="outline"
              disabled={busy()}
              onClick={() => void tryConnect({ openDialogOnFail: true })}
            >
              {language.t("dialog.server.login.button")}
            </ButtonV2>
          </div>
        </Show>
      </HomeComposerView>
    </div>
  )
}
