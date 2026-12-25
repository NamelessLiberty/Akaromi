import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { zipSync } from "fflate"
import {
  buildEncryptedExport,
  buildLoginCsvExport,
  buildUnencryptedJsonExport,
  combineSearchFilters,
  decodeBase64Utf8,
  decryptAkaromiExport,
  decryptVaultObject,
  decryptVaultPayload,
  DEFAULT_URI_MATCH_MODE,
  encodeBase64Utf8,
  encryptVaultObject,
  encryptVaultPayload,
  filterCiphersBySearch,
  generatePassphrases,
  generatePasswords,
  generatePqeBundle,
  generatePqeKeypair,
  matchUri,
  parseImportInput,
  parseOtpAuthUri,
  parseSearchQuery,
  PQE_ALGORITHM,
  randomInt,
  sanitizeCsvCell,
  sortCiphers,
  unwrapPqePrivateKey,
  validatePin,
  validateSafeRegex,
  wrapPqePrivateKey,
  wrapSecretKeyWithPin,
  unwrapSecretKeyWithPin,
  zeroize,
  generateTotpCodePair,
  generateTotpFromBytes,
  getClockOffsetMs,
  getSyncedNowMs,
  setClockOffsetMs,
  syncClockOffset,
} from "../src/index"
import {
  ENCRYPTED_EXPORT_VERSION,
  EXPORT_FORMAT_ENCRYPTED,
  EXPORT_FORMAT_UNENCRYPTED,
  EXPORT_PBKDF2_ITERATIONS,
  MIN_EXPORT_PASSPHRASE_LENGTH,
} from "../src/crypto/export-envelope"
import { generateRsaKeypair } from "../src/crypto/keys"
import { MIN_PIN_LENGTH } from "../src/crypto/pin-vault"
import { PQE_ENVELOPE_PREFIX_V2, PQE_WRAP_VERSION_V3 } from "../src/crypto/pqe"
import { base64ToBytes, bytesToBase64, randomBytes, toArrayBuffer } from "../src/crypto/csprng"
import type { DecryptedCipher } from "../src/vault/types"

