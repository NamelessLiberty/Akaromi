import {
  base64ToBytes,
  decryptCipherPayload,
  decryptFolderName,
  decryptVaultMeta,
  splitSymmetricKey,
  unlockAccountKeys,
  unwrapVaultKey,
  type DecryptedCipher,
  type DecryptedCipherPayload,
  type DecryptedFolder,
  type DecryptedVault,
  type UnlockedKeyBundle,
} from "@NamelessLiberty/akaromi-lib"
import type { EncryptedOfflineVaultCache } from "./storage-types"

export interface HydratedVaultData {
  vaults: DecryptedVault[]
  folders: DecryptedFolder[]
  ciphers: DecryptedCipher[]
}

/**
 * Unlocks an account offline using only the zero-knowledge encrypted cache stored
 * in `browser.storage.local`. HMAC-SHA256 verification inside `decryptType2Bytes`
 * cryptographically rejects wrong master passwords without contacting any server.
 */
export async function unlockFromOfflineCache(
  cache: EncryptedOfflineVaultCache,
  masterPassword: string,
): Promise<UnlockedKeyBundle> {
  if (!cache.accountStatus.kdfParams) {
    throw new Error("Offline cache does not contain KDF parameters")
  }
  const { unlocked } = await unlockAccountKeys({
    masterPassword,
    kdfParams: cache.accountStatus.kdfParams,
    protectedSymmetricKey: cache.protectedSymmetricKey,
    protectedPrivateKey: cache.protectedPrivateKey,
    publicKeySpki: cache.publicKeySpki,
    keyVersion: cache.keyVersion,
  })
  return unlocked
}

/**
 * Decrypts raw cached/fetched vaults, folders, and ciphers using an unlocked key bundle.
 */
export async function decryptVaultCollection(
  cache: Pick<EncryptedOfflineVaultCache, "rawVaults" | "rawFolders" | "rawCiphers">,
  bundle: UnlockedKeyBundle,
): Promise<HydratedVaultData> {
  const vaults: DecryptedVault[] = []
  const vaultMap = new Map<string, DecryptedVault>()

  for (const rv of cache.rawVaults) {
    if (!rv.wrappedVaultKey) continue
    try {
      const vaultKey = await unwrapVaultKey({
        wrappedVaultKey: rv.wrappedVaultKey,
        userSymmetricKey: bundle.userSymmetricKey,
        privateKeyPkcs8: bundle.privateKeyPkcs8,
        keyVersion: rv.memberKeyVersion ?? rv.keyVersion,
      })
      const meta = await decryptVaultMeta(rv.encryptedMeta, vaultKey, rv.keyVersion)
      const decrypted: DecryptedVault = {
        id: rv.id,
        ownerId: rv.ownerId,
        isPersonal: rv.isPersonal,
        meta,
        keyVersion: rv.keyVersion,
        role: rv.role,
        vaultKey,
        members: rv.members,
        createdAt: rv.createdAt,
        updatedAt: rv.updatedAt,
      }
      vaults.push(decrypted)
      vaultMap.set(decrypted.id, decrypted)
    } catch {
      // Skip vaults whose key cannot be unwrapped
    }
  }

  // Personal vault first, then alphabetical
  vaults.sort((a, b) => {
    if (a.isPersonal !== b.isPersonal) return a.isPersonal ? -1 : 1
    return a.meta.name.localeCompare(b.meta.name)
  })

  const folders: DecryptedFolder[] = []
  for (const rf of cache.rawFolders) {
    const v = vaultMap.get(rf.vaultId)
    if (!v) continue
    try {
      const name = await decryptFolderName(rf.encryptedName, v.vaultKey, rf.keyVersion)
      folders.push({
        id: rf.id,
        vaultId: rf.vaultId,
        parentId: rf.parentId,
        name,
        sortOrder: rf.sortOrder,
        keyVersion: rf.keyVersion,
        createdAt: rf.createdAt,
        updatedAt: rf.updatedAt,
      })
    } catch {
      // Skip undecryptable folder
    }
  }

  const ciphers: DecryptedCipher[] = []
  for (const rc of cache.rawCiphers) {
    const v = vaultMap.get(rc.vaultId)
    if (!v) continue
    try {
      const { payload } = await decryptCipherPayload<DecryptedCipherPayload>(
        rc.wrappedItemKey,
        rc.encryptedPayload,
        v.vaultKey,
        rc.keyVersion,
      )
      ciphers.push({
        id: rc.id,
        vaultId: rc.vaultId,
        folderId: rc.folderId,
        type: rc.type,
        title: payload.title,
        data: payload.data,
        favorite: rc.favorite,
        pinned: rc.pinned,
        keyVersion: rc.keyVersion,
        revision: rc.revision,
        lastUsedAt: rc.lastUsedAt,
        createdByUserId: rc.createdByUserId,
        updatedByUserId: rc.updatedByUserId,
        deletedAt: rc.deletedAt,
        createdAt: rc.createdAt,
        updatedAt: rc.updatedAt,
      })
    } catch {
      // Skip undecryptable cipher
    }
  }

  return { vaults, folders, ciphers }
}

export function restoreUnlockedBundle(raw: {
  userSymmetricKeyB64: string
  privateKeyPkcs8B64: string
  publicKeySpki: string
  keyVersion: number
}): UnlockedKeyBundle {
  return {
    userSymmetricKey: splitSymmetricKey(base64ToBytes(raw.userSymmetricKeyB64)),
    privateKeyPkcs8: base64ToBytes(raw.privateKeyPkcs8B64),
    publicKeySpki: raw.publicKeySpki,
    keyVersion: raw.keyVersion,
  }
}
