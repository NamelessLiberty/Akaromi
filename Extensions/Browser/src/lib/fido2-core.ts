import { parse } from "tldts"
import {
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  concatBytes,
  getRandomBytes,
  toArrayBuffer,
  utf8ToBytes,
  type StoredPasskeyRecord,
} from "@NamelessLiberty/akaromi-lib"

const ROR_MAX_LABELS = 5
const DEFAULT_AAGUID = new Uint8Array(16) // Zero AAGUID for unbranded fmt:"none" synced passkey
const ES256_ALG = -7

export interface Fido2Descriptor {
  id: string // Base64URL
  type: "public-key"
  transports?: string[]
}

export interface Fido2CreateParams {
  origin: string
  sameOriginWithAncestors: boolean
  rp: { id?: string; name?: string }
  user: { id: string; name: string; displayName: string }
  challenge: string // Base64URL
  pubKeyCredParams?: Array<{ type: string; alg: number }>
  timeout?: number
  excludeCredentials?: Fido2Descriptor[]
  authenticatorSelection?: {
    authenticatorAttachment?: string
    residentKey?: string
    requireResidentKey?: boolean
    userVerification?: string
  }
  extensions?: { credProps?: boolean }
}

export interface Fido2GetParams {
  origin: string
  sameOriginWithAncestors: boolean
  rpId?: string
  challenge: string // Base64URL
  timeout?: number
  allowCredentials?: Fido2Descriptor[]
  userVerification?: string
  mediation?: string
}

export interface Fido2CreateResult {
  credentialId: string // Base64URL
  clientDataJSON: string // Base64URL
  attestationObject: string // Base64URL
  authData: string // Base64URL
  publicKey: string // Base64URL SPKI
  publicKeyAlgorithm: number
  transports: string[]
  extensions: { credProps?: { rk: boolean } }
}

export interface Fido2GetResult {
  credentialId: string // Base64URL
  clientDataJSON: string // Base64URL
  authenticatorData: string // Base64URL
  signature: string // Base64URL ASN.1 DER
  userHandle: string | null // Base64URL | null
}

