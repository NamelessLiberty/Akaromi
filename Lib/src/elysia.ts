import { treaty } from "@elysia/eden"
import type { App as EleuthiaApp } from "../../../Eleuthia/Elysia/src/app"
import type { App as AkaromiApp } from "../../Elysia/src/app"

function resolveTreatyBaseUrl(baseUrl: string, fallbackPort: number): string {
  const normalized = baseUrl.replace(/\/$/, "")
  if (normalized.startsWith("http://") || normalized.startsWith("https://")) {
    return normalized
  }
  const path = normalized.startsWith("/") ? normalized : `/${normalized}`
  if (typeof window !== "undefined") {
    return `${window.location.origin}${path}`
  }
  return `http://127.0.0.1:${fallbackPort}${path}`
}

export function createAkaromiTreaty(baseUrl = "/elysia") {
  return treaty<AkaromiApp>(resolveTreatyBaseUrl(baseUrl, 10000), {
    fetch: {
      credentials: "include",
    },
  })
}

export function createEleuthiaTreaty(baseUrl = "/elysia") {
  return treaty<EleuthiaApp>(resolveTreatyBaseUrl(baseUrl, 10005), {
    fetch: {
      credentials: "include",
    },
  })
}

export function getEdenErrorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") return fallback
  const errObj = error as { value?: unknown; message?: string; status?: number }
  if (errObj.value && typeof errObj.value === "object") {
    const val = errObj.value as { detail?: string; error?: string; message?: string }
    if (typeof val.detail === "string" && val.detail) return val.detail
    if (typeof val.error === "string" && val.error) return val.error
    if (typeof val.message === "string" && val.message) return val.message
  }
  if (typeof errObj.message === "string" && errObj.message) return errObj.message
  return errObj.status ? `${fallback} (${errObj.status})` : fallback
}

export const elysia = createAkaromiTreaty()
export const eleuthia = createEleuthiaTreaty()

export type AkaromiTreatyClient = ReturnType<typeof createAkaromiTreaty>
export type EleuthiaTreatyClient = ReturnType<typeof createEleuthiaTreaty>
