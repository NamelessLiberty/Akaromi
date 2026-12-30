import { describe, expect, test } from "bun:test"
import {
  bootstrapAccountKeys,
  encryptCipherPayload,
  encryptFolderName,
} from "@NamelessLiberty/akaromi-lib"
import { decryptVaultCollection, unlockFromOfflineCache } from "../src/lib/offline-vault"
import type { EncryptedOfflineVaultCache } from "../src/lib/storage-types"

describe("offline zero-knowledge encrypted cache", () => {
  test("unlocks and decrypts cached vault offline with correct master password and rejects wrong password", async () => {
    const masterPassword = "CorrectHorseBatteryStaple!99"
    const boot = await bootstrapAccountKeys({
      masterPassword,
      kdfType: "pbkdf2-sha256",
    })

    const vaultId = "vault-1"
    const folderId = "folder-1"
    const encFolder = await encryptFolderName("Work", boot.personalVault.vaultKey, 1)
    const encCipher = await encryptCipherPayload(
      {
        title: "GitHub",
        data: {
          itemType: "login",
          username: "alice",
          password: "offline-secret-password",
          uris: [{ id: "u1", uri: "https://github.com", match: "BASE_DOMAIN" }],
          passkeys: [],
          customFields: [],
        },
      },
      boot.personalVault.vaultKey,
      1,
    )

    const cache: EncryptedOfflineVaultCache = {
      userId: "user-1",
      serverUrl: "http://localhost:10005",
      accountStatus: {
        initialized: true,
        kdfParams: boot.kdfParams,
        keyVersion: 1,
        publicKey: boot.publicKey,
        personalVaultId: vaultId,
        rotatedAt: null,
        pendingInvitesCount: 0,
      },
      protectedSymmetricKey: boot.protectedSymmetricKey,
      protectedPrivateKey: boot.protectedPrivateKey,
      publicKeySpki: boot.publicKey,
      keyVersion: 1,
      rawVaults: [
        {
          id: vaultId,
          ownerId: "user-1",
          isPersonal: true,
          encryptedMeta: boot.personalVault.encryptedMeta,
          keyVersion: 1,
          role: "owner",
          wrappedVaultKey: boot.personalVault.wrappedVaultKey,
          memberKeyVersion: 1,
          members: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      incomingInvites: [],
      rawFolders: [
        {
          id: folderId,
          vaultId,
          parentId: null,
          encryptedName: encFolder,
          sortOrder: 0,
          keyVersion: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      rawCiphers: [
        {
          id: "cipher-1",
          vaultId,
          folderId,
          type: "LOGIN",
          wrappedItemKey: encCipher.wrappedItemKey,
          encryptedPayload: encCipher.encryptedPayload,
          keyVersion: 1,
          revision: 1,
          favorite: true,
          pinned: false,
          lastUsedAt: null,
          createdByUserId: "user-1",
          updatedByUserId: "user-1",
          deletedAt: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      settings: { autoLockMinutes: 15, lockOnHidden: false, defaultVaultId: vaultId },
      lastSyncedAt: Date.now(),
    }

    // Wrong master password must fail HMAC-SHA256 authentication
    await expect(unlockFromOfflineCache(cache, "WrongMasterPassword!12")).rejects.toThrow()

    // Correct master password decrypts everything offline
    const bundle = await unlockFromOfflineCache(cache, masterPassword)
    const hydrated = await decryptVaultCollection(cache, bundle)
    expect(hydrated.vaults.length).toBe(1)
    expect(hydrated.vaults[0]!.meta.name).toBe("Personal")
    expect(hydrated.folders.length).toBe(1)
    expect(hydrated.folders[0]!.name).toBe("Work")
    expect(hydrated.ciphers.length).toBe(1)
    expect(hydrated.ciphers[0]!.title).toBe("GitHub")
    if (hydrated.ciphers[0]!.data.itemType === "login") {
      expect(hydrated.ciphers[0]!.data.password).toBe("offline-secret-password")
    }
  })
})
