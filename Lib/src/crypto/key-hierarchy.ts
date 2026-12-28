import {
  decryptType2Bytes,
  decryptType2Json,
  decryptType2String,
  decryptType4Bytes,
  encryptType2Bytes,
  encryptType2Json,
  encryptType2String,
  encryptType4Bytes,
  generateRsaOaepKeyPair,
} from "./enc-string"
import {
  createDefaultKdfParams,
  deriveClientAuthHash,
  deriveMasterKey,
  generateSymmetricKey64,
  splitSymmetricKey,
  stretchMasterKey,
  type KdfParams,
  type KdfType,
  type StretchedKey,
} from "./kdf"

export interface VaultMetaPlain {
  name: string
  description?: string
  color?: string
  icon?: string
}

export interface UnlockedKeyBundle {
  userSymmetricKey: StretchedKey
  privateKeyPkcs8: Uint8Array
  publicKeySpki: string
  keyVersion: number
}

/**
 * Generates the initial Bitwarden-grade account key hierarchy client-side:
 * MasterPassword -> MasterKey -> StretchedMasterKey -> wraps UserSymmetricKey (Type 2)
 * UserSymmetricKey -> wraps RSA-2048 OAEP private key (Type 2) & PersonalVaultKey (Type 2).
 */
export async function bootstrapAccountKeys(params: {
  masterPassword: string
  kdfType?: KdfType
  personalVaultMeta?: VaultMetaPlain
}) {
  const kdfParams = createDefaultKdfParams(params.kdfType ?? "argon2id")
  const masterKey = await deriveMasterKey(params.masterPassword, kdfParams)
  const stretched = stretchMasterKey(masterKey)
  const clientAuthHash = await deriveClientAuthHash(masterKey, params.masterPassword)

  const userSymmetricKey = generateSymmetricKey64()
  const protectedSymmetricKey = await encryptType2Bytes(userSymmetricKey.raw, stretched, {
    recordType: "account",
    keyVersion: 1,
  })

  const rsa = await generateRsaOaepKeyPair(2048)
  const protectedPrivateKey = await encryptType2Bytes(rsa.privateKeyPkcs8, userSymmetricKey, {
    recordType: "account",
    keyVersion: 1,
  })

  const personalVaultKey = generateSymmetricKey64()
  const wrappedVaultKey = await encryptType2Bytes(personalVaultKey.raw, userSymmetricKey, {
    recordType: "vault",
    keyVersion: 1,
  })
  const encryptedMeta = await encryptType2Json<VaultMetaPlain>(
    params.personalVaultMeta ?? {
      name: "Personal",
      description: "Private personal vault",
      color: "emerald",
      icon: "vault",
    },
    personalVaultKey,
    { recordType: "vault", keyVersion: 1 },
  )

  return {
    kdfParams,
    clientAuthHash,
    protectedSymmetricKey,
    publicKey: rsa.publicKeySpki,
    protectedPrivateKey,
    personalVault: {
      encryptedMeta,
      wrappedVaultKey,
      vaultKey: personalVaultKey,
    },
    unlocked: {
      userSymmetricKey,
      privateKeyPkcs8: rsa.privateKeyPkcs8,
      publicKeySpki: rsa.publicKeySpki,
      keyVersion: 1,
    } satisfies UnlockedKeyBundle,
  }
}

export async function unlockAccountKeys(params: {
  masterPassword: string
  kdfParams: KdfParams
  protectedSymmetricKey: string
  protectedPrivateKey: string
  publicKeySpki: string
  keyVersion: number
}): Promise<{ clientAuthHash: string; unlocked: UnlockedKeyBundle }> {
  const masterKey = await deriveMasterKey(params.masterPassword, params.kdfParams)
  const stretched = stretchMasterKey(masterKey)
  const clientAuthHash = await deriveClientAuthHash(masterKey, params.masterPassword)

  const rawUsk = await decryptType2Bytes(params.protectedSymmetricKey, stretched, {
    recordType: "account",
    keyVersion: params.keyVersion,
  })
  const userSymmetricKey = splitSymmetricKey(rawUsk)
  const privateKeyPkcs8 = await decryptType2Bytes(params.protectedPrivateKey, userSymmetricKey, {
    recordType: "account",
    keyVersion: params.keyVersion,
  })

  return {
    clientAuthHash,
    unlocked: {
      userSymmetricKey,
      privateKeyPkcs8,
      publicKeySpki: params.publicKeySpki,
      keyVersion: params.keyVersion,
    },
  }
}

