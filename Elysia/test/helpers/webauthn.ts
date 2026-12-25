import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto"
import type { KeyObject } from "node:crypto"

function b64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64url")
}

function sha256(data: Buffer | Uint8Array | string): Buffer {
  return createHash("sha256").update(data).digest()
}

function cborHead(major: number, len: number): Buffer {
  const prefix = major << 5
  if (len < 24) return Buffer.from([prefix | len])
  if (len < 256) return Buffer.from([prefix | 24, len])
  const buf = Buffer.alloc(3)
  buf[0] = prefix | 25
  buf.writeUInt16BE(len, 1)
  return buf
}

function cborBytes(data: Buffer): Buffer {
  return Buffer.concat([cborHead(2, data.length), data])
}

function cborText(str: string): Buffer {
  const data = Buffer.from(str, "utf8")
  return Buffer.concat([cborHead(3, data.length), data])
}

function cborInt(n: number): Buffer {
  if (n >= 0) return cborHead(0, n)
  return cborHead(1, -1 - n)
}

function cborMap(entries: Array<[Buffer, Buffer]>): Buffer {
  return Buffer.concat([cborHead(5, entries.length), ...entries.flat()])
}

export interface SyntheticAuthenticator {
  credentialId: string
  credentialIdBytes: Buffer
  publicKey: KeyObject
  privateKey: KeyObject
  x: Buffer
  y: Buffer
}

export function createSyntheticAuthenticator(): SyntheticAuthenticator {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const jwk = publicKey.export({ format: "jwk" })
  const x = Buffer.from(jwk.x!, "base64url")
  const y = Buffer.from(jwk.y!, "base64url")
  const credentialIdBytes = randomBytes(32)
  return {
    credentialId: b64url(credentialIdBytes),
    credentialIdBytes,
    publicKey,
    privateKey,
    x,
    y,
  }
}

export function buildRegistrationResponse(params: {
  authenticator: SyntheticAuthenticator
  challenge: string
  rpId: string
  origin: string
  signCount?: number
}) {
  const { authenticator, challenge, rpId, origin, signCount = 0 } = params
  const rpIdHash = sha256(rpId)
  const flags = Buffer.from([0x45]) // UP | UV | AT
  const counterBuf = Buffer.alloc(4)
  counterBuf.writeUInt32BE(signCount, 0)
  const aaguid = Buffer.alloc(16, 0)
  const credLen = Buffer.alloc(2)
  credLen.writeUInt16BE(authenticator.credentialIdBytes.length, 0)

  const cosePublicKey = cborMap([
    [cborInt(1), cborInt(2)], // kty: EC2
    [cborInt(3), cborInt(-7)], // alg: ES256
    [cborInt(-1), cborInt(1)], // crv: P-256
    [cborInt(-2), cborBytes(authenticator.x)],
    [cborInt(-3), cborBytes(authenticator.y)],
  ])

  const authData = Buffer.concat([rpIdHash, flags, counterBuf, aaguid, credLen, authenticator.credentialIdBytes, cosePublicKey])
  const attestationObject = cborMap([
    [cborText("fmt"), cborText("none")],
    [cborText("attStmt"), cborMap([])],
    [cborText("authData"), cborBytes(authData)],
  ])

  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.create",
      challenge,
      origin,
      crossOrigin: false,
    }),
    "utf8"
  )

  return {
    id: authenticator.credentialId,
    rawId: authenticator.credentialId,
    type: "public-key" as const,
    response: {
      attestationObject: b64url(attestationObject),
      clientDataJSON: b64url(clientDataJSON),
      transports: ["internal"] as const,
    },
    clientExtensionResults: {},
  }
}

export function buildAuthenticationResponse(params: {
  authenticator: SyntheticAuthenticator
  challenge: string
  rpId: string
  origin: string
  signCount: number
}) {
  const { authenticator, challenge, rpId, origin, signCount } = params
  const rpIdHash = sha256(rpId)
  const flags = Buffer.from([0x05]) // UP | UV
  const counterBuf = Buffer.alloc(4)
  counterBuf.writeUInt32BE(signCount, 0)
  const authenticatorData = Buffer.concat([rpIdHash, flags, counterBuf])

  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge,
      origin,
      crossOrigin: false,
    }),
    "utf8"
  )

  const signedPayload = Buffer.concat([authenticatorData, sha256(clientDataJSON)])
  const signature = sign("sha256", signedPayload, authenticator.privateKey)

  return {
    id: authenticator.credentialId,
    rawId: authenticator.credentialId,
    type: "public-key" as const,
    response: {
      authenticatorData: b64url(authenticatorData),
      clientDataJSON: b64url(clientDataJSON),
      signature: b64url(signature),
    },
    clientExtensionResults: {},
  }
}
