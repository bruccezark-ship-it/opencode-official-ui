import { createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import { createSimpleContext } from "@opencode-ai/ui/context"
import { useGlobal } from "@/context/global"
import { ServerConnection, useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { Persist, persisted } from "@/utils/persist"
import { resolvePtyContextDirectory } from "@/pages/home-project-create"
import { GITHUB_DEVICE_CLIENT_ID, GITHUB_INTEGRATION_ID } from "./constants"
import { fetchGitHubUser } from "./api"
import {
  clearGitHubTokenOnServer,
  readGitHubTokenFromServer,
  writeGitHubTokenToServer,
} from "./server-token"

export type GitHubAuth = {
  token: string
  username?: string
}

type GitHubAuthStore = Record<string, GitHubAuth>

type DeviceCodeResponse = {
  device_code: string
  user_code: string
  verification_uri: string
  expires_in: number
  interval: number
}

type DeviceTokenResponse = {
  access_token?: string
  error?: string
  error_description?: string
}

export const { use: useGitHubAuth, provider: GitHubAuthProvider } = createSimpleContext({
  name: "GitHubAuth",
  gate: false,
  init() {
    const server = useServer()
    const serverSDK = useServerSDK()
    const global = useGlobal()
    const [store, setStore] = persisted(Persist.global("github.auth.v1"), createStore<GitHubAuthStore>({}))

    const serverKey = createMemo(() => (server.current ? ServerConnection.key(server.current) : ""))
    const auth = createMemo(() => store[serverKey()] ?? { token: "", username: "" })

    const connected = () => !!auth().token.trim()

    /**
     * Resolve a directory the remote PTY can use as cwd.
     * Prefer an opened project (home alone is often rejected by serve); fall back to home.
     */
    async function resolvePtyDirectory() {
      const conn = server.current
      if (!conn) return

      const serverCtx = global.ensureServerCtx(conn)
      const homedir =
        serverCtx.sync.data.path.home?.trim() ||
        (await serverCtx.sdk.client.path
          .get()
          .then((result) => result.data?.home?.trim())
          .catch(() => undefined))

      if (!homedir) return

      return (
        resolvePtyContextDirectory(serverCtx.projects.opened(), homedir, serverCtx.sync.data.project) ??
        homedir
      )
    }

    async function hasServerIntegration() {
      const integration = serverSDK().client.v2?.integration
      if (!integration) return false

      const result = await integration.list().catch(() => undefined)
      const github = result?.data?.find((item) => item.id === GITHUB_INTEGRATION_ID)
      return (github?.connections?.length ?? 0) > 0
    }

    async function hydrateFromServer() {
      const key = serverKey()
      if (!key) return false

      const directory = await resolvePtyDirectory()
      if (!directory) return false

      const client = serverSDK().ensureDirSdkContext(directory).client
      const restored = await readGitHubTokenFromServer({ client, directory }).catch(() => undefined)

      if (!restored?.token.trim()) return false

      setStore(key, {
        token: restored.token.trim(),
        username: restored.username?.trim() || store[key]?.username || "",
      })
      return true
    }

    /** If browser has a token but the server file is missing, push it to the serve host. */
    async function mirrorLocalToServer() {
      const current = auth()
      if (!current.token.trim()) return false

      const directory = await resolvePtyDirectory()
      if (!directory) return false

      const client = serverSDK().ensureDirSdkContext(directory).client
      const existing = await readGitHubTokenFromServer({ client, directory }).catch(() => undefined)
      if (existing?.token.trim()) return true

      await writeGitHubTokenToServer({
        client,
        directory,
        token: current.token,
        username: current.username,
      })
      return true
    }

    /**
     * Prefer the browser-local token; otherwise restore from the serve host file
     * ~/.opencode-github/token.json.
     */
    async function ensureConnected() {
      if (connected()) {
        // Keep server file in sync so restarts can restore without re-entry.
        await mirrorLocalToServer().catch(() => undefined)
        return true
      }
      if (await hydrateFromServer()) return true
      return false
    }

    async function saveToken(token: string) {
      const trimmed = token.trim()
      if (!trimmed) throw new Error("Token is required")
      const key = serverKey()
      if (!key) throw new Error("Server is not connected")

      const user = await fetchGitHubUser(trimmed).catch((error) => {
        throw new Error(error instanceof Error ? error.message : "Invalid GitHub token")
      })

      const directory = await resolvePtyDirectory()
      if (!directory) {
        throw new Error("无法解析服务器工作目录，GitHub token 未能写入服务器")
      }

      const client = serverSDK().ensureDirSdkContext(directory).client

      // Server file is the source of truth across UI restarts.
      await writeGitHubTokenToServer({
        client,
        directory,
        token: trimmed,
        username: user.login,
      })

      setStore(key, { token: trimmed, username: user.login })

      // Best-effort: also register with the integration API when available.
      const integrationClient = serverSDK().client.v2?.integration
      if (integrationClient) {
        const integration = await integrationClient
          .get({ integrationID: GITHUB_INTEGRATION_ID })
          .then((result) => result.data)
          .catch(() => undefined)

        if (integration?.methods?.some((method) => method.type === "key")) {
          await integrationClient.connect
            .key({
              integrationID: GITHUB_INTEGRATION_ID,
              key: trimmed,
              label: user.login ?? "GitHub",
            })
            .catch(() => undefined)
        }
      }

      return user.login
    }

    async function disconnect() {
      const key = serverKey()
      if (!key) return
      setStore(key, { token: "", username: "" })

      const directory = await resolvePtyDirectory().catch(() => undefined)
      if (!directory) return
      const client = serverSDK().ensureDirSdkContext(directory).client
      await clearGitHubTokenOnServer({ client, directory }).catch(() => undefined)
    }

    async function startDeviceFlow() {
      if (!GITHUB_DEVICE_CLIENT_ID) {
        throw new Error("Missing VITE_GITHUB_CLIENT_ID")
      }

      const response = await fetch("https://github.com/login/device/code", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: GITHUB_DEVICE_CLIENT_ID,
          scope: "read:user repo",
        }),
      })

      if (!response.ok) {
        throw new Error("Failed to start GitHub device authorization")
      }

      return response.json() as Promise<DeviceCodeResponse>
    }

    async function pollDeviceToken(deviceCode: string, interval: number, expiresIn: number) {
      if (!GITHUB_DEVICE_CLIENT_ID) {
        throw new Error("Missing VITE_GITHUB_CLIENT_ID")
      }

      const started = Date.now()
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

      while (Date.now() - started < expiresIn * 1000) {
        await wait(Math.max(interval, 5) * 1000)

        const response = await fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            client_id: GITHUB_DEVICE_CLIENT_ID,
            device_code: deviceCode,
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          }),
        })

        const payload = (await response.json()) as DeviceTokenResponse
        if (payload.access_token) return payload.access_token
        if (payload.error && payload.error !== "authorization_pending" && payload.error !== "slow_down") {
          throw new Error(payload.error_description || payload.error)
        }
      }

      throw new Error("GitHub authorization timed out")
    }

    return {
      store: auth,
      connected,
      ensureConnected,
      hydrateFromServer,
      saveToken,
      disconnect,
      hasServerIntegration,
      startDeviceFlow,
      pollDeviceToken,
      deviceFlowEnabled: () => !!GITHUB_DEVICE_CLIENT_ID,
    }
  },
})
