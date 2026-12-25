import { base64ToBytes, bytesToBase64, randomBytes, toArrayBuffer, zeroize } from "./csprng"
import { PQE_ALGORITHM } from "./pqe"
import type { DecryptedCipher } from "../vault/types"

export const EXPORT_FORMAT_UNENCRYPTED = "akaromi-export-plain" as const
export const EXPORT_FORMAT_ENCRYPTED = "akaromi-export-encrypted" as const
export const EXPORT_VERSION = 1 as const
export const ENCRYPTED_EXPORT_VERSION = 2 as const
export const EXPORT_PBKDF2_ITERATIONS = 310_000
export const MIN_EXPORT_PASSPHRASE_LENGTH = 12

const EXPORT_SALT_BYTES = 16
const EXPORT_IV_BYTES = 12
const EXPORT_MIN_ITERATIONS = 100_000
const EXPORT_MAX_ITERATIONS = 2_000_000
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"])

function safeJsonParse<T>(json: string): T {
  return JSON.parse(json, (key, value) => (FORBIDDEN_JSON_KEYS.has(key) ? undefined : value)) as T
}

function buildExportAadV2(meta: {
  format: typeof EXPORT_FORMAT_ENCRYPTED
  version: typeof ENCRYPTED_EXPORT_VERSION
  algorithm: "AES-256-GCM"
  pqeTargetAlgorithm: string
  kdf: "PBKDF2-SHA256"
  iterations: number
  exportedAt: string
}): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      format: meta.format,
      version: meta.version,
      algorithm: meta.algorithm,
      pqeTargetAlgorithm: meta.pqeTargetAlgorithm,
      kdf: meta.kdf,
      iterations: meta.iterations,
      exportedAt: meta.exportedAt,
    })
  )
}

export interface PlainExportDocument {
  format: typeof EXPORT_FORMAT_UNENCRYPTED
  version: typeof EXPORT_VERSION
  encrypted: false
  exportedAt: string
  includeTrash: boolean
  items: DecryptedCipher[]
}

export interface EncryptedExportDocument {
  format: typeof EXPORT_FORMAT_ENCRYPTED
  version: typeof EXPORT_VERSION | typeof ENCRYPTED_EXPORT_VERSION
  encrypted: true
  exportedAt: string
  algorithm: "AES-256-GCM"
  pqeTargetAlgorithm: typeof PQE_ALGORITHM
  kdf: "PBKDF2-SHA256"
  iterations: number
  salt: string
  iv: string
  ciphertext: string
}

async function deriveExportKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const bytes = new TextEncoder().encode(passphrase)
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

export function buildUnencryptedJsonExport(items: readonly DecryptedCipher[], includeTrash = false): string {
  const selected = includeTrash ? items : items.filter((i) => i.deletedAt === null)
  const doc: PlainExportDocument = {
    format: EXPORT_FORMAT_UNENCRYPTED,
    version: EXPORT_VERSION,
    encrypted: false,
    exportedAt: new Date().toISOString(),
    includeTrash,
    items: [...selected],
  }
  return JSON.stringify(doc, null, 2)
}

/**
 * Neutralizes spreadsheet formula injection (CSV CWE-1236) by prefixing cells starting with
 * formula triggers (=, +, -, @), even when preceded by whitespace or control characters,
 * as well as standalone leading \t, \r, or \n.
 */
