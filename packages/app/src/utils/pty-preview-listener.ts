import { terminalWebSocketURL } from "@/utils/terminal-websocket-url"
import { latestDevPreviewUrl, resolveWorkspacePreviewUrl } from "@/utils/dev-preview-url"

type PtyClient = {
  connectToken: (
    input: { ptyID: string; directory: string },
    options?: { throwOnError?: boolean; headers?: Record<string, string> },
  ) => Promise<{ response: { status: number }; data?: { ticket?: string } } | undefined>
}

export function createPtyPreviewListener(input: {
  url: string
  directory: string
  ptyID: string
  client: PtyClient
  username?: string
  password?: string
  sameOrigin?: boolean
  authToken?: boolean
  preferNetwork?: boolean
  serverHost?: string
  onUrl?: (url: string) => void
  onOutput?: (output: string) => void
}) {
  let socket: WebSocket | undefined
  let buffer = ""
  let disposed = false
  const decoder = new TextDecoder()

  const scan = () => {
    input.onOutput?.(buffer)
    const found = latestDevPreviewUrl(buffer, input.preferNetwork ?? true)
    if (!found) return
    const resolved = resolveWorkspacePreviewUrl({
      raw: found,
      serverUrl: input.url,
      serverHost: input.serverHost,
    })
    if (resolved) input.onUrl?.(resolved)
  }

  const stop = () => {
    disposed = true
    if (!socket) return
    const current = socket
    socket = undefined
    if (current.readyState !== WebSocket.CLOSED && current.readyState !== WebSocket.CLOSING) {
      current.close(1000)
    }
  }

  const connect = async () => {
    if (disposed) return

    const ticket = await input.client
      .connectToken(
        { ptyID: input.ptyID, directory: input.directory },
        { throwOnError: false, headers: { "x-opencode-ticket": "1" } },
      )
      .then((result) => result?.data?.ticket)
      .catch(() => undefined)

    if (disposed) return

    const ws = new WebSocket(
      terminalWebSocketURL({
        url: input.url,
        id: input.ptyID,
        directory: input.directory,
        cursor: 0,
        ticket,
        sameOrigin: input.sameOrigin,
        username: input.username,
        password: input.password,
        authToken: input.authToken,
      }),
    )
    socket = ws

    ws.addEventListener("message", (event) => {
      if (disposed) return
      if (event.data instanceof ArrayBuffer) return

      const chunk = typeof event.data === "string" ? event.data : ""
      if (!chunk) return

      buffer += chunk
      if (buffer.length > 200_000) buffer = buffer.slice(-120_000)
      scan()
    })

    ws.addEventListener("close", () => {
      if (socket === ws) socket = undefined
    })
  }

  void connect()

  return { stop, getOutput: () => buffer }
}