function normalizeB64Url(input: string): string {
  return input.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function compareCredentialIds(aB64Url: string, bB64Url: string): boolean {
  if (!aB64Url || !bB64Url) return false
  return normalizeB64Url(aB64Url) === normalizeB64Url(bB64Url)
}

/**
 * Hardware security key transport pre-filter: if every descriptor specifies non-empty
 * transports and none include `"internal"`, fall back immediately to native browser WebAuthn.
 */
export function shouldFallbackForHardwareTransports(
  allowCredentials?: ReadonlyArray<Fido2Descriptor>,
): boolean {
  if (!allowCredentials || allowCredentials.length === 0) return false
  return allowCredentials.every(
    (d) =>
      Array.isArray(d.transports) &&
      d.transports.length > 0 &&
      !d.transports.includes("internal"),
  )
}

export function isDiscoverableRequested(
  sel?: Fido2CreateParams["authenticatorSelection"],
): boolean {
  if (!sel) return true
  if (sel.residentKey === "required" || sel.residentKey === "preferred") return true
  if (sel.residentKey === "discouraged") return false
  if (sel.requireResidentKey !== undefined) {
    return sel.requireResidentKey === true || String(sel.requireResidentKey) === "true"
  }
  return true
}

export function isUserVerificationRequired(userVerification?: string): boolean {
  return (
    userVerification === "required" ||
    userVerification === "preferred" ||
    userVerification === undefined
  )
}

export function clampWebAuthnTimeout(requestedMs: number | undefined, hasUv: boolean): number {
  if (hasUv) {
    const val = typeof requestedMs === "number" && Number.isFinite(requestedMs) ? requestedMs : 300_000
    return Math.min(600_000, Math.max(30_000, Math.floor(val)))
  }
  const val = typeof requestedMs === "number" && Number.isFinite(requestedMs) ? requestedMs : 120_000
  return Math.min(180_000, Math.max(30_000, Math.floor(val)))
}

/**
 * Validates WebAuthn Relying Party ID against caller origin with `tldts` eTLD+1 enforcement
 * and WebAuthn Level 3 Related Origin Requests (`/.well-known/webauthn`).
 */
export async function validateRpId(
  origin: string,
  requestedRpId?: string,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
): Promise<{ ok: true; rpId: string } | { ok: false; name: string; message: string }> {
  let parsedOrigin: URL
  try {
    parsedOrigin = new URL(origin)
  } catch {
    return { ok: false, name: "SecurityError", message: "Invalid caller origin" }
  }

  const originHost = parsedOrigin.hostname.toLowerCase().replace(/\.+$/, "")
  const rpId = (requestedRpId ?? originHost).trim().toLowerCase().replace(/\.+$/, "")

  if (!rpId) {
    return { ok: false, name: "SecurityError", message: "Empty Relying Party ID" }
  }

  const isLocalhost = originHost === "localhost" && rpId === "localhost"
  if (isLocalhost && (parsedOrigin.protocol === "http:" || parsedOrigin.protocol === "https:")) {
    return { ok: true, rpId }
  }

  if (parsedOrigin.protocol !== "https:") {
    return {
      ok: false,
      name: "SecurityError",
      message: "WebAuthn requires an HTTPS origin (or http://localhost)",
    }
  }

  const parsedRp = parse(rpId, { allowPrivateDomains: true })
  const parsedOrg = parse(originHost, { allowPrivateDomains: true })

  if (parsedRp.isIp || parsedOrg.isIp) {
    return {
      ok: false,
      name: "SecurityError",
      message: "IP addresses are not permitted as WebAuthn Relying Party IDs",
    }
  }

  if (!rpId.includes(".")) {
    return {
      ok: false,
      name: "SecurityError",
      message: "Invalid RP ID: single-label domain is not permitted",
    }
  }

  // Enforce matching eTLD+1 (rejects public suffixes like "co.uk" or "github.io")
  if (
    parsedRp.domain &&
    parsedOrg.domain &&
    parsedRp.domain === parsedOrg.domain &&
    (originHost === rpId || originHost.endsWith(`.${rpId}`))
  ) {
    return { ok: true, rpId }
  }

  // Fallback: WebAuthn Level 3 Related Origin Requests (ROR)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const res = await fetcher(`https://${rpId}/.well-known/webauthn`, {
      method: "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    })
    const ct = res.headers.get("content-type") ?? ""
    if (res.ok && ct.includes("application/json")) {
      const json = (await res.json()) as { origins?: unknown }
      if (Array.isArray(json.origins)) {
        const seenLabels = new Set<string>()
        for (const item of json.origins) {
          if (typeof item !== "string") continue
          let allowedUrl: URL
          try {
            allowedUrl = new URL(item)
          } catch {
            continue
          }
          const parsedAllowed = parse(allowedUrl.hostname, { allowPrivateDomains: true })
          const label = parsedAllowed.domainWithoutSuffix?.toLowerCase()
          if (label && !seenLabels.has(label)) {
            if (seenLabels.size >= ROR_MAX_LABELS) break
            seenLabels.add(label)
          }
          if (allowedUrl.origin === parsedOrigin.origin && (!label || seenLabels.has(label))) {
            return { ok: true, rpId }
          }
        }
      }
    }
  } catch {
    // Fall through to SecurityError
  } finally {
    clearTimeout(timer)
  }

  return {
    ok: false,
    name: "SecurityError",
    message: `Origin ${parsedOrigin.origin} is not authorized for RP ID "${rpId}"`,
  }
}

export async function buildClientData(params: {
  type: "webauthn.create" | "webauthn.get"
  challenge: string
  origin: string
  sameOriginWithAncestors: boolean
}): Promise<{ jsonBytes: Uint8Array; hash: Uint8Array }> {
  const json = JSON.stringify({
    type: params.type,
    challenge: normalizeB64Url(params.challenge),
    origin: params.origin,
    crossOrigin: !params.sameOriginWithAncestors,
  })
  const jsonBytes = utf8ToBytes(json)
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(jsonBytes)))
  return { jsonBytes, hash }
}

/**
 * Hand-encoded 77-byte CTAP2 canonical CBOR `COSE_Key` for ES256 (EC2 P-256).
 * Canonical integer map key order: 1, 3, -1, -2, -3.
 */
export function encodeEs256CoseKey(x: Uint8Array, y: Uint8Array): Uint8Array {
  if (x.byteLength !== 32 || y.byteLength !== 32) {
    throw new TypeError("ES256 JWK coordinates x and y must each be 32 bytes")
  }
  const out = new Uint8Array(77)
  let o = 0
  out[o++] = 0xa5 // map(5)
  out[o++] = 0x01; out[o++] = 0x02 // 1 (kty): 2 (EC2)
  out[o++] = 0x03; out[o++] = 0x26 // 3 (alg): -7 (ES256)
  out[o++] = 0x20; out[o++] = 0x01 // -1 (crv): 1 (P-256)
  out[o++] = 0x21; out[o++] = 0x58; out[o++] = 0x20 // -2 (x): bstr(32)
  out.set(x, o); o += 32
  out[o++] = 0x22; out[o++] = 0x58; out[o++] = 0x20 // -3 (y): bstr(32)
  out.set(y, o)
  return out
}

