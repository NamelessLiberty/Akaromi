/**
 * Cryptographically secure randomness utilities using Web Crypto CSPRNG.
 * All bounded integer generation uses rejection sampling to guarantee zero modulo bias.
 */

const UINT32_RANGE = 0x1_0000_0000

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  if (length > 0) crypto.getRandomValues(out)
  return out
}

/**
 * Overwrites sensitive byte arrays with random data and then zeros them out.
 */
export function zeroize(bytes: Uint8Array | null | undefined): void {
  if (!bytes || bytes.length === 0) return
  try {
    crypto.getRandomValues(bytes)
  } catch {
    // Fallback to zeroing if CSPRNG unavailable during teardown
  }
  bytes.fill(0)
}

/**
 * Returns a uniformly distributed integer in [0, maxExclusive) using rejection sampling.
 */
export function randomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError("maxExclusive must be a positive integer")
  }
  if (maxExclusive === 1) return 0
  if (maxExclusive > UINT32_RANGE) {
    throw new RangeError("maxExclusive exceeds 32-bit range")
  }

  const limit = UINT32_RANGE - (UINT32_RANGE % maxExclusive)
  const buf = new Uint32Array(1)
  while (true) {
    crypto.getRandomValues(buf)
    const sample = buf[0]!
    if (sample < limit) {
      return sample % maxExclusive
    }
  }
}

/**
 * Unbiased Fisher-Yates shuffle using CSPRNG rejection sampling.
 */
export function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const tmp = items[i]!
    items[i] = items[j]!
    items[j] = tmp
  }
  return items
}

export function generateId(prefix = ""): string {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : bytesToHex(randomBytes(16))
  return prefix ? `${prefix}_${id}` : id
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array {
  const normalized = base64.replace(/\s+/g, "")
  const binary = atob(normalized)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

export function base64UrlToBytes(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/")
  const pad = base64.length % 4 ? "=".repeat(4 - (base64.length % 4)) : ""
  return base64ToBytes(base64 + pad)
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0")
  }
  return out
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/\s+/g, "")
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string")
  }
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}
