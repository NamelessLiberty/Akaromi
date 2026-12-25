import { hkdf } from "@noble/hashes/hkdf.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js"
import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  randomBytes,
  toArrayBuffer,
  zeroize,
} from "./csprng"

export const PQE_ALGORITHM = "ML-KEM-768+AES-256-GCM" as const
export const PQE_ENVELOPE_PREFIX = "akpq1" as const
export const PQE_ENVELOPE_PREFIX_V2 = "akpq2" as const
export const PQE_ENVELOPE_VERSION = 1 as const
export const PQE_ENVELOPE_VERSION_V2 = 2 as const
export const PQE_WRAP_VERSION_V3 = 3 as const

const HKDF_INFO_V1 = new TextEncoder().encode("akaromi-vault-ml-kem-768-aes-256-gcm-v1")
const WRAP_SALT_BYTES = 16
const WRAP_IV_BYTES = 12
const CIPHER_IV_BYTES = 12
const MIN_WRAP_ITERATIONS = 100_000
const MAX_WRAP_ITERATIONS = 2_000_000
const ELEUTHIA_V1_ITERATIONS = 100_000
const AKAROMI_V2_ITERATIONS = 310_000
const AKAROMI_V3_ITERATIONS = 310_000

export interface VaultAadContext {
  userId?: string
  cipherId?: string
  field?: "title" | "data"
  keyVersion?: number
}

export interface WrapKeyAadContext {
  userId?: string
  keyVersion?: number
}

export interface PqeKeypair {
  algorithm: typeof PQE_ALGORITHM
  publicKey: Uint8Array
  secretKey: Uint8Array
  publicKeyBase64: string
}

export interface WrappedPrivateKeyEnvelope {
  version: number
  algorithm?: string
  kdf?: "PBKDF2-SHA256"
  iterations?: number
  salt: string
  iv: string
  wrapped: string
}

/**
 * Generates a fresh ML-KEM-768 post-quantum keypair client-side.
 */
export function generatePqeKeypair(): PqeKeypair {
  const { publicKey, secretKey } = ml_kem768.keygen()
  return {
    algorithm: PQE_ALGORITHM,
    publicKey,
    secretKey,
    publicKeyBase64: bytesToBase64(publicKey),
  }
}

/**
 * Computes a human-readable SHA-256 fingerprint of an ML-KEM-768 public key.
 */
export function calculatePublicKeyFingerprint(publicKey: Uint8Array | string): string {
  const bytes = typeof publicKey === "string" ? base64ToBytes(publicKey) : publicKey
  const digest = sha256(bytes)
  return `SHA256:${bytesToBase64(digest).replace(/=+$/g, "")}`
}

async function deriveAesKeyFromPassphrase(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const encoder = new TextEncoder()
  const passBytes = encoder.encode(passphrase)
  try {
    const baseKey = await crypto.subtle.importKey("raw", toArrayBuffer(passBytes), "PBKDF2", false, ["deriveKey"])
    return await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: toArrayBuffer(salt),
        iterations,
        hash: "SHA-256",
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    )
  } finally {
    zeroize(passBytes)
  }
}

function hasVaultAadContext(context?: VaultAadContext): context is VaultAadContext {
  return Boolean(
    context &&
      (context.userId !== undefined ||
        context.cipherId !== undefined ||
        context.field !== undefined ||
        context.keyVersion !== undefined)
  )
}

function buildVaultAadV2(context: VaultAadContext): Uint8Array {
  if (!hasVaultAadContext(context)) {
    throw new Error("Vault AAD context is required for akpq2 envelopes")
  }
  const canonical = JSON.stringify({
    protocol: PQE_ENVELOPE_PREFIX_V2,
    algorithm: PQE_ALGORITHM,
    userId: context.userId ?? null,
    cipherId: context.cipherId ?? null,
    field: context.field ?? null,
    keyVersion: context.keyVersion ?? null,
  })
  return new TextEncoder().encode(canonical)
}

function buildWrapAadV3(
  iterations: number,
  context?: WrapKeyAadContext
): Uint8Array {
  const canonical = JSON.stringify({
    purpose: "akaromi-pqe-private-key-wrap",
    version: PQE_WRAP_VERSION_V3,
    algorithm: PQE_ALGORITHM,
    kdf: "PBKDF2-SHA256",
    iterations,
    userId: context?.userId ?? null,
    keyVersion: context?.keyVersion ?? null,
  })
  return new TextEncoder().encode(canonical)
}

/**
 * Encrypts the ML-KEM-768 secret key with the user's passphrase for server storage.
 * Uses PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM with fresh random salt, IV, and v3 metadata AAD.
 */
