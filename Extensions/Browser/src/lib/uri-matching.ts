import { parse } from "tldts"
import type { DecryptedCipher, LoginUri, UriMatchMode } from "@NamelessLiberty/akaromi-lib"

export const URI_MATCH_RANK = {
  NONE: 0,
  REGULAR_EXPRESSION: 1,
  BASE_DOMAIN: 2,
  HOST: 3,
  STARTS_WITH: 4,
  EXACT: 5,
} as const

export type UriMatchRank = (typeof URI_MATCH_RANK)[keyof typeof URI_MATCH_RANK]

const MAX_REGEX_LENGTH = 256

function tryParseUrl(raw: string): URL | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return new URL(trimmed)
  } catch {
    if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) {
      try {
        return new URL(`https://${trimmed}`)
      } catch {
        return null
      }
    }
    return null
  }
}

export function getBaseDomain(hostname: string): string {
  const clean = hostname.toLowerCase().trim().replace(/\.+$/, "")
  if (!clean) return ""
  if (clean === "localhost" || clean === "127.0.0.1" || clean === "[::1]" || clean === "::1") {
    return clean
  }
  const parsed = parse(clean, { allowPrivateDomains: true })
  if (parsed.isIp) return clean
  return parsed.domain ?? clean
}

export function isSafeRegexPattern(pattern: string): boolean {
  if (!pattern || pattern.length > MAX_REGEX_LENGTH) return false
  // Guard against common catastrophic backtracking constructs
  if (/(\([^)]*[+*][^)]*\))[+*]/.test(pattern)) return false
  if (/(\\.|[^\\])\*\+/.test(pattern)) return false
  return true
}

export function getUriMatchRank(
  savedUri: string,
  pageUrl: string,
  matchMode: UriMatchMode = "BASE_DOMAIN",
): UriMatchRank {
  if (!savedUri || !pageUrl || matchMode === "NEVER") return URI_MATCH_RANK.NONE

  const trimmedSaved = savedUri.trim()
  const trimmedPage = pageUrl.trim()
  if (!trimmedSaved || !trimmedPage) return URI_MATCH_RANK.NONE

  if (matchMode === "REGULAR_EXPRESSION") {
    if (!isSafeRegexPattern(trimmedSaved)) return URI_MATCH_RANK.NONE
    try {
      const re = new RegExp(trimmedSaved, "i")
      return re.test(trimmedPage) ? URI_MATCH_RANK.REGULAR_EXPRESSION : URI_MATCH_RANK.NONE
    } catch {
      return URI_MATCH_RANK.NONE
    }
  }

  if (matchMode === "EXACT") {
    return trimmedSaved === trimmedPage ? URI_MATCH_RANK.EXACT : URI_MATCH_RANK.NONE
  }

  if (matchMode === "STARTS_WITH") {
    return trimmedPage.toLowerCase().startsWith(trimmedSaved.toLowerCase())
      ? URI_MATCH_RANK.STARTS_WITH
      : URI_MATCH_RANK.NONE
  }

  const saved = tryParseUrl(trimmedSaved)
  const page = tryParseUrl(trimmedPage)
  if (!saved || !page) return URI_MATCH_RANK.NONE

  if (page.protocol !== "http:" && page.protocol !== "https:" && page.protocol !== saved.protocol) {
    return URI_MATCH_RANK.NONE
  }

  const savedHost = saved.hostname.toLowerCase()
  const pageHost = page.hostname.toLowerCase()

  if (matchMode === "HOST") {
    const savedPort = saved.port || (saved.protocol === "https:" ? "443" : saved.protocol === "http:" ? "80" : "")
    const pagePort = page.port || (page.protocol === "https:" ? "443" : page.protocol === "http:" ? "80" : "")
    const explicitPort = /\:\d+/.test(trimmedSaved)
    if (savedHost !== pageHost) return URI_MATCH_RANK.NONE
    if (explicitPort && savedPort !== pagePort) return URI_MATCH_RANK.NONE
    return URI_MATCH_RANK.HOST
  }

  // BASE_DOMAIN (also promotes exact / host matches within rank calculation)
  const savedBase = getBaseDomain(savedHost)
  const pageBase = getBaseDomain(pageHost)
  if (!savedBase || savedBase !== pageBase) return URI_MATCH_RANK.NONE

  if (trimmedSaved === trimmedPage) return URI_MATCH_RANK.EXACT
  if (savedHost === pageHost) return URI_MATCH_RANK.HOST
  return URI_MATCH_RANK.BASE_DOMAIN
}

