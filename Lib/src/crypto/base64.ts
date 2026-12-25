import { base64ToBytes, base64UrlToBytes, bytesToBase64, bytesToBase64Url } from "./csprng"

/**
 * UTF-8 safe Base64 and Base64URL encoding/decoding helpers.
 */
export function encodeBase64Utf8(input: string, urlSafe = false): string {
  const bytes = new TextEncoder().encode(input)
  return urlSafe ? bytesToBase64Url(bytes) : bytesToBase64(bytes)
}

export function decodeBase64Utf8(input: string, urlSafe = false): string {
  const clean = input.trim()
  if (!clean) return ""
  const bytes = urlSafe ? base64UrlToBytes(clean) : base64ToBytes(clean)
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes)
}

export function encodeBase64Bytes(bytes: Uint8Array, urlSafe = false): string {
  return urlSafe ? bytesToBase64Url(bytes) : bytesToBase64(bytes)
}

export function decodeBase64ToBytes(input: string, urlSafe = false): Uint8Array {
  const clean = input.trim()
  if (!clean) return new Uint8Array(0)
  return urlSafe ? base64UrlToBytes(clean) : base64ToBytes(clean)
}
