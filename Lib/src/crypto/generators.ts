import { sha256 } from "@noble/hashes/sha2.js"
import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  bytesToUtf8,
  concatBytes,
  getRandomBytes,
  randomInt,
  secureShuffle,
  toArrayBuffer,
  utf8ToBytes,
} from "./bytes"
import { DICEWARE_WORDLIST } from "./wordlist"

// ===========================================================================
// 1. Password Generator (8–256, min/max constraints, ambiguous, include/exclude, batch 1–10)
// ===========================================================================

export const UPPERCASE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
export const LOWERCASE_CHARS = "abcdefghijklmnopqrstuvwxyz"
export const NUMBER_CHARS = "0123456789"
export const SYMBOL_CHARS = "!@#$%^&*()-_=+[]{}|;:,.<>?/~"
export const AMBIGUOUS_CHARS = "O0oIl1|`'\""

export interface PasswordGeneratorOptions {
  length: number // 8..256
  uppercase: boolean
  lowercase: boolean
  numbers: boolean
  symbols: boolean
  avoidAmbiguous: boolean
  minLetters: number
  maxLetters: number
  minNumbers: number
  maxNumbers: number
  minSymbols: number
  maxSymbols: number
  excludeChars: string
  includeChars: string
  batch: number // 1..10
}

export const DEFAULT_PASSWORD_OPTIONS: PasswordGeneratorOptions = {
  length: 24,
  uppercase: true,
  lowercase: true,
  numbers: true,
  symbols: true,
  avoidAmbiguous: false,
  minLetters: 2,
  maxLetters: 256,
  minNumbers: 2,
  maxNumbers: 256,
  minSymbols: 2,
  maxSymbols: 256,
  excludeChars: "",
  includeChars: "",
  batch: 1,
}

export function clampPasswordOptions(opts: PasswordGeneratorOptions): PasswordGeneratorOptions {
  const length = Math.max(8, Math.min(256, Math.floor(opts.length || 24)))
  const batch = Math.max(1, Math.min(10, Math.floor(opts.batch || 1)))

  const clampPair = (minRaw: number, maxRaw: number, enabled: boolean): [number, number] => {
    if (!enabled) return [0, 0]
    const min = Math.max(0, Math.min(length, Math.floor(minRaw || 0)))
    const max = Math.max(min, Math.min(length, Math.floor(maxRaw ?? length)))
    return [min, max]
  }

  const lettersEnabled = opts.uppercase || opts.lowercase
  const [minLetters, maxLetters] = clampPair(opts.minLetters, opts.maxLetters, lettersEnabled)
  const [minNumbers, maxNumbers] = clampPair(opts.minNumbers, opts.maxNumbers, opts.numbers)
  const [minSymbols, maxSymbols] = clampPair(opts.minSymbols, opts.maxSymbols, opts.symbols)

  return {
    ...opts,
    length,
    batch,
    minLetters,
    maxLetters,
    minNumbers,
    maxNumbers,
    minSymbols,
    maxSymbols,
  }
}

function filterCharset(source: string, excluded: Set<string>, avoidAmbiguous: boolean): string {
  const amb = avoidAmbiguous ? new Set(AMBIGUOUS_CHARS) : null
  let out = ""
  const seen = new Set<string>()
  for (const ch of source) {
    if (excluded.has(ch) || amb?.has(ch) || seen.has(ch)) continue
    seen.add(ch)
    out += ch
  }
  return out
}

function pickChar(pool: string): string {
  return pool[randomInt(pool.length)]!
}

export interface PasswordBatchResult {
  passwords: string[]
  entropyBits: number
  error?: string
}

