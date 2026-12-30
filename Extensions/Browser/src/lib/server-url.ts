import { browser } from "wxt/browser"
import { STORAGE_KEYS, type ServerConfig, type StoredAuthSession } from "./storage-types"

export const DEFAULT_SERVER_URL = "http://localhost:10005"

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().trim()
  if (LOOPBACK_HOSTS.has(host)) return true
  if (host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".ts.net")) return true
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(host)) return true
  return false
}

export function normalizeServerOrigin(rawInput: string): string {
  const trimmed = rawInput.trim()
  if (!trimmed) return DEFAULT_SERVER_URL
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : isPrivateOrLoopbackHost(trimmed.split("/")[0]?.split(":")[0] ?? trimmed)
      ? `http://${trimmed}`
      : `https://${trimmed}`

  const parsed = new URL(withScheme)
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Server URL must use https:// or http://")
  }
  if (parsed.protocol === "http:" && !isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error("Remote server URLs must use HTTPS for security")
  }
  return parsed.origin
}

export function buildServerConfig(rawServerUrl: string, apiPath: "/elysia" | "" = "/elysia"): ServerConfig {
  const origin = normalizeServerOrigin(rawServerUrl)
  const apiBaseUrl = `${origin}${apiPath}`
  const wsBaseUrl = apiBaseUrl.replace(/^http/i, "ws")
  return {
    serverUrl: origin,
    apiBaseUrl,
    wsBaseUrl,
  }
}

export async function probeAndResolveServerConfig(rawInput: string): Promise<{
  ok: boolean
  config: ServerConfig
  error?: string
}> {
  let origin: string
  try {
    origin = normalizeServerOrigin(rawInput)
  } catch (err) {
    return {
      ok: false,
      config: buildServerConfig(DEFAULT_SERVER_URL),
      error: err instanceof Error ? err.message : "Invalid server URL",
    }
  }

  const trimmed = rawInput.trim().replace(/\/+$/, "")
  const explicitElysia = /\/elysia$/i.test(trimmed)
  const candidates: Array<"/elysia" | ""> = explicitElysia ? ["/elysia", ""] : ["/elysia", ""]

  for (const apiPath of candidates) {
    const config = buildServerConfig(origin, apiPath)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const res = await nativeFetch(`${config.apiBaseUrl}/health`, {
        method: "GET",
        credentials: "omit",
        signal: controller.signal,
      })
      if (res.ok) {
        return { ok: true, config }
      }
    } catch {
      // Try next candidate
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ok: false,
    config: buildServerConfig(origin, "/elysia"),
    error: `Could not reach Akaromi/Eleuthia server at ${origin}`,
  }
}

// Keep a reference to the unmodified fetch before installing extension interception.
const nativeFetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)

let activeServerConfig: ServerConfig = buildServerConfig(DEFAULT_SERVER_URL)
let activeAccessToken: string | null = null
let refreshInFlight: Promise<string | null> | null = null
let onSessionInvalid: (() => void) | null = null
let interceptorInstalled = false

export function setActiveServerConfig(config: ServerConfig): void {
  activeServerConfig = config
}

export function getActiveServerConfig(): ServerConfig {
  return activeServerConfig
}

export function getActiveApiBaseUrl(): string {
  return activeServerConfig.apiBaseUrl
}

export function setActiveAccessToken(token: string | null): void {
  activeAccessToken = token
}

export function getActiveAccessToken(): string | null {
  return activeAccessToken
}

export function setOnSessionInvalid(cb: (() => void) | null): void {
  onSessionInvalid = cb
}

