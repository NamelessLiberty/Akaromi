import { treaty, type Treaty } from "@elysia/eden"
import type { App as EleuthiaApp } from "../../../../../Eleuthia/Elysia/src/app"
import { extensionApiFetch, getActiveApiBaseUrl } from "../lib/server-url"

export const ELEUTHIA_TARGET_APP_HEADER = "x-target-app"
export const ELEUTHIA_APP_ID = "eleuthia"

export interface CreateEleuthiaTreatyOptions {
  headers?: Record<string, string>
  fetcher?: typeof globalThis.fetch
}

export type EleuthiaTreatyClient = Treaty.Create<EleuthiaApp>

export function createEleuthiaTreaty(
  baseUrl?: string,
  options: CreateEleuthiaTreatyOptions = {},
): EleuthiaTreatyClient {
  const resolvedBase =
    baseUrl && (baseUrl.startsWith("http://") || baseUrl.startsWith("https://"))
      ? baseUrl.replace(/\/$/, "")
      : getActiveApiBaseUrl()

  return treaty<EleuthiaApp>(resolvedBase, {
    headers: {
      [ELEUTHIA_TARGET_APP_HEADER]: ELEUTHIA_APP_ID,
      ...options.headers,
    },
    fetcher: (options.fetcher ?? extensionApiFetch) as typeof globalThis.fetch,
    fetch: {
      credentials: "omit",
    },
  }) as unknown as EleuthiaTreatyClient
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
      typeof (err.value as { error?: unknown }).error === "string"
    ) {
      return (err.value as { error: string }).error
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
