import { hmac } from "@noble/hashes/hmac.js"
import { sha1 } from "@noble/hashes/legacy.js"
import { sha256, sha512 } from "@noble/hashes/sha2.js"

// RFC 4648 Base32 alphabet
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

export type TotpAlgorithm = "SHA-1" | "SHA-256" | "SHA-512"

export interface TotpConfig {
  secret: string
  algorithm?: TotpAlgorithm
  digits?: 6 | 7 | 8
  period?: number
  issuer?: string
  label?: string
}

export interface TotpCodePair {
  current: string
  next: string
  remainingSeconds: number
  period: number
  step: number
}

/**
 * Decodes an RFC 4648 Base32 string into raw bytes.
 * Strips whitespace, hyphens, and trailing '=' padding.
 */
export function base32Decode(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[\s\-_=]/g, "")
  if (clean.length === 0) return new Uint8Array(0)

  let bits = 0
  let value = 0
  const out: number[] = []

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!
    const idx = BASE32_ALPHABET.indexOf(ch)
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: ${ch}`)
    }
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

function computeHmac(algorithm: TotpAlgorithm, key: Uint8Array, msg: Uint8Array): Uint8Array {
  if (algorithm === "SHA-256") return hmac(sha256, key, msg)
  if (algorithm === "SHA-512") return hmac(sha512, key, msg)
  return hmac(sha1, key, msg)
}

/**
 * Generates an HOTP value strictly following RFC 4226 dynamic truncation.
 */
export function generateHotpFromBytes(
  key: Uint8Array,
  counter: bigint | number,
  digits: number = 6,
  algorithm: TotpAlgorithm = "SHA-1"
): string {
  const ctr = typeof counter === "bigint" ? counter : BigInt(counter)
  const counterBuf = new Uint8Array(8)
  const view = new DataView(counterBuf.buffer)
  view.setBigUint64(0, ctr, false)

  const digest = computeHmac(algorithm, key, counterBuf)
  const offset = digest[digest.length - 1]! & 0x0f
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff)

  const mod = 10 ** digits
  return String(binary % mod).padStart(digits, "0")
}

/**
 * Generates a strict RFC 6238 TOTP code from a raw byte key (used for Appendix B test vectors).
 */
export function generateTotpFromBytes(
  key: Uint8Array,
  timestampSeconds: number,
  digits: number = 6,
  periodSeconds: number = 30,
  algorithm: TotpAlgorithm = "SHA-1",
  t0Seconds: number = 0
): string {
  const step = Math.floor((timestampSeconds - t0Seconds) / periodSeconds)
  return generateHotpFromBytes(key, step, digits, algorithm)
}

/**
 * Generates a strict RFC 6238 TOTP code from a Base32 secret string.
 */
export function generateTotpCode(
  base32Secret: string,
  timestampMs: number = Date.now(),
  digits: 6 | 7 | 8 = 6,
  periodSeconds: number = 30,
  algorithm: TotpAlgorithm = "SHA-1"
): string {
  try {
    const key = base32Decode(base32Secret)
    if (key.length === 0) return "-".repeat(digits)
    const period = Math.max(10, Math.min(120, Math.round(periodSeconds || 30)))
    return generateTotpFromBytes(key, Math.floor(timestampMs / 1000), digits, period, algorithm)
  } catch {
    return "-".repeat(digits)
  }
}

export function getTotpRemainingSeconds(timestampMs: number = Date.now(), periodSeconds: number = 30): number {
  const period = Math.max(10, Math.min(120, Math.round(periodSeconds || 30)))
  const currentSec = Math.floor(timestampMs / 1000)
  return period - (currentSec % period)
}

/**
 * Generates BOTH the current and the next TOTP codes alongside countdown seconds.
 */
export function generateTotpCodePair(config: TotpConfig, timestampMs: number = Date.now()): TotpCodePair {
  const period = Math.max(10, Math.min(120, Math.round(config.period ?? 30)))
  const digits = config.digits === 7 || config.digits === 8 ? config.digits : 6
  const algorithm: TotpAlgorithm = config.algorithm === "SHA-256" || config.algorithm === "SHA-512" ? config.algorithm : "SHA-1"
  const sec = Math.floor(timestampMs / 1000)
  const step = Math.floor(sec / period)
  const remainingSeconds = period - (sec % period)

  try {
    const key = base32Decode(config.secret)
    if (key.length === 0) {
      const placeholder = "-".repeat(digits)
      return { current: placeholder, next: placeholder, remainingSeconds, period, step }
    }
    return {
      current: generateHotpFromBytes(key, step, digits, algorithm),
      next: generateHotpFromBytes(key, step + 1, digits, algorithm),
      remainingSeconds,
      period,
      step,
    }
  } catch {
    const placeholder = "-".repeat(digits)
    return { current: placeholder, next: placeholder, remainingSeconds, period, step }
  }
}

function normalizeAlgorithmParam(raw: string | null): TotpAlgorithm {
  const upper = (raw ?? "SHA1").toUpperCase().replace(/[^A-Z0-9]/g, "")
  if (upper === "SHA256") return "SHA-256"
  if (upper === "SHA512") return "SHA-512"
  return "SHA-1"
}

/**
 * Parses an `otpauth://totp/...` URI or raw Base32 secret with strict bounds.
 */
