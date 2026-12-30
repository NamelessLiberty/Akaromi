import { describe, expect, test } from "bun:test"
import { base64UrlToBytes, bytesToBase64Url, concatBytes, getRandomBytes, toArrayBuffer } from "@NamelessLiberty/akaromi-lib"
import {
  buildAuthenticatorFlags,
  createFido2Credential,
  encodeEs256CoseKey,
  encodeNoneAttestationObject,
  p1363ToDerEs256,
  shouldFallbackForHardwareTransports,
  signFido2Assertion,
  validateRpId,
} from "../src/lib/fido2-core"

describe("fido2-core", () => {
  test("validates RP IDs with eTLD+1 rules, localhost, and rejects public suffixes", async () => {
    expect(await validateRpId("https://github.com", "github.com")).toEqual({ ok: true, rpId: "github.com" })
    expect(await validateRpId("https://gist.github.com", "github.com")).toEqual({ ok: true, rpId: "github.com" })
    expect(await validateRpId("http://localhost:3000", "localhost")).toEqual({ ok: true, rpId: "localhost" })

    const notFoundFetch = (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch
    const pubSuffix = await validateRpId("https://user.github.io", "github.io", notFoundFetch)
    expect(pubSuffix.ok).toBe(false)

    const ipCheck = await validateRpId("https://192.168.1.10", "192.168.1.10", notFoundFetch)
    expect(ipCheck.ok).toBe(false)

    const httpRemote = await validateRpId("http://example.com", "example.com", notFoundFetch)
    expect(httpRemote.ok).toBe(false)
  })

  test("supports WebAuthn Level 3 Related Origin Requests (/.well-known/webauthn)", async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ origins: ["https://auth.partner.example"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch

    const res = await validateRpId("https://auth.partner.example", "main-rp.example", mockFetch)
    expect(res).toEqual({ ok: true, rpId: "main-rp.example" })
  })

  test("pre-filters hardware-only transports for native fallback", () => {
    expect(shouldFallbackForHardwareTransports([{ id: "abc", type: "public-key", transports: ["usb", "nfc"] }])).toBe(true)
    expect(shouldFallbackForHardwareTransports([{ id: "abc", type: "public-key", transports: ["internal", "hybrid"] }])).toBe(false)
    expect(shouldFallbackForHardwareTransports([{ id: "abc", type: "public-key" }])).toBe(false)
    expect(shouldFallbackForHardwareTransports([])).toBe(false)
  })

  test("encodes 77-byte canonical CBOR COSE_Key and none attestationObject", () => {
    const x = getRandomBytes(32)
    const y = getRandomBytes(32)
    const cose = encodeEs256CoseKey(x, y)
    expect(cose.byteLength).toBe(77)
    expect(cose[0]).toBe(0xa5)
    expect(cose[1]).toBe(0x01)
    expect(cose[2]).toBe(0x02)
    expect(cose[3]).toBe(0x03)
    expect(cose[4]).toBe(0x26) // -7
    expect(cose[5]).toBe(0x20) // -1
    expect(cose[6]).toBe(0x01) // P-256

    const authData = getRandomBytes(148)
    const att = encodeNoneAttestationObject(authData)
    expect(att[0]).toBe(0xa3)
    expect(att[att.byteLength - 148]).toBe(authData[0])
  })

  test("produces bit-accurate flags for create/get + UV/no-UV", () => {
    expect(buildAuthenticatorFlags({ userVerified: true, attestedCredentialData: true })).toBe(0x5d)
    expect(buildAuthenticatorFlags({ userVerified: false, attestedCredentialData: true })).toBe(0x59)
    expect(buildAuthenticatorFlags({ userVerified: true, attestedCredentialData: false })).toBe(0x1d)
    expect(buildAuthenticatorFlags({ userVerified: false, attestedCredentialData: false })).toBe(0x19)
  })

  test("converts 64-byte P1363 signature into strict ASN.1 DER", () => {
    const raw = new Uint8Array(64)
    raw[0] = 0x80 // high bit set -> must prepend 0x00
    raw[32] = 0x00 // leading zero -> must trim
    raw[33] = 0x45
    const der = p1363ToDerEs256(raw)
    expect(der[0]).toBe(0x30)
    expect(der[2]).toBe(0x02)
    expect(der[3]).toBe(33) // padded r
    expect(der[4]).toBe(0x00)
    expect(der[5]).toBe(0x80)
  })

  test("round-trips createFido2Credential -> signFido2Assertion with WebCrypto verification", async () => {
    const challengeCreate = bytesToBase64Url(getRandomBytes(32))
    const userId = bytesToBase64Url(getRandomBytes(16))

    const created = await createFido2Credential({
      rpId: "example.com",
      userVerified: true,
      request: {
        origin: "https://example.com",
        sameOriginWithAncestors: true,
        rp: { id: "example.com", name: "Example" },
        user: { id: userId, name: "alice@example.com", displayName: "Alice" },
        challenge: challengeCreate,
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        extensions: { credProps: true },
      },
    })

    expect(created.response.authData).toBeTruthy()
    expect(base64UrlToBytes(created.response.authData).byteLength).toBe(148)
    expect(created.response.extensions.credProps?.rk).toBe(true)
    expect(created.record.signCount).toBe(0)

    const challengeGet = bytesToBase64Url(getRandomBytes(32))
    const signed = await signFido2Assertion({
      rpId: "example.com",
      userVerified: true,
      record: created.record,
      request: {
        origin: "https://example.com",
        sameOriginWithAncestors: true,
        rpId: "example.com",
        challenge: challengeGet,
      },
    })

    expect(signed.nextSignCount).toBe(0) // Synced passkey keeps signCount = 0
    const authData = base64UrlToBytes(signed.response.authenticatorData)
    expect(authData.byteLength).toBe(37)
    expect(authData[32]).toBe(0x1d)

    // Verify ASN.1 DER signature parses back to raw (r||s) and verifies against SPKI public key
    const der = base64UrlToBytes(signed.response.signature)
    expect(der[0]).toBe(0x30)
    const rLen = der[3]!
    const rSlice = der.subarray(4, 4 + rLen)
    const sOffset = 4 + rLen
    const sLen = der[sOffset + 1]!
    const sSlice = der.subarray(sOffset + 2, sOffset + 2 + sLen)

    const pad32 = (arr: Uint8Array) => {
      const stripped = arr.length === 33 && arr[0] === 0 ? arr.subarray(1) : arr
      const out = new Uint8Array(32)
      out.set(stripped, 32 - stripped.length)
      return out
    }
    const rawSig = concatBytes(pad32(rSlice), pad32(sSlice))
    const clientDataHash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", toArrayBuffer(base64UrlToBytes(signed.response.clientDataJSON))),
    )
    const signedBase = concatBytes(authData, clientDataHash)

    const pubKey = await crypto.subtle.importKey(
      "spki",
      toArrayBuffer(base64UrlToBytes(created.response.publicKey)),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    )
    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pubKey,
      toArrayBuffer(rawSig),
      toArrayBuffer(signedBase),
    )
    expect(verified).toBe(true)
  })
})
