import { describe, expect, test } from "bun:test"
import {
  bootstrapAccountKeys,
  decryptCipherPayload,
  decryptType2Json,
  decryptType4Bytes,
  decodeBase64,
  encodeBase64,
  encryptCipherPayload,
  encryptType2Json,
  encryptType4Bytes,
  DEFAULT_PASSWORD_OPTIONS,
  DEFAULT_PASSPHRASE_OPTIONS,
  generatePasswords,
  generatePassphrase,
  generatePassphrases,
  generateRsaKeyPairPem,
  generateSoftwarePasskey,
  generateSshKeyPair,
  generateTotpCode,
  parseOtpAuthUri,
  rewrapCipherItemKey,
  setupPinEnvelope,
  unlockAccountKeys,
  unlockWithPin,
  generateSymmetricKey64,
} from "../src/crypto"
import { analyzeVaultSecurity } from "../src/reports/analyzer"
import { parseIrisJson } from "../src/importers"
import { exportIrisPassJson } from "../src/exporters"
import type { DecryptedCipher } from "../src/types"

describe("Bitwarden-grade EncString Type 2 & Type 4", () => {
  test("Type 2 AES-256-CBC + HMAC-SHA256 round-trip and AAD tamper rejection", async () => {
    const key = generateSymmetricKey64()
    const enc = await encryptType2Json({ hello: "akaromi" }, key, {
      vaultId: "v1",
      recordType: "cipher",
      keyVersion: 1,
    })
    expect(enc.startsWith("2.")).toBe(true)

    const dec = await decryptType2Json<{ hello: string }>(enc, key, {
      vaultId: "v1",
      recordType: "cipher",
      keyVersion: 1,
    })
    expect(dec.hello).toBe("akaromi")

    // Wrong AAD must fail HMAC verification
    await expect(
      decryptType2Json(enc, key, { vaultId: "v2", recordType: "cipher", keyVersion: 1 }),
    ).rejects.toThrow()
  })

  test("Full account bootstrap -> unlock -> cipher encryption -> key rotation rewrap", async () => {
    const boot = await bootstrapAccountKeys({
      masterPassword: "Correct-Horse-Battery-Staple-99!",
      kdfType: "pbkdf2-sha256",
    })
    expect(boot.publicKey.length).toBeGreaterThan(100)

    const unlocked = await unlockAccountKeys({
      masterPassword: "Correct-Horse-Battery-Staple-99!",
      kdfParams: boot.kdfParams,
      protectedSymmetricKey: boot.protectedSymmetricKey,
      protectedPrivateKey: boot.protectedPrivateKey,
      publicKeySpki: boot.publicKey,
      keyVersion: 1,
    })
    expect(unlocked.clientAuthHash).toBe(boot.clientAuthHash)

    // Encrypt cipher with personal vault key
    const { wrappedItemKey, encryptedPayload } = await encryptCipherPayload(
      { title: "GitHub", data: { itemType: "login", username: "dev", password: "secret", uris: [] } },
      boot.personalVault.vaultKey,
      1,
    )

    // Rotate vault key and re-wrap item key
    const newVaultKey = generateSymmetricKey64()
    const rewrapped = await rewrapCipherItemKey(
      wrappedItemKey,
      boot.personalVault.vaultKey,
      1,
      newVaultKey,
      2,
    )
    expect(rewrapped.startsWith("2.")).toBe(true)

    // Type 4 RSA-OAEP-SHA256 wrapping round-trip
    const sealedForMember = await encryptType4Bytes(newVaultKey.raw, boot.publicKey)
    expect(sealedForMember.startsWith("4.")).toBe(true)
    const unsealed = await decryptType4Bytes(sealedForMember, unlocked.unlocked.privateKeyPkcs8)
    expect(Buffer.from(unsealed).equals(Buffer.from(newVaultKey.raw))).toBe(true)
  })

  test("Local PIN quick-unlock wipes after 5 failed attempts", async () => {
    const usk = generateSymmetricKey64()
    await setupPinEnvelope("user-pin-test", "123456", usk, false)
    const ok = await unlockWithPin("user-pin-test", "123456")
    expect(ok.ok).toBe(true)

    for (let i = 1; i <= 4; i++) {
      const fail = await unlockWithPin("user-pin-test", "000000")
      expect(fail.ok).toBe(false)
      if (!fail.ok) expect(fail.wiped).toBe(false)
    }
    const finalFail = await unlockWithPin("user-pin-test", "000000")
    expect(finalFail.ok).toBe(false)
    if (!finalFail.ok) expect(finalFail.wiped).toBe(true)
  })
})

