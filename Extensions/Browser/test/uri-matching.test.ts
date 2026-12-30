import { describe, expect, test } from "bun:test"
import type { DecryptedCipher } from "@NamelessLiberty/akaromi-lib"
import {
  getBaseDomain,
  getBestCipherMatchRank,
  getUriMatchRank,
  isDomainInList,
  isHttpDowngradeRisk,
  isSafeRegexPattern,
  URI_MATCH_RANK,
} from "../src/lib/uri-matching"

function makeLogin(uris: Array<{ uri: string; match: "BASE_DOMAIN" | "HOST" | "STARTS_WITH" | "EXACT" | "REGULAR_EXPRESSION" | "NEVER" }>): DecryptedCipher {
  return {
    id: "c1",
    vaultId: "v1",
    folderId: null,
    type: "LOGIN",
    title: "Test",
    data: {
      itemType: "login",
      username: "alice",
      password: "secret",
      uris: uris.map((u, i) => ({ id: String(i), ...u })),
    },
    favorite: false,
    pinned: false,
    keyVersion: 1,
    revision: 1,
    lastUsedAt: null,
    createdByUserId: "u1",
    updatedByUserId: "u1",
    deletedAt: null,
    createdAt: "",
    updatedAt: "",
  }
}

describe("uri-matching", () => {
  test("extracts eTLD+1 base domains including private suffixes and localhost", () => {
    expect(getBaseDomain("app.sub.example.co.uk")).toBe("example.co.uk")
    expect(getBaseDomain("localhost")).toBe("localhost")
    expect(getBaseDomain("127.0.0.1")).toBe("127.0.0.1")
    expect(getBaseDomain("my-app.github.io")).toBe("my-app.github.io")
  })

  test("enforces specificity ranking across all 6 UriMatchMode strategies", () => {
    expect(getUriMatchRank("https://example.com/login", "https://example.com/login", "EXACT")).toBe(URI_MATCH_RANK.EXACT)
    expect(getUriMatchRank("https://example.com/login", "https://example.com/other", "EXACT")).toBe(URI_MATCH_RANK.NONE)
    expect(getUriMatchRank("https://example.com/app", "https://example.com/app/settings", "STARTS_WITH")).toBe(URI_MATCH_RANK.STARTS_WITH)
    expect(getUriMatchRank("https://sub.example.com", "https://sub.example.com/page", "HOST")).toBe(URI_MATCH_RANK.HOST)
    expect(getUriMatchRank("https://sub.example.com", "https://other.example.com/page", "HOST")).toBe(URI_MATCH_RANK.NONE)
    expect(getUriMatchRank("https://example.com", "https://auth.example.com/login", "BASE_DOMAIN")).toBe(URI_MATCH_RANK.BASE_DOMAIN)
    expect(getUriMatchRank("^https://[a-z0-9-]+\\.example\\.com/login$", "https://id.example.com/login", "REGULAR_EXPRESSION")).toBe(URI_MATCH_RANK.REGULAR_EXPRESSION)
    expect(getUriMatchRank("https://example.com", "https://example.com", "NEVER")).toBe(URI_MATCH_RANK.NONE)
  })

  test("ranks explicit port mismatches properly under HOST mode", () => {
    expect(getUriMatchRank("http://localhost:10005", "http://localhost:10005/vault", "HOST")).toBe(URI_MATCH_RANK.HOST)
    expect(getUriMatchRank("http://localhost:10005", "http://localhost:10000/login", "HOST")).toBe(URI_MATCH_RANK.NONE)
  })

  test("guards against catastrophic backtracking regexes", () => {
    expect(isSafeRegexPattern("(a+)+$")).toBe(false)
    expect(isSafeRegexPattern("^https://example\\.com/.*$")).toBe(true)
  })

  test("detects HTTP downgrade risk on non-localhost origins", () => {
    const cipher = makeLogin([{ uri: "https://bank.example.com", match: "BASE_DOMAIN" }])
    expect(isHttpDowngradeRisk(cipher, "http://bank.example.com/login")).toBe(true)
    expect(isHttpDowngradeRisk(cipher, "https://bank.example.com/login")).toBe(false)

    const localCipher = makeLogin([{ uri: "https://localhost:3000", match: "HOST" }])
    expect(isHttpDowngradeRisk(localCipher, "http://localhost:3000")).toBe(false)
  })

  test("matches excluded domain lists including subdomains", () => {
    expect(isDomainInList("https://login.example.com/auth", ["example.com"])).toBe(true)
    expect(isDomainInList("https://other.org", ["example.com"])).toBe(false)
  })

  test("picks highest match rank across multiple URIs and passkey rpIds", () => {
    const cipher = makeLogin([
      { uri: "https://example.com", match: "BASE_DOMAIN" },
      { uri: "https://app.example.com/login", match: "EXACT" },
    ])
    expect(getBestCipherMatchRank(cipher, "https://app.example.com/login")).toBe(URI_MATCH_RANK.EXACT)
    expect(getBestCipherMatchRank(cipher, "https://cdn.example.com")).toBe(URI_MATCH_RANK.BASE_DOMAIN)
  })
})