describe("PQE hybrid encryption (ML-KEM-768 + AES-256-GCM)", () => {
  test("round-trips plaintext & objects, rejects wrong key, uses unique nonces", async () => {
    const kp1 = generatePqeKeypair()
    const kp2 = generatePqeKeypair()
    expect(kp1.algorithm).toBe(PQE_ALGORITHM)

    const ct1 = await encryptVaultPayload("top-secret-password", kp1.publicKeyBase64)
    const ct2 = await encryptVaultPayload("top-secret-password", kp1.publicKeyBase64)
    expect(ct1.startsWith("akpq1.")).toBe(true)
    expect(ct1).not.toBe(ct2) // fresh KEM ciphertext + IV every time

    expect(await decryptVaultPayload(ct1, kp1.secretKey)).toBe("top-secret-password")
    await expect(decryptVaultPayload(ct1, kp2.secretKey)).rejects.toThrow()

    const obj = { itemType: "login", username: "alice", notes: "super secret" }
    const objCt = await encryptVaultObject(obj, kp1.publicKey)
    expect(await decryptVaultObject(objCt, kp1.secretKey)).toEqual(obj)
  })

  test("wraps and unwraps ML-KEM-768 private key with passphrase and zeroizes", async () => {
    const kp = generatePqeKeypair()
    const originalCopy = new Uint8Array(kp.secretKey)
    const wrapped = await wrapPqePrivateKey(kp.secretKey, "Correct-Horse-Battery-99!")
    const env = JSON.parse(wrapped) as Record<string, unknown>
    expect(env.version).toBe(PQE_WRAP_VERSION_V3)
    const unwrapped = await unwrapPqePrivateKey(wrapped, "Correct-Horse-Battery-99!")
    expect(unwrapped).toEqual(originalCopy)
    await expect(unwrapPqePrivateKey(wrapped, "wrong-password")).rejects.toThrow()

    // Context-bound v3 wrap rejects wrong/missing context
    const ctx = { userId: "user-1", keyVersion: 2 }
    const wrappedCtx = await wrapPqePrivateKey(kp.secretKey, "Correct-Horse-Battery-99!", ctx)
    expect(await unwrapPqePrivateKey(wrappedCtx, "Correct-Horse-Battery-99!", ctx)).toEqual(originalCopy)
    await expect(unwrapPqePrivateKey(wrappedCtx, "Correct-Horse-Battery-99!")).rejects.toThrow()
    await expect(
      unwrapPqePrivateKey(wrappedCtx, "Correct-Horse-Battery-99!", { userId: "user-2", keyVersion: 2 })
    ).rejects.toThrow()

    // Strict envelope validation
    await expect(
      unwrapPqePrivateKey(JSON.stringify({ ...env, iterations: 100_000.5 }), "Correct-Horse-Battery-99!")
    ).rejects.toThrow()
    await expect(
      unwrapPqePrivateKey(JSON.stringify({ ...env, iterations: 50_000 }), "Correct-Horse-Battery-99!")
    ).rejects.toThrow()
    await expect(
      unwrapPqePrivateKey(JSON.stringify({ ...env, algorithm: "RSA-2048" }), "Correct-Horse-Battery-99!")
    ).rejects.toThrow()
    await expect(
      unwrapPqePrivateKey(JSON.stringify({ ...env, kdf: "scrypt" }), "Correct-Horse-Battery-99!")
    ).rejects.toThrow()
    await expect(
      unwrapPqePrivateKey(JSON.stringify({ ...env, salt: bytesToBase64(randomBytes(8)) }), "Correct-Horse-Battery-99!")
    ).rejects.toThrow()
    await expect(
      unwrapPqePrivateKey(JSON.stringify({ ...env, iv: bytesToBase64(randomBytes(16)) }), "Correct-Horse-Battery-99!")
    ).rejects.toThrow()

    // Legacy v2 envelope (no AAD) remains decryptable
    const v2Salt = randomBytes(16)
    const v2Iv = randomBytes(12)
    const v2Base = await crypto.subtle.importKey("raw", toArrayBuffer(new TextEncoder().encode("Legacy-Pass-123!")), "PBKDF2", false, ["deriveKey"])
    const v2Key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: toArrayBuffer(v2Salt), iterations: 100_000, hash: "SHA-256" }, v2Base, { name: "AES-GCM", length: 256 }, false, ["encrypt"])
    const v2Ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(v2Iv) }, v2Key, toArrayBuffer(originalCopy)))
    const v2Env = JSON.stringify({
      version: 2,
      algorithm: PQE_ALGORITHM,
      kdf: "PBKDF2-SHA256",
      iterations: 100_000,
      salt: bytesToBase64(v2Salt),
      iv: bytesToBase64(v2Iv),
      wrapped: bytesToBase64(v2Ct),
    })
    expect(await unwrapPqePrivateKey(v2Env, "Legacy-Pass-123!")).toEqual(originalCopy)

    zeroize(unwrapped)
    expect(unwrapped.every((b) => b === 0)).toBe(true)
  })

  test("akpq2 binds canonical AAD context and preserves akpq1 compatibility", async () => {
    const kp = generatePqeKeypair()
    const ctx = { userId: "u-123", cipherId: "c-456", field: "data" as const, keyVersion: 1 }

    const ctV2 = await encryptVaultObject({ secret: "hunter2" }, kp.publicKey, ctx)
    expect(ctV2.startsWith(`${PQE_ENVELOPE_PREFIX_V2}.`)).toBe(true)
    expect(await decryptVaultObject(ctV2, kp.secretKey, ctx)).toEqual({ secret: "hunter2" })

    // Missing or mismatched context must fail
    await expect(decryptVaultObject(ctV2, kp.secretKey)).rejects.toThrow()
    await expect(decryptVaultObject(ctV2, kp.secretKey, { ...ctx, userId: "u-other" })).rejects.toThrow()
    await expect(decryptVaultObject(ctV2, kp.secretKey, { ...ctx, cipherId: "c-other" })).rejects.toThrow()
    await expect(decryptVaultObject(ctV2, kp.secretKey, { ...ctx, field: "title" })).rejects.toThrow()
    await expect(decryptVaultObject(ctV2, kp.secretKey, { ...ctx, keyVersion: 2 })).rejects.toThrow()

    // Empty context rejected on encrypt
    await expect(encryptVaultPayload("x", kp.publicKey, {})).rejects.toThrow()

    // Legacy akpq1 remains decryptable with or without context
    const ctV1 = await encryptVaultPayload("legacy-secret", kp.publicKey)
    expect(ctV1.startsWith("akpq1.")).toBe(true)
    expect(await decryptVaultPayload(ctV1, kp.secretKey)).toBe("legacy-secret")
    expect(await decryptVaultPayload(ctV1, kp.secretKey, ctx)).toBe("legacy-secret")
  })

  test("PQE tool bundle supports ML-KEM-1024 + ML-DSA-65", () => {
    const bundle = generatePqeBundle("ML-KEM-1024", "ML-DSA-65")
    expect(bundle.kemAlgorithm).toBe("ML-KEM-1024")
    expect(bundle.dsaAlgorithm).toBe("ML-DSA-65")
    expect(bundle.kemFingerprintSha256.startsWith("SHA256:")).toBe(true)
    expect(bundle.dsaFingerprintSha256?.startsWith("SHA256:")).toBe(true)
  })
})