export function parseOtpAuthUri(input: string): TotpConfig | null {
  if (typeof input !== "string") return null
  const trimmed = input.trim()
  if (!trimmed || trimmed.length > 2048) return null

  if (!trimmed.toLowerCase().startsWith("otpauth://")) {
    const cleanSecret = trimmed.replace(/[\s\-]/g, "").toUpperCase()
    if (/^[A-Z2-7]+=*$/.test(cleanSecret) && cleanSecret.length >= 8 && cleanSecret.length <= 256) {
      return { secret: cleanSecret, algorithm: "SHA-1", digits: 6, period: 30 }
    }
    return null
  }

  try {
    const url = new URL(trimmed)
    if (url.protocol !== "otpauth:" || url.hostname.toLowerCase() !== "totp") return null
    const secret = url.searchParams.get("secret")?.replace(/[\s\-]/g, "").toUpperCase()
    if (!secret || !/^[A-Z2-7]+=*$/.test(secret)) return null

    const rawDigits = Number(url.searchParams.get("digits") ?? "6")
    const digits: 6 | 7 | 8 = rawDigits === 7 ? 7 : rawDigits === 8 ? 8 : 6
    const rawPeriod = Number(url.searchParams.get("period") ?? "30")
    const period = Number.isFinite(rawPeriod) ? Math.max(10, Math.min(120, Math.round(rawPeriod))) : 30
    const algorithm = normalizeAlgorithmParam(url.searchParams.get("algorithm"))
    const issuerParam = url.searchParams.get("issuer") ?? undefined

    let label = decodeURIComponent(url.pathname.replace(/^\/+/, ""))
    let inferredIssuer = issuerParam
    if (label.includes(":")) {
      const idx = label.indexOf(":")
      if (!inferredIssuer) inferredIssuer = label.slice(0, idx).trim()
      label = label.slice(idx + 1).trim()
    }

    return {
      secret,
      algorithm,
      digits,
      period,
      issuer: inferredIssuer || undefined,
      label: label || undefined,
    }
  } catch {
    return null
  }
}

export function buildOtpAuthUri(config: TotpConfig): string {
  const issuer = config.issuer?.trim() ?? "Akaromi"
  const label = config.label?.trim() ?? "account"
  const algo = (config.algorithm ?? "SHA-1").replace("-", "")
  const params = new URLSearchParams({
    secret: config.secret,
    issuer,
    algorithm: algo,
    digits: String(config.digits ?? 6),
    period: String(config.period ?? 30),
  })
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${label}`)}?${params.toString()}`
}
