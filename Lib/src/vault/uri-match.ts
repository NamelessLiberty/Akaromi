import { DEFAULT_URI_MATCH_MODE } from "./types"
import type { UriMatchMode } from "./types"

const MAX_REGEX_LENGTH = 200
const MAX_TARGET_LENGTH = 2048
const MAX_REGEX_GROUP_DEPTH = 10
const MAX_REGEX_QUANTIFIERS = 12

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/

const COMMON_CC_SLDS = new Set(["co", "com", "org", "net", "edu", "gov", "ac", "ne", "or", "go", "govt"])

const MULTI_PART_SUFFIXES = new Set([
  // Country-code second-level domains
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "me.uk",
  "net.uk",
  "sch.uk",
  "ltd.uk",
  "plc.uk",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "asn.au",
  "id.au",
  "co.nz",
  "org.nz",
  "net.nz",
  "govt.nz",
  "ac.nz",
  "edu.nz",
  "school.nz",
  "geek.nz",
  "maori.nz",
  "iwi.nz",
  "co.jp",
  "ne.jp",
  "or.jp",
  "go.jp",
  "ac.jp",
  "ad.jp",
  "ed.jp",
  "gr.jp",
  "lg.jp",
  "co.in",
  "net.in",
  "org.in",
  "edu.in",
  "gov.in",
  "ac.in",
  "gen.in",
  "ind.in",
  "firm.in",
  "co.kr",
  "ne.kr",
  "or.kr",
  "go.kr",
  "ac.kr",
  "re.kr",
  "pe.kr",
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "edu.br",
  "ind.br",
  "art.br",
  "adv.br",
  "com.cn",
  "net.cn",
  "org.cn",
  "gov.cn",
  "edu.cn",
  "ac.cn",
  "com.hk",
  "org.hk",
  "net.hk",
  "edu.hk",
  "gov.hk",
  "idv.hk",
  "com.tw",
  "org.tw",
  "net.tw",
  "edu.tw",
  "gov.tw",
  "idv.tw",
  "com.sg",
  "org.sg",
  "net.sg",
  "edu.sg",
  "gov.sg",
  "per.sg",
  "com.mx",
  "org.mx",
  "net.mx",
  "edu.mx",
  "gob.mx",
  "co.za",
  "org.za",
  "net.za",
  "gov.za",
  "ac.za",
  "edu.za",
  "co.il",
  "org.il",
  "net.il",
  "gov.il",
  "ac.il",
  "muni.il",
  "co.id",
  "or.id",
  "ac.id",
  "go.id",
  "web.id",
  "my.id",
  "net.id",
  "com.tr",
  "org.tr",
  "net.tr",
  "gov.tr",
  "edu.tr",
  "av.tr",
  "gen.tr",
  "com.pl",
  "org.pl",
  "net.pl",
  "gov.pl",
  "edu.pl",
  "info.pl",
  "com.ua",
  "org.ua",
  "net.ua",
  "gov.ua",
  "edu.ua",
  "com.ar",
  "org.ar",
  "net.ar",
  "gov.ar",
  "edu.ar",
  "com.my",
  "org.my",
  "net.my",
  "gov.my",
  "edu.my",
  "com.ph",
  "org.ph",
  "net.ph",
  "gov.ph",
  "edu.ph",
  "com.vn",
  "org.vn",
  "net.vn",
  "gov.vn",
  "edu.vn",
  "co.th",
  "or.th",
  "ac.th",
  "go.th",
  "in.th",
  "net.th",
  "com.sa",
  "org.sa",
  "net.sa",
  "gov.sa",
  "edu.sa",
  "com.eg",
  "org.eg",
  "net.eg",
  "gov.eg",
  "edu.eg",
  "com.ng",
  "org.ng",
  "net.ng",
  "gov.ng",
  "edu.ng",
  "co.ke",
  "or.ke",
  "ac.ke",
  "go.ke",
  "ne.ke",
  "eu.org",
  "uk.com",
  "us.com",
  "eu.com",
  "de.com",
  "gb.com",
  "qc.com",
  "ru.com",
  "sa.com",
  "za.com",
  "br.com",
  "cn.com",
  "jpn.com",
  "kr.com",
  "no.com",
  "se.com",
  "se.net",
  "uk.net",
  "gb.net",
  // Multi-tenant hosting & cloud public suffixes
  "github.io",
  "gitlab.io",
  "bitbucket.io",
  "codeberg.page",
  "srht.site",
  "vercel.app",
  "now.sh",
  "netlify.app",
  "netlify.com",
  "pages.dev",
  "workers.dev",
  "r2.dev",
  "trycloudflare.com",
  "web.app",
  "firebaseapp.com",
  "appspot.com",
  "run.app",
  "cloudfunctions.net",
  "storage.googleapis.com",
  "amazonaws.com",
  "cloudfront.net",
  "elasticbeanstalk.com",
  "amplifyapp.com",
  "s3.amazonaws.com",
  "s3-website.amazonaws.com",
  "compute.amazonaws.com",
  "execute-api.amazonaws.com",
  "azurewebsites.net",
  "azurestaticapps.net",
  "blob.core.windows.net",
  "cloudapp.net",
  "trafficmanager.net",
  "azureedge.net",
  "onrender.com",
  "fly.dev",
  "herokuapp.com",
  "herokudns.com",
  "railway.app",
  "up.railway.app",
  "glitch.me",
  "replit.dev",
  "repl.co",
  "surge.sh",
  "deno.dev",
  "val.run",
  "myshopify.com",
  "wixsite.com",
  "wordpress.com",
  "blogspot.com",
  "tumblr.com",
  "notion.site",
  "webflow.io",
  "squarespace.com",
  "ghost.io",
  "substack.com",
  "duckdns.org",
  "ddns.net",
  "hopto.org",
  "no-ip.org",
  "ngrok.io",
  "ngrok-free.app",
  "ts.net",
  "tailscale.net",
  "ondigitalocean.app",
  "digitaloceanspaces.com",
  "koyeb.app",
  "hf.space",
  "b-cdn.net",
  "fastly.net",
  "akamaiedge.net",
  "akamaihd.net",
  "pantheonsite.io",
  "wpengine.com",
  "wpenginepowered.com",
  "pythonanywhere.com",
  "eu.pythonanywhere.com",
])