describe("CSPRNG rejection sampling & generators", () => {
  test("randomInt stays within bounds", () => {
    for (let i = 0; i < 200; i++) {
      const n = randomInt(7)
      expect(n).toBeGreaterThanOrEqual(0)
      expect(n).toBeLessThan(7)
    }
  })

  test("password generator honors length, mins, ambiguous, exclude, exclusive include, and batch", () => {
    const batch10 = generatePasswords(
      {
        length: 32,
        uppercase: true,
        lowercase: true,
        numbers: true,
        symbols: true,
        minNumbers: 4,
        minSymbols: 4,
        avoidAmbiguous: true,
        excludeChars: "XYZ",
        includeChars: "",
      },
      10
    )
    expect(batch10.values).toHaveLength(10)
    for (const pw of batch10.values) {
      expect(pw).toHaveLength(32)
      expect(/[0Oo1lI|XYZ]/.test(pw)).toBe(false)
      expect((pw.match(/\d/g) ?? []).length).toBeGreaterThanOrEqual(4)
    }

    // Exclusive include pool override
    const custom = generatePasswords(
      {
        length: 20,
        uppercase: true,
        lowercase: true,
        numbers: true,
        symbols: true,
        minNumbers: 5,
        minSymbols: 5,
        avoidAmbiguous: false,
        excludeChars: "c",
        includeChars: "abc",
      },
      2
    )
    expect(custom.values).toHaveLength(2)
    for (const pw of custom.values) {
      expect(/^[ab]{20}$/.test(pw)).toBe(true)
    }

    // Clamping notice when minNumbers + minSymbols > length
    const clamped = generatePasswords(
      {
        length: 8,
        uppercase: false,
        lowercase: false,
        numbers: true,
        symbols: true,
        minNumbers: 6,
        minSymbols: 6,
        avoidAmbiguous: false,
        excludeChars: "",
        includeChars: "",
      },
      1
    )
    expect(clamped.values[0]).toHaveLength(8)
    expect(clamped.clampedNotice).toBeTruthy()

    // Empty resulting alphabet returns clear error
    const empty = generatePasswords(
      {
        length: 12,
        uppercase: false,
        lowercase: false,
        numbers: false,
        symbols: false,
        minNumbers: 0,
        minSymbols: 0,
        avoidAmbiguous: false,
        excludeChars: "ab",
        includeChars: "ab",
      },
      1
    )
    expect(empty.values).toHaveLength(0)
    expect(empty.error).toBeTruthy()
  })

  test("passphrase generator supports word count, separators, casing, number, and batch", () => {
    const res = generatePassphrases(
      { wordCount: 5, separator: "::", casing: "uppercase", includeNumber: true },
      5
    )
    expect(res.values).toHaveLength(5)
    for (const phrase of res.values) {
      const parts = phrase.split("::")
      expect(parts).toHaveLength(5)
      expect(parts.every((p) => p === p.toUpperCase())).toBe(true)
      expect(/\d/.test(phrase)).toBe(true)
    }
  })
})

