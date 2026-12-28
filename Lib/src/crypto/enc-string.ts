import { sha256 } from "@noble/hashes/sha2.js"
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  bytesToUtf8,
  concatBytes,
  constantTimeEqual,
  getRandomBytes,
  toArrayBuffer,
  utf8ToBytes,
} from "./bytes"
import type { StretchedKey } from "./kdf"

export interface EncAadContext {
  vaultId?: string
  recordType?: "account" | "vault" | "folder" | "cipher" | "itemKey"
  recordId?: string
  keyVersion?: number
}

function serializeAad(ctx?: EncAadContext): Uint8Array {
  if (!ctx) return new Uint8Array(0)
  const canonical = JSON.stringify({
    v: 1,
    vaultId: ctx.vaultId ?? null,
    recordType: ctx.recordType ?? null,
    recordId: ctx.recordId ?? null,
    keyVersion: ctx.keyVersion ?? null,
  })
  return utf8ToBytes(canonical)
}

async function importAesCbcKey(encKey: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", toArrayBuffer(encKey), { name: "AES-CBC" }, false, usage)
}

async function importHmacKey(macKey: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    toArrayBuffer(macKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usage,
  )
}

/**
 * Bitwarden EncString Type 2 (`2.<iv_b64>|<ciphertext_b64>|<hmac_b64>`).
 * Uses AES-256-CBC (PKCS#7) + Encrypt-then-MAC HMAC-SHA256 over `iv || ct || aad`.
 */
export async function encryptType2Bytes(
  plaintext: Uint8Array,
  key: StretchedKey,
  aad?: EncAadContext,
): Promise<string> {
  const iv = getRandomBytes(16)
  const aesKey = await importAesCbcKey(key.encKey, ["encrypt"])
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-CBC", iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(plaintext),
  )
  const ct = new Uint8Array(ctBuf)
  const aadBytes = serializeAad(aad)
  const macKey = await importHmacKey(key.macKey, ["sign"])
  const macInput = aadBytes.byteLength > 0 ? concatBytes(iv, ct, aadBytes) : concatBytes(iv, ct)
  const macBuf = await crypto.subtle.sign("HMAC", macKey, toArrayBuffer(macInput))
  const mac = new Uint8Array(macBuf)
  return `2.${bytesToBase64(iv)}|${bytesToBase64(ct)}|${bytesToBase64(mac)}`
}

export async function decryptType2Bytes(
  encString: string,
  key: StretchedKey,
  aad?: EncAadContext,
): Promise<Uint8Array> {
  if (!encString.startsWith("2.")) {
    throw new Error("Expected EncString Type 2 envelope")
  }
  const parts = encString.slice(2).split("|")
  if (parts.length !== 3) {
    throw new Error("Malformed EncString Type 2 envelope")
  }
  const iv = base64ToBytes(parts[0]!)
  const ct = base64ToBytes(parts[1]!)
  const expectedMac = base64ToBytes(parts[2]!)
  if (iv.byteLength !== 16 || expectedMac.byteLength !== 32) {
    throw new Error("Invalid IV or MAC length in EncString Type 2 envelope")
  }

  const aadBytes = serializeAad(aad)
  const macKey = await importHmacKey(key.macKey, ["sign"])
  const macInput = aadBytes.byteLength > 0 ? concatBytes(iv, ct, aadBytes) : concatBytes(iv, ct)
  const computedMac = new Uint8Array(
    await crypto.subtle.sign("HMAC", macKey, toArrayBuffer(macInput)),
  )

  if (!constantTimeEqual(expectedMac, computedMac)) {
    throw new Error("HMAC authentication failed — invalid key or tampered ciphertext")
  }

  const aesKey = await importAesCbcKey(key.encKey, ["decrypt"])
  const ptBuf = await crypto.subtle.decrypt(
    { name: "AES-CBC", iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(ct),
  )
  return new Uint8Array(ptBuf)
}

export async function encryptType2String(
  plaintext: string,
  key: StretchedKey,
  aad?: EncAadContext,
): Promise<string> {
  return encryptType2Bytes(utf8ToBytes(plaintext), key, aad)
}

export async function decryptType2String(
  encString: string,
  key: StretchedKey,
  aad?: EncAadContext,
): Promise<string> {
  return bytesToUtf8(await decryptType2Bytes(encString, key, aad))
}

export async function encryptType2Json<T>(
  value: T,
  key: StretchedKey,
  aad?: EncAadContext,
): Promise<string> {
  return encryptType2String(JSON.stringify(value), key, aad)
}

export async function decryptType2Json<T>(
  encString: string,
  key: StretchedKey,
  aad?: EncAadContext,
): Promise<T> {
  return JSON.parse(await decryptType2String(encString, key, aad)) as T
}

// ---------------------------------------------------------------------------
// Asymmetric Sharing Envelope: EncString Type 4 (RSA-OAEP-SHA256)
// ---------------------------------------------------------------------------

export interface RsaOaepKeyPair {
  publicKeySpki: string // Base64 SPKI
  privateKeyPkcs8: Uint8Array
}

export async function generateRsaOaepKeyPair(modulusLength: 2048 | 4096 = 2048): Promise<RsaOaepKeyPair> {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"],
  )
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey))
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))
  return {
    publicKeySpki: bytesToBase64(spki),
    privateKeyPkcs8: pkcs8,
  }
}

export async function encryptType4Bytes(
  plaintext: Uint8Array,
  publicKeySpkiB64: string,
): Promise<string> {
  const spki = base64ToBytes(publicKeySpkiB64)
  const pubKey = await crypto.subtle.importKey(
    "spki",
    toArrayBuffer(spki),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  )
  const ctBuf = await crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    pubKey,
    toArrayBuffer(plaintext),
  )
  return `4.${bytesToBase64(new Uint8Array(ctBuf))}`
}

export async function decryptType4Bytes(
  encString: string,
  privateKeyPkcs8: Uint8Array,
): Promise<Uint8Array> {
  if (!encString.startsWith("4.")) {
    throw new Error("Expected EncString Type 4 envelope")
  }
  const ct = base64ToBytes(encString.slice(2))
  const privKey = await crypto.subtle.importKey(
    "pkcs8",
    toArrayBuffer(privateKeyPkcs8),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"],
  )
  const ptBuf = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, privKey, toArrayBuffer(ct))
  return new Uint8Array(ptBuf)
}

export function formatKeyFingerprint(publicKeySpkiB64: string): string {
  try {
    const hash = sha256(base64ToBytes(publicKeySpkiB64))
    const hex = bytesToHex(hash).toUpperCase().slice(0, 32)
    return hex.match(/.{1,4}/g)?.join(" ") ?? hex
  } catch {
    return "INVALID"
  }
}