export function generatePasswords(rawOptions: PasswordGeneratorOptions): PasswordBatchResult {
  const opts = clampPasswordOptions(rawOptions)
  const excluded = new Set(opts.excludeChars)

  const upperPool = opts.uppercase ? filterCharset(UPPERCASE_CHARS, excluded, opts.avoidAmbiguous) : ""
  const lowerPool = opts.lowercase ? filterCharset(LOWERCASE_CHARS, excluded, opts.avoidAmbiguous) : ""
  const letterPool = upperPool + lowerPool
  const numberPool = opts.numbers ? filterCharset(NUMBER_CHARS, excluded, opts.avoidAmbiguous) : ""
  const symbolPool = opts.symbols ? filterCharset(SYMBOL_CHARS, excluded, opts.avoidAmbiguous) : ""
  const extraChars = Array.from(new Set(opts.includeChars.split("").filter((c) => !excluded.has(c)))).join("")

  if (!letterPool && !numberPool && !symbolPool && !extraChars) {
    return { passwords: [], entropyBits: 0, error: "Enable at least one character type or provide included characters." }
  }

  const minSum = opts.minLetters + opts.minNumbers + opts.minSymbols
  if (minSum > opts.length) {
    return {
      passwords: [],
      entropyBits: 0,
      error: `Minimum counts (${minSum}) exceed password length (${opts.length}).`,
    }
  }

  const maxSum =
    (letterPool ? opts.maxLetters : 0) +
    (numberPool ? opts.maxNumbers : 0) +
    (symbolPool ? opts.maxSymbols : 0) +
    (extraChars ? opts.length : 0)

  if (maxSum < opts.length) {
    return {
      passwords: [],
      entropyBits: 0,
      error: `Maximum counts (${maxSum}) are too low to fill length ${opts.length}.`,
    }
  }

  const poolSize = new Set((letterPool + numberPool + symbolPool + extraChars).split("")).size
  const entropyBits = poolSize > 1 ? Math.round(opts.length * Math.log2(poolSize)) : 0

  const passwords: string[] = []
  for (let b = 0; b < opts.batch; b++) {
    const chars: string[] = []
    let countLetters = 0
    let countNumbers = 0
    let countSymbols = 0

    // Guarantee required included characters (bounded by length)
    for (const ch of extraChars) {
      if (chars.length >= opts.length) break
      chars.push(ch)
    }

    // Satisfy minimums
    while (countLetters < opts.minLetters && letterPool && chars.length < opts.length) {
      // Balance upper/lower when both are enabled
      if (countLetters === 0 && upperPool) chars.push(pickChar(upperPool))
      else if (countLetters === 1 && lowerPool) chars.push(pickChar(lowerPool))
      else chars.push(pickChar(letterPool))
      countLetters++
    }
    while (countNumbers < opts.minNumbers && numberPool && chars.length < opts.length) {
      chars.push(pickChar(numberPool))
      countNumbers++
    }
    while (countSymbols < opts.minSymbols && symbolPool && chars.length < opts.length) {
      chars.push(pickChar(symbolPool))
      countSymbols++
    }

    // Fill remainder respecting max bounds
    let safety = 0
    while (chars.length < opts.length && safety < opts.length * 4) {
      safety++
      const candidates: Array<{ pool: string; kind: "letter" | "number" | "symbol" | "extra" }> = []
      if (letterPool && countLetters < opts.maxLetters) {
        candidates.push({ pool: letterPool, kind: "letter" })
      }
      if (numberPool && countNumbers < opts.maxNumbers) {
        candidates.push({ pool: numberPool, kind: "number" })
      }
      if (symbolPool && countSymbols < opts.maxSymbols) {
        candidates.push({ pool: symbolPool, kind: "symbol" })
      }
      if (candidates.length === 0 && extraChars) {
        candidates.push({ pool: extraChars, kind: "extra" })
      }
      if (candidates.length === 0) break

      // Weight selection by pool size for uniform character entropy
      const totalWeight = candidates.reduce((s, c) => s + c.pool.length, 0)
      let roll = randomInt(totalWeight)
      let picked = candidates[0]!
      for (const c of candidates) {
        if (roll < c.pool.length) {
          picked = c
          break
        }
        roll -= c.pool.length
      }
      chars.push(pickChar(picked.pool))
      if (picked.kind === "letter") countLetters++
      else if (picked.kind === "number") countNumbers++
      else if (picked.kind === "symbol") countSymbols++
    }

    passwords.push(secureShuffle(chars).join(""))
  }

  return { passwords, entropyBits }
}

// ===========================================================================
// 2. Passphrase Generator (3–32 words, separator/custom, case style, numbers)
// ===========================================================================