describe("RFC 6238 TOTP Appendix B test vectors", () => {
  const enc = new TextEncoder()
  const keySha1 = enc.encode("12345678901234567890")
  const keySha256 = enc.encode("12345678901234567890123456789012")
  const keySha512 = enc.encode("1234567890123456789012345678901234567890123456789012345678901234")

  const vectors: Array<[number, string, string, string]> = [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ]

  for (const [ts, exp1, exp256, exp512] of vectors) {
    test(`timestamp ${ts} matches SHA-1, SHA-256, SHA-512`, () => {
      expect(generateTotpFromBytes(keySha1, ts, 8, 30, "SHA-1")).toBe(exp1)
      expect(generateTotpFromBytes(keySha256, ts, 8, 30, "SHA-256")).toBe(exp256)
      expect(generateTotpFromBytes(keySha512, ts, 8, 30, "SHA-512")).toBe(exp512)
    })
  }

  test("otpauth URI parsing and current+next pair", () => {
    const parsed = parseOtpAuthUri("otpauth://totp/GitHub:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=6&period=30")
    expect(parsed?.issuer).toBe("GitHub")
    expect(parsed?.algorithm).toBe("SHA-256")
    const pair = generateTotpCodePair(parsed!, 1_700_000_000_000)
    const nextPair = generateTotpCodePair(parsed!, 1_700_000_030_000)
    expect(pair.next).toBe(nextPair.current)
  })
})

describe("URI matching (HOST default & ReDoS guard)", () => {
  test("supports all 6 match modes with HOST default", () => {
    expect(DEFAULT_URI_MATCH_MODE).toBe("HOST")
    expect(matchUri("https://app.example.com/login", "https://app.example.com/settings")).toBe(true)
    expect(matchUri("https://app.example.com/login", "https://other.example.com/login")).toBe(false)
    expect(matchUri("https://app.example.com", "https://other.example.com", "BASE_DOMAIN")).toBe(true)
    expect(matchUri("https://example.com/app", "https://example.com/app/dashboard", "STARTS_WITH")).toBe(true)
    expect(matchUri("https://example.com/app", "https://example.com/app/", "EXACT")).toBe(true)
    expect(matchUri("^https://.*\\.example\\.com/", "https://sub.example.com/x", "REGULAR_EXPRESSION")).toBe(true)
    expect(matchUri("https://example.com", "https://example.com", "NEVER")).toBe(false)
  })

  test("rejects catastrophic backtracking ReDoS regexes safely", () => {
    expect(validateSafeRegex("(a+)+$").safe).toBe(false)
    expect(matchUri("(a+)+$", "aaaaaaaaaaaaaaaaaaaaaa!", "REGULAR_EXPRESSION")).toBe(false)
  })
})