export function resolveActiveAssetUrl(rawUrl: string | null | undefined): string | undefined {
  if (!rawUrl || typeof rawUrl !== "string") return undefined
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed === "none") return undefined
  if (/^(data:|blob:|chrome-extension:|moz-extension:|safari-web-extension:)/i.test(trimmed)) {
    return trimmed
  }
  if (trimmed.startsWith("/icons/")) {
    return trimmed
  }
  if (trimmed.startsWith("/")) {
    return `${activeServerConfig.serverUrl}${trimmed}`
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      // Rewrite Docker-internal single-label hostnames (e.g. http://eleuthia:11000/assets/...)
      // to the user's reachable server URL origin
      if (!parsed.hostname.includes(".") && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        return `${activeServerConfig.serverUrl}${parsed.pathname}${parsed.search}`
      }
      return trimmed
    } catch {
      return trimmed
    }
  }
  return trimmed
}

export async function hydrateActiveServerFromStorage(): Promise<ServerConfig> {
  try {
    const data = await browser.storage.local.get([STORAGE_KEYS.SERVER_CONFIG, STORAGE_KEYS.AUTH_SESSION])
    const storedConfig = data[STORAGE_KEYS.SERVER_CONFIG] as ServerConfig | undefined
    const session = data[STORAGE_KEYS.AUTH_SESSION] as StoredAuthSession | undefined
    if (session?.serverConfig?.apiBaseUrl) {
      activeServerConfig = session.serverConfig
    } else if (storedConfig?.apiBaseUrl) {
      activeServerConfig = storedConfig
    }
    if (session?.accessToken) {
      activeAccessToken = session.accessToken
    }
  } catch {
    // ignore outside extension context
  }
  return activeServerConfig
}

async function performTokenRefresh(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => {
    try {
      const data = await browser.storage.local.get([STORAGE_KEYS.AUTH_SESSION])
      const session = data[STORAGE_KEYS.AUTH_SESSION] as StoredAuthSession | undefined
      if (!session?.refreshToken || !session.serverConfig?.apiBaseUrl) {
        return null
      }
      const res = await nativeFetch(`${session.serverConfig.apiBaseUrl}/auth/refresh`, {
        method: "POST",
        credentials: "omit",
        headers: {
          "content-type": "application/json",
          "x-target-app": "eleuthia",
        },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      })
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          activeAccessToken = null
          onSessionInvalid?.()
        }
        return null
      }
      const json = (await res.json()) as {
        accessToken?: string
        refreshToken?: string
        expiresAt?: string
      }
      if (!json.accessToken) return null
      const updated: StoredAuthSession = {
        ...session,
        accessToken: json.accessToken,
        refreshToken: json.refreshToken ?? session.refreshToken,
        expiresAt: json.expiresAt ?? session.expiresAt,
      }
      activeAccessToken = updated.accessToken
      await browser.storage.local.set({ [STORAGE_KEYS.AUTH_SESSION]: updated })
      return updated.accessToken
    } catch {
      return null
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export async function refreshAccessTokenSingleFlight(): Promise<string | null> {
  return performTokenRefresh()
}

function shouldSkipRefresh(url: string): boolean {
  return /\/auth\/(login|register|refresh|mfa|quick-connect|passkey\/options|passkey\/verify|check-availability)/i.test(url)
}

function rewriteElysiaUrl(rawUrl: string): string | null {
  if (rawUrl.startsWith("/elysia")) {
    return `${activeServerConfig.apiBaseUrl}${rawUrl.slice("/elysia".length)}`
  }
  if (typeof window !== "undefined") {
    const extOriginElysia = `${window.location.origin}/elysia`
    if (rawUrl.startsWith(extOriginElysia)) {
      return `${activeServerConfig.apiBaseUrl}${rawUrl.slice(extOriginElysia.length)}`
    }
  }
  return null
}

/**
 * Extension-safe fetch used by Eden Treaty clients and intercepted `/elysia/*` calls:
 * - Always sends `credentials: "omit"` so browser cookies + `Origin: *-extension://` never trigger 403 CSRF.
 * - Injects `Authorization: Bearer <accessToken>` from active session.
 * - Performs single-flight token refresh and retries once on `401`.
 */
export async function extensionApiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
  const rewritten = rewriteElysiaUrl(rawUrl)
  const targetUrl = rewritten ?? rawUrl

  const isTargetServer =
    Boolean(rewritten) ||
    targetUrl.startsWith(activeServerConfig.apiBaseUrl) ||
    targetUrl.startsWith(`${activeServerConfig.serverUrl}/elysia`)

  if (!isTargetServer) {
    return nativeFetch(input, init)
  }

  const headers = new Headers(input instanceof Request ? input.headers : undefined)
  if (init?.headers) {
    const extra = new Headers(init.headers)
    extra.forEach((value, key) => headers.set(key, value))
  }

  if (activeAccessToken && !headers.has("authorization") && !shouldSkipRefresh(targetUrl)) {
    headers.set("authorization", `Bearer ${activeAccessToken}`)
  }

  const reqInit: RequestInit = {
    ...(input instanceof Request
      ? {
          method: input.method,
          body: init?.body ?? (input.method !== "GET" && input.method !== "HEAD" ? await input.clone().arrayBuffer() : undefined),
        }
      : {}),
    ...init,
    headers,
    credentials: "omit",
  }

  const response = await nativeFetch(targetUrl, reqInit)
  if (response.status === 401 && activeAccessToken && !shouldSkipRefresh(targetUrl)) {
    const refreshed = await performTokenRefresh()
    if (refreshed) {
      headers.set("authorization", `Bearer ${refreshed}`)
      return nativeFetch(targetUrl, {
        ...reqInit,
        headers,
        credentials: "omit",
      })
    }
  }
  return response
}