/**
 * Extracts base domain (eTLD+1) from a hostname.
 * IPv4 and IPv6 literals are returned verbatim so unrelated IP addresses never share a base domain.
 */
export function getBaseDomain(hostname: string): string {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, "")
  if (!lower) return ""

  // Preserve IPv4 and IPv6 literals verbatim for exact matching
  if (IPV4_RE.test(lower) || lower.includes(":") || (lower.startsWith("[") && lower.endsWith("]"))) {
    return lower
  }

  const parts = lower.split(".").filter(Boolean)
  if (parts.length <= 2) return parts.join(".")

  const joined = parts.join(".")
  if (MULTI_PART_SUFFIXES.has(joined)) return joined

  // AWS region-scoped multi-tenant endpoints (e.g. bucket.s3.us-east-1.amazonaws.com)
  if (
    parts.length >= 4 &&
    parts[parts.length - 2] === "amazonaws" &&
    parts[parts.length - 1] === "com" &&
    (parts[parts.length - 4] === "s3" || parts[parts.length - 4] === "s3-website" || parts[parts.length - 4] === "execute-api" || parts[parts.length - 4] === "elb" || parts[parts.length - 4] === "compute")
  ) {
    return parts.slice(-5).join(".")
  }

  // Match longest known multi-part public suffix (up to 3 labels)
  const maxSuffixLen = Math.min(parts.length - 1, 3)
  for (let len = maxSuffixLen; len >= 2; len--) {
    const suffix = parts.slice(-len).join(".")
    if (MULTI_PART_SUFFIXES.has(suffix)) {
      return parts.slice(-(len + 1)).join(".")
    }
  }

  // Fallback heuristic only for two-letter country-code TLDs with common SLDs
  const tld = parts[parts.length - 1]!
  const second = parts[parts.length - 2]!
  if (tld.length === 2 && COMMON_CC_SLDS.has(second) && parts.length >= 3) {
    return parts.slice(-3).join(".")
  }

  return parts.slice(-2).join(".")
}