describe("Sorting (11 options) & Discord-style search pills", () => {
  const mk = (id: string, title: string, pw: string, fav: boolean, created: string, updated: string, used: string | null, itemType: "login" | "note" = "login"): DecryptedCipher => ({
    id,
    type: itemType === "note" ? "NOTE" : "LOGIN",
    title,
    favorite: fav,
    reprompt: "NONE",
    algorithm: PQE_ALGORITHM,
    envelopeVersion: 1,
    deletedAt: null,
    lastUsedAt: used,
    createdAt: created,
    updatedAt: updated,
    data:
      itemType === "note"
        ? { itemType: "note", notes: "secret" }
        : {
            itemType: "login",
            username: `${title.toLowerCase()}user`,
            email: `${title.toLowerCase()}@example.com`,
            hasSeparateEmail: true,
            passwords: [{ id: "p1", label: "Default", value: pw }],
            uris: [{ id: "u1", uri: `https://${title.toLowerCase()}.com`, match: "HOST" }],
          },
  })

  const items = [
    mk("1", "Bravo", "1234", false, "2024-01-01T00:00:00Z", "2024-05-01T00:00:00Z", "2024-06-01T00:00:00Z"),
    mk("2", "Alpha", "Sup3r$tr0ng!Complex#Pass99", true, "2024-03-01T00:00:00Z", "2024-02-01T00:00:00Z", null),
    mk("3", "Charlie", "", false, "2024-02-01T00:00:00Z", "2024-08-01T00:00:00Z", "2024-09-01T00:00:00Z", "note"),
  ]

  test("all 11 sort options produce expected ordering", () => {
    expect(sortCiphers(items, "title_asc").map((i) => i.title)).toEqual(["Alpha", "Bravo", "Charlie"])
    expect(sortCiphers(items, "title_desc").map((i) => i.title)).toEqual(["Charlie", "Bravo", "Alpha"])
    expect(sortCiphers(items, "favorites_first")[0]?.title).toBe("Alpha")
    expect(sortCiphers(items, "updated_desc")[0]?.title).toBe("Charlie")
    expect(sortCiphers(items, "updated_asc")[0]?.title).toBe("Alpha")
    expect(sortCiphers(items, "created_desc")[0]?.title).toBe("Alpha")
    expect(sortCiphers(items, "created_asc")[0]?.title).toBe("Bravo")
    expect(sortCiphers(items, "recent_used")[0]?.title).toBe("Charlie")
    expect(sortCiphers(items, "strength_asc")[0]?.title).toBe("Bravo")
    expect(sortCiphers(items, "strength_desc")[0]?.title).toBe("Alpha")
    expect(sortCiphers(items, "type").map((i) => i.data.itemType)).toEqual(["login", "login", "note"])
  })

  test("filters with url:, name:, email: pills and free text", () => {
    const parsed = parseSearchQuery("url:alpha.com email:alpha@example.com")
    expect(filterCiphersBySearch(items, parsed).map((i) => i.id)).toEqual(["2"])
    const combined = combineSearchFilters([{ id: "1", key: "name", value: "bravo" }], "login")
    expect(filterCiphersBySearch(items, combined).map((i) => i.id)).toEqual(["1"])
  })
})

