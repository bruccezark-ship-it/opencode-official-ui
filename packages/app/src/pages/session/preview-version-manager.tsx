import { DateTime } from "luxon"
import { createMemo, createSignal, For, Show } from "solid-js"
import { Popover } from "@kobalte/core/popover"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { Icon } from "@opencode-ai/ui/v2/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"
import { useLanguage } from "@/context/language"
import type { GitVersionEntry } from "@/pages/session/preview-git-versions"

export function PreviewVersionManager(props: {
  isGit: () => boolean
  loading: () => boolean
  initializing: () => boolean
  resetting: () => boolean
  versions: () => GitVersionEntry[]
  open: () => boolean
  onOpenChange: (open: boolean) => void
  onInitGit: () => void
  onRefresh: () => void
  onSelectVersion: (entry: GitVersionEntry) => void
}) {
  const language = useLanguage()
  const [expanded, setExpanded] = createSignal(true)

  const sortedVersions = createMemo(() =>
    [...props.versions()].sort((a, b) => b.at - a.at || b.version - a.version),
  )

  return (
    <Popover open={props.open()} onOpenChange={props.onOpenChange} gutter={8} placement="bottom-end">
      <TooltipV2 value={language.t("session.preview.versionManager.title")}>
        <Popover.Trigger
          as={IconButtonV2}
          variant={props.open() ? "contrast" : "ghost"}
          size="small"
          icon={<Icon name="branch" />}
          aria-label={language.t("session.preview.versionManager.title")}
          aria-expanded={props.open()}
        />
      </TooltipV2>
      <Popover.Portal>
        <Popover.Content
          data-component="preview-version-manager"
          class="z-50 flex w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden rounded-lg border border-border-weaker-base bg-background-base shadow-[var(--v2-elevation-raised)]"
        >
          <div class="flex items-center justify-between gap-2 border-b border-border-weaker-base px-3 py-2">
            <span class="text-13-medium text-text-strong">{language.t("session.preview.versionManager.title")}</span>
            <Show when={props.isGit()}>
              <IconButtonV2
                variant="ghost-muted"
                size="small"
                icon={<Icon name="reset" />}
                aria-label={language.t("session.preview.versionManager.refresh")}
                disabled={props.loading() || props.resetting()}
                onClick={() => props.onRefresh()}
              />
            </Show>
          </div>

          <Show
            when={props.isGit()}
            fallback={
              <div class="flex flex-col gap-3 px-3 py-3">
                <p class="text-12-regular text-text-weak">
                  {language.t("session.preview.versionManager.initDescription")}
                </p>
                <ButtonV2
                  variant="contrast"
                  size="small"
                  class="w-full"
                  disabled={props.initializing()}
                  onClick={() => props.onInitGit()}
                >
                  {props.initializing()
                    ? language.t("session.preview.versionManager.initLoading")
                    : language.t("session.preview.versionManager.initAction")}
                </ButtonV2>
              </div>
            }
          >
            <button
              type="button"
              class="flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-v2-background-bg-subtle"
              onClick={() => setExpanded((value) => !value)}
            >
              <span class="text-12-regular text-text-base">
                {language.t("session.preview.versionManager.listTitle", { count: sortedVersions().length })}
              </span>
              <Icon name="chevron-down" classList={{ "rotate-180": expanded() }} />
            </button>
            <Show when={expanded()}>
              <div class="max-h-64 overflow-y-auto border-t border-border-weaker-base">
                <Show
                  when={!props.loading()}
                  fallback={
                    <div class="px-3 py-3 text-12-regular text-text-weak">
                      {language.t("session.preview.versionManager.loading")}
                    </div>
                  }
                >
                  <Show
                    when={sortedVersions().length > 0}
                    fallback={
                      <div class="px-3 py-3 text-12-regular text-text-weak">
                        {language.t("session.preview.versionManager.empty")}
                      </div>
                    }
                  >
                    <For each={sortedVersions()}>
                      {(entry) => (
                        <button
                          type="button"
                          class="flex w-full flex-col gap-0.5 border-b border-border-weaker-base px-3 py-2 text-left last:border-b-0 hover:bg-v2-background-bg-subtle disabled:opacity-50"
                          disabled={props.resetting()}
                          onClick={() => props.onSelectVersion(entry)}
                        >
                          <span class="truncate text-13-medium text-text-strong">
                            {language.t("session.preview.versionManager.versionLabel", { version: entry.version })}
                          </span>
                          <span class="truncate text-12-regular text-text-base">{entry.subject || language.t("session.preview.versionManager.noSummary")}</span>
                          <span class="text-11-regular text-text-weak">
                            {DateTime.fromSeconds(entry.at)
                              .setLocale(language.intl())
                              .toLocaleString(DateTime.DATETIME_MED)}
                          </span>
                        </button>
                      )}
                    </For>
                  </Show>
                </Show>
              </div>
            </Show>
          </Show>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )
}
