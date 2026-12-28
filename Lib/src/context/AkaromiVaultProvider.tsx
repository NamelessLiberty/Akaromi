"use client"

import * as React from "react"
import { useEleuthia } from "@NamelessLiberty/eleuthia-lib/react"
import {
  bootstrapAccountKeys,
  clearPinEnvelope,
  decryptCipherPayload,
  decryptFolderName,
  decryptVaultMeta,
  deriveClientAuthHash,
  deriveMasterKey,
  encryptCipherPayload,
  encryptFolderName,
  encryptType2Bytes,
  encryptVaultMeta,
  generateSymmetricKey64,
  hasPinEnabled,
  rewrapCipherItemKey,
  rewrapSymmetricKeyForPassword,
  setupPinEnvelope,
  unlockAccountKeys,
  unlockWithPin,
  unwrapVaultKey,
  wrapVaultKeyForMember,
  wrapVaultKeyForUser,
  zeroBytes,
  type KdfParams,
  type KdfType,
  type UnlockedKeyBundle,
  type VaultMetaPlain,
} from "../crypto"
import { createAkaromiTreaty, extractTreatyErrorMessage } from "../treaty"
import type {
  AccountStatusView,
  AkaromiSettingsData,
  DecryptedCipher,
  DecryptedCipherData,
  DecryptedCipherPayload,
  DecryptedFolder,
  DecryptedVault,
  IncomingVaultInvite,
  VaultCipherType,
  VaultRole,
} from "../types"
import type { ImportedFolderDraft, ImportedItemDraft } from "../importers"

export type VaultLifecycle = "loading" | "uninitialized" | "locked" | "unlocked"

export interface AkaromiVaultContextValue {
  lifecycle: VaultLifecycle
  error: string | null
  account: AccountStatusView | null
  settings: AkaromiSettingsData
  vaults: DecryptedVault[]
  incomingInvites: IncomingVaultInvite[]
  folders: DecryptedFolder[]
  ciphers: DecryptedCipher[]
  pinEnabled: boolean
  isBusy: boolean
  userId: string | null

  // Lifecycle actions
  refreshStatus: () => Promise<void>
  initializeAccount: (masterPassword: string, kdfType?: KdfType) => Promise<void>
  unlockWithPassword: (masterPassword: string) => Promise<void>
  unlockWithLocalPin: (pin: string) => Promise<{ ok: boolean; wiped: boolean; remainingAttempts: number }>
  lockVault: () => void
  enablePin: (pin: string, persistAcrossReloads: boolean) => Promise<void>
  disablePin: () => void

  // Settings & key security
  updateSettings: (patch: Partial<AkaromiSettingsData>) => Promise<void>
  changeMasterPassword: (currentPassword: string, newPassword: string, nextKdfType?: KdfType) => Promise<void>
  rotatePersonalKey: (currentPassword: string) => Promise<void>

  // Vaults & sharing
  reloadVaultData: () => Promise<void>
  createVault: (meta: VaultMetaPlain) => Promise<DecryptedVault>
  updateVaultMeta: (vaultId: string, meta: VaultMetaPlain) => Promise<void>
  deleteVault: (vaultId: string) => Promise<void>
  prepareInvite: (vaultId: string, identifier: string) => Promise<{
    targetUser: { id: string; username: string; displayName: string | null; avatarUrl: string | null }
    akaromiPublicKey: string | null
    initialized: boolean
  }>
  sendInvite: (
    vaultId: string,
    targetUserId: string,
    role: Exclude<VaultRole, "owner">,
    akaromiPublicKey: string | null,
    customMessage?: string,
  ) => Promise<void>
  respondInvite: (vaultId: string, accept: boolean) => Promise<{ status: string }>
  confirmAwaitingMember: (vaultId: string, memberId: string, publicKeySpki: string) => Promise<void>
  updateMemberRole: (vaultId: string, memberId: string, role: Exclude<VaultRole, "owner">) => Promise<void>
  rotateSharedVaultKey: (vaultId: string, removeMemberId?: string) => Promise<void>
  cancelOrLeaveMembership: (vaultId: string, memberId: string) => Promise<void>

  // Folders
  createFolder: (vaultId: string, name: string, parentId?: string | null) => Promise<DecryptedFolder>
  updateFolder: (folderId: string, patch: { name?: string; parentId?: string | null; sortOrder?: number }) => Promise<void>
  deleteFolder: (folderId: string) => Promise<void>

  // Ciphers
  createCipher: (input: {
    vaultId: string
    folderId?: string | null
    type: VaultCipherType
    title: string
    data: DecryptedCipherData
    favorite?: boolean
    pinned?: boolean
  }) => Promise<DecryptedCipher>
  updateCipher: (
    cipherId: string,
    input: {
      vaultId?: string
      folderId?: string | null
      type?: VaultCipherType
      title: string
      data: DecryptedCipherData
    },
  ) => Promise<DecryptedCipher>
  toggleCipherMeta: (cipherId: string, patch: { favorite?: boolean; pinned?: boolean; touchLastUsed?: boolean }) => Promise<void>
  trashCipher: (cipherId: string) => Promise<void>
  restoreCipher: (cipherId: string) => Promise<void>
  deleteCipherPermanently: (cipherId: string) => Promise<void>
  emptyTrash: (vaultId?: string) => Promise<void>
  importIntoVault: (vaultId: string, folders: ImportedFolderDraft[], items: ImportedItemDraft[]) => Promise<number>
  copySecret: (value: string, label?: string) => Promise<void>
}