describe("Generators & Crypto Utilities", () => {
  test("Password generator respects min/max constraints and batch 1–10", () => {
    const res = generatePasswords({
      length: 20,
      uppercase: true,
      lowercase: true,
      numbers: true,
      symbols: true,
      avoidAmbiguous: true,
      minLetters: 6,
      maxLetters: 12,
      minNumbers: 4,
      maxNumbers: 6,
      minSymbols: 4,
      maxSymbols: 6,
      excludeChars: "!",
      includeChars: "@",
      batch: 5,
    })
    expect(res.error).toBeUndefined()
    expect(res.passwords).toHaveLength(5)
    for (const pw of res.passwords) {
      expect(pw).toHaveLength(20)
      expect(pw.includes("!")).toBe(false)
      expect(pw.includes("@")).toBe(true)
      const numCount = (pw.match(/\d/g) ?? []).length
      expect(numCount).toBeGreaterThanOrEqual(4)
      expect(numCount).toBeLessThanOrEqual(6)
    }
  })

  test("Password generator handles length > 72 with default options", () => {
    const res73 = generatePasswords({ ...DEFAULT_PASSWORD_OPTIONS, length: 73 })
    expect(res73.error).toBeUndefined()
    expect(res73.passwords[0]).toHaveLength(73)

    const res128 = generatePasswords({ ...DEFAULT_PASSWORD_OPTIONS, length: 128, batch: 3 })
    expect(res128.error).toBeUndefined()
    expect(res128.passwords).toHaveLength(3)
    for (const pw of res128.passwords) {
      expect(pw).toHaveLength(128)
    }
  })

  test("Passphrase batch generator produces requested count (1–10)", () => {
    const batch = generatePassphrases({ ...DEFAULT_PASSPHRASE_OPTIONS, words: 4, batch: 5 })
    expect(batch.passphrases).toHaveLength(5)
    for (const phrase of batch.passphrases) {
      expect(phrase.split("-")).toHaveLength(4)
    }
    const clamped = generatePassphrases({ ...DEFAULT_PASSPHRASE_OPTIONS, batch: 99 })
    expect(clamped.passphrases).toHaveLength(10)
  })

  test("Passphrase, Base64, TOTP, Software FIDO2 Passkey, RSA, SSH", async () => {
    const pp = generatePassphrase({
      words: 6,
      separator: "-",
      customSeparator: "",
      caseStyle: "title",
      includeNumbers: true,
    })
    expect(pp.passphrase.split("-")).toHaveLength(6)
    expect(pp.entropyBits).toBeGreaterThan(50)

    const enc = encodeBase64("hello akaromi 🔐", true, false)
    expect(decodeBase64(enc, true).text).toBe("hello akaromi 🔐")

    const totpCfg = parseOtpAuthUri("otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub")!
    const code = await generateTotpCode(totpCfg, 1_700_000_000_000)
    expect(code.code).toMatch(/^\d{6}$/)

    const pk = await generateSoftwarePasskey({ rpId: "github.com", userName: "alice" })
    expect(pk.privateKey?.kty).toBe("EC")
    expect(pk.privateKey?.crv).toBe("P-256")

    const rsa = await generateRsaKeyPairPem({ keySize: 2048, comment: "test" })
    expect(rsa.publicKey).toContain("BEGIN PUBLIC KEY")
    expect(rsa.privateKeyPem).toContain("BEGIN PRIVATE KEY")

    const ssh = await generateSshKeyPair({ algorithm: "ED25519", comment: "alice@box" })
    expect(ssh.publicKey.startsWith("ssh-ed25519 ")).toBe(true)
    expect(ssh.fingerprint.startsWith("SHA256:")).toBe(true)
  })
})

describe("Iris Pass JSON Import/Export & Security Analyzer", () => {
  test("Parses exact Iris Pass JSON including passkey EC P-256 JWK and exports cleanly", () => {
    const sampleIris = JSON.stringify({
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
            password: "pw",
            uris: [{ uri: "https://accounts.google.com", match: 0 }],
            totpSecret: "",
            notes: "",
            passkey: {
              credentialId: "-",
              rpId: "google.com",
              rpName: "Google",
              userName: "rm",
              userDisplayName: "Ar Ru",
              userHandle: "R09jU0",
              privateKey: { alg: "ES256", crv: "P-256", d: "abc", ext: true, key_ops: ["sign"], kty: "EC", x: "def", y: "ghi" },
              publicKeySpki: "",
              signCount: 0,
              createdAt: "2026-12-17T16:45:30.270Z",
            },
          },
          createdAt: "2026-09-18T09:51:12.796Z",
        },
      ],
    })

    const parsed = parseIrisJson(sampleIris)
    expect(parsed.items).toHaveLength(1)
    const login = parsed.items[0]!.data
    expect(login.itemType).toBe("login")
    if (login.itemType === "login") {
      expect(login.passkeys?.[0]?.rpId).toBe("google.com")
      expect(login.passkeys?.[0]?.userDisplayName).toBe("Ar Ru")
      expect(login.passkeys?.[0]?.privateKey?.kty).toBe("EC")
    }

    const fakeCiphers: DecryptedCipher[] = parsed.items.map((item, idx) => ({
      id: `c-${idx}`,
      vaultId: "v1",
      folderId: null,
      type: item.type,
      title: item.title,
      data: item.data,
      favorite: item.favorite,
      pinned: false,
      keyVersion: 1,
      revision: 1,
      lastUsedAt: null,
      createdByUserId: "u1",
      updatedByUserId: "u1",
      deletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }))
    const exported = JSON.parse(exportIrisPassJson([], fakeCiphers)) as { version: string; items: Array<{ data: { passkey?: { rpId: string } } }> }
    expect(exported.version).toBe("1.0")
    expect(exported.items[0]?.data.passkey?.rpId).toBe("google.com")

    const report = analyzeVaultSecurity(fakeCiphers)
    expect(report.totalLogins).toBe(1)
    expect(report.weakPasswords).toHaveLength(1)
    expect(report.noTwoFactor).toHaveLength(1)
    expect(report.noPasskey).toHaveLength(0)
  })
})
