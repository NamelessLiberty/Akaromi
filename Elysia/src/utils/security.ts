import { timingSafeEqual as nodeTimingSafeEqual } from "node:crypto"
import { env } from "../env/env"

export type RequestAuthSource = "bearer" | "api-key" | "cookie"

export function safeSecretEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  if (bufA.length !== bufB.length) return false
  return nodeTimingSafeEqual(bufA, bufB)
}

export function generateUuid(): string {
  return crypto.randomUUID()
}

export function problemResponse(status: number, code: string, title: string, detail: string) {
  return {
    type: `urn:akaromi:problem:${code}`,
    title,
    status,
    detail,
    code,
  }
}

export function getRequestTokenWithSource(
  headers: Headers,
  cookieHeader?: string | null
): { token: string | null; source: RequestAuthSource | null } {
  const auth = headers.get("authorization")
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7).trim()
    if (token) return { token, source: "bearer" }
  }
  const apiKey = headers.get("x-api-key") ?? headers.get("apikey")
  if (apiKey?.trim()) return { token: apiKey.trim(), source: "api-key" }
  const rawCookie = cookieHeader ?? headers.get("cookie")
  if (rawCookie) {
    for (const part of rawCookie.split(";")) {
      const idx = part.indexOf("=")
      if (idx === -1) continue
      const k = part.slice(0, idx).trim()
      if (k === "eleuthia_session") {
        const v = part.slice(idx + 1).trim()
        if (v) {
          try {
            return { token: decodeURIComponent(v), source: "cookie" }
          } catch {
            return { token: null, source: null }
          }
        }
      }
    }
  }
  return { token: null, source: null }
}

export function getRequestToken(headers: Headers, cookieHeader?: string | null): string | null {
  return getRequestTokenWithSource(headers, cookieHeader).token
}

function parseHttpOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * Derives allowed browser origins from trusted configuration only (never from request headers).
 * Reads `Bun.env.APP_URL` only when `env.APP_URL` is the build-time placeholder.
 */
export function getAllowedOrigins(): string[] {
  const allowed = new Set<string>()
  const rawAppUrl = env.APP_URL !== "build-placeholder" ? env.APP_URL : (Bun.env.APP_URL ?? "")
  if (rawAppUrl) {
    const origin = parseHttpOrigin(rawAppUrl)
    if (origin) allowed.add(origin)
  }
  const extra = Bun.env.ALLOWED_ORIGINS
  if (extra) {
    for (const entry of extra.split(",")) {
      const origin = parseHttpOrigin(entry)
      if (origin) allowed.add(origin)
    }
  }
  return [...allowed]
}

export function verifyCsrfHeaders(headers: Headers): { ok: boolean; reason?: string } {
  const secFetchSite = headers.get("sec-fetch-site")?.trim().toLowerCase() ?? null
  if (secFetchSite === "cross-site") {
    return { ok: false, reason: "Cross-site cookie-authenticated request rejected." }
  }

  const allowedOrigins = getAllowedOrigins()
  const originHeader = headers.get("origin")
  if (originHeader !== null) {
    const parsedOrigin = parseHttpOrigin(originHeader)
    if (!parsedOrigin || !allowedOrigins.includes(parsedOrigin)) {
      return { ok: false, reason: "Request Origin is not allowed for cookie-authenticated mutation." }
    }
    return { ok: true }
  }

  const refererHeader = headers.get("referer")
  if (refererHeader !== null) {
    const parsedReferer = parseHttpOrigin(refererHeader)
    if (!parsedReferer || !allowedOrigins.includes(parsedReferer)) {
      return { ok: false, reason: "Request Referer is not allowed for cookie-authenticated mutation." }
    }
    return { ok: true }
  }

  if (secFetchSite === "same-origin") {
    return { ok: true }
  }

  return { ok: false, reason: "Missing Origin/Referer header for cookie-authenticated mutation." }
}

const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export function decodeStrictBase64(value: string): Uint8Array | null {
  if (!value || value.length % 4 !== 0 || !STRICT_BASE64_RE.test(value)) return null
  const buf = Buffer.from(value, "base64")
  if (buf.length === 0 || buf.toString("base64") !== value) return null
  return new Uint8Array(buf)
}

export function normalizeByteLength(str: string): number {
  return Buffer.byteLength(str, "utf8")
}
