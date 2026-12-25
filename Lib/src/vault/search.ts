import type { DecryptedCipher } from "./types"

export type SearchTokenKey = "url" | "name" | "email"

export interface VaultSearchPill {
  id: string
  key: string
  value: string
}

export const VAULT_SEARCH_TOKENS = [
  { key: "url", label: "url", description: "Filter by website URI or domain", placeholder: "example.com" },
  { key: "name", label: "name", description: "Filter by item title or username", placeholder: "example" },
  { key: "email", label: "email", description: "Filter by email address", placeholder: "user@example.com" },
] as const

export interface ParsedVaultSearch {
  urls: string[]
  names: string[]
  emails: string[]
  freeText: string
}

/**
 * Parses a raw query string (e.g. `url:example.com name:work login`) into structured filters.
 */
export function parseSearchQuery(rawQuery: string): ParsedVaultSearch {
  const urls: string[] = []
  const names: string[] = []
  const emails: string[] = []
  const words: string[] = []

  for (const part of rawQuery.trim().split(/\s+/).filter(Boolean)) {
    const colonIdx = part.indexOf(":")
    if (colonIdx > 0) {
      const key = part.slice(0, colonIdx).toLowerCase()
      const val = part.slice(colonIdx + 1).trim()
      if (val) {
        if (key === "url") {
          urls.push(val.toLowerCase())
          continue
        }
        if (key === "name") {
          names.push(val.toLowerCase())
          continue
        }
        if (key === "email") {
          emails.push(val.toLowerCase())
          continue
        }
      }
    }
    words.push(part.toLowerCase())
  }

  return { urls, names, emails, freeText: words.join(" ") }
}

/**
 * Combines Discord-style inline pills and free-text query into a single filter spec.
 */
export function combineSearchFilters(pills: readonly VaultSearchPill[], freeText: string): ParsedVaultSearch {
  const parsed = parseSearchQuery(freeText)
  for (const pill of pills) {
    const val = pill.value.trim().toLowerCase()
    if (!val) continue
    if (pill.key === "url") parsed.urls.push(val)
    else if (pill.key === "name") parsed.names.push(val)
    else if (pill.key === "email") parsed.emails.push(val)
  }
  return parsed
}

function getCipherUrls(cipher: DecryptedCipher): string[] {
  if (cipher.data.itemType === "login") {
    return cipher.data.uris.map((u) => u.uri.toLowerCase())
  }
  const urls: string[] = []
  for (const field of cipher.data.customFields ?? []) {
    if (field.type === "url") urls.push(field.value.toLowerCase())
  }
  return urls
}

function getCipherEmails(cipher: DecryptedCipher): string[] {
  const out: string[] = []
  if (cipher.data.itemType === "login") {
    if (cipher.data.email) out.push(cipher.data.email.toLowerCase())
    if (cipher.data.username && cipher.data.username.includes("@")) out.push(cipher.data.username.toLowerCase())
  } else if (cipher.data.itemType === "identity") {
    if (cipher.data.email) out.push(cipher.data.email.toLowerCase())
  }
  for (const field of cipher.data.customFields ?? []) {
    if (field.type === "email") out.push(field.value.toLowerCase())
  }
  return out
}

function getCipherNames(cipher: DecryptedCipher): string[] {
  const out = [cipher.title.toLowerCase()]
  if (cipher.data.itemType === "login" && cipher.data.username) {
    out.push(cipher.data.username.toLowerCase())
  } else if (cipher.data.itemType === "identity") {
    if (cipher.data.fullName) out.push(cipher.data.fullName.toLowerCase())
    if (cipher.data.company) out.push(cipher.data.company.toLowerCase())
  } else if (cipher.data.itemType === "card" && cipher.data.cardHolder) {
    out.push(cipher.data.cardHolder.toLowerCase())
  } else if (cipher.data.itemType === "ssh" && cipher.data.comment) {
    out.push(cipher.data.comment.toLowerCase())
  }
  return out
}

/**
 * 100% client-side search filter over decrypted in-memory vault items.
 */
export function filterCiphersBySearch(
  ciphers: readonly DecryptedCipher[],
  filter: ParsedVaultSearch
): DecryptedCipher[] {
  const hasFilters = filter.urls.length > 0 || filter.names.length > 0 || filter.emails.length > 0 || filter.freeText.length > 0
  if (!hasFilters) return [...ciphers]

  return ciphers.filter((cipher) => {
    if (filter.urls.length > 0) {
      const urls = getCipherUrls(cipher)
      if (!filter.urls.every((needle) => urls.some((u) => u.includes(needle)))) return false
    }

    if (filter.names.length > 0) {
      const names = getCipherNames(cipher)
      if (!filter.names.every((needle) => names.some((n) => n.includes(needle)))) return false
    }

    if (filter.emails.length > 0) {
      const emails = getCipherEmails(cipher)
      if (!filter.emails.every((needle) => emails.some((e) => e.includes(needle)))) return false
    }

    if (filter.freeText.length > 0) {
      const haystack = [
        cipher.data.itemType,
        ...getCipherNames(cipher),
        ...getCipherUrls(cipher),
        ...getCipherEmails(cipher),
      ].join(" ")
      const terms = filter.freeText.split(/\s+/).filter(Boolean)
      if (!terms.every((t) => haystack.includes(t))) return false
    }

    return true
  })
}