export async function wrapPqePrivateKey(
  secretKey: Uint8Array,
  passphrase: string,
  context?: WrapKeyAadContext
): Promise<string> {
  const salt = randomBytes(WRAP_SALT_BYTES)
  const iv = randomBytes(WRAP_IV_BYTES)
  const aad = buildWrapAadV3(AKAROMI_V3_ITERATIONS, context)
  const wrappingKey = await deriveAesKeyFromPassphrase(passphrase, salt, AKAROMI_V3_ITERATIONS)
  const wrapped = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
      wrappingKey,
      toArrayBuffer(secretKey)
    )
  )

  const envelope: WrappedPrivateKeyEnvelope = {
    version: PQE_WRAP_VERSION_V3,
    algorithm: PQE_ALGORITHM,
    kdf: "PBKDF2-SHA256",
    iterations: AKAROMI_V3_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    wrapped: bytesToBase64(wrapped),
  }
  return JSON.stringify(envelope)
}

/**
 * Decrypts the user's ML-KEM-768 secret key from an Eleuthia v1 (100k PBKDF2), Akaromi v2 (310k PBKDF2),
 * or Akaromi v3 (310k PBKDF2 + metadata/context AAD) envelope.
 */
export async function unwrapPqePrivateKey(
  envelopeJson: string,
  passphrase: string,
  context?: WrapKeyAadContext
): Promise<Uint8Array> {
  const parsed = JSON.parse(envelopeJson) as Partial<WrappedPrivateKeyEnvelope> | null
  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof parsed.salt !== "string" ||
    typeof parsed.iv !== "string" ||
    typeof parsed.wrapped !== "string"
  ) {
    throw new Error("Invalid encrypted private key envelope")
  }
  if (
    typeof parsed.version !== "number" ||
    !Number.isInteger(parsed.version) ||
    parsed.version < 1 ||
    parsed.version > PQE_WRAP_VERSION_V3
  ) {
    throw new Error("Unsupported encrypted private key envelope version")
  }

  if (parsed.version >= 2) {
    if (parsed.algorithm !== PQE_ALGORITHM) {
      throw new Error("Unsupported encrypted private key algorithm")
    }
    if (parsed.kdf !== "PBKDF2-SHA256") {
      throw new Error("Unsupported encrypted private key KDF")
    }
  } else {
    if (parsed.algorithm !== undefined && parsed.algorithm !== PQE_ALGORITHM) {
      throw new Error("Unsupported encrypted private key algorithm")
    }
    if (parsed.kdf !== undefined && parsed.kdf !== "PBKDF2-SHA256") {
      throw new Error("Unsupported encrypted private key KDF")
    }
  }

  let iterations: number
  if (parsed.iterations === undefined) {
    if (parsed.version >= 2) {
      throw new Error("Missing PBKDF2 iteration count in encrypted private key envelope")
    }
    iterations = ELEUTHIA_V1_ITERATIONS
  } else {
    if (
      typeof parsed.iterations !== "number" ||
      !Number.isInteger(parsed.iterations) ||
      parsed.iterations < MIN_WRAP_ITERATIONS ||
      parsed.iterations > MAX_WRAP_ITERATIONS
    ) {
      throw new Error("Invalid PBKDF2 iteration count in encrypted private key envelope")
    }
    iterations = parsed.iterations
  }

  const salt = base64ToBytes(parsed.salt)
  const iv = base64ToBytes(parsed.iv)
  const wrapped = base64ToBytes(parsed.wrapped)
  if (salt.length !== WRAP_SALT_BYTES) {
    throw new Error("Invalid encrypted private key salt length")
  }
  if (iv.length !== WRAP_IV_BYTES) {
    throw new Error("Invalid encrypted private key IV length")
  }
  if (wrapped.length === 0) {
    throw new Error("Invalid encrypted private key ciphertext")
  }

  const wrappingKey = await deriveAesKeyFromPassphrase(passphrase, salt, iterations)
  const params: AesGcmParams =
    parsed.version === PQE_WRAP_VERSION_V3
      ? { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(buildWrapAadV3(iterations, context)) }
      : { name: "AES-GCM", iv: toArrayBuffer(iv) }

  const decrypted = await crypto.subtle.decrypt(params, wrappingKey, toArrayBuffer(wrapped))
  return new Uint8Array(decrypted)
}

async function deriveItemAesKey(sharedSecret: Uint8Array, salt: Uint8Array, info: Uint8Array): Promise<CryptoKey> {
  const derived = hkdf(sha256, sharedSecret, salt, info, 32)
  try {
    return await crypto.subtle.importKey("raw", toArrayBuffer(derived), { name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ])
  } finally {
    zeroize(derived)
  }
}

