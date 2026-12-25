import { randomInt, shuffleInPlace } from "./csprng"
import { DICEWARE_WORDLIST } from "./wordlist"

export const BATCH_SIZES = [1, 2, 5, 10] as const
export type BatchSize = (typeof BATCH_SIZES)[number]

export type PassphraseCasing = "titlecase" | "lowercase" | "uppercase"

export const UPPERCASE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
export const LOWERCASE_CHARS = "abcdefghijklmnopqrstuvwxyz"
export const NUMBER_CHARS = "0123456789"
export const SYMBOL_CHARS = "!@#$%^&*()-_=+[]{}|;:,.<>?/~"
export const AMBIGUOUS_CHARS = "0Oo1lI|"

export interface PasswordGeneratorOptions {
  length: number
  uppercase: boolean
  lowercase: boolean
  numbers: boolean
  symbols: boolean
  minNumbers: number
  minSymbols: number
  avoidAmbiguous: boolean
  excludeChars: string
  includeChars: string
}

export interface PassphraseGeneratorOptions {
  wordCount: number
  separator: string
  casing: PassphraseCasing
  includeNumber: boolean
}

export interface GeneratedSecretResult {
  values: string[]
  entropyBits: number
  strengthScore: number // 0..5
  strengthLabel: string
  error?: string
  clampedNotice?: string
}

export const DEFAULT_PASSWORD_OPTIONS: PasswordGeneratorOptions = {
  length: 20,
  uppercase: true,
  lowercase: true,
  numbers: true,
  symbols: true,
  minNumbers: 2,
  minSymbols: 2,
  avoidAmbiguous: false,
  excludeChars: "",
  includeChars: "",
}

export const DEFAULT_PASSPHRASE_OPTIONS: PassphraseGeneratorOptions = {
  wordCount: 6,
  separator: "-",
  casing: "titlecase",
  includeNumber: true,
}

export const PASSPHRASE_SEPARATOR_PRESETS = [
  { label: "Hyphen (-)", value: "-" },
  { label: "Underscore (_)", value: "_" },
  { label: "Dot (.)", value: "." },
  { label: "Space", value: " " },
  { label: "Slash (/)", value: "/" },
  { label: "None", value: "" },
] as const

function uniqueChars(input: string): string {
  const seen = new Set<string>()
  let out = ""
  for (const ch of input) {
    if (!seen.has(ch)) {
      seen.add(ch)
      out += ch
    }
  }
  return out
}

function filterPool(chars: string, avoidAmbiguous: boolean, excludeChars: string): string {
  const blocked = new Set<string>()
  if (avoidAmbiguous) {
    for (const ch of AMBIGUOUS_CHARS) blocked.add(ch)
  }
  for (const ch of excludeChars) blocked.add(ch)
  let out = ""
  for (const ch of uniqueChars(chars)) {
    if (!blocked.has(ch)) out += ch
  }
  return out
}

export function rateEntropy(entropyBits: number): { score: number; label: string } {
  if (entropyBits <= 0) return { score: 0, label: "None" }
  if (entropyBits < 40) return { score: 1, label: "Very weak" }
  if (entropyBits < 60) return { score: 2, label: "Weak" }
  if (entropyBits < 80) return { score: 3, label: "Moderate" }
  if (entropyBits < 112) return { score: 4, label: "Strong" }
  return { score: 5, label: "Very strong" }
}

/**
 * Estimates Shannon-style entropy & 0..5 strength score for an arbitrary password.
 */
export function scorePasswordStrength(password: string): { entropyBits: number; score: number; label: string } {
  if (!password) return { entropyBits: 0, score: 0, label: "None" }
  let alphabet = 0
  if (/[a-z]/.test(password)) alphabet += 26
  if (/[A-Z]/.test(password)) alphabet += 26
  if (/[0-9]/.test(password)) alphabet += 10
  if (/[^a-zA-Z0-9]/.test(password)) alphabet += 32
  if (alphabet === 0) alphabet = 1
  const entropyBits = Math.round(password.length * Math.log2(alphabet))
  return { entropyBits, ...rateEntropy(entropyBits) }
}

function generateSinglePassword(
  length: number,
  pool: string,
  numPool: string,
  symPool: string,
  minNumbers: number,
  minSymbols: number
): string {
  const chars: string[] = []
  for (let i = 0; i < minNumbers; i++) {
    chars.push(numPool[randomInt(numPool.length)]!)
  }
  for (let i = 0; i < minSymbols; i++) {
    chars.push(symPool[randomInt(symPool.length)]!)
  }
  while (chars.length < length) {
    chars.push(pool[randomInt(pool.length)]!)
  }
  shuffleInPlace(chars)
  return chars.join("")
}

