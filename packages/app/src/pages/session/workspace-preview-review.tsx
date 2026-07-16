import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { createQuery, skipToken, useMutation, useQueryClient } from "@tanstack/solid-query"
import { debounce } from "@solid-primitives/scheduled"
import type { Project, UserMessage } from "@opencode-ai/sdk/v2"
import type { SessionReviewLineComment } from "@opencode-ai/session-ui/session-review"
import { SessionReviewEmptyChangesV2 } from "@opencode-ai/session-ui/v2/session-review-empty-changes-v2"
import { SessionReviewEmptyNoGitV2 } from "@opencode-ai/session-ui/v2/session-review-empty-no-git-v2"
import { SelectV2 } from "@opencode-ai/ui/v2/select-v2"
import { previewSelectedLines } from "@opencode-ai/session-ui/pierre/selection-bridge"
import { useComments } from "@/context/comments"
import { selectionFromLines, useFile, type FileSelection, type SelectedLineRange } from "@/context/file"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { ReviewPanelV2 } from "@/pages/session/v2/review-panel-v2"
import { createReviewPanelV2State } from "@/pages/session/v2/review-panel-v2-state"
import { useSessionLayout } from "@/pages/session/session-layout"
import { diffs as listDiffs } from "@/utils/diffs"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"

type ChangeMode = "git" | "branch" | "turn"
type VcsMode = "git" | "branch"

/**
 * Review pane hosted inside the workspace preview window.
 * Mirrors source SessionReviewV2 wiring (vcs/turn diffs, change-mode select,
 * line comments) without the sidebar file-search input.
 */