/**
 * Canonical CBOR `attestationObject` for `fmt: "none"`, `attStmt: {}`.
 * Map key order by byte length then lex: "fmt" (3), "attStmt" (7), "authData" (8).
 */
export function encodeNoneAttestationObject(authData: Uint8Array): Uint8Array {
  const lenHeader =
    authData.byteLength < 256
      ? [0x58, authData.byteLength]
      : [0x59, (authData.byteLength >> 8) & 0xff, authData.byteLength & 0xff]

  const prefix = new Uint8Array([
    0xa3, // map(3)
    0x63, 0x66, 0x6d, 0x74, // "fmt"
    0x64, 0x6e, 0x6f, 0x6e, 0x65, // "none"
    0x67, 0x61, 0x74, 0x74, 0x53, 0x74, 0x6d, 0x74, // "attStmt"
    0xa0, // {}
    0x68, 0x61, 0x75, 0x74, 0x68, 0x44, 0x61, 0x74, 0x61, // "authData"
    ...lenHeader,
  ])
  return concatBytes(prefix, authData)
}

function encodeDerInteger(slice: Uint8Array): Uint8Array {
  let start = 0
  while (start < slice.byteLength - 1 && slice[start] === 0x00) {
    start++
  }
  const needsPad = (slice[start]! & 0x80) !== 0
  const bodyLen = slice.byteLength - start
  const intLen = bodyLen + (needsPad ? 1 : 0)
  const out = new Uint8Array(2 + intLen)
  out[0] = 0x02 // INTEGER
  out[1] = intLen
  if (needsPad) out[2] = 0x00
  out.set(slice.subarray(start), needsPad ? 3 : 2)
  return out
}

/**
 * Converts WebCrypto's 64-byte IEEE P1363 ES256 signature (r || s) into ASN.1 DER.
 */
export function p1363ToDerEs256(sig64: Uint8Array): Uint8Array {
  if (sig64.byteLength !== 64) {
    throw new TypeError(`Expected 64-byte P1363 ES256 signature, got ${sig64.byteLength}`)
  }
  const rDer = encodeDerInteger(sig64.subarray(0, 32))
  const sDer = encodeDerInteger(sig64.subarray(32, 64))
  const seqLen = rDer.byteLength + sDer.byteLength
  const der = new Uint8Array(2 + seqLen)
  der[0] = 0x30 // SEQUENCE
  der[1] = seqLen
  der.set(rDer, 2)
  der.set(sDer, 2 + rDer.byteLength)
  return der
}

export function buildAuthenticatorFlags(opts: {
  userVerified: boolean
  attestedCredentialData: boolean
}): number {
  let flags = 0x01 // UP (User Present)
  if (opts.userVerified) flags |= 0x04 // UV (User Verified)
  flags |= 0x08 // BE (Backup Eligible — synced vault passkey)
  flags |= 0x10 // BS (Backed Up)
  if (opts.attestedCredentialData) flags |= 0x40 // AT
  return flags
}

function uint32BE(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ])
}

export function supportsEs256(pubKeyCredParams?: Array<{ type: string; alg: number }>): boolean {
  if (!pubKeyCredParams || pubKeyCredParams.length === 0) return true
  return pubKeyCredParams.some((p) => p.type === "public-key" && Number(p.alg) === ES256_ALG)
}

/**
 * Generates a full FIDO2 WebAuthn registration credential (attestation) and an
 * Akaromi `StoredPasskeyRecord` ready to encrypt inside `DecryptedLoginData.passkeys`.
 */
