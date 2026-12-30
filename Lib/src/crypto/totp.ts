import { toArrayBuffer } from "./bytes"

export type TotpAlgorithm = "SHA-1" | "SHA-256" | "SHA-512"

export interface TotpConfig {
  secret: string
  algorithm: TotpAlgorithm
  digits: 6 | 7 | 8
  period: number
  issuer?: string
  label?: string
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

function stripTrailingEquals(value: string): string {
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 61) end--
  return end === value.length ? value : value.slice(0, end)
}

export function base32Decode(input: string): Uint8Array {
  const cleaned = stripTrailingEquals(input.toUpperCase().replace(/[\s-]/g, ""))
  if (!cleaned) return new Uint8Array(0)
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of cleaned) {
    const idx = BASE32.indexOf(ch)
    if (idx === -1) throw new Error(`Invalid Base32 character: ${ch}`)
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

export function parseOtpAuthUri(raw: string): TotpConfig | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (!trimmed.toLowerCase().startsWith("otpauth://")) {
    const cleaned = stripTrailingEquals(trimmed.toUpperCase().replace(/[\s-]/g, ""))
    if (!/^[A-Z2-7]{8,}$/.test(cleaned)) return null
    return {
      secret: cleaned,
      algorithm: "SHA-1",
      digits: 6,
      period: 30,
    }
  }

  try {
    const url = new URL(trimmed)
    if (url.protocol !== "otpauth:") return null
    const secret = stripTrailingEquals(
      (url.searchParams.get("secret") ?? "").toUpperCase().replace(/[\s-]/g, ""),
    )
    if (!secret) return null
    const algRaw = (url.searchParams.get("algorithm") ?? "SHA1").toUpperCase()
    const algorithm: TotpAlgorithm =
      algRaw === "SHA256" || algRaw === "SHA-256"
        ? "SHA-256"
        : algRaw === "SHA512" || algRaw === "SHA-512"
          ? "SHA-512"
          : "SHA-1"
    const digitsRaw = Number(url.searchParams.get("digits") ?? 6)
    const digits: 6 | 7 | 8 = digitsRaw === 7 ? 7 : digitsRaw === 8 ? 8 : 6
    const periodRaw = Number(url.searchParams.get("period") ?? 30)
    const period = Number.isFinite(periodRaw) && periodRaw >= 5 && periodRaw <= 300 ? Math.floor(periodRaw) : 30
    const pathLabel = decodeURIComponent(url.pathname.replace(/^\/+/, ""))
    const colon = pathLabel.indexOf(":")
    const issuerFromPath = colon > 0 ? pathLabel.slice(0, colon).trim() : undefined
    const label = colon > 0 ? pathLabel.slice(colon + 1).trim() : pathLabel || undefined
    const issuer = url.searchParams.get("issuer")?.trim() || issuerFromPath
    return { secret, algorithm, digits, period, issuer, label }
  } catch {
    return null
  }
}

export function buildOtpAuthUri(config: TotpConfig): string {
  const algParam = config.algorithm.replace("-", "")
  const name = config.issuer
    ? `${config.issuer}:${config.label ?? "account"}`
    : (config.label ?? "account")
  const params = new URLSearchParams({
    secret: config.secret,
    algorithm: algParam,
    digits: String(config.digits),
    period: String(config.period),
  })
  if (config.issuer) params.set("issuer", config.issuer)
  return `otpauth://totp/${encodeURIComponent(name)}?${params.toString()}`
}

export async function generateTotpCode(
  config: TotpConfig,
  nowMs = Date.now(),
): Promise<{ code: string; remainingSeconds: number; period: number }> {
  const keyBytes = base32Decode(config.secret)
  if (keyBytes.byteLength === 0) {
    throw new Error("TOTP secret is empty")
  }
  const period = config.period || 30
  const nowSec = Math.floor(nowMs / 1000)
  const counter = Math.floor(nowSec / period)
  const remainingSeconds = period - (nowSec % period)

  const counterBuf = new ArrayBuffer(8)
  const view = new DataView(counterBuf)
  view.setUint32(0, Math.floor(counter / 0x1_0000_0000), false)
  view.setUint32(4, counter >>> 0, false)

  const hmacKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(keyBytes),
    { name: "HMAC", hash: config.algorithm },
    false,
    ["sign"],
  )
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, counterBuf))
  const offset = hmac[hmac.byteLength - 1]! & 0x0f
  const bin =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff)
  const mod = 10 ** config.digits
  const code = String(bin % mod).padStart(config.digits, "0")
  return { code, remainingSeconds, period }
}
