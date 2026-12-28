import { base64ToBytes, bytesToBase64, getRandomBytes, toArrayBuffer, utf8ToBytes } from "./bytes"
import { decryptType2Bytes, encryptType2Bytes } from "./enc-string"
import { splitSymmetricKey, stretchMasterKey, type StretchedKey } from "./kdf"

export const PIN_MAX_ATTEMPTS = 5
const PIN_PBKDF2_ITERATIONS = 600_000
const PIN_STORAGE_PREFIX = "akaromi.pin.v1."

export interface PinLockEnvelope {
  salt: string
  wrappedUserSymmetricKey: string
  failedAttempts: number
  persisted: boolean
}

// In-memory PIN envelope (default Bitwarden behavior: cleared on tab reload)
const memoryPinMap = new Map<string, PinLockEnvelope>()

async function derivePinStretchedKey(pin: string, saltB64: string): Promise<StretchedKey> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(utf8ToBytes(pin)),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(base64ToBytes(saltB64)),
      iterations: PIN_PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  )
  return stretchMasterKey(new Uint8Array(bits))
}

function storageKey(userId: string): string {
  return `${PIN_STORAGE_PREFIX}${userId}`
}

export function getPinEnvelope(userId: string): PinLockEnvelope | null {
  const mem = memoryPinMap.get(userId)
  if (mem) return mem
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(storageKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as PinLockEnvelope
    if (!parsed?.salt || !parsed?.wrappedUserSymmetricKey) return null
    return parsed
  } catch {
    return null
  }
}

export function hasPinEnabled(userId: string): boolean {
  return getPinEnvelope(userId) !== null
}

export function clearPinEnvelope(userId: string): void {
  memoryPinMap.delete(userId)
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(storageKey(userId))
    } catch {
      // ignore
    }
  }
}

/**
 * Configures a local PIN quick-unlock envelope.
 * - `persistAcrossReloads = false` (default): in-memory only; Master Password required after page reload.
 * - `persistAcrossReloads = true`: PBKDF2-SHA256 (600k iter) wrapped key in `localStorage`, wiped after 5 failed attempts.
 */
export async function setupPinEnvelope(
  userId: string,
  pin: string,
  userSymmetricKey: StretchedKey,
  persistAcrossReloads = false,
): Promise<PinLockEnvelope> {
  if (pin.trim().length < 4) {
    throw new Error("PIN must be at least 4 characters")
  }
  const salt = bytesToBase64(getRandomBytes(32))
  const pinKey = await derivePinStretchedKey(pin, salt)
  const wrappedUserSymmetricKey = await encryptType2Bytes(userSymmetricKey.raw, pinKey, {
    recordType: "account",
  })
  const envelope: PinLockEnvelope = {
    salt,
    wrappedUserSymmetricKey,
    failedAttempts: 0,
    persisted: persistAcrossReloads,
  }
  memoryPinMap.set(userId, envelope)
  if (typeof window !== "undefined") {
    try {
      if (persistAcrossReloads) {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(envelope))
      } else {
        window.localStorage.removeItem(storageKey(userId))
      }
    } catch {
      // ignore
    }
  }
  return envelope
}

export async function unlockWithPin(
  userId: string,
  pin: string,
): Promise<
  | { ok: true; userSymmetricKey: StretchedKey }
  | { ok: false; wiped: boolean; remainingAttempts: number }
> {
  const envelope = getPinEnvelope(userId)
  if (!envelope) {
    return { ok: false, wiped: true, remainingAttempts: 0 }
  }

  try {
    const pinKey = await derivePinStretchedKey(pin, envelope.salt)
    const rawUsk = await decryptType2Bytes(envelope.wrappedUserSymmetricKey, pinKey, {
      recordType: "account",
    })
    const resetEnv: PinLockEnvelope = { ...envelope, failedAttempts: 0 }
    memoryPinMap.set(userId, resetEnv)
    if (resetEnv.persisted && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(resetEnv))
      } catch {
        // ignore
      }
    }
    return { ok: true, userSymmetricKey: splitSymmetricKey(rawUsk) }
  } catch {
    const failedAttempts = envelope.failedAttempts + 1
    if (failedAttempts >= PIN_MAX_ATTEMPTS) {
      clearPinEnvelope(userId)
      return { ok: false, wiped: true, remainingAttempts: 0 }
    }
    const updated: PinLockEnvelope = { ...envelope, failedAttempts }
    memoryPinMap.set(userId, updated)
    if (updated.persisted && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(updated))
      } catch {
        // ignore
      }
    }
    return {
      ok: false,
      wiped: false,
      remainingAttempts: PIN_MAX_ATTEMPTS - failedAttempts,
    }
  }
}
