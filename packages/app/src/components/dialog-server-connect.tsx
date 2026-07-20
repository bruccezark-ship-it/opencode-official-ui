import { Button } from "@opencode-ai/ui/button"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { Dialog } from "@opencode-ai/ui/dialog"
import { TextField } from "@opencode-ai/ui/text-field"
import { batch, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerAuth } from "@/context/server-auth"
import { normalizeServerUrl, ServerConnection, useServer } from "@/context/server"
import { useCheckServerHealth } from "@/utils/server-health"

const DEFAULT_USERNAME = "opencode"

export function DialogServerConnect(props: { onConnected?: () => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const platform = usePlatform()
  const server = useServer()
  const global = useGlobal()
  const auth = useServerAuth()
  const checkServerHealth = useCheckServerHealth()

  const [store, setStore] = createStore({
    url: "",
    username: DEFAULT_USERNAME,
    password: "",
    error: "",
    busy: false,
    showPassword: false,
  })

  const keyDown = (event: KeyboardEvent) => {
    event.stopPropagation()
    if (event.key === "Escape") {
      event.preventDefault()
      dialog.close()
      return
    }
    if (event.key !== "Enter" || event.isComposing || store.busy) return
    event.preventDefault()
    void submit()
  }

  const submit = async () => {
    const normalized = normalizeServerUrl(store.url)
    if (!normalized) {
      setStore("error", language.t("dialog.server.add.error"))
      return
    }
    if (!store.password.trim()) {
      setStore("error", language.t("dialog.server.login.passwordRequired"))
      return
    }

    setStore({ busy: true, error: "" })

    const http: ServerConnection.HttpBase = {
      url: normalized,
      username: store.username.trim() || DEFAULT_USERNAME,
      password: store.password,
    }

    const result = await checkServerHealth(http)
    if (!result.healthy) {
      setStore({
        busy: false,
        error: result.unauthorized
          ? language.t("dialog.server.login.error")
          : language.t("dialog.server.add.error"),
      })
      return
    }

    const conn: ServerConnection.Http = {
      type: "http",
      http,
    }

    // Drop any guest-era SDK (no credentials) before flipping connected so the
    // next ensureServerCtx builds an authenticated client immediately.
    batch(() => {
      global.invalidateServerContexts()
      server.add(conn, { activate: true })
      auth.connect()
    })
    await platform.setDefaultServer?.(ServerConnection.key(conn))
    setStore("busy", false)
    dialog.close()
    props.onConnected?.()
  }

  return (
    <Dialog title={language.t("dialog.server.connect.title")} description={language.t("dialog.server.connect.description")}>
      <div class="flex flex-1 min-h-0 flex-col px-5 pb-5">
        <div class="bg-surface-base rounded-md p-5 flex flex-col gap-3">
          <TextField
            type="text"
            label={language.t("dialog.server.add.url")}
            placeholder={language.t("dialog.server.add.placeholder")}
            value={store.url}
            autofocus
            validationState={store.error ? "invalid" : "valid"}
            error={store.error}
            disabled={store.busy}
            onChange={(value) => setStore({ url: value, error: "" })}
            onKeyDown={keyDown}
          />
          <TextField
            type="text"
            label={language.t("dialog.server.login.username")}
            placeholder={language.t("dialog.server.add.usernamePlaceholder")}
            value={store.username}
            disabled={store.busy}
            onChange={(value) => setStore({ username: value, error: "" })}
            onKeyDown={keyDown}
          />
          <TextField
            type={store.showPassword ? "text" : "password"}
            label={language.t("dialog.server.login.password")}
            placeholder={language.t("dialog.server.add.passwordPlaceholder")}
            value={store.password}
            disabled={store.busy}
            onChange={(value) => setStore({ password: value, error: "" })}
            onKeyDown={keyDown}
          />
          <button
            type="button"
            class="self-start text-12-regular text-text-weak hover:text-text-base"
            disabled={store.busy}
            onClick={() => setStore("showPassword", !store.showPassword)}
          >
            {store.showPassword
              ? language.t("dialog.server.login.hidePassword")
              : language.t("dialog.server.login.showPassword")}
          </button>
        </div>
        <div class="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="large" disabled={store.busy} onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button variant="primary" size="large" disabled={store.busy} onClick={() => void submit()}>
            <Show when={!store.busy} fallback={language.t("dialog.server.add.checking")}>
              {language.t("dialog.server.login.button")}
            </Show>
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

export function showServerConnectDialog(dialog: ReturnType<typeof useDialog>, onConnected?: () => void) {
  dialog.show(() => <DialogServerConnect onConnected={onConnected} />)
}
