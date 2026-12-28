import { argon2id } from "@noble/hashes/argon2.js"
import { hkdf } from "@noble/hashes/hkdf.js"
import { sha256 } from "@noble/hashes/sha2.js"
import {
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  getRandomBytes,
  toArrayBuffer,
  utf8ToBytes,
} from "./bytes"

export type KdfType = "argon2id" | "pbkdf2-sha256"

export interface KdfParams {
  kdfType: KdfType
  kdfIterations: number
  kdfMemoryMb: number | null
  kdfParallelism: number | null
  kdfSalt: string
}

export interface StretchedKey {
  encKey: Uint8Array
  macKey: Uint8Array
  raw: Uint8Array // 64 bytes: encKey (32) || macKey (32)
}

export const DEFAULT_ARGON2ID_PARAMS = {
  kdfType: "argon2id" as const,
  kdfIterations: 3,
  kdfMemoryMb: 64,
  kdfParallelism: 4,
}

export const DEFAULT_PBKDF2_PARAMS = {
  kdfType: "pbkdf2-sha256" as const,
  kdfIterations: 600_000,
  kdfMemoryMb: null,
  kdfParallelism: null,
}

export function createDefaultKdfParams(type: KdfType = "argon2id"): KdfParams {
  const salt = bytesToBase64(getRandomBytes(32))
  if (type === "pbkdf2-sha256") {
    return { ...DEFAULT_PBKDF2_PARAMS, kdfSalt: salt }
  }
  return { ...DEFAULT_ARGON2ID_PARAMS, kdfSalt: salt }
}

/**
 * Derives a 256-bit Master Key from the user's Master Password using Bitwarden's
 * KDF hierarchy (Argon2id default, PBKDF2-SHA256 600k+ option).
 */
export async function deriveMasterKey(
  masterPassword: string,
  params: KdfParams,
): Promise<Uint8Array> {
  const passwordBytes = utf8ToBytes(masterPassword)
  const saltBytes = base64ToBytes(params.kdfSalt)

  if (params.kdfType === "argon2id") {
    const preHashedSalt = sha256(saltBytes)
    const memoryKiB = (params.kdfMemoryMb ?? 64) * 1024
    const derived = argon2id(passwordBytes, preHashedSalt, {
      t: params.kdfIterations,
      m: memoryKiB,
      p: params.kdfParallelism ?? 4,
      dkLen: 32,
    })
    return new Uint8Array(derived)
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(passwordBytes),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(saltBytes),
      iterations: Math.max(600_000, params.kdfIterations),
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  )
  return new Uint8Array(bits)
}

/**
 * Bitwarden-aligned HKDF-Expand stretching of a 256-bit key into a 512-bit
 * `(encKey, macKey)` pair for AES-256-CBC + HMAC-SHA256 Encrypt-then-MAC.
 */
export function stretchMasterKey(masterKey: Uint8Array): StretchedKey {
  const encKey = new Uint8Array(hkdf(sha256, masterKey, undefined, utf8ToBytes("enc"), 32))
  const macKey = new Uint8Array(hkdf(sha256, masterKey, undefined, utf8ToBytes("mac"), 32))
  return {
    encKey,
    macKey,
    raw: concatBytes(encKey, macKey),
  }
}

export function splitSymmetricKey(raw64: Uint8Array): StretchedKey {
  if (raw64.byteLength !== 64) {
    throw new Error(`Expected 64-byte symmetric key, got ${raw64.byteLength}`)
  }
  return {
    encKey: raw64.subarray(0, 32),
    macKey: raw64.subarray(32, 64),
    raw: raw64,
  }
}

/**
 * Derives the client authentication hash sent to Akaromi's backend verifier:
 * `PBKDF2-SHA256(masterKey, masterPassword, 1 iter, 256-bit)`.
 * The server never receives the Master Password or Master Key.
 */
export async function deriveClientAuthHash(
  masterKey: Uint8Array,
  masterPassword: string,
): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(masterKey),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(utf8ToBytes(masterPassword)),
      iterations: 1,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  )
  return bytesToBase64(new Uint8Array(bits))
}

export function generateSymmetricKey64(): StretchedKey {
  const raw = getRandomBytes(64)
  return splitSymmetricKey(raw)
}
