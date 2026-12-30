import type { DecryptedCipher } from "../types"

export interface WeakPasswordFinding {
  cipher: DecryptedCipher
  score: 0 | 1 | 2 | 3 | 4
  entropyBits: number
  reasons: string[]
}

export interface ReusedPasswordGroup {
  passwordHash: string
  count: number
  ciphers: DecryptedCipher[]
}

export interface VaultSecurityReport {
  totalLogins: number
  weakPasswords: WeakPasswordFinding[]
  reusedGroups: ReusedPasswordGroup[]
  noTwoFactor: DecryptedCipher[]
  noPasskey: DecryptedCipher[]
  uniqueEmails: string[]
  healthScore: number // 0..100
}

const COMMON_PATTERNS = ["password", "123456", "qwerty", "admin", "welcome", "letmein", "abc123", "iloveyou", "monkey", "dragon"]

export function evaluatePasswordStrength(
  password: string,
  contextHints: string[] = [],
): { score: 0 | 1 | 2 | 3 | 4; entropyBits: number; reasons: string[] } {
  if (!password) {
    return { score: 0, entropyBits: 0, reasons: ["Missing password"] }
  }

  const reasons: string[] = []
  let charset = 0
  const hasLower = /[a-z]/.test(password)
  const hasUpper = /[A-Z]/.test(password)
  const hasDigit = /\d/.test(password)
  const hasSymbol = /[^A-Za-z0-9]/.test(password)
  if (hasLower) charset += 26
  if (hasUpper) charset += 26
  if (hasDigit) charset += 10
  if (hasSymbol) charset += 33

  let entropyBits = charset > 0 ? Math.round(password.length * Math.log2(charset)) : 0
  const lower = password.toLowerCase()

  if (password.length < 10) {
    reasons.push("Too short (< 10 chars)")
    entropyBits = Math.min(entropyBits, 35)
  } else if (password.length < 12) {
    reasons.push("Recommended minimum is 12+ characters")
  }

  const classes = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length
  if (classes < 3) {
    reasons.push("Low character variety")
  }

  if (COMMON_PATTERNS.some((p) => lower.includes(p))) {
    reasons.push("Contains a common dictionary pattern")
    entropyBits = Math.min(entropyBits, 30)
  }

  if (/(.)\1{2,}/.test(password)) {
    reasons.push("Contains repeated characters")
    entropyBits = Math.max(0, entropyBits - 12)
  }

  for (const hint of contextHints) {
    const clean = hint.trim().toLowerCase()
    if (clean.length >= 4 && lower.includes(clean)) {
      reasons.push("Contains username or title")
      entropyBits = Math.max(0, entropyBits - 16)
      break
    }
  }

  let score: 0 | 1 | 2 | 3 | 4 = 4
  if (entropyBits < 28) score = 0
  else if (entropyBits < 45) score = 1
  else if (entropyBits < 60) score = 2
  else if (entropyBits < 80) score = 3

  return { score, entropyBits, reasons }
}

/**
 * Computes zero-knowledge client-side security reports across unlocked vault ciphers.
 */
export function analyzeVaultSecurity(ciphers: readonly DecryptedCipher[]): VaultSecurityReport {
  const active = ciphers.filter((c) => !c.deletedAt)
  const logins = active.filter((c) => c.data.itemType === "login")

  const weakPasswords: WeakPasswordFinding[] = []
  const byPassword = new Map<string, DecryptedCipher[]>()
  const noTwoFactor: DecryptedCipher[] = []
  const noPasskey: DecryptedCipher[] = []
  const emailSet = new Set<string>()

  function isLikelyEmail(value: string): boolean {
    if (!value || /\s/.test(value)) return false
    const at = value.indexOf("@")
    if (at <= 0 || at !== value.lastIndexOf("@")) return false
    const domain = value.slice(at + 1)
    const dot = domain.lastIndexOf(".")
    return dot > 0 && dot < domain.length - 1
  }

  for (const c of active) {
    if (c.data.itemType === "identity" && isLikelyEmail(c.data.email.trim())) {
      emailSet.add(c.data.email.trim().toLowerCase())
    }
    if (c.data.itemType !== "login") continue

    if (isLikelyEmail(c.data.username.trim())) {
      emailSet.add(c.data.username.trim().toLowerCase())
    }
    if (c.data.email && isLikelyEmail(c.data.email.trim())) {
      emailSet.add(c.data.email.trim().toLowerCase())
    }

    const pwd = c.data.password
    const res = evaluatePasswordStrength(pwd, [c.data.username, c.title])
    if (res.score <= 2) {
      weakPasswords.push({
        cipher: c,
        score: res.score,
        entropyBits: res.entropyBits,
        reasons: res.reasons,
      })
    }

    if (pwd) {
      const list = byPassword.get(pwd) ?? []
      list.push(c)
      byPassword.set(pwd, list)
    }

    if (!c.data.totp?.secret) {
      noTwoFactor.push(c)
    }
    if (!c.data.passkeys || c.data.passkeys.length === 0) {
      noPasskey.push(c)
    }
  }

  const reusedGroups: ReusedPasswordGroup[] = []
  let idx = 0
  for (const [, list] of byPassword) {
    if (list.length > 1) {
      reusedGroups.push({
        passwordHash: `group-${idx++}`,
        count: list.length,
        ciphers: list,
      })
    }
  }
  reusedGroups.sort((a, b) => b.count - a.count)
  weakPasswords.sort((a, b) => a.score - b.score || a.entropyBits - b.entropyBits)

  let healthScore = 100
  if (logins.length > 0) {
    const weakRatio = weakPasswords.length / logins.length
    const reusedItems = reusedGroups.reduce((s, g) => s + g.ciphers.length, 0)
    const reusedRatio = reusedItems / logins.length
    const no2faRatio = noTwoFactor.length / logins.length
    const noPasskeyRatio = noPasskey.length / logins.length
    healthScore = Math.max(
      0,
      Math.round(100 - weakRatio * 38 - reusedRatio * 28 - no2faRatio * 22 - noPasskeyRatio * 12),
    )
  }

  return {
    totalLogins: logins.length,
    weakPasswords,
    reusedGroups,
    noTwoFactor,
    noPasskey,
    uniqueEmails: Array.from(emailSet).sort(),
    healthScore,
  }
}