export function WorkspacePreviewReview() {
  const language = useLanguage()
  const layout = useLayout()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const file = useFile()
  const comments = useComments()
  const prompt = usePrompt()
  const queryClient = useQueryClient()
  const { params, sessionKey, view } = useSessionLayout()

  const [store, setStore] = createStore({
    changes: "git" as ChangeMode,
  })
  const [activeDiff, setActiveDiff] = createSignal<string | undefined>()
  const reviewV2State = createReviewPanelV2State()

  createEffect(
    on(
      sessionKey,
      () => {
        setActiveDiff(undefined)
      },
      { defer: true },
    ),
  )

  const messages = () => {
    const id = params.id
    if (!id) return []
    return sync().data.message[id] ?? []
  }
  const lastUserMessage = createMemo(() => {
    const revert = params.id ? sync().session.get(params.id)?.revert?.messageID : undefined
    const users = messages().filter((m): m is UserMessage => m.role === "user")
    if (!revert) return users.at(-1)
    return users.filter((m) => m.id < revert).at(-1)
  })

  const turnDiffs = createMemo(() => listDiffs(lastUserMessage()?.summary?.diffs))
  const nogit = createMemo(() => {
    const project = sync().project
    return !!project && project.vcs !== "git"
  })
  const canReview = createMemo(() => !!sync().project)

  const changesOptions = createMemo<ChangeMode[]>(() => {
    const options: ChangeMode[] = []
    const project = sync().project
    const vcs = sync().data.vcs
    if (project?.vcs === "git") options.push("git")
    if (project?.vcs === "git" && vcs?.branch && vcs?.default_branch && vcs.branch !== vcs.default_branch) {
      options.push("branch")
    }
    options.push("turn")
    return options
  })

  createEffect(() => {
    if (!sync().project) return
    const options = changesOptions()
    if (options.includes(store.changes)) return
    const next = options[0]
    if (!next) return
    setStore("changes", next)
  })

  const reviewOpen = createMemo(() => view().reviewPanel.opened())
  const vcsMode = createMemo<VcsMode | undefined>(() => {
    if (store.changes === "git" || store.changes === "branch") return store.changes
  })
  const vcsKey = createMemo(
    () =>
      ["session-vcs", sdk().directory, sync().data.vcs?.branch ?? "", sync().data.vcs?.default_branch ?? ""] as const,
  )
  const vcsQuery = createQuery(() => {
    const mode = vcsMode()
    const enabled = reviewOpen() && sync().project?.vcs === "git"

    return {
      queryKey: [...vcsKey(), mode] as const,
      enabled,
      queryFn: mode
        ? () =>
            sdk()
              .client.vcs.diff({ mode })
              .then((result) => listDiffs(result.data))
              .catch((error) => {
                console.debug("[session-review] failed to load vcs diff", { mode, error })
                return []
              })
        : skipToken,
    }
  })

  const refreshVcs = debounce(() => void queryClient.invalidateQueries({ queryKey: vcsKey() }), 100)

  const reviewDiffs = () => {
    if (store.changes === "git" || store.changes === "branch") {
      return vcsQuery.isFetched ? (vcsQuery.data ?? []) : []
    }
    return turnDiffs()
  }

  const reviewReady = () => {
    if (store.changes === "git" || store.changes === "branch") return !vcsQuery.isPending
    return true
  }

  const stopVcs = sdk().event.listen((evt) => {
    if (evt.details.type !== "file.watcher.updated") return
    const props =
      typeof evt.details.properties === "object" && evt.details.properties
        ? (evt.details.properties as Record<string, unknown>)
        : undefined
    const path = typeof props?.file === "string" ? props.file : undefined
    if (!path || path.startsWith(".git/")) return
    refreshVcs()
  })
  onCleanup(stopVcs)

  createEffect(
    on(
      () => sync().data.session_status[params.id ?? ""]?.type,
      (next, prev) => {
        if (next !== "idle" || prev === undefined || prev === "idle") return
        refreshVcs()
      },
      { defer: true },
    ),
  )

  function upsertProject(next: Project) {
    const projects = serverSync().data.project
    sync().set("project", next.id)
    const idx = projects.findIndex((item) => item.id === next.id)
    if (idx >= 0) {
      serverSync().set(
        "project",
        projects.map((item, i) => (i === idx ? { ...item, ...next } : item)),
      )
      return
    }
    const at = projects.findIndex((item) => item.id > next.id)
    if (at >= 0) {
      serverSync().set("project", [...projects.slice(0, at), next, ...projects.slice(at)])
      return
    }
    serverSync().set("project", [...projects, next])
  }

  const gitMutation = useMutation(() => ({
    mutationFn: () => sdk().client.project.initGit(),
    onSuccess: (x) => {
      if (!x.data) return
      upsertProject(x.data)
      // Prefer git mode once the repo exists so VCS diffs load immediately.
      setStore("changes", "git")
      void sdk()
        .client.vcs.get()
        .then((result) => {
          if (result.data) sync().set("vcs", result.data)
        })
        .catch((error) => {
          console.debug("[session-review] failed to refresh vcs after git init", error)
        })
        .finally(() => {
          void queryClient.invalidateQueries({ queryKey: vcsKey() })
        })
    },
    onError: (err) => {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: formatServerError(err, language.t),
      })
    },
  }))

  const initGit = () => {
    if (gitMutation.isPending) return
    gitMutation.mutate()
  }

  const selectionPreview = (path: string, selection: FileSelection) => {
    const content = file.get(path)?.content?.content
    if (!content) return undefined
    return previewSelectedLines(content, { start: selection.startLine, end: selection.endLine })
  }

  const addCommentToContext = (input: {
    file: string
    selection: SelectedLineRange
    comment: string
    preview?: string
    origin?: "review" | "file"
  }) => {
    const selection = selectionFromLines(input.selection)
    const preview = input.preview ?? selectionPreview(input.file, selection)
    const saved = comments.add({
      file: input.file,
      selection: input.selection,
      comment: input.comment,
    })
    prompt.context.add({
      type: "file",
      path: input.file,
      selection,
      comment: input.comment,
      commentID: saved.id,
      commentOrigin: input.origin,
      preview,
    })
  }

  const updateCommentInContext = (input: {
    id: string
    file: string
    selection: SelectedLineRange
    comment: string
    preview?: string
  }) => {
    comments.update(input.file, input.id, input.comment)
    prompt.context.updateComment(input.file, input.id, {
      comment: input.comment,
      ...(input.preview ? { preview: input.preview } : {}),
    })
  }

  const removeCommentFromContext = (input: { id: string; file: string }) => {
    comments.remove(input.file, input.id)
    prompt.context.removeComment(input.file, input.id)
  }

  const reviewCommentActions = createMemo(() => ({
    moreLabel: language.t("common.moreOptions"),
    editLabel: language.t("common.edit"),
    deleteLabel: language.t("common.delete"),
    saveLabel: language.t("common.save"),
  }))

  const changesLabel = (option: ChangeMode) => {
    if (option === "git") return language.t("ui.sessionReview.title.git")
    if (option === "branch") return language.t("ui.sessionReview.title.branch")
    return language.t("ui.sessionReview.title.lastTurn")
  }

  const changesTitle = () => {
    if (!canReview()) return null
    return (
      <SelectV2
        appearance="inline"
        options={changesOptions()}
        current={store.changes}
        label={changesLabel}
        placement="bottom-start"
        gutter={6}
        onSelect={(option) => option && setStore("changes", option)}
      />
    )
  }

  const reviewEmpty = () => {
    // Non-git projects only expose "turn" mode; show create-git whenever VCS is missing
    // (including the brief window before changes-mode is coerced off "git").
    if (nogit()) {
      return <SessionReviewEmptyNoGitV2 pending={gitMutation.isPending} onInitGit={initGit} />
    }
    if ((store.changes === "git" || store.changes === "branch") && !reviewReady()) {
      return <div class="px-6 py-4 text-text-weak">{language.t("session.review.loadingChanges")}</div>
    }
    return <SessionReviewEmptyChangesV2 />
  }

  const focusReviewDiff = (path: string) => {
    if (!view().reviewPanel.opened()) view().reviewPanel.open()
    view().review.openPath(path)
    setActiveDiff(path)
  }

  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-background-stronger contain-strict">
      <Show when={canReview()} fallback={reviewEmpty()}>
        <ReviewPanelV2
          title={changesTitle()}
          empty={reviewEmpty()}
          diffs={reviewDiffs}
          diffsReady={reviewReady}
          activeFile={activeDiff()}
          onSelectFile={focusReviewDiff}
          diffStyle={layout.review.diffStyle()}
          onDiffStyleChange={layout.review.setDiffStyle}
          state={reviewV2State}
          onLineComment={(comment: SessionReviewLineComment) =>
            addCommentToContext({ ...comment, origin: "review" })
          }
          onLineCommentUpdate={updateCommentInContext}
          onLineCommentDelete={removeCommentFromContext}
          lineCommentActions={reviewCommentActions()}
          comments={comments.all()}
          focusedComment={comments.focus()}
          onFocusedCommentChange={(focus) => {
            if (!focus) {
              const current = comments.focus()
              if (current && reviewDiffs().some((diff) => diff.file === current.file)) {
                focusReviewDiff(current.file)
              }
            }
            comments.setFocus(focus)
          }}
        />
      </Show>
    </div>
  )
}
