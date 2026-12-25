import { base64ToBytes, bytesToBase64, randomBytes, toArrayBuffer, zeroize } from "./csprng"
import { PQE_ALGORITHM } from "./pqe"

const IDB_NAME = "akaromi_vault_db"
const IDB_VERSION = 2
const STORE_VAULT_META = "vault_meta"
const STORE_PIN = "pin_records"

const PIN_PBKDF2_ITERATIONS = 600_000
const PIN_MIN_ITERATIONS = 100_000
const PIN_MAX_ITERATIONS = 2_000_000
const PIN_SALT_BYTES = 16
const PIN_IV_BYTES = 12
const PIN_RECORD_VERSION = 3
export const MIN_PIN_LENGTH = 6
export const MAX_PIN_LENGTH = 12
export const MAX_PIN_ATTEMPTS = 5

export interface VaultMetaRecord {
  userId: string
  publicKey: string
  encryptedPrivateKey: string
  algorithm: typeof PQE_ALGORITHM
  keyVersion: number
  lastUnlockedAt: number | null
  updatedAt: number
}

export interface PinRecord {
  userId: string
  version: number
  algorithm: typeof PQE_ALGORITHM
  kdf: "PBKDF2-SHA256"
  iterations: number
  salt: string
  iv: string
  ciphertext: string
  failedAttempts: number
  pinLength: number
  updatedAt: number
}

function isSequentialPin(pin: string): boolean {
  if (pin.length < 2) return false
  let ascending = true
  let descending = true
  for (let i = 1; i < pin.length; i++) {
    const prev = pin.charCodeAt(i - 1)
    const curr = pin.charCodeAt(i)
    if (curr - prev !== 1) ascending = false
    if (prev - curr !== 1) descending = false
  }
  return ascending || descending
}

/**
 * Validates that a PIN contains strictly 6-12 numeric digits and rejects trivial patterns
 * (all-identical/repeating groups such as `000000` or `121212`, and sequential runs such as
 * `123456` or `654321`).
 *
 * Security note: A short numeric PIN stored locally in IndexedDB cannot defend against an
 * offline attacker who has extracted the device's database; even 600,000 PBKDF2-SHA256
 * iterations only slows brute force. True offline brute-force resistance requires a
 * hardware-backed platform keystore, WebAuthn PRF, or a server-split secret.
 */
export function validatePin(pin: string): { valid: boolean; error?: string } {
  if (!/^\d+$/.test(pin)) {
    return { valid: false, error: "PIN must contain digits only (0-9)." }
  }
  if (pin.length < MIN_PIN_LENGTH || pin.length > MAX_PIN_LENGTH) {
    return { valid: false, error: `PIN must be between ${MIN_PIN_LENGTH} and ${MAX_PIN_LENGTH} digits.` }
  }
  if (/^(\d+)\1+$/.test(pin)) {
    return { valid: false, error: "PIN cannot consist of repeated digits or patterns." }
  }
  if (isSequentialPin(pin)) {
    return { valid: false, error: "PIN cannot be a simple sequential run of digits." }
  }
  return { valid: true }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB is unavailable"))
      return
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_VAULT_META)) {
        db.createObjectStore(STORE_VAULT_META, { keyPath: "userId" })
      }
      if (!db.objectStoreNames.contains(STORE_PIN)) {
        db.createObjectStore(STORE_PIN, { keyPath: "userId" })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error("Failed to open Akaromi IndexedDB"))
  })
}

async function derivePinKey(pin: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const bytes = new TextEncoder().encode(pin)
  try {
    const baseKey = await crypto.subtle.importKey("raw", toArrayBuffer(bytes), "PBKDF2", false, ["deriveKey"])
    return await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: toArrayBuffer(salt), iterations, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    )
  } finally {
    zeroize(bytes)
  }
}

export async function saveVaultMetaRecord(record: VaultMetaRecord): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_VAULT_META, "readwrite")
    const req = tx.objectStore(STORE_VAULT_META).put({ ...record, algorithm: PQE_ALGORITHM })
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error ?? new Error("Failed to save vault metadata"))
  })
}

export async function getVaultMetaRecord(userId: string): Promise<VaultMetaRecord | null> {
  try {
    const db = await openDb()
    return await new Promise<VaultMetaRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_VAULT_META, "readonly")
      const req = tx.objectStore(STORE_VAULT_META).get(userId)
      req.onsuccess = () => resolve((req.result as VaultMetaRecord | undefined) ?? null)
      req.onerror = () => reject(req.error ?? new Error("Failed to read vault metadata"))
    })
  } catch {
    return null
  }
}

function buildPinAad(params: {
  userId: string
  version: number
  algorithm: typeof PQE_ALGORITHM
  kdf: "PBKDF2-SHA256"
  iterations: number
}): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      purpose: "akaromi-pin-vault-wrap",
      userId: params.userId,
      version: params.version,
      algorithm: params.algorithm,
      kdf: params.kdf,
      iterations: params.iterations,
    })
  )
}

/**
 * Wraps the user's ML-KEM-768 secret key with a PIN-derived AES-256-GCM key for local IndexedDB storage.
 *
 * Security note: PIN-wrapped keys remain vulnerable to offline brute-force if IndexedDB is
 * exfiltrated. Prefer full passphrase unlock or pair with a platform keystore / WebAuthn PRF
 * or server-split secret where offline resistance is required.
 */