export type PassphraseCaseStyle = "lower" | "upper" | "title" | "camel" | "random"

export interface PassphraseGeneratorOptions {
  words: number // 3..32
  separator: string
  customSeparator: string
  caseStyle: PassphraseCaseStyle
  includeNumbers: boolean
  batch: number // 1..10
}

export const DEFAULT_PASSPHRASE_OPTIONS: PassphraseGeneratorOptions = {
  words: 5,
  separator: "-",
  customSeparator: "",
  caseStyle: "title",
  includeNumbers: true,
  batch: 1,
}

export interface PassphraseBatchResult {
  passphrases: string[]
  entropyBits: number
  wordListSize: number
}

export function generatePassphrases(opts: PassphraseGeneratorOptions): PassphraseBatchResult {
  const count = Math.max(3, Math.min(32, Math.floor(opts.words || 5)))
  const batch = Math.max(1, Math.min(10, Math.floor(opts.batch || 1)))
  const sep = opts.separator === "__custom__" ? opts.customSeparator : opts.separator
  const listLen = DICEWARE_WORDLIST.length

  const passphrases: string[] = []
  for (let b = 0; b < batch; b++) {
    const chosen: string[] = []
    for (let i = 0; i < count; i++) {
      let w = DICEWARE_WORDLIST[randomInt(listLen)]!
      switch (opts.caseStyle) {
        case "upper":
          w = w.toUpperCase()
          break
        case "title":
          w = w.charAt(0).toUpperCase() + w.slice(1)
          break
        case "camel":
          w = i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)
          break
        case "random":
          w = randomInt(2) === 1 ? w.charAt(0).toUpperCase() + w.slice(1) : w.toLowerCase()
          break
        default:
          w = w.toLowerCase()
      }
      chosen.push(w)
    }

    if (opts.includeNumbers) {
      const idx = randomInt(chosen.length)
      chosen[idx] = `${chosen[idx]}${randomInt(10)}`
    }

    passphrases.push(chosen.join(sep))
  }

  const baseEntropy = count * Math.log2(listLen)
  const numBonus = opts.includeNumbers ? Math.log2(count * 10) : 0
  return {
    passphrases,
    entropyBits: Math.round(baseEntropy + numBonus),
    wordListSize: listLen,
  }
}

export function generatePassphrase(opts: Omit<PassphraseGeneratorOptions, "batch"> & { batch?: number }): {
  passphrase: string
  entropyBits: number
  wordListSize: number
} {
  const res = generatePassphrases({ ...opts, batch: 1 })
  return {
    passphrase: res.passphrases[0] ?? "",
    entropyBits: res.entropyBits,
    wordListSize: res.wordListSize,
  }
}

// ===========================================================================
// 3. Base64 Encode / Decode
// ===========================================================================

export function encodeBase64(input: string, urlSafe = false, padding = true): string {
  const bytes = utf8ToBytes(input)
  let out = urlSafe ? bytesToBase64Url(bytes) : bytesToBase64(bytes)
  if (!padding) out = out.replace(/=+$/, "")
  return out
}

export function decodeBase64(input: string, urlSafe = false): { text: string; byteLength: number } {
  const trimmed = input.trim()
  if (!trimmed) return { text: "", byteLength: 0 }
  const bytes = urlSafe ? base64UrlToBytes(trimmed) : base64ToBytes(trimmed.replace(/-/g, "+").replace(/_/g, "/"))
  return { text: bytesToUtf8(bytes), byteLength: bytes.byteLength }
}

// ===========================================================================
// 4. RSA Key Generator (2048 / 3072 / 4096) & 5. SSH Key Generator (Ed25519 / RSA)
// ===========================================================================

export type RsaKeySize = 2048 | 3072 | 4096
export type SshAlgorithm = "ED25519" | "RSA_2048" | "RSA_4096"

export interface GeneratedKeyPairResult {
  algorithm: string
  publicKey: string
  privateKeyPem: string
  fingerprint: string
  comment?: string
  encrypted: boolean
}

