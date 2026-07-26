const DEV_URL_PATTERN =
  /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:\/[^\s<>"'`)\]]*)?/gi

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"])
const EXCLUDED_PORTS = new Set(["4096"])

function isIpv4(hostname: string) {
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) return false
  return hostname.split(".").every((part) => {
    const value = Number(part)
    return Number.isInteger(value) && value >= 0 && value <= 255
  })
}

export function isLoopbackPreviewHost(hostname: string) {
  return LOOPBACK_HOSTS.has(hostname)
}

function isDnsHostname(hostname: string) {
  if (!hostname || hostname.length > 253) return false
  const labels = hostname.split(".")
  if (labels.length === 0) return false
  return labels.every((label) => label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

export function isAllowedPreviewHost(hostname: string) {
  if (LOOPBACK_HOSTS.has(hostname)) return true
  if (/^192\.168\./.test(hostname)) return true
  if (/^10\./.test(hostname)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) return true
  if (isIpv4(hostname)) return true
  // Allow DNS names so the preview address bar can open arbitrary sites.
  return isDnsHostname(hostname)
}

export function getUiPreviewOrigin() {
  if (typeof window === "undefined") return
  return window.location.origin
}

export function normalizeDevPreviewUrl(input: string) {
  const trimmed = input.trim()
  if (!trimmed) return

  try {
    const url = new URL(trimmed)
    if (!["http:", "https:"].includes(url.protocol)) return
    // Only block the local OpenCode serve port, not remote hosts that happen to use it.
    if (EXCLUDED_PORTS.has(url.port) && isLoopbackPreviewHost(url.hostname)) return
    if (!isAllowedPreviewHost(url.hostname)) return
    return url.toString()
  } catch {
    return
  }
}

export function isBlockedWorkspacePreviewUrl(input: string, uiOrigin = getUiPreviewOrigin()) {
  const normalized = normalizeDevPreviewUrl(input)
  if (!normalized) return true
  if (!uiOrigin) return false
  try {
    return new URL(normalized).origin === uiOrigin
  } catch {
    return true
  }
}

export function getServerPreviewHost(serverUrl: string, fallbackHost?: string) {
  try {
    const server = new URL(serverUrl)
    if (!isLoopbackPreviewHost(server.hostname)) return server.hostname
  } catch {
    // fall through to fallback
  }

  if (fallbackHost && !isLoopbackPreviewHost(fallbackHost)) return fallbackHost
  return
}

export function getConfiguredServerHost() {
  if (typeof import.meta === "undefined") return
  const host = import.meta.env?.VITE_OPENCODE_SERVER_HOST
  if (!host || isLoopbackPreviewHost(host)) return
  return host
}

export function resolveWorkspacePreviewUrl(input: {
  raw: string
  serverUrl: string
  serverHost?: string
  uiOrigin?: string
}) {
  const normalized = normalizeDevPreviewUrl(input.raw)
  if (!normalized) return

  const uiOrigin = input.uiOrigin ?? getUiPreviewOrigin()
  if (uiOrigin) {
    try {
      if (new URL(normalized).origin === uiOrigin) return
    } catch {
      return
    }
  }

  const url = new URL(normalized)
  const server = new URL(input.serverUrl)
  const previewHost = getServerPreviewHost(input.serverUrl, input.serverHost)

  if (isLoopbackPreviewHost(url.hostname) && previewHost) {
    url.hostname = previewHost
    url.protocol = server.protocol === "https:" ? "https:" : "http:"
  }

  if (uiOrigin && url.origin === uiOrigin) return
  return url.toString()
}

export function extractDevPreviewUrls(text: string | undefined) {
  if (!text) return [] as string[]

  const seen = new Set<string>()
  const results: string[] = []
  const uiOrigin = getUiPreviewOrigin()

  for (const match of text.matchAll(DEV_URL_PATTERN)) {
    const normalized = normalizeDevPreviewUrl(match[0].replace(/[),.;:!?]+$/g, ""))
    if (!normalized || seen.has(normalized)) continue
    if (uiOrigin) {
      try {
        if (new URL(normalized).origin === uiOrigin) continue
      } catch {
        continue
      }
    }
    seen.add(normalized)
    results.push(normalized)
  }

  return results
}

export function latestDevPreviewUrl(text: string | undefined, preferNetwork = false) {
  const urls = extractDevPreviewUrls(text)
  if (urls.length === 0) return

  if (preferNetwork) {
    const network = urls.find((item) => {
      try {
        return !isLoopbackPreviewHost(new URL(item).hostname)
      } catch {
        return false
      }
    })
    if (network) return network
  }

  return urls.at(-1)
}
