import { treaty, type Treaty } from "@elysia/eden"
import { createAuthFetch } from "@NamelessLiberty/eleuthia-lib/auth-fetch"
import type { App as AkaromiApp } from "../../Elysia/src/app"

/** Discovery proxy header that routes `/elysia/*` requests to the Akaromi backend. */
export const AKAROMI_TARGET_APP_HEADER = "x-target-app"
export const AKAROMI_APP_ID = "akaromi"

export interface CreateAkaromiTreatyOptions {
  headers?: Record<string, string>
  fetcher?: typeof globalThis.fetch
  autoRefresh?: boolean
}

function resolveTreatyBaseUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/$/, "")
  if (normalized.startsWith("http://") || normalized.startsWith("https://")) {
    return normalized
  }
  const path = normalized.startsWith("/") ? normalized : `/${normalized}`
  if (typeof window !== "undefined") {
    return `${window.location.origin}${path}`
  }
  return `http://127.0.0.1:10005${path}`
}

export type AkaromiTreatyClient = Treaty.Create<AkaromiApp>

export function createAkaromiTreaty(
  baseUrl = "/elysia",
  options: CreateAkaromiTreatyOptions = {},
): AkaromiTreatyClient {
  const resolvedBaseUrl = resolveTreatyBaseUrl(baseUrl)
  const fetcher = createAuthFetch({
    baseUrl: resolvedBaseUrl,
    fetcher: options.fetcher,
    autoRefresh: options.autoRefresh,
  })
  return treaty<AkaromiApp>(resolvedBaseUrl, {
    headers: {
      [AKAROMI_TARGET_APP_HEADER]: AKAROMI_APP_ID,
      ...options.headers,
    },
    fetcher,
    fetch: {
      credentials: "include",
    },
  }) as unknown as AkaromiTreatyClient
}

export function extractTreatyErrorMessage(
  err: { status?: unknown; value?: unknown } | null | undefined,
  fallback: string,
): string {
  if (!err) return fallback
  if (err.status === 429) {
    if (
      err.value &&
      typeof err.value === "object" &&
      "error" in err.value &&
      typeof err.value.error === "string"
    ) {
      return err.value.error
    }
    return "Too many requests. Please wait a moment and try again."
  }
  if (typeof err.value === "string" && err.value.trim()) {
    return err.value
  }
  if (err.value && typeof err.value === "object") {
    const obj = err.value as { error?: unknown; message?: unknown; summary?: unknown }
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message
    if (typeof obj.summary === "string" && obj.summary.trim()) return obj.summary
  }
  return fallback
}
