import { createEffect, onCleanup } from "solid-js"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { getConfiguredServerHost, resolveWorkspacePreviewUrl } from "@/utils/dev-preview-url"
import { createPtyPreviewListener } from "@/utils/pty-preview-listener"
import {
  packageManagerFromLockfiles,
  parsePackageJson,
  resolveProjectDevPlan,
  type ProjectDevPlan,
} from "@/utils/project-dev-command"

const PREVIEW_PTY_TITLE = "尚网预览"
const LOCKFILES = ["bun.lock", "bun.lockb", "pnpm-lock.yaml", "yarn.lock", "package-lock.json"] as const

async function fileExists(client: ReturnType<ReturnType<typeof useSDK>>["client"], path: string) {
  const result = await client.file
    .read({ path }, { throwOnError: false })
    .catch(() => undefined)
  return !!result?.data
}

async function readText(client: ReturnType<ReturnType<typeof useSDK>>["client"], path: string) {
  const result = await client.file
    .read({ path }, { throwOnError: false })
    .catch(() => undefined)
  const content = result?.data?.content
  return typeof content === "string" ? content : undefined
}

async function detectDevPlan(input: {
  client: ReturnType<ReturnType<typeof useSDK>>["client"]
  startCommand?: string
  os: "windows" | "unix"
}) {
  const [packageJson, hasIndexHtml, lockfiles] = await Promise.all([
    readText(input.client, "package.json"),
    fileExists(input.client, "index.html"),
    Promise.all(LOCKFILES.map(async (file) => ((await fileExists(input.client, file)) ? file : undefined))).then(
      (items) => items.filter((item): item is string => !!item),
    ),
  ])

  const pkg = parsePackageJson(packageJson)
  return resolveProjectDevPlan({
    scripts: pkg?.scripts,
    dependencies: pkg?.dependencies,
    devDependencies: pkg?.devDependencies,
    startCommand: input.startCommand,
    hasIndexHtml,
    lockfiles,
    os: input.os,
  })
}

async function findRunningPreviewPty(client: ReturnType<ReturnType<typeof useSDK>>["client"], directory: string) {
  const result = await client.pty
    .list({ directory }, { throwOnError: false })
    .catch(() => undefined)
  const list = result?.data ?? []
  return list.find((item) => item.title === PREVIEW_PTY_TITLE && item.status === "running")
}

export function useWorkspacePreviewAutostart(input: {
  workspaceKey: () => string
  sessionID: () => string | undefined
  setPreviewUrl: (url: string, manual: boolean) => void
  manual: () => boolean
  currentUrl: () => string | undefined
}) {
  const layout = useLayout()
  const platform = usePlatform()
  const sdk = useSDK()
  const server = useServer()
  const serverSDK = useServerSDK()
  const sync = useSync()

  createEffect(() => {
    const sessionID = input.sessionID()
    if (!sessionID) return
    if (input.manual()) return

    const workspaceKey = input.workspaceKey()
    const previewState = layout.workspacePreview(workspaceKey)
    const directory = sdk().directory
    const client = sdk().client
    const os = platform.os === "windows" ? "windows" : "unix"

    let listener: ReturnType<typeof createPtyPreviewListener> | undefined
    let cancelled = false

    const serverUrl = serverSDK().url
    const serverHost = getConfiguredServerHost()

    const applyUrl = (url: string | undefined, manual = false) => {
      const next = url ? resolveWorkspacePreviewUrl({ raw: url, serverUrl, serverHost }) : undefined
      if (!next || next === input.currentUrl()) return
      input.setPreviewUrl(next, manual)
      previewState.set(next, manual)
    }

    const attach = (ptyID: string) => {
      const connection = server.current
      const auth = connection.type === "http" ? connection.http : undefined

      listener = createPtyPreviewListener({
        url: serverUrl,
        directory,
        ptyID,
        client,
        username: auth?.username ?? "opencode",
        password: auth?.password ?? "",
        sameOrigin: new URL(serverUrl, location.href).origin === location.origin,
        authToken: connection.type === "http" ? connection.authToken : false,
        preferNetwork: true,
        serverHost,
        onUrl: (url) => applyUrl(url),
      })
    }

    const start = async () => {
      const running = await findRunningPreviewPty(client, directory)
      if (running) {
        previewState.setAutostartPty(running.id)
        attach(running.id)
        return
      }

      const plan = await detectDevPlan({
        client,
        startCommand: sync().project?.commands?.start,
        os,
      })
      if (!plan || cancelled) return

      const created = await client.pty
        .create({
          directory,
          command: plan.command,
          args: plan.args,
          title: PREVIEW_PTY_TITLE,
        })
        .catch(() => undefined)

      const ptyID = created?.data?.id
      if (!ptyID || cancelled) return

      previewState.setAutostartPty(ptyID)
      attach(ptyID)
    }

    void start()

    onCleanup(() => {
      cancelled = true
      listener?.stop()
    })
  })
}