export function sanitizeCsvCell(value: string, protectFormulas = true): string {
  const str = String(value ?? "")
  const safe = protectFormulas && /^(?:[\s\u0000-\u001f]*[=+\-@]|[\t\r\n])/.test(str) ? `'${str}` : str
  if (/[",;\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

export function buildLoginCsvExport(items: readonly DecryptedCipher[], includeTrash = false): string {
  const selected = (includeTrash ? items : items.filter((i) => i.deletedAt === null)).filter(
    (i) => i.data.itemType === "login"
  )
  const lines = ["name,url,username,email,password,totp,notes"]
  for (const item of selected) {
    if (item.data.itemType !== "login") continue
    const primaryUrl = item.data.uris[0]?.uri ?? ""
    const primaryPassword = item.data.passwords[0]?.value ?? ""
    lines.push(
      [
        sanitizeCsvCell(item.title),
        sanitizeCsvCell(primaryUrl),
        sanitizeCsvCell(item.data.username),
        sanitizeCsvCell(item.data.email ?? ""),
        sanitizeCsvCell(primaryPassword),
        sanitizeCsvCell(item.data.totp?.secret ?? ""),
        sanitizeCsvCell(item.data.notes ?? ""),
      ].join(",")
    )
  }
  return lines.join("\n")
}

export async function buildEncryptedExport(
  items: readonly DecryptedCipher[],
  passphrase: string,
  includeTrash = false
): Promise<string> {
  if (!passphrase || passphrase.length < MIN_EXPORT_PASSPHRASE_LENGTH) {
    throw new Error(`Export passphrase must be at least ${MIN_EXPORT_PASSPHRASE_LENGTH} characters.`)
  }
  const plainJson = buildUnencryptedJsonExport(items, includeTrash)
  const plainBytes = new TextEncoder().encode(plainJson)
  const salt = randomBytes(EXPORT_SALT_BYTES)
  const iv = randomBytes(EXPORT_IV_BYTES)
  const exportedAt = new Date().toISOString()
  const aad = buildExportAadV2({
    format: EXPORT_FORMAT_ENCRYPTED,
    version: ENCRYPTED_EXPORT_VERSION,
    algorithm: "AES-256-GCM",
    pqeTargetAlgorithm: PQE_ALGORITHM,
    kdf: "PBKDF2-SHA256",
    iterations: EXPORT_PBKDF2_ITERATIONS,
    exportedAt,
  })

  try {
    const key = await deriveExportKey(passphrase, salt, EXPORT_PBKDF2_ITERATIONS)
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
        key,
        toArrayBuffer(plainBytes)
      )
    )

    const envelope: EncryptedExportDocument = {
      format: EXPORT_FORMAT_ENCRYPTED,
      version: ENCRYPTED_EXPORT_VERSION,
      encrypted: true,
      exportedAt,
      algorithm: "AES-256-GCM",
      pqeTargetAlgorithm: PQE_ALGORITHM,
      kdf: "PBKDF2-SHA256",
      iterations: EXPORT_PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(ct),
    }
    return JSON.stringify(envelope, null, 2)
  } finally {
    zeroize(plainBytes)
  }
}

export async function decryptAkaromiExport(
  jsonText: string,
  passphrase: string
): Promise<PlainExportDocument> {
  const parsed = safeJsonParse<Partial<EncryptedExportDocument> | null>(jsonText)
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.format !== EXPORT_FORMAT_ENCRYPTED ||
    parsed.encrypted !== true ||
    typeof parsed.salt !== "string" ||
    typeof parsed.iv !== "string" ||
    typeof parsed.ciphertext !== "string"
  ) {
    throw new Error("Invalid encrypted Akaromi export format.")
  }
  if (
    typeof parsed.version !== "number" ||
    !Number.isInteger(parsed.version) ||
    (parsed.version !== EXPORT_VERSION && parsed.version !== ENCRYPTED_EXPORT_VERSION)
  ) {
    throw new Error("Unsupported encrypted Akaromi export version.")
  }
  if (parsed.algorithm !== "AES-256-GCM") {
    throw new Error("Unsupported encrypted Akaromi export algorithm.")
  }
  if (parsed.kdf !== "PBKDF2-SHA256") {
    throw new Error("Unsupported encrypted Akaromi export KDF.")
  }
  if (
    typeof parsed.iterations !== "number" ||
    !Number.isInteger(parsed.iterations) ||
    parsed.iterations < EXPORT_MIN_ITERATIONS ||
    parsed.iterations > EXPORT_MAX_ITERATIONS
  ) {
    throw new Error("Invalid encrypted Akaromi export iteration count.")
  }

  const salt = base64ToBytes(parsed.salt)
  const iv = base64ToBytes(parsed.iv)
  const ct = base64ToBytes(parsed.ciphertext)
  if (salt.length !== EXPORT_SALT_BYTES) {
    throw new Error("Invalid encrypted Akaromi export salt length.")
  }
  if (iv.length !== EXPORT_IV_BYTES) {
    throw new Error("Invalid encrypted Akaromi export IV length.")
  }
  if (ct.length === 0) {
    throw new Error("Invalid encrypted Akaromi export ciphertext.")
  }

  let aad: Uint8Array
  if (parsed.version === ENCRYPTED_EXPORT_VERSION) {
    if (typeof parsed.exportedAt !== "string" || typeof parsed.pqeTargetAlgorithm !== "string") {
      throw new Error("Missing metadata in encrypted Akaromi export.")
    }
    aad = buildExportAadV2({
      format: EXPORT_FORMAT_ENCRYPTED,
      version: ENCRYPTED_EXPORT_VERSION,
      algorithm: "AES-256-GCM",
      pqeTargetAlgorithm: parsed.pqeTargetAlgorithm,
      kdf: "PBKDF2-SHA256",
      iterations: parsed.iterations,
      exportedAt: parsed.exportedAt,
    })
  } else {
    aad = new TextEncoder().encode(`${EXPORT_FORMAT_ENCRYPTED}:v${EXPORT_VERSION}`)
  }

  const key = await deriveExportKey(passphrase, salt, parsed.iterations)
  const decrypted = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
      key,
      toArrayBuffer(ct)
    )
  )
  try {
    const text = new TextDecoder().decode(decrypted)
    const doc = safeJsonParse<PlainExportDocument>(text)
    if (!doc || doc.format !== EXPORT_FORMAT_UNENCRYPTED || !Array.isArray(doc.items)) {
      throw new Error("Decrypted export payload is invalid.")
    }
    return doc
  } finally {
    zeroize(decrypted)
  }
}