/**
 * Generates 1, 2, 5, or 10 cryptographically random passwords using rejection sampling.
 * When `includeChars` is non-empty, generates exclusively from `includeChars`
 * (still honoring `avoidAmbiguous` and `excludeChars`).
 */
export function generatePasswords(options: PasswordGeneratorOptions, batch: BatchSize = 1): GeneratedSecretResult {
  const length = Math.max(8, Math.min(256, Math.round(options.length || 20)))
  const hasCustomPool = options.includeChars.length > 0

  let pool: string
  let numPool: string
  let symPool: string

  if (hasCustomPool) {
    pool = filterPool(options.includeChars, options.avoidAmbiguous, options.excludeChars)
    numPool = filterPool(
      Array.from(pool).filter((c) => NUMBER_CHARS.includes(c)).join(""),
      false,
      ""
    )
    symPool = filterPool(
      Array.from(pool).filter((c) => !UPPERCASE_CHARS.includes(c) && !LOWERCASE_CHARS.includes(c) && !NUMBER_CHARS.includes(c)).join(""),
      false,
      ""
    )
  } else {
    const rawPool =
      (options.uppercase ? UPPERCASE_CHARS : "") +
      (options.lowercase ? LOWERCASE_CHARS : "") +
      (options.numbers ? NUMBER_CHARS : "") +
      (options.symbols ? SYMBOL_CHARS : "")
    pool = filterPool(rawPool, options.avoidAmbiguous, options.excludeChars)
    numPool = options.numbers ? filterPool(NUMBER_CHARS, options.avoidAmbiguous, options.excludeChars) : ""
    symPool = options.symbols ? filterPool(SYMBOL_CHARS, options.avoidAmbiguous, options.excludeChars) : ""
  }

  if (pool.length === 0) {
    return {
      values: [],
      entropyBits: 0,
      strengthScore: 0,
      strengthLabel: "None",
      error: "Resulting character alphabet is empty. Adjust your enabled sets or excluded characters.",
    }
  }

  let minNumbers = numPool.length > 0 ? Math.max(0, Math.round(options.minNumbers || 0)) : 0
  let minSymbols = symPool.length > 0 ? Math.max(0, Math.round(options.minSymbols || 0)) : 0
  let clampedNotice: string | undefined

  if (minNumbers + minSymbols > length) {
    const overflow = minNumbers + minSymbols - length
    const reduceSymbols = Math.min(minSymbols, overflow)
    minSymbols -= reduceSymbols
    const remaining = overflow - reduceSymbols
    minNumbers = Math.max(0, minNumbers - remaining)
    clampedNotice = `Minimum numbers/symbols clamped to fit length ${length}.`
  }

  const values: string[] = []
  for (let i = 0; i < batch; i++) {
    values.push(generateSinglePassword(length, pool, numPool, symPool, minNumbers, minSymbols))
  }

  const entropyBits = Math.round(length * Math.log2(pool.length))
  const { score, label } = rateEntropy(entropyBits)
  return {
    values,
    entropyBits,
    strengthScore: score,
    strengthLabel: label,
    clampedNotice,
  }
}

function applyCasing(word: string, casing: PassphraseCasing): string {
  if (casing === "uppercase") return word.toUpperCase()
  if (casing === "lowercase") return word.toLowerCase()
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

/**
 * Generates 1, 2, 5, or 10 cryptographically random diceware passphrases.
 */
export function generatePassphrases(options: PassphraseGeneratorOptions, batch: BatchSize = 1): GeneratedSecretResult {
  const wordCount = Math.max(3, Math.min(32, Math.round(options.wordCount || 6)))
  const wordlist = DICEWARE_WORDLIST
  const values: string[] = []

  for (let b = 0; b < batch; b++) {
    const words: string[] = []
    for (let i = 0; i < wordCount; i++) {
      words.push(applyCasing(wordlist[randomInt(wordlist.length)]!, options.casing))
    }
    if (options.includeNumber) {
      const targetIdx = randomInt(words.length)
      const digit = randomInt(10)
      words[targetIdx] = `${words[targetIdx]}${digit}`
    }
    values.push(words.join(options.separator))
  }

  const entropyBits = Math.round(wordCount * Math.log2(wordlist.length) + (options.includeNumber ? Math.log2(10 * wordCount) : 0))
  const { score, label } = rateEntropy(entropyBits)
  return {
    values,
    entropyBits,
    strengthScore: score,
    strengthLabel: label,
  }
}