const DEFAULT_SETTINGS: AkaromiSettingsData = {
  autoLockMinutes: 15,
  lockOnHidden: false,
  defaultVaultId: null,
}

const AkaromiVaultContext = React.createContext<AkaromiVaultContextValue | undefined>(undefined)

interface RawVaultDto {
  id: string
  ownerId: string
  isPersonal: boolean
  encryptedMeta: string
  keyVersion: number
  role: VaultRole
  wrappedVaultKey: string | null
  memberKeyVersion: number | null
  members: DecryptedVault["members"]
  createdAt: string
  updatedAt: string
}

interface RawFolderDto {
  id: string
  vaultId: string
  parentId: string | null
  encryptedName: string
  sortOrder: number
  keyVersion: number
  createdAt: string
  updatedAt: string
}

interface RawCipherDto {
  id: string
  vaultId: string
  folderId: string | null
  type: VaultCipherType
  wrappedItemKey: string
  encryptedPayload: string
  keyVersion: number
  revision: number
  favorite: boolean
  pinned: boolean
  lastUsedAt: string | null
  createdByUserId: string
  updatedByUserId: string
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export function AkaromiVaultProvider({ children }: { children: React.ReactNode }) {
  const { user } = useEleuthia()
  const userId = user?.id ?? null

  const api = React.useMemo(() => createAkaromiTreaty(), [])
  const keysRef = React.useRef<UnlockedKeyBundle | null>(null)
  const rawVaultsRef = React.useRef<RawVaultDto[]>([])
  const rawFoldersRef = React.useRef<RawFolderDto[]>([])
  const rawCiphersRef = React.useRef<RawCipherDto[]>([])

  const [lifecycle, setLifecycle] = React.useState<VaultLifecycle>("loading")
  const [error, setError] = React.useState<string | null>(null)
  const [account, setAccount] = React.useState<AccountStatusView | null>(null)
  const [settings, setSettings] = React.useState<AkaromiSettingsData>(DEFAULT_SETTINGS)
  const [vaults, setVaults] = React.useState<DecryptedVault[]>([])
  const [incomingInvites, setIncomingInvites] = React.useState<IncomingVaultInvite[]>([])
  const [folders, setFolders] = React.useState<DecryptedFolder[]>([])
  const [ciphers, setCiphers] = React.useState<DecryptedCipher[]>([])
  const [pinEnabled, setPinEnabled] = React.useState(false)
  const [isBusy, setIsBusy] = React.useState(false)

  const clearSecrets = React.useCallback(() => {
    if (keysRef.current) {
      zeroBytes(keysRef.current.userSymmetricKey.raw)
      zeroBytes(keysRef.current.privateKeyPkcs8)
      keysRef.current = null
    }
    setVaults((prev) => {
      for (const v of prev) zeroBytes(v.vaultKey.raw)
      return []
    })
    setFolders([])
    setCiphers([])
    rawVaultsRef.current = []
    rawFoldersRef.current = []
    rawCiphersRef.current = []
  }, [])

  const lockVault = React.useCallback(() => {
    clearSecrets()
    setLifecycle((prev) => (prev === "uninitialized" ? "uninitialized" : "locked"))
  }, [clearSecrets])

  const decryptAndHydrate = React.useCallback(async (bundle: UnlockedKeyBundle) => {
    const [vaultRes, folderRes, cipherRes, settingsRes] = await Promise.all([
      api.vaults.get(),
      api.folders.get({ query: {} }),
      api.ciphers.get({ query: { includeTrash: "true" } }),
      api.settings.get(),
    ])

    if (vaultRes.error) {
      throw new Error(extractTreatyErrorMessage(vaultRes.error, "Failed to load vaults"))
    }
    if (folderRes.error) {
      throw new Error(extractTreatyErrorMessage(folderRes.error, "Failed to load folders"))
    }
    if (cipherRes.error) {
      throw new Error(extractTreatyErrorMessage(cipherRes.error, "Failed to load vault items"))
    }

    const vData = vaultRes.data as { vaults: RawVaultDto[]; incomingInvites: IncomingVaultInvite[] }
    const fData = folderRes.data as { folders: RawFolderDto[] }
    const cData = cipherRes.data as { ciphers: RawCipherDto[] }

    rawVaultsRef.current = vData.vaults
    rawFoldersRef.current = fData.folders
    rawCiphersRef.current = cData.ciphers

    if (settingsRes.data && "settings" in settingsRes.data) {
      setSettings(settingsRes.data.settings as AkaromiSettingsData)
    }

    const decryptedVaults: DecryptedVault[] = []
    const vaultKeyMap = new Map<string, DecryptedVault>()

    for (const raw of vData.vaults) {
      if (!raw.wrappedVaultKey) continue
      try {
        const vaultKey = await unwrapVaultKey({
          wrappedVaultKey: raw.wrappedVaultKey,
          userSymmetricKey: bundle.userSymmetricKey,
          privateKeyPkcs8: bundle.privateKeyPkcs8,
          keyVersion: raw.memberKeyVersion ?? raw.keyVersion,
        })
        const meta = await decryptVaultMeta(raw.encryptedMeta, vaultKey, raw.keyVersion)
        const dec: DecryptedVault = {
          id: raw.id,
          ownerId: raw.ownerId,
          isPersonal: raw.isPersonal,
          meta,
          keyVersion: raw.keyVersion,
          role: raw.role,
          vaultKey,
          members: raw.members,
          createdAt: raw.createdAt,
          updatedAt: raw.updatedAt,
        }
        decryptedVaults.push(dec)
        vaultKeyMap.set(raw.id, dec)
      } catch {
        // Skip vault if envelope cannot be decrypted with current key
      }
    }

    const decryptedFolders: DecryptedFolder[] = []
    for (const rf of fData.folders) {
      const v = vaultKeyMap.get(rf.vaultId)
      if (!v) continue
      try {
        const name = await decryptFolderName(rf.encryptedName, v.vaultKey, rf.keyVersion)
        decryptedFolders.push({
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
        // skip unreadable folder
      }
    }

    const decryptedCiphers: DecryptedCipher[] = []
    for (const rc of cData.ciphers) {
      const v = vaultKeyMap.get(rc.vaultId)
      if (!v) continue
      try {
        const { payload } = await decryptCipherPayload<DecryptedCipherPayload>(
          rc.wrappedItemKey,
          rc.encryptedPayload,
          v.vaultKey,
          rc.keyVersion,
        )
        decryptedCiphers.push({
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
        // skip unreadable cipher
      }
    }

    setIncomingInvites(vData.incomingInvites ?? [])
    setVaults(decryptedVaults)
    setFolders(decryptedFolders)
    setCiphers(decryptedCiphers)
  }, [api])

  const refreshStatus = React.useCallback(async () => {
    if (!userId) return
    setError(null)
    try {
      const res = await api.account.status.get()
      if (res.error) {
        setError(extractTreatyErrorMessage(res.error, "Failed to reach Akaromi backend"))
        setLifecycle("locked")
        return
      }
      const statusData = res.data as AccountStatusView
      setAccount(statusData)
      setPinEnabled(hasPinEnabled(userId))

      if (!statusData.initialized) {
        clearSecrets()
        setLifecycle("uninitialized")
        // Also fetch pending invites so user sees them before setup
        const vRes = await api.vaults.get()
        if (vRes.data && "incomingInvites" in vRes.data) {
          setIncomingInvites((vRes.data as { incomingInvites: IncomingVaultInvite[] }).incomingInvites ?? [])
        }
        return
      }

      if (keysRef.current) {
        await decryptAndHydrate(keysRef.current)
        setLifecycle("unlocked")
      } else {
        setLifecycle("locked")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Akaromi status")
      setLifecycle("locked")
    }
  }, [api, clearSecrets, decryptAndHydrate, userId])

  React.useEffect(() => {
    if (!userId) {
      clearSecrets()
      setLifecycle("loading")
      return
    }
    void refreshStatus()
  }, [clearSecrets, refreshStatus, userId])

  // Auto-lock on inactivity
  React.useEffect(() => {
    if (lifecycle !== "unlocked" || settings.autoLockMinutes <= 0) return
    const timeoutMs = settings.autoLockMinutes * 60_000
    let timer = setTimeout(lockVault, timeoutMs)

    const reset = () => {
      clearTimeout(timer)
      timer = setTimeout(lockVault, timeoutMs)
    }

    const events = ["pointerdown", "keydown", "mousemove", "scroll"] as const
    for (const ev of events) window.addEventListener(ev, reset, { passive: true })
    return () => {
      clearTimeout(timer)
      for (const ev of events) window.removeEventListener(ev, reset)
    }
  }, [lifecycle, lockVault, settings.autoLockMinutes])

  // Optional lock on hidden tab
  React.useEffect(() => {
    if (lifecycle !== "unlocked" || !settings.lockOnHidden) return
    const onVis = () => {
      if (document.visibilityState === "hidden") lockVault()
    }
    document.addEventListener("visibilitychange", onVis)
    return () => document.removeEventListener("visibilitychange", onVis)
  }, [lifecycle, lockVault, settings.lockOnHidden])

  const initializeAccount = React.useCallback(
    async (masterPassword: string, kdfType: KdfType = "argon2id") => {
      setIsBusy(true)
      setError(null)
      try {
        const boot = await bootstrapAccountKeys({ masterPassword, kdfType })
        const res = await api.account.setup.post({
          kdfParams: boot.kdfParams,
          clientAuthHash: boot.clientAuthHash,
          protectedSymmetricKey: boot.protectedSymmetricKey,
          publicKey: boot.publicKey,
          protectedPrivateKey: boot.protectedPrivateKey,
          personalVault: {
            encryptedMeta: boot.personalVault.encryptedMeta,
            wrappedVaultKey: boot.personalVault.wrappedVaultKey,
          },
        })
        if (res.error) {
          throw new Error(extractTreatyErrorMessage(res.error, "Failed to initialize Akaromi account"))
        }
        keysRef.current = boot.unlocked
        await refreshStatus()
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Initialization failed"
        setError(msg)
        throw err
      } finally {
        setIsBusy(false)
      }
    },
    [api, refreshStatus],
  )

  const unlockWithPassword = React.useCallback(
    async (masterPassword: string) => {
      let currentAccount = account
      if (!currentAccount?.kdfParams || !currentAccount.publicKey || !currentAccount.keyVersion) {
        const statusRes = await api.account.status.get()
        if (statusRes.error) {
          const msg = extractTreatyErrorMessage(statusRes.error, "Failed to reach Akaromi backend")
          setError(msg)
          throw new Error(msg)
        }
        const fetched = statusRes.data as AccountStatusView
        setAccount(fetched)
        if (!fetched.initialized) {
          setLifecycle("uninitialized")
          throw new Error("Please initialize your Master Password first.")
        }
        currentAccount = fetched
      }
      if (!currentAccount?.kdfParams || !currentAccount.publicKey || !currentAccount.keyVersion) {
        throw new Error("Could not load account status. Please check that you are signed in.")
      }
      setIsBusy(true)
      setError(null)
      try {
        const mk = await deriveMasterKey(masterPassword, currentAccount.kdfParams)
        const authHash = await deriveClientAuthHash(mk, masterPassword)
        const verifyRes = await api.account.verify.post({ clientAuthHash: authHash })
        if (verifyRes.error) {
          throw new Error(extractTreatyErrorMessage(verifyRes.error, "Invalid master password"))
        }
        const vData = verifyRes.data as {
          keyVersion: number
          publicKey: string
          protectedSymmetricKey: string
          protectedPrivateKey: string
        }
        const { unlocked } = await unlockAccountKeys({
          masterPassword,
          kdfParams: currentAccount.kdfParams,
          protectedSymmetricKey: vData.protectedSymmetricKey,
          protectedPrivateKey: vData.protectedPrivateKey,
          publicKeySpki: vData.publicKey,
          keyVersion: vData.keyVersion,
        })
        keysRef.current = unlocked
        await decryptAndHydrate(unlocked)
        setLifecycle("unlocked")
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to unlock vault"
        setError(msg)
        throw err
      } finally {
        setIsBusy(false)
      }
    },
    [account, api, decryptAndHydrate],
  )

  const unlockWithLocalPin = React.useCallback(
    async (pin: string) => {
      if (!userId || !account?.kdfParams || !account.publicKey || !account.keyVersion) {
        return { ok: false, wiped: true, remainingAttempts: 0 }
      }
      setIsBusy(true)
      setError(null)
      try {
        const res = await unlockWithPin(userId, pin)
        if (!res.ok) {
          if (res.wiped) setPinEnabled(false)
          return res
        }
        // Fetch wrapped private key from session/local storage when PIN is enabled
        const cachedPriv = typeof window !== "undefined" ? (window.sessionStorage.getItem(`akaromi.priv.${userId}`) ?? window.localStorage.getItem(`akaromi.priv.${userId}`)) : null
        if (!cachedPriv) {
          return { ok: false, wiped: false, remainingAttempts: 5 }
        }
        const { decryptType2Bytes } = await import("../crypto/enc-string")
        const privateKeyPkcs8 = await decryptType2Bytes(cachedPriv, res.userSymmetricKey, {
          recordType: "account",
          keyVersion: account.keyVersion,
        })
        const bundle: UnlockedKeyBundle = {
          userSymmetricKey: res.userSymmetricKey,
          privateKeyPkcs8,
          publicKeySpki: account.publicKey,
          keyVersion: account.keyVersion,
        }
        keysRef.current = bundle
        await decryptAndHydrate(bundle)
        setLifecycle("unlocked")
        return { ok: true, wiped: false, remainingAttempts: 5 }
      } finally {
        setIsBusy(false)
      }
    },
    [account, decryptAndHydrate, userId],
  )

  // Keep encrypted (by USK) private key copy in sessionStorage only when PIN is enabled
  const enablePin = React.useCallback(
    async (pin: string, persistAcrossReloads: boolean) => {
      if (!userId || !keysRef.current) throw new Error("Unlock your vault before setting a PIN")
      await setupPinEnvelope(userId, pin, keysRef.current.userSymmetricKey, persistAcrossReloads)
      if (typeof window !== "undefined") {
        const sealedPriv = await encryptType2Bytes(
          keysRef.current.privateKeyPkcs8,
          keysRef.current.userSymmetricKey,
          { recordType: "account", keyVersion: keysRef.current.keyVersion },
        )
        const store = persistAcrossReloads ? window.localStorage : window.sessionStorage
        store.setItem(`akaromi.priv.${userId}`, sealedPriv)
      }
      setPinEnabled(true)
    },
    [userId],
  )

  const disablePin = React.useCallback(() => {
    if (!userId) return
    clearPinEnvelope(userId)
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(`akaromi.priv.${userId}`)
      window.localStorage.removeItem(`akaromi.priv.${userId}`)
    }
    setPinEnabled(false)
  }, [userId])

  const reloadVaultData = React.useCallback(async () => {
    if (!keysRef.current) return
    await decryptAndHydrate(keysRef.current)
  }, [decryptAndHydrate])

  const updateSettings = React.useCallback(
    async (patch: Partial<AkaromiSettingsData>) => {
      const res = await api.settings.put(patch)
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update settings"))
      setSettings((res.data as { settings: AkaromiSettingsData }).settings)
    },
    [api],
  )

  const changeMasterPassword = React.useCallback(
    async (currentPassword: string, newPassword: string, nextKdfType?: KdfType) => {
      if (!account?.kdfParams || !keysRef.current) throw new Error("Vault must be unlocked")
      const { createDefaultKdfParams } = await import("../crypto/kdf")
      const newKdfParams = createDefaultKdfParams(nextKdfType ?? account.kdfParams.kdfType)
      const rewrapped = await rewrapSymmetricKeyForPassword({
        currentMasterPassword: currentPassword,
        currentKdfParams: account.kdfParams,
        newMasterPassword: newPassword,
        newKdfParams,
        userSymmetricKey: keysRef.current.userSymmetricKey,
        keyVersion: keysRef.current.keyVersion,
      })
      const res = await api.account["master-password"].put({
        currentClientAuthHash: rewrapped.currentClientAuthHash,
        newClientAuthHash: rewrapped.newClientAuthHash,
        kdfParams: newKdfParams,
        protectedSymmetricKey: rewrapped.protectedSymmetricKey,
      })
      if (res.error) {
        throw new Error(extractTreatyErrorMessage(res.error, "Failed to change master password"))
      }
      setAccount((prev) => (prev ? { ...prev, kdfParams: newKdfParams } : prev))
    },
    [account, api],
  )

  const rotatePersonalKey = React.useCallback(
    async (currentPassword: string) => {
      if (!account?.kdfParams || !keysRef.current) throw new Error("Vault must be unlocked")
      const personal = vaults.find((v) => v.isPersonal)
      if (!personal) throw new Error("Personal vault not found")

      setIsBusy(true)
      try {
        const { deriveMasterKey: dmk, stretchMasterKey: smk, deriveClientAuthHash: dch } = await import("../crypto/kdf")
        const { generateRsaOaepKeyPair } = await import("../crypto/enc-string")

        const mk = await dmk(currentPassword, account.kdfParams)
        const stretched = smk(mk)
        const currentClientAuthHash = await dch(mk, currentPassword)

        const nextKeyVersion = keysRef.current.keyVersion + 1
        const nextVaultKeyVersion = personal.keyVersion + 1

        const newUsk = generateSymmetricKey64()
        const protectedSymmetricKey = await encryptType2Bytes(newUsk.raw, stretched, {
          recordType: "account",
          keyVersion: nextKeyVersion,
        })

        const newRsa = await generateRsaOaepKeyPair(2048)
        const protectedPrivateKey = await encryptType2Bytes(newRsa.privateKeyPkcs8, newUsk, {
          recordType: "account",
          keyVersion: nextKeyVersion,
        })

        const newPersonalKey = generateSymmetricKey64()
        const wrappedVaultKey = await wrapVaultKeyForUser(newPersonalKey, newUsk, nextVaultKeyVersion)
        const encryptedMeta = await encryptVaultMeta(personal.meta, newPersonalKey, nextVaultKeyVersion)

        const personalFolders = folders.filter((f) => f.vaultId === personal.id)
        const folderUpdates = await Promise.all(
          personalFolders.map(async (f) => ({
            id: f.id,
            encryptedName: await encryptFolderName(f.name, newPersonalKey, nextVaultKeyVersion),
          })),
        )

        const personalCiphers = ciphers.filter((c) => c.vaultId === personal.id)
        const cipherUpdates = await Promise.all(
          personalCiphers.map(async (c) => {
            const enc = await encryptCipherPayload<DecryptedCipherPayload>(
              { title: c.title, data: c.data },
              newPersonalKey,
              nextVaultKeyVersion,
            )
            return {
              id: c.id,
              wrappedItemKey: enc.wrappedItemKey,
              encryptedPayload: enc.encryptedPayload,
            }
          }),
        )

        const sharedVaultKeyUpdates = await Promise.all(
          vaults
            .filter((v) => !v.isPersonal)
            .map(async (v) => ({
              vaultId: v.id,
              wrappedVaultKey: await wrapVaultKeyForMember(v.vaultKey, newRsa.publicKeySpki),
            })),
        )

        const res = await api.account["rotate-key"].post({
          currentClientAuthHash,
          nextKeyVersion,
          protectedSymmetricKey,
          publicKey: newRsa.publicKeySpki,
          protectedPrivateKey,
          personalVault: {
            encryptedMeta,
            wrappedVaultKey,
            nextVaultKeyVersion,
            folders: folderUpdates,
            ciphers: cipherUpdates,
          },
          sharedVaultKeyUpdates,
        })
        if (res.error) {
          throw new Error(extractTreatyErrorMessage(res.error, "Key rotation failed"))
        }

        const nextBundle: UnlockedKeyBundle = {
          userSymmetricKey: newUsk,
          privateKeyPkcs8: newRsa.privateKeyPkcs8,
          publicKeySpki: newRsa.publicKeySpki,
          keyVersion: nextKeyVersion,
        }
        keysRef.current = nextBundle
        await refreshStatus()
      } finally {
        setIsBusy(false)
      }
    },
    [account, api, ciphers, folders, refreshStatus, vaults],
  )

  const createVault = React.useCallback(
    async (meta: VaultMetaPlain): Promise<DecryptedVault> => {
      if (!keysRef.current) throw new Error("Vault is locked")
      const vaultKey = generateSymmetricKey64()
      const wrappedVaultKey = await wrapVaultKeyForMember(vaultKey, keysRef.current.publicKeySpki)
      const encryptedMeta = await encryptVaultMeta(meta, vaultKey, 1)
      const res = await api.vaults.post({ encryptedMeta, wrappedVaultKey })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to create vault"))
      const created = (res.data as unknown as { vault: RawVaultDto }).vault
      const decrypted: DecryptedVault = {
        id: created.id,
        ownerId: created.ownerId,
        isPersonal: false,
        meta,
        keyVersion: created.keyVersion,
        role: "owner",
        vaultKey,
        members: created.members,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      }
      setVaults((prev) => [...prev, decrypted])
      return decrypted
    },
    [api],
  )

  const updateVaultMeta = React.useCallback(
    async (vaultId: string, meta: VaultMetaPlain) => {
      const vault = vaults.find((v) => v.id === vaultId)
      if (!vault) throw new Error("Vault not found")
      const encryptedMeta = await encryptVaultMeta(meta, vault.vaultKey, vault.keyVersion)
      const res = await api.vaults({ vaultId }).patch({ encryptedMeta })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update vault"))
      setVaults((prev) => prev.map((v) => (v.id === vaultId ? { ...v, meta } : v)))
    },
    [api, vaults],
  )

  const deleteVault = React.useCallback(
    async (vaultId: string) => {
      const res = await api.vaults({ vaultId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to delete vault"))
      setVaults((prev) => prev.filter((v) => v.id !== vaultId))
      setFolders((prev) => prev.filter((f) => f.vaultId !== vaultId))
      setCiphers((prev) => prev.filter((c) => c.vaultId !== vaultId))
    },
    [api],
  )

  const prepareInvite = React.useCallback(
    async (vaultId: string, identifier: string) => {
      const res = await api.vaults({ vaultId }).invites.prepare.post({ identifier })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "User lookup failed"))
      return res.data as {
        targetUser: { id: string; username: string; displayName: string | null; avatarUrl: string | null }
        akaromiPublicKey: string | null
        initialized: boolean
      }
    },
    [api],
  )

  const sendInvite = React.useCallback(
    async (
      vaultId: string,
      targetUserId: string,
      role: Exclude<VaultRole, "owner">,
      akaromiPublicKey: string | null,
      customMessage?: string,
    ) => {
      const vault = vaults.find((v) => v.id === vaultId)
      if (!vault) throw new Error("Vault not found")
      const wrappedVaultKey = akaromiPublicKey
        ? await wrapVaultKeyForMember(vault.vaultKey, akaromiPublicKey)
        : null
      const res = await api.vaults({ vaultId }).invites.post({
        targetUserId,
        role,
        wrappedVaultKey,
        customMessage: customMessage?.trim() || null,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to send invite"))
      await reloadVaultData()
    },
    [api, reloadVaultData, vaults],
  )

  const respondInvite = React.useCallback(
    async (vaultId: string, accept: boolean) => {
      const res = await api.vaults({ vaultId }).invites.respond.post({ accept })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to respond to invite"))
      await reloadVaultData()
      return res.data as { status: string }
    },
    [api, reloadVaultData],
  )

  const confirmAwaitingMember = React.useCallback(
    async (vaultId: string, memberId: string, publicKeySpki: string) => {
      const vault = vaults.find((v) => v.id === vaultId)
      if (!vault) throw new Error("Vault not found")
      const wrappedVaultKey = await wrapVaultKeyForMember(vault.vaultKey, publicKeySpki)
      const res = await api.vaults({ vaultId }).members({ memberId }).confirm.post({ wrappedVaultKey })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to confirm member"))
      await reloadVaultData()
    },
    [api, reloadVaultData, vaults],
  )

  const updateMemberRole = React.useCallback(
    async (vaultId: string, memberId: string, role: Exclude<VaultRole, "owner">) => {
      const res = await api.vaults({ vaultId }).members({ memberId }).patch({ role })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update role"))
      await reloadVaultData()
    },
    [api, reloadVaultData],
  )

  const rotateSharedVaultKey = React.useCallback(
    async (vaultId: string, removeMemberId?: string) => {
      const vault = vaults.find((v) => v.id === vaultId)
      if (!vault || vault.isPersonal) throw new Error("Shared vault not found")
      const nextKeyVersion = vault.keyVersion + 1
      const newVaultKey = generateSymmetricKey64()
      const encryptedMeta = await encryptVaultMeta(vault.meta, newVaultKey, nextKeyVersion)

      const remaining = vault.members.filter(
        (m) => m.status === "active" && m.id !== removeMemberId && m.publicKey,
      )
      const members = await Promise.all(
        remaining.map(async (m) => ({
          memberId: m.id,
          wrappedVaultKey: await wrapVaultKeyForMember(newVaultKey, m.publicKey!),
        })),
      )

      const vaultFolders = folders.filter((f) => f.vaultId === vaultId)
      const folderUpdates = await Promise.all(
        vaultFolders.map(async (f) => ({
          id: f.id,
          encryptedName: await encryptFolderName(f.name, newVaultKey, nextKeyVersion),
        })),
      )

      const rawCiphers = rawCiphersRef.current.filter((c) => c.vaultId === vaultId)
      const cipherUpdates = await Promise.all(
        rawCiphers.map(async (rc) => ({
          id: rc.id,
          wrappedItemKey: await rewrapCipherItemKey(
            rc.wrappedItemKey,
            vault.vaultKey,
            rc.keyVersion,
            newVaultKey,
            nextKeyVersion,
          ),
        })),
      )

      const res = await api.vaults({ vaultId })["rotate-key"].post({
        nextKeyVersion,
        encryptedMeta,
        ...(removeMemberId ? { removeMemberId } : {}),
        members,
        folders: folderUpdates,
        ciphers: cipherUpdates,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Vault key rotation failed"))
      await reloadVaultData()
    },
    [api, folders, reloadVaultData, vaults],
  )

  const cancelOrLeaveMembership = React.useCallback(
    async (vaultId: string, memberId: string) => {
      const res = await api.vaults({ vaultId }).members({ memberId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update membership"))
      await reloadVaultData()
    },
    [api, reloadVaultData],
  )

  const createFolder = React.useCallback(
    async (vaultId: string, name: string, parentId: string | null = null): Promise<DecryptedFolder> => {
      const vault = vaults.find((v) => v.id === vaultId)
      if (!vault) throw new Error("Vault not found")
      const encryptedName = await encryptFolderName(name.trim(), vault.vaultKey, vault.keyVersion)
      const res = await api.folders.post({ vaultId, parentId, encryptedName })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to create folder"))
      const rf = (res.data as { folder: RawFolderDto }).folder
      const created: DecryptedFolder = {
        id: rf.id,
        vaultId: rf.vaultId,
        parentId: rf.parentId,
        name: name.trim(),
        sortOrder: rf.sortOrder,
        keyVersion: rf.keyVersion,
        createdAt: rf.createdAt,
        updatedAt: rf.updatedAt,
      }
      setFolders((prev) => [...prev, created])
      return created
    },
    [api, vaults],
  )

  const updateFolder = React.useCallback(
    async (folderId: string, patch: { name?: string; parentId?: string | null; sortOrder?: number }) => {
      const folder = folders.find((f) => f.id === folderId)
      if (!folder) throw new Error("Folder not found")
      const vault = vaults.find((v) => v.id === folder.vaultId)
      if (!vault) throw new Error("Vault not found")
      const encryptedName =
        patch.name !== undefined
          ? await encryptFolderName(patch.name.trim(), vault.vaultKey, vault.keyVersion)
          : undefined
      const res = await api.folders({ id: folderId }).patch({
        ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
        ...(encryptedName !== undefined ? { encryptedName } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update folder"))
      setFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? {
                ...f,
                name: patch.name !== undefined ? patch.name.trim() : f.name,
                parentId: patch.parentId !== undefined ? patch.parentId : f.parentId,
                sortOrder: patch.sortOrder !== undefined ? patch.sortOrder : f.sortOrder,
              }
            : f,
        ),
      )
    },
    [api, folders, vaults],
  )

  const deleteFolder = React.useCallback(
    async (folderId: string) => {
      const folder = folders.find((f) => f.id === folderId)
      const res = await api.folders({ id: folderId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to delete folder"))
      const reparentTo = folder?.parentId ?? null
      setFolders((prev) =>
        prev
          .filter((f) => f.id !== folderId)
          .map((f) => (f.parentId === folderId ? { ...f, parentId: reparentTo } : f)),
      )
      setCiphers((prev) =>
        prev.map((c) => (c.folderId === folderId ? { ...c, folderId: reparentTo } : c)),
      )
    },
    [api, folders],
  )

  const createCipher = React.useCallback(
    async (input: {
      vaultId: string
      folderId?: string | null
      type: VaultCipherType
      title: string
      data: DecryptedCipherData
      favorite?: boolean
      pinned?: boolean
    }): Promise<DecryptedCipher> => {
      const vault = vaults.find((v) => v.id === input.vaultId)
      if (!vault) throw new Error("Vault not found")
      const enc = await encryptCipherPayload<DecryptedCipherPayload>(
        { title: input.title, data: input.data },
        vault.vaultKey,
        vault.keyVersion,
      )
      const res = await api.ciphers.post({
        vaultId: input.vaultId,
        folderId: input.folderId ?? null,
        type: input.type,
        wrappedItemKey: enc.wrappedItemKey,
        encryptedPayload: enc.encryptedPayload,
        favorite: input.favorite,
        pinned: input.pinned,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to create item"))
      const rc = (res.data as { cipher: RawCipherDto }).cipher
      rawCiphersRef.current.push(rc)
      const created: DecryptedCipher = {
        id: rc.id,
        vaultId: rc.vaultId,
        folderId: rc.folderId,
        type: rc.type,
        title: input.title,
        data: input.data,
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
      }
      setCiphers((prev) => [created, ...prev])
      return created
    },
    [api, vaults],
  )

  const updateCipher = React.useCallback(
    async (
      cipherId: string,
      input: {
        vaultId?: string
        folderId?: string | null
        type?: VaultCipherType
        title: string
        data: DecryptedCipherData
      },
    ): Promise<DecryptedCipher> => {
      const existing = ciphers.find((c) => c.id === cipherId)
      if (!existing) throw new Error("Item not found")
      const targetVaultId = input.vaultId ?? existing.vaultId
      const vault = vaults.find((v) => v.id === targetVaultId)
      if (!vault) throw new Error("Target vault not found")
      const enc = await encryptCipherPayload<DecryptedCipherPayload>(
        { title: input.title, data: input.data },
        vault.vaultKey,
        vault.keyVersion,
      )
      const res = await api.ciphers({ id: cipherId }).patch({
        vaultId: targetVaultId !== existing.vaultId ? targetVaultId : undefined,
        folderId: input.folderId !== undefined ? input.folderId : existing.folderId,
        type: input.type ?? existing.type,
        wrappedItemKey: enc.wrappedItemKey,
        encryptedPayload: enc.encryptedPayload,
        expectedRevision: existing.revision,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to save item"))
      const rc = (res.data as { cipher: RawCipherDto }).cipher
      rawCiphersRef.current = rawCiphersRef.current.map((x) => (x.id === cipherId ? rc : x))
      const updated: DecryptedCipher = {
        ...existing,
        vaultId: rc.vaultId,
        folderId: rc.folderId,
        type: rc.type,
        title: input.title,
        data: input.data,
        keyVersion: rc.keyVersion,
        revision: rc.revision,
        updatedAt: rc.updatedAt,
      }
      setCiphers((prev) => prev.map((c) => (c.id === cipherId ? updated : c)))
      return updated
    },
    [api, ciphers, vaults],
  )

  const toggleCipherMeta = React.useCallback(
    async (cipherId: string, patch: { favorite?: boolean; pinned?: boolean; touchLastUsed?: boolean }) => {
      setCiphers((prev) =>
        prev.map((c) =>
          c.id === cipherId
            ? {
                ...c,
                ...(patch.favorite !== undefined ? { favorite: patch.favorite } : {}),
                ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
                ...(patch.touchLastUsed ? { lastUsedAt: new Date().toISOString() } : {}),
              }
            : c,
        ),
      )
      const res = await api.ciphers({ id: cipherId }).meta.put(patch)
      if (res.error) {
        await reloadVaultData()
        throw new Error(extractTreatyErrorMessage(res.error, "Failed to update item state"))
      }
    },
    [api, reloadVaultData],
  )

  const trashCipher = React.useCallback(
    async (cipherId: string) => {
      const res = await api.ciphers({ id: cipherId }).trash.post({})
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to move item to trash"))
      const deletedAt = (res.data as { deletedAt: string }).deletedAt
      setCiphers((prev) => prev.map((c) => (c.id === cipherId ? { ...c, deletedAt } : c)))
    },
    [api],
  )

  const restoreCipher = React.useCallback(
    async (cipherId: string) => {
      const res = await api.ciphers({ id: cipherId }).restore.post({})
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to restore item"))
      setCiphers((prev) => prev.map((c) => (c.id === cipherId ? { ...c, deletedAt: null } : c)))
    },
    [api],
  )

  const deleteCipherPermanently = React.useCallback(
    async (cipherId: string) => {
      const res = await api.ciphers({ id: cipherId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to delete item"))
      setCiphers((prev) => prev.filter((c) => c.id !== cipherId))
      rawCiphersRef.current = rawCiphersRef.current.filter((c) => c.id !== cipherId)
    },
    [api],
  )

  const emptyTrash = React.useCallback(
    async (vaultId?: string) => {
      const res = await api.ciphers.trash.delete({ query: vaultId ? { vaultId } : {} })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to empty trash"))
      setCiphers((prev) => prev.filter((c) => !c.deletedAt || (vaultId ? c.vaultId !== vaultId : false)))
    },
    [api],
  )

  const importIntoVault = React.useCallback(
    async (vaultId: string, importedFolders: ImportedFolderDraft[], importedItems: ImportedItemDraft[]): Promise<number> => {
      const vault = vaults.find((v) => v.id === vaultId)
      if (!vault) throw new Error("Target vault not found")

      const folderNameToId = new Map(
        folders.filter((f) => f.vaultId === vaultId).map((f) => [f.name.toLowerCase(), f.id]),
      )

      for (const fd of importedFolders) {
        const key = fd.name.toLowerCase()
        if (folderNameToId.has(key)) continue
        const created = await createFolder(vaultId, fd.name, null)
        folderNameToId.set(key, created.id)
      }

      const encryptedItems = await Promise.all(
        importedItems.map(async (item) => {
          const enc = await encryptCipherPayload<DecryptedCipherPayload>(
            { title: item.title, data: item.data },
            vault.vaultKey,
            vault.keyVersion,
          )
          const folderId = item.folderName ? (folderNameToId.get(item.folderName.toLowerCase()) ?? null) : null
          return {
            folderId,
            type: item.type,
            wrappedItemKey: enc.wrappedItemKey,
            encryptedPayload: enc.encryptedPayload,
            favorite: item.favorite,
          }
        }),
      )

      let total = 0
      for (let i = 0; i < encryptedItems.length; i += 200) {
        const chunk = encryptedItems.slice(i, i + 200)
        const res = await api.ciphers.batch.post({ vaultId, items: chunk })
        if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Import batch failed"))
        total += (res.data as { importedCount: number }).importedCount
      }
      await reloadVaultData()
      return total
    },
    [api, createFolder, folders, reloadVaultData, vaults],
  )

  const copySecret = React.useCallback(async (value: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return
    await navigator.clipboard.writeText(value)
  }, [])

  const value = React.useMemo<AkaromiVaultContextValue>(
    () => ({
      lifecycle,
      error,
      account,
      settings,
      vaults,
      incomingInvites,
      folders,
      ciphers,
      pinEnabled,
      isBusy,
      userId,
      refreshStatus,
      initializeAccount,
      unlockWithPassword,
      unlockWithLocalPin,
      lockVault,
      enablePin,
      disablePin,
      updateSettings,
      changeMasterPassword,
      rotatePersonalKey,
      reloadVaultData,
      createVault,
      updateVaultMeta,
      deleteVault,
      prepareInvite,
      sendInvite,
      respondInvite,
      confirmAwaitingMember,
      updateMemberRole,
      rotateSharedVaultKey,
      cancelOrLeaveMembership,
      createFolder,
      updateFolder,
      deleteFolder,
      createCipher,
      updateCipher,
      toggleCipherMeta,
      trashCipher,
      restoreCipher,
      deleteCipherPermanently,
      emptyTrash,
      importIntoVault,
      copySecret,
    }),
    [
      lifecycle,
      error,
      account,
      settings,
      vaults,
      incomingInvites,
      folders,
      ciphers,
      pinEnabled,
      isBusy,
      userId,
      refreshStatus,
      initializeAccount,
      unlockWithPassword,
      unlockWithLocalPin,
      lockVault,
      enablePin,
      disablePin,
      updateSettings,
      changeMasterPassword,
      rotatePersonalKey,
      reloadVaultData,
      createVault,
      updateVaultMeta,
      deleteVault,
      prepareInvite,
      sendInvite,
      respondInvite,
      confirmAwaitingMember,
      updateMemberRole,
      rotateSharedVaultKey,
      cancelOrLeaveMembership,
      createFolder,
      updateFolder,
      deleteFolder,
      createCipher,
      updateCipher,
      toggleCipherMeta,
      trashCipher,
      restoreCipher,
      deleteCipherPermanently,
      emptyTrash,
      importIntoVault,
      copySecret,
    ],
  )

  return <AkaromiVaultContext.Provider value={value}>{children}</AkaromiVaultContext.Provider>
}

export function useAkaromiVault(): AkaromiVaultContextValue {
  const ctx = React.useContext(AkaromiVaultContext)
  if (!ctx) throw new Error("useAkaromiVault must be used within AkaromiVaultProvider")
  return ctx
}
