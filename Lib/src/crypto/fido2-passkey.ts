import { bytesToBase64, bytesToBase64Url, getRandomBytes, utf8ToBytes } from "./bytes"

export interface StoredPasskeyRecord {
  credentialId: string
  rpId: string
  rpName?: string
  userName?: string
  userDisplayName?: string
  userHandle?: string
  /** Bitwarden / Iris Pass compatible EC P-256 JWK private key for software FIDO2 passkeys. */
  privateKey?: JsonWebKey
  /** Base64 SPKI or base64url WebAuthn COSE public key. */
  publicKeySpki?: string
  signCount: number
  transports?: string[]
  deviceType?: string
  backedUp?: boolean
  kind: "software-fido2" | "webauthn"
  createdAt: string
}

/**
 * Generates a Bitwarden / Iris Pass compatible software FIDO2 Passkey credential
 * (ECDSA P-256 keypair, random credentialId & userHandle).
 */
export async function generateSoftwarePasskey(input: {
  rpId: string
  rpName?: string
  userName?: string
  userDisplayName?: string
}): Promise<StoredPasskeyRecord> {
  const rpId = input.rpId.trim().toLowerCase()
  if (!rpId) throw new Error("Relying Party ID (domain) is required")

  const kp = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )
  const privateJwk = await crypto.subtle.exportKey("jwk", kp.privateKey)
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey))

  const credentialId = bytesToBase64Url(getRandomBytes(32))
  const userHandle = input.userName
    ? bytesToBase64Url(utf8ToBytes(input.userName))
    : bytesToBase64Url(getRandomBytes(16))

  return {
    credentialId,
    rpId,
    ...(input.rpName?.trim() ? { rpName: input.rpName.trim() } : {}),
    ...(input.userName?.trim() ? { userName: input.userName.trim() } : {}),
    ...(input.userDisplayName?.trim() ? { userDisplayName: input.userDisplayName.trim() } : {}),
    userHandle,
    privateKey: {
      ...privateJwk,
      alg: "ES256",
    },
    publicKeySpki: bytesToBase64(spki),
    signCount: 0,
    kind: "software-fido2",
    createdAt: new Date().toISOString(),
  }
}