describe("PIN validation, Base64, CSV safety, Importers & Export envelope", () => {
  test("validates 6-12 numeric non-trivial PINs and AAD-binds wrapped keys", async () => {
    expect(MIN_PIN_LENGTH).toBe(6)
    expect(validatePin("482917").valid).toBe(true)
    expect(validatePin("482917305618").valid).toBe(true)
    expect(validatePin("1234").valid).toBe(false)
    expect(validatePin("12345").valid).toBe(false)
    expect(validatePin("123456").valid).toBe(false)
    expect(validatePin("654321").valid).toBe(false)
    expect(validatePin("000000").valid).toBe(false)
    expect(validatePin("111111").valid).toBe(false)
    expect(validatePin("121212").valid).toBe(false)
    expect(validatePin("1234567890123").valid).toBe(false)
    expect(validatePin("4829ab").valid).toBe(false)

    const kp = generatePqeKeypair()
    const rec = await wrapSecretKeyWithPin("user-alpha", kp.secretKey, "482917")
    expect(rec.version).toBe(3)
    expect(rec.iterations).toBe(600_000)
    expect(await unwrapSecretKeyWithPin(rec, "482917")).toEqual(kp.secretKey)

    // Wrong userId / tampered metadata / invalid bounds must fail
    await expect(unwrapSecretKeyWithPin({ ...rec, userId: "user-beta" }, "482917")).rejects.toThrow()
    await expect(unwrapSecretKeyWithPin({ ...rec, iterations: 99_999 }, "482917")).rejects.toThrow()
    await expect(unwrapSecretKeyWithPin({ ...rec, iterations: 600_000.5 }, "482917")).rejects.toThrow()
    await expect(unwrapSecretKeyWithPin({ ...rec, iterations: 2_000_001 }, "482917")).rejects.toThrow()
    await expect(unwrapSecretKeyWithPin({ ...rec, version: 1 }, "482917")).rejects.toThrow()
    await expect(unwrapSecretKeyWithPin({ ...rec, kdf: "scrypt" as "PBKDF2-SHA256" }, "482917")).rejects.toThrow()
    await expect(unwrapSecretKeyWithPin({ ...rec, salt: bytesToBase64(randomBytes(8)) }, "482917")).rejects.toThrow()
    await expect(unwrapSecretKeyWithPin({ ...rec, iv: bytesToBase64(randomBytes(16)) }, "482917")).rejects.toThrow()
  })

  test("generateRsaKeypair omits plaintext privateKeyJwk when encrypted with passphrase", async () => {
    const enc = await generateRsaKeypair(2048, "Strong-Key-Passphrase-99!")
    expect(enc.encrypted).toBe(true)
    expect(enc.privateKeyJwk).toBeUndefined()
    expect(enc.privateKeyPem.startsWith("-----BEGIN ENCRYPTED PRIVATE KEY-----")).toBe(true)

    const pemBody = enc.privateKeyPem
      .replace(/-----BEGIN ENCRYPTED PRIVATE KEY-----|-----END ENCRYPTED PRIVATE KEY-----|\s+/g, "")
    const meta = JSON.parse(new TextDecoder().decode(base64ToBytes(pemBody))) as Record<string, unknown>
    expect(meta.version).toBe(2)
    expect(meta.iterations).toBe(600_000)

    const plain = await generateRsaKeypair(2048)
    expect(plain.encrypted).toBe(false)
    expect(plain.privateKeyJwk).toBeDefined()
  })

  test("Base64 UTF-8 standard and URL-safe round-trips", () => {
    const sample = "Héllo Akaromi 🔐"
    expect(decodeBase64Utf8(encodeBase64Utf8(sample, false), false)).toBe(sample)
    expect(decodeBase64Utf8(encodeBase64Utf8(sample, true), true)).toBe(sample)
  })

  test("CSV formula injection neutralization handles whitespace, control chars, and semicolon", () => {
    expect(sanitizeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)")
    expect(sanitizeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0")
    expect(sanitizeCsvCell("  =1+1")).toBe("'  =1+1")
    expect(sanitizeCsvCell("\t=1+1")).toBe("'\t=1+1")
    expect(sanitizeCsvCell("\r=1+1")).toBe("\"'\r=1+1\"")
    expect(sanitizeCsvCell("\u0000+1")).toBe("'\u0000+1")
    expect(sanitizeCsvCell("a;b")).toBe('"a;b"')
    expect(sanitizeCsvCell(" -2+3")).toBe("' -2+3")
    expect(sanitizeCsvCell("\n@SUM(1)")).toBe("\"'\n@SUM(1)\"")
  })

  test("parses all 7 password managers + encrypted Akaromi export round-trip", async () => {
    // Bitwarden JSON (also tests __proto__ stripping)
    const bw = await parseImportInput({
      fileName: "bitwarden.json",
      source: "bitwarden",
      textContent: '{"__proto__":{"polluted":true},"items":[{"type":1,"name":"GitHub","login":{"username":"u","password":"p","uris":[{"uri":"https://github.com"}]}}]}',
    })
    expect(bw.items).toHaveLength(1)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    // Proton Pass JSON
    const pp = await parseImportInput({
      fileName: "proton.json",
      source: "proton",
      textContent: JSON.stringify({ vaults: { v1: { items: [{ data: { type: "login", metadata: { name: "Proton" }, content: { itemUsername: "puser", password: "ppw", urls: ["https://proton.me"] } } }] } } }),
    })
    expect(pp.items).toHaveLength(1)

    // Google Chrome CSV
    const gg = await parseImportInput({ fileName: "chrome.csv", source: "google", textContent: "name,url,username,password,note\nSite,https://site.test,me,pw,hi" })
    expect(gg.items).toHaveLength(1)

    // Apple CSV
    const ap = await parseImportInput({ fileName: "apple.csv", source: "apple", textContent: "Title,URL,Username,Password,Notes,OTPAuth\nApp,https://app.test,me,pw,,otpauth://totp/App:me?secret=JBSWY3DPEHPK3PXP" })
    expect(ap.items).toHaveLength(1)

    // NordPass CSV
    const np = await parseImportInput({ fileName: "nordpass.csv", source: "nordpass", textContent: "name,url,username,password,note,type\nNP,https://np.test,me,pw,,password" })
    expect(np.items).toHaveLength(1)

    // LastPass CSV
    const lp = await parseImportInput({ fileName: "lastpass.csv", source: "lastpass", textContent: "url,username,password,totp,extra,name,grouping,fav\nhttps://lp.test,me,pw,,note,LP,,1" })
    expect(lp.items).toHaveLength(1)

    // 1Password .1pux zip
    const onePuxBytes = zipSync({
      "export.data": new TextEncoder().encode(
        JSON.stringify({
          accounts: [
            {
              vaults: [
                {
                  items: [
                    {
                      overview: { title: "1P Item", url: "https://1p.test" },
                      details: { loginFields: [{ designation: "username", value: "me" }, { designation: "password", value: "pw" }] },
                    },
                  ],
                },
              ],
            },
          ],
        })
      ),
    })
    const op = await parseImportInput({ fileName: "vault.1pux", binaryContent: onePuxBytes, source: "1password" })
    expect(op.items).toHaveLength(1)

    // Akaromi encrypted + unencrypted export round-trip
    const sampleCipher: DecryptedCipher = {
      id: "c1",
      type: "LOGIN",
      title: "VaultItem",
      favorite: true,
      reprompt: "NONE",
      algorithm: PQE_ALGORITHM,
      envelopeVersion: 1,
      deletedAt: null,
      lastUsedAt: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      data: {
        itemType: "login",
        username: "alice",
        passwords: [{ id: "p1", label: "Default", value: "super-secret" }],
        uris: [{ id: "u1", uri: "https://example.com", match: "HOST" }],
      },
    }
    expect(MIN_EXPORT_PASSPHRASE_LENGTH).toBe(12)
    await expect(buildEncryptedExport([sampleCipher], "short-pass")).rejects.toThrow()

    const encrypted = await buildEncryptedExport([sampleCipher], "Export-Passphrase-42!")
    const encParsed = JSON.parse(encrypted) as Record<string, unknown>
    expect(encParsed.version).toBe(ENCRYPTED_EXPORT_VERSION)
    const decrypted = await decryptAkaromiExport(encrypted, "Export-Passphrase-42!")
    expect(decrypted.items).toHaveLength(1)

    // Metadata tampering and invalid parameters fail decrypt
    await expect(
      decryptAkaromiExport(JSON.stringify({ ...encParsed, exportedAt: "2020-01-01T00:00:00.000Z" }), "Export-Passphrase-42!")
    ).rejects.toThrow()
    await expect(
      decryptAkaromiExport(JSON.stringify({ ...encParsed, iterations: 100_000.5 }), "Export-Passphrase-42!")
    ).rejects.toThrow()
    await expect(
      decryptAkaromiExport(JSON.stringify({ ...encParsed, iterations: 10_000 }), "Export-Passphrase-42!")
    ).rejects.toThrow()
    await expect(
      decryptAkaromiExport(JSON.stringify({ ...encParsed, salt: 12345 }), "Export-Passphrase-42!")
    ).rejects.toThrow()
    await expect(
      decryptAkaromiExport(JSON.stringify({ ...encParsed, salt: bytesToBase64(randomBytes(8)) }), "Export-Passphrase-42!")
    ).rejects.toThrow()
    await expect(
      decryptAkaromiExport(JSON.stringify({ ...encParsed, iv: bytesToBase64(randomBytes(16)) }), "Export-Passphrase-42!")
    ).rejects.toThrow()

    // Legacy v1 encrypted export remains readable and prototype keys are stripped
    const v1Salt = randomBytes(16)
    const v1Iv = randomBytes(12)
    const v1Aad = new TextEncoder().encode(`${EXPORT_FORMAT_ENCRYPTED}:v1`)
    const v1Plain = new TextEncoder().encode(
      `{"format":"${EXPORT_FORMAT_UNENCRYPTED}","version":1,"encrypted":false,"exportedAt":"2026-01-01T00:00:00Z","includeTrash":false,"__proto__":{"polluted":true},"items":[]}`
    )
    const v1Base = await crypto.subtle.importKey("raw", toArrayBuffer(new TextEncoder().encode("Export-Passphrase-42!")), "PBKDF2", false, ["deriveKey"])
    const v1Key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: toArrayBuffer(v1Salt), iterations: EXPORT_PBKDF2_ITERATIONS, hash: "SHA-256" }, v1Base, { name: "AES-GCM", length: 256 }, false, ["encrypt"])
    const v1Ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(v1Iv), additionalData: toArrayBuffer(v1Aad) }, v1Key, toArrayBuffer(v1Plain)))
    const v1Env = JSON.stringify({
      format: EXPORT_FORMAT_ENCRYPTED,
      version: 1,
      encrypted: true,
      exportedAt: "2026-01-01T00:00:00.000Z",
      algorithm: "AES-256-GCM",
      pqeTargetAlgorithm: PQE_ALGORITHM,
      kdf: "PBKDF2-SHA256",
      iterations: EXPORT_PBKDF2_ITERATIONS,
      salt: bytesToBase64(v1Salt),
      iv: bytesToBase64(v1Iv),
      ciphertext: bytesToBase64(v1Ct),
    })
    const v1Dec = await decryptAkaromiExport(v1Env, "Export-Passphrase-42!")
    expect(v1Dec.items).toEqual([])
    expect(Object.prototype.hasOwnProperty.call(v1Dec, "__proto__")).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    expect(buildUnencryptedJsonExport([sampleCipher]).includes("VaultItem")).toBe(true)
    expect(buildLoginCsvExport([sampleCipher]).includes("VaultItem")).toBe(true)
  })

  test("parses IRIS Pass export JSON with numeric URI match and ES256 passkey JWK", async () => {
    const irisJson = JSON.stringify({
      encrypted: false,
      version: "1.0",
      exportDate: "2026-12-25T17:19:10.500Z",
      folders: [],
      items: [
        {
          id: "40e00673-3fd6-439e-99d5-a50c024e08ac",
          type: "LOGIN",
          title: "accounts.google.com",
          favorite: false,
          data: {
            username: "r",
            password: "",
            uris: [{ uri: "https://accounts.google.com", match: 0 }],
            totpSecret: "",
            notes: "",
            passkey: {
              credentialId: "-",
              rpId: "google.com",
              rpName: "Google",
              userName: "rm",
              userHandle: "R09jU0",
              privateKey: { alg: "ES256", crv: "P-256", d: "QIHU7x-Ok", kty: "EC", x: "bgGgPoI", y: "bcAynQuzg" },
              publicKeySpki: "",
              signCount: 0,
              createdAt: "2026-12-17T16:45:30.270Z",
            },
          },
          createdAt: "2026-09-18T09:51:12.796Z",
        },
      ],
    })
    const parsed = await parseImportInput({ fileName: "iris-pass-export.json", textContent: irisJson, source: "iris" })
    expect(parsed.items).toHaveLength(1)
    const item = parsed.items[0]!
    expect(item.title).toBe("accounts.google.com")
    expect(item.data.itemType).toBe("login")
    if (item.data.itemType === "login") {
      expect(item.data.username).toBe("r")
      expect(item.data.uris[0]?.match).toBe("BASE_DOMAIN")
      expect(item.data.passkeys).toHaveLength(1)
      expect(item.data.passkeys?.[0]?.rpId).toBe("google.com")
      expect(item.data.passkeys?.[0]?.privateKeyEncrypted).toContain("P-256")
    }
  })

  test("clock-sync adjusts TOTP timestamp for system clock drift", async () => {
    const serverAhead = Date.now() + 45_000
    const offset = await syncClockOffset(async () => serverAhead)
    expect(Math.abs(offset - 45_000)).toBeLessThan(1000)
    expect(Math.abs(getSyncedNowMs() - (Date.now() + getClockOffsetMs()))).toBeLessThan(100)
    setClockOffsetMs(0)
  })
})

describe("RedactedBlock DOM secrecy (zero CSS blur, zero plaintext)", () => {
  test("RedactedBlock source never mounts children while redacted and never uses CSS blur", () => {
    const src = readFileSync(resolve(import.meta.dir, "../../../Hephaestus/src/components/redacted-block/redacted-block.tsx"), "utf8")
    expect(src.includes("blur(")).toBe(false)
    expect(src.includes("blur-")).toBe(false)
    expect(src.includes("isRevealed ? (")).toBe(true)
    expect(src.includes("children")).toBe(true)
  })
})
