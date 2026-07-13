import { DateTime } from "luxon"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"
import { useLanguage } from "@/context/language"

export type SessionTurnVersionCardProps = {
  title: string
  version: number
  completedAt: number
  marked: boolean
  disabled?: { preview?: boolean; restore?: boolean; mark?: boolean }
  loading?: { preview?: boolean; restore?: boolean }
  previewActive?: boolean
  hasFileChanges?: boolean
  onMark: () => void
  onPreview: () => void
  onRestore: () => void
}

export function SessionTurnVersionCard(props: SessionTurnVersionCardProps) {
  const language = useLanguage()

  const displayTitle = () => props.title || language.t("session.turnVersion.untitled", { version: props.version })

  const completedLabel = () => {
    const value = DateTime.fromMillis(props.completedAt).setLocale(language.intl())
    return language.t("session.turnVersion.versionAt", {
      version: props.version,
      time: value.toLocaleString(DateTime.DATETIME_MED),
    })
  }

  const previewTooltip = () => {
    if (props.disabled?.preview) return language.t("session.turnVersion.previewDisabled")
    if (!props.hasFileChanges) return language.t("session.turnVersion.previewNoChanges")
    return props.previewActive ? language.t("session.turnVersion.previewActive") : language.t("session.turnVersion.preview")
  }

  const restoreTooltip = () =>
    props.disabled?.restore
      ? language.t("session.turnVersion.restoreDisabled")
      : language.t("session.turnVersion.restore")

  return (
    <div
      data-component="session-turn-version-card"
      class="flex items-center justify-between gap-3 rounded-lg bg-v2-background-bg-subtle px-3 py-2.5"
    >
      <div class="min-w-0 flex-1">
        <div class="truncate text-14-medium text-text-strong">{displayTitle()}</div>
        <div class="truncate text-12-regular text-text-weak">{completedLabel()}</div>
      </div>
      <div class="flex shrink-0 items-center gap-0.5">
        <TooltipV2 value={props.marked ? language.t("session.turnVersion.unmark") : language.t("session.turnVersion.mark")}>
          <IconButtonV2
            icon={<IconV2 name="bookmark" />}
            variant="ghost-muted"
            size="large"
            disabled={props.disabled?.mark}
            state={props.marked ? "pressed" : undefined}
            class={props.marked ? "text-v2-accent-blue-base" : undefined}
            aria-label={props.marked ? language.t("session.turnVersion.unmark") : language.t("session.turnVersion.mark")}
            aria-pressed={props.marked || undefined}
            onClick={props.onMark}
          />
        </TooltipV2>
        <TooltipV2 value={previewTooltip()}>
          <IconButtonV2
            icon={<IconV2 name="monitor" />}
            variant="ghost-muted"
            size="large"
            disabled={props.disabled?.preview}
            state={props.previewActive ? "pressed" : undefined}
            aria-label={language.t("session.turnVersion.preview")}
            onClick={props.onPreview}
          />
        </TooltipV2>
        <TooltipV2 value={restoreTooltip()}>
          <IconButtonV2
            icon={<IconV2 name="reset" />}
            variant="ghost-muted"
            size="large"
            disabled={props.disabled?.restore || props.loading?.restore}
            aria-label={language.t("session.turnVersion.restore")}
            onClick={props.onRestore}
          />
        </TooltipV2>
      </div>
    </div>
  )
}