export async function createFido2Credential(params: {
  request: Fido2CreateParams
  rpId: string
  userVerified: boolean
  aaguid?: Uint8Array
}): Promise<{ record: StoredPasskeyRecord; response: Fido2CreateResult }> {
  if (!supportsEs256(params.request.pubKeyCredParams)) {
    const err = new Error("No supported key algorithms were found (ES256 required)")
    err.name = "NotSupportedError"
    throw err
  }

  const userIdBytes = base64UrlToBytes(params.request.user.id)
  if (userIdBytes.byteLength < 1 || userIdBytes.byteLength > 64) {
    const err = new Error("WebAuthn user.id must be between 1 and 64 bytes")
    err.name = "TypeError"
    throw err
  }

  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )
  const privateJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey)
  const publicJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey)
  const spkiBytes = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey))

  const xBytes = base64UrlToBytes(publicJwk.x!)
  const yBytes = base64UrlToBytes(publicJwk.y!)
  const coseKey = encodeEs256CoseKey(xBytes, yBytes)

  // 16-byte raw credential ID (UUID-sized per Bitwarden)
  const rawCredId = getRandomBytes(16)
  const credentialId = bytesToBase64Url(rawCredId)

  const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(utf8ToBytes(params.rpId))))
  const flags = buildAuthenticatorFlags({
    userVerified: params.userVerified,
    attestedCredentialData: true,
  })
  const aaguid = params.aaguid && params.aaguid.byteLength === 16 ? params.aaguid : DEFAULT_AAGUID
  const credIdLen = new Uint8Array([(rawCredId.byteLength >> 8) & 0xff, rawCredId.byteLength & 0xff])

  const authData = concatBytes(
    rpIdHash,
    new Uint8Array([flags]),
    uint32BE(0), // Synced passkey signCount starts at 0
    aaguid,
    credIdLen,
    rawCredId,
    coseKey,
  )

  const { jsonBytes } = await buildClientData({
    type: "webauthn.create",
    challenge: params.request.challenge,
    origin: params.request.origin,
    sameOriginWithAncestors: params.request.sameOriginWithAncestors,
  })

  const attestationObject = encodeNoneAttestationObject(authData)
  const discoverable = isDiscoverableRequested(params.request.authenticatorSelection)
  const transports = ["internal", "hybrid"]

  const record: StoredPasskeyRecord = {
    credentialId,
    rpId: params.rpId,
    ...(params.request.rp.name ? { rpName: params.request.rp.name } : {}),
    userName: params.request.user.name,
    userDisplayName: params.request.user.displayName,
    userHandle: normalizeB64Url(params.request.user.id),
    privateKey: {
      ...privateJwk,
      alg: "ES256",
    },
    publicKeySpki: bytesToBase64(spkiBytes),
    signCount: 0,
    transports,
    deviceType: "multiDevice",
    backedUp: true,
    kind: "software-fido2",
    createdAt: new Date().toISOString(),
  }

  return {
    record,
    response: {
      credentialId,
      clientDataJSON: bytesToBase64Url(jsonBytes),
      attestationObject: bytesToBase64Url(attestationObject),
      authData: bytesToBase64Url(authData),
      publicKey: bytesToBase64Url(spkiBytes),
      publicKeyAlgorithm: ES256_ALG,
      transports,
      extensions: params.request.extensions?.credProps ? { credProps: { rk: discoverable } } : {},
    },
  }
}

/**
 * Signs a FIDO2 WebAuthn authentication assertion using a stored ECDSA P-256 passkey.
 */
export async function signFido2Assertion(params: {
  request: Fido2GetParams
  rpId: string
  record: StoredPasskeyRecord
  userVerified: boolean
}): Promise<{ nextSignCount: number; response: Fido2GetResult }> {
  if (!params.record.privateKey) {
    throw new Error("Stored passkey is missing its private key")
  }

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    {
      ...params.record.privateKey,
      ext: false,
      key_ops: ["sign"],
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  )

  // Synced passkey rule: keep signCount 0 unless credential already tracks a positive counter
  const nextSignCount = params.record.signCount > 0 ? params.record.signCount + 1 : 0

  const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(utf8ToBytes(params.rpId))))
  const flags = buildAuthenticatorFlags({
    userVerified: params.userVerified,
    attestedCredentialData: false,
  })
  const authData = concatBytes(rpIdHash, new Uint8Array([flags]), uint32BE(nextSignCount))

  const { jsonBytes, hash: clientDataHash } = await buildClientData({
    type: "webauthn.get",
    challenge: params.request.challenge,
    origin: params.request.origin,
    sameOriginWithAncestors: params.request.sameOriginWithAncestors,
  })

  const signatureBase = concatBytes(authData, clientDataHash)
  const rawSig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, cryptoKey, toArrayBuffer(signatureBase)),
  )
  const derSig = p1363ToDerEs256(rawSig)

  return {
    nextSignCount,
    response: {
      credentialId: normalizeB64Url(params.record.credentialId),
      clientDataJSON: bytesToBase64Url(jsonBytes),
      authenticatorData: bytesToBase64Url(authData),
      signature: bytesToBase64Url(derSig),
      userHandle: params.record.userHandle ? normalizeB64Url(params.record.userHandle) : null,
    },
  }
}
