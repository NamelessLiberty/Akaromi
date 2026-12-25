import { sha256 } from "@noble/hashes/sha2.js"
import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js"
import { ml_kem1024, ml_kem768 } from "@noble/post-quantum/ml-kem.js"
import { base64UrlToBytes, bytesToBase64, bytesToBase64Url, randomBytes, toArrayBuffer, zeroize } from "./csprng"

export type RsaBitLength = 2048 | 3072 | 4096
export type SshAlgorithm = "ED25519" | "RSA_2048" | "RSA_4096"
export type PqeKemAlgorithm = "ML-KEM-768" | "ML-KEM-1024"
export type PqeDsaAlgorithm = "none" | "ML-DSA-65" | "ML-DSA-87"

function formatPem(bytes: Uint8Array, label: string): string {
  const b64 = bytesToBase64(bytes)
  const lines = b64.match(/.{1,64}/g) ?? []
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`
}

export function sha256Fingerprint(bytes: Uint8Array): string {
  return `SHA256:${bytesToBase64(sha256(bytes)).replace(/=+$/g, "")}`
}

const PEM_PBKDF2_ITERATIONS = 600_000
const PEM_ENVELOPE_VERSION = 2

async function encryptPemWithPassphrase(pkcs8Bytes: Uint8Array, passphrase: string, label: string): Promise<string> {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const passBytes = new TextEncoder().encode(passphrase)
  const metadata = {
    purpose: "akaromi-pem-encrypt",
    version: PEM_ENVELOPE_VERSION,
    format: label,
    kdf: "PBKDF2-SHA256" as const,
    iterations: PEM_PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM" as const,
  }
  const aad = new TextEncoder().encode(JSON.stringify(metadata))
  try {
    const baseKey = await crypto.subtle.importKey("raw", toArrayBuffer(passBytes), "PBKDF2", false, ["deriveKey"])
    const aesKey = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: toArrayBuffer(salt), iterations: PEM_PBKDF2_ITERATIONS, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"]
    )
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
        aesKey,
        toArrayBuffer(pkcs8Bytes)
      )
    )
    const envelope = JSON.stringify({
      ...metadata,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(ct),
    })
    return formatPem(new TextEncoder().encode(envelope), `ENCRYPTED ${label}`)
  } finally {
    zeroize(passBytes)
  }
}

export interface GeneratedRsaKeypair {
  bits: RsaBitLength
  publicKeyPem: string
  privateKeyPem: string
  publicKeyJwk: JsonWebKey
  privateKeyJwk?: JsonWebKey
  fingerprintSha256: string
  encrypted: boolean
}

export async function generateRsaKeypair(bits: RsaBitLength = 2048, passphrase?: string): Promise<GeneratedRsaKeypair> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: bits,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"]
  )

  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey))
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey))
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey)
  const encrypted = Boolean(passphrase && passphrase.length > 0)

  try {
    const privateKeyPem = encrypted
      ? await encryptPemWithPassphrase(pkcs8, passphrase!, "PRIVATE KEY")
      : formatPem(pkcs8, "PRIVATE KEY")
    const privateKeyJwk = encrypted ? undefined : await crypto.subtle.exportKey("jwk", keyPair.privateKey)

    return {
      bits,
      publicKeyPem: formatPem(spki, "PUBLIC KEY"),
      privateKeyPem,
      publicKeyJwk,
      privateKeyJwk,
      fingerprintSha256: sha256Fingerprint(spki),
      encrypted,
    }
  } finally {
    zeroize(pkcs8)
  }
}

export interface GeneratedPqeBundle {
  kemAlgorithm: PqeKemAlgorithm
  kemPublicKeyBase64: string
  kemSecretKeyBase64: string
  kemPublicKeyPem: string
  kemSecretKeyPem: string
  kemFingerprintSha256: string
  dsaAlgorithm?: Exclude<PqeDsaAlgorithm, "none">
  dsaPublicKeyBase64?: string
  dsaSecretKeyBase64?: string
  dsaFingerprintSha256?: string
  jsonExport: string
}

export function generatePqeBundle(
  kemAlgorithm: PqeKemAlgorithm = "ML-KEM-768",
  dsaAlgorithm: PqeDsaAlgorithm = "none"
): GeneratedPqeBundle {
  const kem = kemAlgorithm === "ML-KEM-1024" ? ml_kem1024.keygen() : ml_kem768.keygen()
  const bundle: GeneratedPqeBundle = {
    kemAlgorithm,
    kemPublicKeyBase64: bytesToBase64(kem.publicKey),
    kemSecretKeyBase64: bytesToBase64(kem.secretKey),
    kemPublicKeyPem: formatPem(kem.publicKey, `${kemAlgorithm} PUBLIC KEY`),
    kemSecretKeyPem: formatPem(kem.secretKey, `${kemAlgorithm} PRIVATE KEY`),
    kemFingerprintSha256: sha256Fingerprint(kem.publicKey),
    jsonExport: "",
  }

  if (dsaAlgorithm !== "none") {
    const dsa = dsaAlgorithm === "ML-DSA-87" ? ml_dsa87.keygen() : ml_dsa65.keygen()
    bundle.dsaAlgorithm = dsaAlgorithm
    bundle.dsaPublicKeyBase64 = bytesToBase64(dsa.publicKey)
    bundle.dsaSecretKeyBase64 = bytesToBase64(dsa.secretKey)
    bundle.dsaFingerprintSha256 = sha256Fingerprint(dsa.publicKey)
  }

  bundle.jsonExport = JSON.stringify(
    {
      format: "akaromi-pqe-keypair",
      version: 1,
      kem: {
        algorithm: bundle.kemAlgorithm,
        fingerprint: bundle.kemFingerprintSha256,
        publicKey: bundle.kemPublicKeyBase64,
        secretKey: bundle.kemSecretKeyBase64,
      },
      ...(bundle.dsaAlgorithm
        ? {
            dsa: {
              algorithm: bundle.dsaAlgorithm,
              fingerprint: bundle.dsaFingerprintSha256,
              publicKey: bundle.dsaPublicKeyBase64,
              secretKey: bundle.dsaSecretKeyBase64,
            },
          }
        : {}),
    },
    null,
    2
  )

  return bundle
}

function encodeSshString(data: Uint8Array | string): Uint8Array {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data
  const out = new Uint8Array(4 + bytes.length)
  new DataView(out.buffer).setUint32(0, bytes.length, false)
  out.set(bytes, 4)
  return out
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

export interface GeneratedSshKeypair {
  algorithm: SshAlgorithm
  publicKeyOpenSsh: string
  privateKeyPem: string
  fingerprintSha256: string
  comment: string
  encrypted: boolean
}

export async function generateSshKeypair(
  algorithm: SshAlgorithm = "ED25519",
  comment: string = "user@akaromi",
  passphrase?: string
): Promise<GeneratedSshKeypair> {
  const cleanComment = comment.trim().replace(/[\r\n]/g, "") || "user@akaromi"
  const encrypted = Boolean(passphrase && passphrase.length > 0)

  if (algorithm === "ED25519") {
    const keyPair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair
    const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey))
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey))
    try {
      const wire = concatBytes([encodeSshString("ssh-ed25519"), encodeSshString(rawPub)])
      const privateKeyPem = encrypted
        ? await encryptPemWithPassphrase(pkcs8, passphrase!, "PRIVATE KEY")
        : formatPem(pkcs8, "PRIVATE KEY")
      return {
        algorithm,
        publicKeyOpenSsh: `ssh-ed25519 ${bytesToBase64(wire)} ${cleanComment}`,
        privateKeyPem,
        fingerprintSha256: sha256Fingerprint(wire),
        comment: cleanComment,
        encrypted,
      }
    } finally {
      zeroize(pkcs8)
    }
  }

  const modulusLength = algorithm === "RSA_4096" ? 4096 : 2048
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  )

  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey)
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey))
  try {
    const eBytes = base64UrlToBytes(jwk.e ?? "AQAB")
    let nBytes = base64UrlToBytes(jwk.n ?? "")
    if (nBytes.length > 0 && (nBytes[0]! & 0x80) !== 0) {
      const padded = new Uint8Array(nBytes.length + 1)
      padded.set(nBytes, 1)
      nBytes = padded
    }
    const wire = concatBytes([encodeSshString("ssh-rsa"), encodeSshString(eBytes), encodeSshString(nBytes)])
    const privateKeyPem = encrypted
      ? await encryptPemWithPassphrase(pkcs8, passphrase!, "PRIVATE KEY")
      : formatPem(pkcs8, "PRIVATE KEY")
    return {
      algorithm,
      publicKeyOpenSsh: `ssh-rsa ${bytesToBase64(wire)} ${cleanComment}`,
      privateKeyPem,
      fingerprintSha256: sha256Fingerprint(wire),
      comment: cleanComment,
      encrypted,
    }
  } finally {
    zeroize(pkcs8)
  }
}

export { bytesToBase64Url }