/**
 * Encrypts a UTF-8 plaintext string using ML-KEM-768 hybrid KEM + HKDF-SHA256 + AES-256-GCM.
 * - When `context` is provided, emits `akpq2.<kemCiphertextB64u>.<ivB64u>.<aesCiphertextB64u>`
 *   with canonicalized context JSON bound into both HKDF info and AES-GCM AAD.
 * - When `context` is omitted, emits legacy `akpq1.<kemCiphertextB64u>.<ivB64u>.<aesCiphertextB64u>`.
 * Every call generates a fresh KEM encapsulation and a fresh random 96-bit IV.
 */
export async function encryptVaultPayload(
  plaintext: string,
  publicKey: Uint8Array | string,
  context?: VaultAadContext
): Promise<string> {
  const pk = typeof publicKey === "string" ? base64ToBytes(publicKey) : publicKey
  const { cipherText: kemCiphertext, sharedSecret } = ml_kem768.encapsulate(pk)
  const iv = randomBytes(CIPHER_IV_BYTES)
  const encoded = new TextEncoder().encode(plaintext)
  const useV2 = context !== undefined
  const prefix = useV2 ? PQE_ENVELOPE_PREFIX_V2 : PQE_ENVELOPE_PREFIX

  try {
    const aad = useV2
      ? buildVaultAadV2(context)
      : new TextEncoder().encode(`${PQE_ENVELOPE_PREFIX}:${PQE_ALGORITHM}`)
    const hkdfInfo = useV2 ? aad : HKDF_INFO_V1
    const aesKey = await deriveItemAesKey(sharedSecret, iv, hkdfInfo)
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
        aesKey,
        toArrayBuffer(encoded)
      )
    )
    return `${prefix}.${bytesToBase64Url(kemCiphertext)}.${bytesToBase64Url(iv)}.${bytesToBase64Url(encrypted)}`
  } finally {
    zeroize(sharedSecret)
    zeroize(encoded)
  }
}

/**
 * Decrypts an `akpq1` (legacy) or `akpq2` (context-bound AAD) ML-KEM-768 + AES-256-GCM envelope
 * using the user's ML-KEM-768 secret key.
 * For `akpq2` envelopes, a matching `context` is mandatory; missing or mismatched context fails decryption.
 */
export async function decryptVaultPayload(
  envelope: string,
  secretKey: Uint8Array,
  context?: VaultAadContext
): Promise<string> {
  if (!envelope || typeof envelope !== "string") {
    throw new Error("Invalid encrypted envelope")
  }
  const parts = envelope.split(".")
  const versionPrefix = parts[0]
  if (parts.length !== 4 || (versionPrefix !== PQE_ENVELOPE_PREFIX && versionPrefix !== PQE_ENVELOPE_PREFIX_V2)) {
    throw new Error("Unsupported vault envelope version")
  }
  const isV2 = versionPrefix === PQE_ENVELOPE_PREFIX_V2
  if (isV2 && !hasVaultAadContext(context)) {
    throw new Error("Vault AAD context is required to decrypt akpq2 envelopes")
  }

  const kemCiphertext = base64UrlToBytes(parts[1]!)
  const iv = base64UrlToBytes(parts[2]!)
  const ciphertext = base64UrlToBytes(parts[3]!)
  if (iv.length !== CIPHER_IV_BYTES) {
    throw new Error("Invalid vault envelope IV length")
  }

  const sharedSecret = ml_kem768.decapsulate(kemCiphertext, secretKey)
  try {
    const aad = isV2
      ? buildVaultAadV2(context!)
      : new TextEncoder().encode(`${PQE_ENVELOPE_PREFIX}:${PQE_ALGORITHM}`)
    const hkdfInfo = isV2 ? aad : HKDF_INFO_V1
    const aesKey = await deriveItemAesKey(sharedSecret, iv, hkdfInfo)
    const decrypted = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
        aesKey,
        toArrayBuffer(ciphertext)
      )
    )
    try {
      return new TextDecoder().decode(decrypted)
    } finally {
      zeroize(decrypted)
    }
  } finally {
    zeroize(sharedSecret)
  }
}

export async function encryptVaultObject<T>(
  value: T,
  publicKey: Uint8Array | string,
  context?: VaultAadContext
): Promise<string> {
  return encryptVaultPayload(JSON.stringify(value), publicKey, context)
}

export async function decryptVaultObject<T>(
  envelope: string,
  secretKey: Uint8Array,
  context?: VaultAadContext
): Promise<T> {
  const json = await decryptVaultPayload(envelope, secretKey, context)
  return JSON.parse(json) as T
}