export async function wrapSecretKeyWithPin(userId: string, secretKey: Uint8Array, pin: string): Promise<PinRecord> {
  const validation = validatePin(pin)
  if (!validation.valid) {
    throw new Error(validation.error ?? "Invalid PIN")
  }

  const salt = randomBytes(PIN_SALT_BYTES)
  const iv = randomBytes(PIN_IV_BYTES)
  const aad = buildPinAad({
    userId,
    version: PIN_RECORD_VERSION,
    algorithm: PQE_ALGORITHM,
    kdf: "PBKDF2-SHA256",
    iterations: PIN_PBKDF2_ITERATIONS,
  })
  const aesKey = await derivePinKey(pin, salt, PIN_PBKDF2_ITERATIONS)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
      aesKey,
      toArrayBuffer(secretKey)
    )
  )

  return {
    userId,
    version: PIN_RECORD_VERSION,
    algorithm: PQE_ALGORITHM,
    kdf: "PBKDF2-SHA256",
    iterations: PIN_PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(ciphertext),
    failedAttempts: 0,
    pinLength: pin.length,
    updatedAt: Date.now(),
  }
}

export async function unwrapSecretKeyWithPin(record: PinRecord, pin: string): Promise<Uint8Array> {
  if (!record || typeof record !== "object") {
    throw new Error("Invalid PIN record")
  }
  if (typeof record.userId !== "string" || record.userId.length === 0) {
    throw new Error("Invalid PIN record userId")
  }
  if (
    typeof record.version !== "number" ||
    !Number.isInteger(record.version) ||
    (record.version !== 2 && record.version !== PIN_RECORD_VERSION)
  ) {
    throw new Error("Unsupported PIN record version")
  }
  if (record.algorithm !== PQE_ALGORITHM) {
    throw new Error("Unsupported PIN record algorithm")
  }
  if (record.kdf !== "PBKDF2-SHA256") {
    throw new Error("Unsupported PIN record KDF")
  }
  if (
    typeof record.iterations !== "number" ||
    !Number.isInteger(record.iterations) ||
    record.iterations < PIN_MIN_ITERATIONS ||
    record.iterations > PIN_MAX_ITERATIONS
  ) {
    throw new Error("Invalid PIN record PBKDF2 iteration count")
  }
  if (
    typeof record.salt !== "string" ||
    typeof record.iv !== "string" ||
    typeof record.ciphertext !== "string"
  ) {
    throw new Error("Invalid PIN record encoding")
  }

  const salt = base64ToBytes(record.salt)
  const iv = base64ToBytes(record.iv)
  const ciphertext = base64ToBytes(record.ciphertext)
  if (salt.length !== PIN_SALT_BYTES) {
    throw new Error("Invalid PIN record salt length")
  }
  if (iv.length !== PIN_IV_BYTES) {
    throw new Error("Invalid PIN record IV length")
  }
  if (ciphertext.length === 0) {
    throw new Error("Invalid PIN record ciphertext")
  }

  const validation = validatePin(pin)
  if (!validation.valid) {
    throw new Error(validation.error ?? "Invalid PIN")
  }

  const aesKey = await derivePinKey(pin, salt, record.iterations)
  const params: AesGcmParams =
    record.version === PIN_RECORD_VERSION
      ? {
          name: "AES-GCM",
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(
            buildPinAad({
              userId: record.userId,
              version: record.version,
              algorithm: record.algorithm,
              kdf: record.kdf,
              iterations: record.iterations,
            })
          ),
        }
      : { name: "AES-GCM", iv: toArrayBuffer(iv) }

  const decrypted = await crypto.subtle.decrypt(params, aesKey, toArrayBuffer(ciphertext))
  return new Uint8Array(decrypted)
}

export async function savePinRecord(record: PinRecord): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PIN, "readwrite")
    const req = tx.objectStore(STORE_PIN).put(record)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error ?? new Error("Failed to save PIN record"))
  })
}

export async function getPinRecord(userId: string): Promise<PinRecord | null> {
  try {
    const db = await openDb()
    return await new Promise<PinRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_PIN, "readonly")
      const req = tx.objectStore(STORE_PIN).get(userId)
      req.onsuccess = () => resolve((req.result as PinRecord | undefined) ?? null)
      req.onerror = () => reject(req.error ?? new Error("Failed to read PIN record"))
    })
  } catch {
    return null
  }
}

export async function deletePinRecord(userId: string): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PIN, "readwrite")
      const req = tx.objectStore(STORE_PIN).delete(userId)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error ?? new Error("Failed to delete PIN record"))
    })
  } catch {
    // Ignore IDB errors during wipe
  }
}

export async function wipeAllLocalVaultData(userId?: string): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_PIN, STORE_VAULT_META], "readwrite")
      if (userId) {
        tx.objectStore(STORE_PIN).delete(userId)
        tx.objectStore(STORE_VAULT_META).delete(userId)
      } else {
        tx.objectStore(STORE_PIN).clear()
        tx.objectStore(STORE_VAULT_META).clear()
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    // Ignore IDB errors during wipe
  }
}
