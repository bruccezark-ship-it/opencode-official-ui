import { Component, createSignal, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { useLanguage } from "@/context/language"
import { useGitHubAuth } from "@/components/github/auth"
import {
  readRemoteDeploySecretsStatus,
  updateRemoteDeploySecrets,
  type RemoteDeploySecretsStatus,
} from "@/pages/session/deploy-config-remote"
import { showToast } from "@/utils/toast"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import "./settings-v2.css"

export const SettingsTencentV2: Component = () => {
  const language = useLanguage()
  const github = useGitHubAuth()

  const [draft, setDraft] = createStore({ secretId: "", secretKey: "" })
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [hydrating, setHydrating] = createSignal(true)
  const [status, setStatus] = createSignal<RemoteDeploySecretsStatus>({
    configured: false,
    profileCount: 0,
    profileNames: [],
  })

  onMount(() => {
    void refreshStatus()
  })

  async function refreshStatus() {
    setHydrating(true)
    setError(undefined)
    try {
      const pty = await github.resolvePtyContext()
      if (!pty) throw new Error(language.t("settings.tencent.ptyMissing"))

      const next = await readRemoteDeploySecretsStatus({
        client: pty.client,
        serverUrl: "",
        directory: pty.directory,
      })
      setStatus(next)
    } catch (err) {
      setStatus({ configured: false, profileCount: 0, profileNames: [] })
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setHydrating(false)
    }
  }

  async function saveSecrets() {
    const secretId = draft.secretId.trim()
    const secretKey = draft.secretKey.trim()
    if (!secretId) {
      setError(language.t("settings.tencent.needSecretId"))
      return
    }
    if (!secretKey) {
      setError(language.t("settings.tencent.needSecretKey"))
      return
    }

    setSaving(true)
    setError(undefined)
    try {
      const pty = await github.resolvePtyContext()
      if (!pty) throw new Error(language.t("settings.tencent.ptyMissing"))

      const result = await updateRemoteDeploySecrets({
        client: pty.client,
        serverUrl: "",
        directory: pty.directory,
        secretId,
        secretKey,
      })
      setDraft({ secretId: "", secretKey: "" })
      showToast({
        title: language.t("settings.tencent.saved.title"),
        description: language.t("settings.tencent.saved.description", {
          count: String(result.updated),
        }),
      })
      await refreshStatus()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const statusLabel = () => {
    if (hydrating()) return language.t("settings.tencent.status.checking")
    if (status().configured) {
      const names = status().profileNames
      if (names.length > 0) {
        return language.t("settings.tencent.status.configuredWithProfiles", {
          count: String(names.length),
          names: names.slice(0, 3).join("、") + (names.length > 3 ? "…" : ""),
        })
      }
      return language.t("settings.tencent.status.configured")
    }
    return language.t("settings.tencent.status.missing")
  }

  const canSave = () => !!draft.secretId.trim() && !!draft.secretKey.trim() && !saving()

  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("settings.tab.tencent")}</h2>
      </div>

      <div class="settings-v2-tab-body">
        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.tencent.section.credentials")}</h3>
          <SettingsListV2>
            <SettingsRowV2
              title={language.t("settings.tencent.row.status.title")}
              description={language.t("settings.tencent.row.status.description")}
            >
              <div class="text-12-regular text-text-base whitespace-nowrap">{statusLabel()}</div>
            </SettingsRowV2>

            <SettingsRowV2
              title={language.t("settings.tencent.row.secretId.title")}
              description={language.t("settings.tencent.row.secretId.description")}
            >
              <div class="flex flex-col gap-2 min-w-[240px] max-w-[360px] w-full">
                <TextInputV2
                  type="password"
                  appearance="base"
                  value={draft.secretId}
                  onInput={(event) => {
                    setDraft("secretId", event.currentTarget.value)
                    setError(undefined)
                  }}
                  placeholder={
                    status().configured
                      ? language.t("settings.tencent.placeholderUpdate")
                      : language.t("settings.tencent.secretId.placeholder")
                  }
                  spellcheck={false}
                  autocomplete="off"
                  aria-label={language.t("settings.tencent.row.secretId.title")}
                />
              </div>
            </SettingsRowV2>

            <SettingsRowV2
              title={language.t("settings.tencent.row.secretKey.title")}
              description={language.t("settings.tencent.row.secretKey.description")}
            >
              <div class="flex flex-col gap-2 min-w-[240px] max-w-[360px] w-full">
                <TextInputV2
                  type="password"
                  appearance="base"
                  value={draft.secretKey}
                  onInput={(event) => {
                    setDraft("secretKey", event.currentTarget.value)
                    setError(undefined)
                  }}
                  placeholder={
                    status().configured
                      ? language.t("settings.tencent.placeholderUpdate")
                      : language.t("settings.tencent.secretKey.placeholder")
                  }
                  spellcheck={false}
                  autocomplete="off"
                  aria-label={language.t("settings.tencent.row.secretKey.title")}
                />
                <Show when={error()}>
                  <div class="text-12-regular text-text-critical-base whitespace-pre-wrap break-all">{error()}</div>
                </Show>
                <div class="flex flex-wrap items-center gap-2 justify-end">
                  <ButtonV2
                    type="button"
                    variant="outline"
                    size="small"
                    disabled={hydrating() || saving()}
                    onClick={() => void refreshStatus()}
                  >
                    {hydrating()
                      ? language.t("settings.tencent.status.checking")
                      : language.t("settings.tencent.refresh")}
                  </ButtonV2>
                  <ButtonV2
                    type="button"
                    variant="neutral"
                    size="small"
                    disabled={!canSave()}
                    onClick={() => void saveSecrets()}
                  >
                    {saving()
                      ? language.t("settings.tencent.saving")
                      : status().configured
                        ? language.t("settings.tencent.update")
                        : language.t("settings.tencent.save")}
                  </ButtonV2>
                </div>
              </div>
            </SettingsRowV2>
          </SettingsListV2>
        </div>
      </div>
    </>
  )
}