function parseUrlSafe(input: string): URL | null {
  const trimmed = input.trim()
  if (!trimmed || trimmed.length > MAX_TARGET_LENGTH) return null
  try {
    return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`)
  } catch {
    return null
  }
}

interface ParsedQuantifier {
  end: number
  isRepeating: boolean // true when max repetitions > 1 (or unbounded)
}

function readQuantifier(pattern: string, start: number): ParsedQuantifier | null {
  const ch = pattern[start]
  if (!ch) return null

  let end = -1
  let isRepeating = false

  if (ch === "*") {
    end = start + 1
    isRepeating = true
  } else if (ch === "+") {
    end = start + 1
    isRepeating = true
  } else if (ch === "?") {
    end = start + 1
    isRepeating = false
  } else if (ch === "{") {
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(start))
    if (!match) return null
    const min = Number(match[1])
    const maxRaw = match[2]
    const max = maxRaw === undefined ? min : maxRaw === "" ? Infinity : Number(maxRaw)
    if (Number.isFinite(max) && max > 100) {
      // Signal caller to reject huge bounded repetitions via special handling
      end = start + match[0].length
      isRepeating = true
    } else {
      end = start + match[0].length
      isRepeating = max === Infinity || max > 1
    }
  } else {
    return null
  }

  // Consume optional lazy '?' modifier on a single quantifier
  if (pattern[end] === "?") {
    end++
  }

  return { end, isRepeating }
}

/**
 * Character-class-aware, escape-aware, stack-based structural validator to reject
 * catastrophic backtracking (ReDoS) constructs before constructing a RegExp.
 */
export function validateSafeRegex(pattern: string): { safe: boolean; reason?: string } {
  if (!pattern) return { safe: false, reason: "Regex pattern is empty." }
  if (pattern.length > MAX_REGEX_LENGTH) {
    return { safe: false, reason: `Regex pattern exceeds maximum length of ${MAX_REGEX_LENGTH} characters.` }
  }

  interface GroupFrame {
    hasQuantifier: boolean
    hasAlternation: boolean
  }

  const stack: GroupFrame[] = [{ hasQuantifier: false, hasAlternation: false }]
  let inCharClass = false
  let totalQuantifiers = 0
  let lastAtomWasQuantified = false

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!

    if (ch === "\\") {
      if (i + 1 >= pattern.length) {
        return { safe: false, reason: "Invalid regular expression syntax." }
      }
      const next = pattern[i + 1]!
      if (!inCharClass) {
        if (next >= "1" && next <= "9") {
          return { safe: false, reason: "Regex rejected: backreferences are not permitted." }
        }
        if (next === "k" && pattern[i + 2] === "<") {
          return { safe: false, reason: "Regex rejected: named backreferences are not permitted." }
        }
      }
      i++
      lastAtomWasQuantified = false
      continue
    }

    if (inCharClass) {
      if (ch === "]") inCharClass = false
      continue
    }

    if (ch === "[") {
      inCharClass = true
      lastAtomWasQuantified = false
      continue
    }

    if (ch === "|") {
      stack[stack.length - 1]!.hasAlternation = true
      lastAtomWasQuantified = false
      continue
    }

    if (ch === "(") {
      if (pattern[i + 1] === "?") {
        const mod = pattern[i + 2]
        if (mod === "=" || mod === "!") {
          return { safe: false, reason: "Regex rejected: lookahead assertions are not permitted." }
        }
        if (mod === "<" && (pattern[i + 3] === "=" || pattern[i + 3] === "!")) {
          return { safe: false, reason: "Regex rejected: lookbehind assertions are not permitted." }
        }
      }
      if (stack.length >= MAX_REGEX_GROUP_DEPTH + 1) {
        return { safe: false, reason: `Regex rejected: group nesting exceeds maximum depth of ${MAX_REGEX_GROUP_DEPTH}.` }
      }
      stack.push({ hasQuantifier: false, hasAlternation: false })
      lastAtomWasQuantified = false
      continue
    }

    if (ch === ")") {
      if (stack.length <= 1) {
        return { safe: false, reason: "Invalid regular expression syntax." }
      }
      const frame = stack.pop()!
      const parent = stack[stack.length - 1]!

      const q = readQuantifier(pattern, i + 1)
      if (q) {
        totalQuantifiers++
        if (totalQuantifiers > MAX_REGEX_QUANTIFIERS) {
          return { safe: false, reason: `Regex rejected: exceeds maximum quantifier count (${MAX_REGEX_QUANTIFIERS}).` }
        }
        if (q.isRepeating && (frame.hasQuantifier || frame.hasAlternation)) {
          return { safe: false, reason: "Regex rejected to prevent catastrophic backtracking (nested quantifier or quantified alternation)." }
        }
        if (readQuantifier(pattern, q.end)) {
          return { safe: false, reason: "Regex rejected: consecutive quantifiers are not permitted." }
        }
        parent.hasQuantifier = true
        i = q.end - 1
        lastAtomWasQuantified = true
      } else {
        if (frame.hasQuantifier) parent.hasQuantifier = true
        if (frame.hasAlternation) parent.hasAlternation = true
        lastAtomWasQuantified = false
      }
      continue
    }

    const q = readQuantifier(pattern, i)
    if (q) {
      if (lastAtomWasQuantified) {
        return { safe: false, reason: "Regex rejected: consecutive quantifiers are not permitted." }
      }
      totalQuantifiers++
      if (totalQuantifiers > MAX_REGEX_QUANTIFIERS) {
        return { safe: false, reason: `Regex rejected: exceeds maximum quantifier count (${MAX_REGEX_QUANTIFIERS}).` }
      }
      if (readQuantifier(pattern, q.end)) {
        return { safe: false, reason: "Regex rejected: consecutive quantifiers are not permitted." }
      }
      stack[stack.length - 1]!.hasQuantifier = true
      i = q.end - 1
      lastAtomWasQuantified = true
      continue
    }

    lastAtomWasQuantified = false
  }

  if (inCharClass || stack.length !== 1) {
    return { safe: false, reason: "Invalid regular expression syntax." }
  }

  try {
    new RegExp(pattern, "i")
    return { safe: true }
  } catch {
    return { safe: false, reason: "Invalid regular expression syntax." }
  }
}

/**
 * Evaluates whether a stored URI matches a target URL.
 * DEFAULT mode is `HOST` (exact hostname + port match).
 */
export function matchUri(itemUri: string, targetUrl: string, matchMode: UriMatchMode = DEFAULT_URI_MATCH_MODE): boolean {
  if (!itemUri || !targetUrl) return false
  if (matchMode === "NEVER") return false

  const cleanItem = itemUri.trim()
  const cleanTarget = targetUrl.trim()
  if (!cleanItem || !cleanTarget || cleanTarget.length > MAX_TARGET_LENGTH) return false

  if (matchMode === "EXACT") {
    const stripTrailingSlash = (s: string) => s.replace(/\/+$/, "")
    return stripTrailingSlash(cleanItem) === stripTrailingSlash(cleanTarget)
  }

  if (matchMode === "STARTS_WITH") {
    const itemParsed = parseUrlSafe(cleanItem)
    const targetParsed = parseUrlSafe(cleanTarget)
    if (!itemParsed || !targetParsed) return false

    // Require matching protocol, hostname, normalized port, and userinfo
    if (
      itemParsed.protocol !== targetParsed.protocol ||
      itemParsed.hostname !== targetParsed.hostname ||
      itemParsed.port !== targetParsed.port ||
      itemParsed.username !== targetParsed.username ||
      itemParsed.password !== targetParsed.password
    ) {
      return false
    }

    const lowerItem = cleanItem.toLowerCase()
    const lowerTarget = cleanTarget.toLowerCase()
    if (!lowerTarget.startsWith(lowerItem)) return false
    if (lowerTarget.length === lowerItem.length) return true
    const nextChar = lowerTarget[lowerItem.length] ?? ""
    return lowerItem.endsWith("/") || ["/", "?", "#"].includes(nextChar)
  }

  if (matchMode === "REGULAR_EXPRESSION") {
    const check = validateSafeRegex(cleanItem)
    if (!check.safe) return false
    try {
      return new RegExp(cleanItem, "i").test(cleanTarget)
    } catch {
      return false
    }
  }

  const itemParsed = parseUrlSafe(cleanItem)
  const targetParsed = parseUrlSafe(cleanTarget)
  if (!itemParsed || !targetParsed) return false

  // When the stored URI explicitly specifies a scheme, require an exact protocol match
  if (cleanItem.includes("://") && targetParsed.protocol !== itemParsed.protocol) {
    return false
  }

  if (matchMode === "HOST") {
    return itemParsed.host.toLowerCase() === targetParsed.host.toLowerCase()
  }

  // BASE_DOMAIN
  const itemBase = getBaseDomain(itemParsed.hostname)
  const targetBase = getBaseDomain(targetParsed.hostname)
  return Boolean(itemBase && targetBase && itemBase === targetBase)
}

export function extractDomain(uriOrHost?: string | null): string | null {
  if (!uriOrHost || typeof uriOrHost !== "string") return null
  const clean = uriOrHost.trim()
  if (!clean) return null
  const parsed = parseUrlSafe(clean)
  if (parsed?.hostname) return parsed.hostname.toLowerCase()
  if (clean.includes(".") && !clean.includes(" ") && !clean.includes("/")) {
    return clean.toLowerCase()
  }
  return null
}