export function isUriMatch(
  savedUri: string,
  pageUrl: string,
  matchMode: UriMatchMode = "BASE_DOMAIN",
): boolean {
  return getUriMatchRank(savedUri, pageUrl, matchMode) > URI_MATCH_RANK.NONE
}

export function getBestCipherMatchRank(cipher: DecryptedCipher, pageUrl: string): UriMatchRank {
  if (cipher.deletedAt || cipher.data.itemType !== "login" || !pageUrl) {
    return URI_MATCH_RANK.NONE
  }
  let best: UriMatchRank = URI_MATCH_RANK.NONE
  const uris: LoginUri[] = cipher.data.uris ?? []
  for (const entry of uris) {
    const rank = getUriMatchRank(entry.uri, pageUrl, entry.match ?? "BASE_DOMAIN")
    if (rank > best) best = rank
  }
  // Also allow matching saved passkey RP IDs against the current host
  if (best === URI_MATCH_RANK.NONE && cipher.data.passkeys?.length) {
    const page = tryParseUrl(pageUrl)
    if (page) {
      const host = page.hostname.toLowerCase()
      for (const pk of cipher.data.passkeys) {
        const rpId = pk.rpId.toLowerCase().trim()
        if (host === rpId || (rpId && host.endsWith(`.${rpId}`))) {
          best = URI_MATCH_RANK.BASE_DOMAIN
          break
        }
      }
    }
  }
  return best
}

export function isHttpDowngradeRisk(cipher: DecryptedCipher, pageUrl: string): boolean {
  if (cipher.data.itemType !== "login") return false
  const page = tryParseUrl(pageUrl)
  if (!page || page.protocol !== "http:") return false
  const host = page.hostname.toLowerCase()
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return false
  return cipher.data.uris.some((u) => {
    const saved = tryParseUrl(u.uri)
    if (!saved || saved.protocol !== "https:") return false
    return getBaseDomain(saved.hostname) === getBaseDomain(host)
  })
}

export function isDomainInList(urlOrHost: string, list: readonly string[]): boolean {
  if (!urlOrHost || list.length === 0) return false
  const parsed = tryParseUrl(urlOrHost)
  const host = (parsed?.hostname ?? urlOrHost).toLowerCase().trim()
  const base = getBaseDomain(host)
  return list.some((entry) => {
    const clean = entry.toLowerCase().trim().replace(/^https?:\/\//, "").split("/")[0]?.split(":")[0] ?? ""
    if (!clean) return false
    return host === clean || host.endsWith(`.${clean}`) || (base !== "" && base === clean)
  })
}

export function extractHostnameForTitle(rawUrl: string): string {
  const parsed = tryParseUrl(rawUrl)
  if (!parsed) return ""
  return parsed.hostname.replace(/^www\./i, "")
}

export function matchTierLabel(rank: UriMatchRank): string {
  switch (rank) {
    case URI_MATCH_RANK.EXACT:
      return "Exact"
    case URI_MATCH_RANK.STARTS_WITH:
      return "Prefix"
    case URI_MATCH_RANK.HOST:
      return "Host"
    case URI_MATCH_RANK.BASE_DOMAIN:
      return "Domain"
    case URI_MATCH_RANK.REGULAR_EXPRESSION:
      return "Regex"
    default:
      return ""
  }
}