function formatPem(bytes: Uint8Array, label: string): string {
  const b64 = bytesToBase64(bytes)
  const lines = b64.match(/.{1,64}/g) ?? [b64]
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`
}

async function encryptPemEnvelope(pkcs8: Uint8Array, passphrase: string): Promise<string> {
  const salt = getRandomBytes(16)
  const iv = getRandomBytes(12)
  const baseKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(utf8ToBytes(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"],
  )
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toArrayBuffer(salt), iterations: 310_000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  )
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(iv) }, aesKey, toArrayBuffer(pkcs8)),
  )
  const envelope = JSON.stringify({
    alg: "PBKDF2-SHA256+AES-256-GCM",
    iter: 310_000,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ct),
  })
  return formatPem(utf8ToBytes(envelope), "ENCRYPTED PRIVATE KEY")
}

function writeSshString(data: Uint8Array): Uint8Array {
  const len = new Uint8Array(4)
  new DataView(len.buffer).setUint32(0, data.byteLength, false)
  return concatBytes(len, data)
}

function sshSha256Fingerprint(wire: Uint8Array): string {
  return `SHA256:${bytesToBase64(sha256(wire)).replace(/=+$/, "")}`
}

export async function generateRsaKeyPairPem(params: {
  keySize: RsaKeySize
  passphrase?: string
  comment?: string
}): Promise<GeneratedKeyPairResult> {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: params.keySize,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"],
  )
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey))
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))
  const encrypted = Boolean(params.passphrase?.trim())
  const privateKeyPem = encrypted
    ? await encryptPemEnvelope(pkcs8, params.passphrase!.trim())
    : formatPem(pkcs8, "PRIVATE KEY")

  return {
    algorithm: `RSA_${params.keySize}`,
    publicKey: formatPem(spki, "PUBLIC KEY"),
    privateKeyPem,
    fingerprint: sshSha256Fingerprint(spki),
    comment: params.comment?.trim() || undefined,
    encrypted,
  }
}

function b64UrlToPositiveMpint(b64url: string): Uint8Array {
  let bytes = base64UrlToBytes(b64url)
  while (bytes.byteLength > 1 && bytes[0] === 0) {
    bytes = bytes.subarray(1)
  }
  if (bytes.byteLength > 0 && (bytes[0]! & 0x80) !== 0) {
    return concatBytes(new Uint8Array([0]), bytes)
  }
  return bytes
}

export async function generateSshKeyPair(params: {
  algorithm: SshAlgorithm
  comment?: string
  passphrase?: string
}): Promise<GeneratedKeyPairResult> {
  const cleanComment = (params.comment ?? "akaromi@local").replace(/[\r\n]/g, "").trim() || "akaromi@local"
  const encrypted = Boolean(params.passphrase?.trim())

  if (params.algorithm === "ED25519") {
    const kp = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair
    const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))
    const wire = concatBytes(writeSshString(utf8ToBytes("ssh-ed25519")), writeSshString(rawPub))
    const privateKeyPem = encrypted
      ? await encryptPemEnvelope(pkcs8, params.passphrase!.trim())
      : formatPem(pkcs8, "PRIVATE KEY")
    return {
      algorithm: "ED25519",
      publicKey: `ssh-ed25519 ${bytesToBase64(wire)} ${cleanComment}`,
      privateKeyPem,
      fingerprint: sshSha256Fingerprint(wire),
      comment: cleanComment,
      encrypted,
    }
  }

  const bits = params.algorithm === "RSA_4096" ? 4096 : 2048
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: bits,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey)
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))
  const eBytes = b64UrlToPositiveMpint(jwk.e!)
  const nBytes = b64UrlToPositiveMpint(jwk.n!)
  const wire = concatBytes(
    writeSshString(utf8ToBytes("ssh-rsa")),
    writeSshString(eBytes),
    writeSshString(nBytes),
  )
  const privateKeyPem = encrypted
    ? await encryptPemEnvelope(pkcs8, params.passphrase!.trim())
    : formatPem(pkcs8, "PRIVATE KEY")

  return {
    algorithm: params.algorithm,
    publicKey: `ssh-rsa ${bytesToBase64(wire)} ${cleanComment}`,
    privateKeyPem,
    fingerprint: sshSha256Fingerprint(wire),
    comment: cleanComment,
    encrypted,
  }
}