export async function rewrapSymmetricKeyForPassword(params: {
  currentMasterPassword: string
  currentKdfParams: KdfParams
  newMasterPassword: string
  newKdfParams: KdfParams
  userSymmetricKey: StretchedKey
  keyVersion: number
}) {
  const currentMk = await deriveMasterKey(params.currentMasterPassword, params.currentKdfParams)
  const currentClientAuthHash = await deriveClientAuthHash(currentMk, params.currentMasterPassword)

  const newMk = await deriveMasterKey(params.newMasterPassword, params.newKdfParams)
  const newStretched = stretchMasterKey(newMk)
  const newClientAuthHash = await deriveClientAuthHash(newMk, params.newMasterPassword)

  const protectedSymmetricKey = await encryptType2Bytes(params.userSymmetricKey.raw, newStretched, {
    recordType: "account",
    keyVersion: params.keyVersion,
  })

  return {
    currentClientAuthHash,
    newClientAuthHash,
    protectedSymmetricKey,
  }
}

export async function wrapVaultKeyForUser(
  vaultKey: StretchedKey,
  userSymmetricKey: StretchedKey,
  keyVersion: number,
): Promise<string> {
  return encryptType2Bytes(vaultKey.raw, userSymmetricKey, {
    recordType: "vault",
    keyVersion,
  })
}

export async function wrapVaultKeyForMember(
  vaultKey: StretchedKey,
  recipientPublicKeySpki: string,
): Promise<string> {
  return encryptType4Bytes(vaultKey.raw, recipientPublicKeySpki)
}

export async function unwrapVaultKey(params: {
  wrappedVaultKey: string
  userSymmetricKey: StretchedKey
  privateKeyPkcs8: Uint8Array
  keyVersion: number
}): Promise<StretchedKey> {
  if (params.wrappedVaultKey.startsWith("4.")) {
    const raw = await decryptType4Bytes(params.wrappedVaultKey, params.privateKeyPkcs8)
    return splitSymmetricKey(raw)
  }
  const raw = await decryptType2Bytes(params.wrappedVaultKey, params.userSymmetricKey, {
    recordType: "vault",
    keyVersion: params.keyVersion,
  })
  return splitSymmetricKey(raw)
}

export async function encryptVaultMeta(
  meta: VaultMetaPlain,
  vaultKey: StretchedKey,
  keyVersion: number,
): Promise<string> {
  return encryptType2Json(meta, vaultKey, { recordType: "vault", keyVersion })
}

export async function decryptVaultMeta(
  encryptedMeta: string,
  vaultKey: StretchedKey,
  keyVersion: number,
): Promise<VaultMetaPlain> {
  return decryptType2Json<VaultMetaPlain>(encryptedMeta, vaultKey, {
    recordType: "vault",
    keyVersion,
  })
}

export async function encryptFolderName(
  name: string,
  vaultKey: StretchedKey,
  keyVersion: number,
): Promise<string> {
  return encryptType2String(name, vaultKey, { recordType: "folder", keyVersion })
}

export async function decryptFolderName(
  encryptedName: string,
  vaultKey: StretchedKey,
  keyVersion: number,
): Promise<string> {
  return decryptType2String(encryptedName, vaultKey, { recordType: "folder", keyVersion })
}

export async function encryptCipherPayload<T>(
  payload: T,
  vaultKey: StretchedKey,
  keyVersion: number,
): Promise<{ wrappedItemKey: string; encryptedPayload: string }> {
  const itemKey = generateSymmetricKey64()
  const wrappedItemKey = await encryptType2Bytes(itemKey.raw, vaultKey, {
    recordType: "itemKey",
    keyVersion,
  })
  const encryptedPayload = await encryptType2Json(payload, itemKey, {
    recordType: "cipher",
    keyVersion,
  })
  return { wrappedItemKey, encryptedPayload }
}

export async function unwrapCipherItemKey(
  wrappedItemKey: string,
  vaultKey: StretchedKey,
  keyVersion: number,
): Promise<StretchedKey> {
  const raw = await decryptType2Bytes(wrappedItemKey, vaultKey, {
    recordType: "itemKey",
    keyVersion,
  })
  return splitSymmetricKey(raw)
}

export async function decryptCipherPayload<T>(
  wrappedItemKey: string,
  encryptedPayload: string,
  vaultKey: StretchedKey,
  keyVersion: number,
): Promise<{ itemKey: StretchedKey; payload: T }> {
  const itemKey = await unwrapCipherItemKey(wrappedItemKey, vaultKey, keyVersion)
  const payload = await decryptType2Json<T>(encryptedPayload, itemKey, {
    recordType: "cipher",
    keyVersion,
  })
  return { itemKey, payload }
}

export async function rewrapCipherItemKey(
  wrappedItemKey: string,
  oldVaultKey: StretchedKey,
  oldKeyVersion: number,
  newVaultKey: StretchedKey,
  newKeyVersion: number,
): Promise<string> {
  const itemKey = await unwrapCipherItemKey(wrappedItemKey, oldVaultKey, oldKeyVersion)
  return encryptType2Bytes(itemKey.raw, newVaultKey, {
    recordType: "itemKey",
    keyVersion: newKeyVersion,
  })
}