/**
 * Installs a transparent interceptor inside extension UI pages (popup, sidepanel, full tab)
 * so pre-built `@NamelessLiberty/eleuthia-lib` components that call `fetch("/elysia/...")`
 * or `new WebSocket("ws://extension-origin/elysia/notifications/ws")` route seamlessly to
 * the configured self-hosted Server URL.
 */
export function installExtensionFetchInterceptor(): void {
  if (interceptorInstalled || typeof window === "undefined") return
  interceptorInstalled = true

  const origFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    if (rewriteElysiaUrl(rawUrl) || rawUrl.startsWith(activeServerConfig.apiBaseUrl)) {
      return extensionApiFetch(input, init)
    }
    return origFetch(input, init)
  }) as typeof globalThis.fetch

  const OrigWebSocket = globalThis.WebSocket
  if (OrigWebSocket) {
    const PatchedWebSocket = function (url: string | URL, protocols?: string | string[]) {
      const str = typeof url === "string" ? url : url.toString()
      const extOrigin = window.location.origin.replace(/^http/i, "ws")
      if (str.startsWith(`${extOrigin}/elysia`)) {
        const suffix = str.slice(`${extOrigin}/elysia`.length)
        const targetWs = `${activeServerConfig.wsBaseUrl}${suffix}`
        const sep = targetWs.includes("?") ? "&" : "?"
        const withToken = activeAccessToken ? `${targetWs}${sep}token=${encodeURIComponent(activeAccessToken)}` : targetWs
        return protocols ? new OrigWebSocket(withToken, protocols) : new OrigWebSocket(withToken)
      }
      return protocols ? new OrigWebSocket(url, protocols) : new OrigWebSocket(url)
    } as unknown as typeof WebSocket
    PatchedWebSocket.prototype = OrigWebSocket.prototype
    Object.defineProperty(PatchedWebSocket, "CONNECTING", { value: OrigWebSocket.CONNECTING })
    Object.defineProperty(PatchedWebSocket, "OPEN", { value: OrigWebSocket.OPEN })
    Object.defineProperty(PatchedWebSocket, "CLOSING", { value: OrigWebSocket.CLOSING })
    Object.defineProperty(PatchedWebSocket, "CLOSED", { value: OrigWebSocket.CLOSED })
    globalThis.WebSocket = PatchedWebSocket
  }
}
