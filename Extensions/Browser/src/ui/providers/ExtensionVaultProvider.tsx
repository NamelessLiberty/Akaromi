import * as React from "react"
import { browser } from "wxt/browser"
import {
  base64ToBytes,
  bootstrapAccountKeys,
  bytesToBase64,
  createAkaromiTreaty,
  decryptType2Bytes,
  encryptCipherPayload,
  encryptFolderName,
  encryptType2Bytes,
  encryptVaultMeta,
  extractTreatyErrorMessage,
  generateSymmetricKey64,
  rewrapCipherItemKey,
  rewrapSymmetricKeyForPassword,
  splitSymmetricKey,
  wrapVaultKeyForMember,
  wrapVaultKeyForUser,
  type AccountStatusView,
  type AkaromiSettingsData,
  type DecryptedCipher,
  type DecryptedCipherData,
  type DecryptedFolder,
  type DecryptedVault,
  type ImportedFolderDraft,
  type ImportedItemDraft,
  type IncomingVaultInvite,
  type KdfType,
  type UnlockedKeyBundle,
  type VaultCipherType,
  type VaultMetaPlain,
  type VaultRole,
} from "@NamelessLiberty/akaromi-lib"
import type { SafeUser } from "@NamelessLiberty/eleuthia-lib/react"
import { toast } from "@NamelessLiberty/hephaestus"
import { sendBgMessage, type SnapshotResponse } from "../../lib/messages"
import {
  buildServerConfig,
  DEFAULT_SERVER_URL,
  setActiveAccessToken,
  setActiveServerConfig,
} from "../../lib/server-url"
import {
  DEFAULT_EXTENSION_PREFERENCES,
  STORAGE_KEYS,
  type ExtensionPreferences,
  type PendingCredentialDraft,
  type ServerConfig,
  type StoredAuthSession,
} from "../../lib/storage-types"

export type VaultLifecycle = "loading" | "uninitialized" | "locked" | "unlocked"

export interface ExtensionVaultContextValue {
  hydrated: boolean
  isAuthenticated: boolean
  lifecycle: VaultLifecycle
  offlineMode: boolean
  lastSyncedAt: number | null
  error: string | null
  user: SafeUser | null
  serverConfig: ServerConfig
  account: AccountStatusView | null
  settings: AkaromiSettingsData
  preferences: ExtensionPreferences
  vaults: DecryptedVault[]
  incomingInvites: IncomingVaultInvite[]
  folders: DecryptedFolder[]
  ciphers: DecryptedCipher[]
  pendingDrafts: PendingCredentialDraft[]
  pinEnabled: boolean
  isBusy: boolean
  activeTabUrl: string
  activeTabId: number | null

  refreshSnapshot: () => Promise<void>
  refreshActiveTab: () => Promise<void>
  setServerUrl: (url: string) => Promise<{ ok: boolean; config: ServerConfig; error?: string }>
  completeAuthLogin: (session: StoredAuthSession) => Promise<void>
  logout: () => Promise<void>

  initializeAccount: (masterPassword: string, kdfType?: KdfType) => Promise<void>
  unlockWithPassword: (masterPassword: string) => Promise<void>
  unlockWithLocalPin: (pin: string) => Promise<{ ok: boolean; wiped: boolean; remainingAttempts: number; error?: string }>
  lockVault: () => Promise<void>
  enablePin: (pin: string, persistAcrossReloads: boolean) => Promise<void>
  disablePin: () => Promise<void>
  syncNow: () => Promise<void>
  clearOfflineCache: () => Promise<void>

  updateSettings: (patch: Partial<AkaromiSettingsData>) => Promise<void>
  updatePreferences: (patch: Partial<ExtensionPreferences>) => Promise<void>
  changeMasterPassword: (currentPassword: string, newPassword: string, nextKdfType?: KdfType) => Promise<void>
  rotatePersonalKey: (currentPassword: string) => Promise<void>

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

  createFolder: (vaultId: string, name: string, parentId?: string | null) => Promise<DecryptedFolder>
  updateFolder: (folderId: string, patch: { name?: string; parentId?: string | null; sortOrder?: number }) => Promise<void>
  deleteFolder: (folderId: string) => Promise<void>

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
  autofillCipher: (cipherId: string) => Promise<void>
  dismissDraft: (draftId: string) => Promise<void>
}

const DEFAULT_SETTINGS: AkaromiSettingsData = {
  autoLockMinutes: 15,
  lockOnHidden: false,
  defaultVaultId: null,
}

const ExtensionVaultContext = React.createContext<ExtensionVaultContextValue | undefined>(undefined)

export function ExtensionVaultProvider({ children }: { children: React.ReactNode }) {
  const keysRef = React.useRef<UnlockedKeyBundle | null>(null)
  const [hydrated, setHydrated] = React.useState(false)
  const [isAuthenticated, setIsAuthenticated] = React.useState(false)
  const [lifecycle, setLifecycle] = React.useState<VaultLifecycle>("loading")
  const [offlineMode, setOfflineMode] = React.useState(false)
  const [lastSyncedAt, setLastSyncedAt] = React.useState<number | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [user, setUser] = React.useState<SafeUser | null>(null)
  const [serverConfig, setServerConfigState] = React.useState<ServerConfig>(() => buildServerConfig(DEFAULT_SERVER_URL))
  const [account, setAccount] = React.useState<AccountStatusView | null>(null)
  const [settings, setSettings] = React.useState<AkaromiSettingsData>(DEFAULT_SETTINGS)
  const [preferences, setPreferences] = React.useState<ExtensionPreferences>(DEFAULT_EXTENSION_PREFERENCES)
  const [vaults, setVaults] = React.useState<DecryptedVault[]>([])
  const [incomingInvites, setIncomingInvites] = React.useState<IncomingVaultInvite[]>([])
  const [folders, setFolders] = React.useState<DecryptedFolder[]>([])
  const [ciphers, setCiphers] = React.useState<DecryptedCipher[]>([])
  const [pendingDrafts, setPendingDrafts] = React.useState<PendingCredentialDraft[]>([])
  const [pinEnabled, setPinEnabled] = React.useState(false)
  const [isBusy, setIsBusy] = React.useState(false)
  const [activeTabUrl, setActiveTabUrl] = React.useState("")
  const [activeTabId, setActiveTabId] = React.useState<number | null>(null)

  const applySnapshot = React.useCallback((snap: SnapshotResponse) => {
    setIsAuthenticated(snap.isAuthenticated)
    setLifecycle(snap.lifecycle)
    setOfflineMode(snap.offlineMode)
    setLastSyncedAt(snap.lastSyncedAt)
    setUser(snap.user)
    setServerConfigState(snap.serverConfig)
    setActiveServerConfig(snap.serverConfig)
    setAccount(snap.account)
    setSettings(snap.settings)
    setPreferences(snap.preferences)
    setIncomingInvites(snap.incomingInvites)
    setFolders(snap.folders)
    setCiphers(snap.ciphers)
    setPendingDrafts(snap.pendingDrafts)
    setPinEnabled(snap.pinEnabled)

    if (snap.unlockedKeys) {
      keysRef.current = {
        userSymmetricKey: splitSymmetricKey(base64ToBytes(snap.unlockedKeys.userSymmetricKeyB64)),
        privateKeyPkcs8: base64ToBytes(snap.unlockedKeys.privateKeyPkcs8B64),
        publicKeySpki: snap.unlockedKeys.publicKeySpki,
        keyVersion: snap.unlockedKeys.keyVersion,
      }
    } else {
      keysRef.current = null
    }

    setVaults(
      snap.vaults.map((v) => ({
        id: v.id,
        ownerId: v.ownerId,
        isPersonal: v.isPersonal,
        meta: v.meta,
        keyVersion: v.keyVersion,
        role: v.role,
        vaultKey: v.vaultKeyB64 ? splitSymmetricKey(base64ToBytes(v.vaultKeyB64)) : splitSymmetricKey(new Uint8Array(64)),
        members: v.members,
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
      })),
    )
  }, [])

  const refreshSnapshot = React.useCallback(async () => {
    try {
      const storage = await browser.storage.local.get([STORAGE_KEYS.AUTH_SESSION])
      const storedSession = storage[STORAGE_KEYS.AUTH_SESSION] as StoredAuthSession | undefined
      setActiveAccessToken(storedSession?.accessToken ?? null)
      // Pre-seed session state from storage immediately so cold-starting the worker never flashes login
      if (storedSession?.accessToken && storedSession.user) {
        setIsAuthenticated(true)
        setUser(storedSession.user)
        setServerConfigState(storedSession.serverConfig)
        setActiveServerConfig(storedSession.serverConfig)
      }

      // Retry GET_SNAPSHOT briefly while MV3 background worker wakes up from idle
      let snap: SnapshotResponse | null = null
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await sendBgMessage<SnapshotResponse>({ action: "GET_SNAPSHOT", includeKeys: true })
          if (res && typeof res === "object" && "lifecycle" in res) {
            snap = res
            break
          }
        } catch {
          // Worker waking up — retry
        }
        await new Promise((r) => setTimeout(r, 80 * (attempt + 1)))
      }
      if (snap) {
        applySnapshot(snap)
      } else if (!storedSession?.accessToken) {
        setIsAuthenticated(false)
        setLifecycle("locked")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load vault state")
      setLifecycle("locked")
    } finally {
      setHydrated(true)
    }
  }, [applySnapshot])

  const refreshActiveTab = React.useCallback(async () => {
    try {
      const info = await sendBgMessage<{ tabId: number | null; url: string }>({ action: "GET_ACTIVE_TAB_INFO" })
      setActiveTabId(info?.tabId ?? null)
      setActiveTabUrl(info?.url ?? "")
    } catch {
      // ignore
    }
  }, [])

  React.useEffect(() => {
    void refreshSnapshot()
    void refreshActiveTab()

    const listener = (msg: { action?: string }) => {
      if (msg?.action === "VAULT_STATE_CHANGED") {
        void refreshSnapshot()
      }
    }
    browser.runtime.onMessage.addListener(listener)
    const tabActivated = () => {
      void refreshActiveTab()
    }
    browser.tabs?.onActivated?.addListener(tabActivated)
    return () => {
      browser.runtime.onMessage.removeListener(listener)
      browser.tabs?.onActivated?.removeListener(tabActivated)
    }
  }, [refreshSnapshot, refreshActiveTab])

  const getApi = React.useCallback(() => createAkaromiTreaty(serverConfig.apiBaseUrl), [serverConfig.apiBaseUrl])

  const setServerUrl = React.useCallback(async (url: string) => {
    const res = await sendBgMessage<{ ok: boolean; config: ServerConfig; error?: string }>({
      action: "SET_SERVER_URL",
      serverUrl: url,
    })
    if (res?.config) {
      setServerConfigState(res.config)
      setActiveServerConfig(res.config)
    }
    return res
  }, [])

  const completeAuthLogin = React.useCallback(
    async (session: StoredAuthSession) => {
      setActiveServerConfig(session.serverConfig)
      setActiveAccessToken(session.accessToken)
      await sendBgMessage({ action: "AUTH_SESSION_SAVED", session })
      await refreshSnapshot()
    },
    [refreshSnapshot],
  )

  const logout = React.useCallback(async () => {
    await sendBgMessage({ action: "AUTH_LOGOUT" })
    setActiveAccessToken(null)
    await refreshSnapshot()
  }, [refreshSnapshot])

  const initializeAccount = React.useCallback(
    async (masterPassword: string, kdfType: KdfType = "argon2id") => {
      setIsBusy(true)
      setError(null)
      try {
        const api = getApi()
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
        if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Initialization failed"))
        const data = res.data as { personalVaultId: string; keyVersion: number; publicKey: string }
        const accountStatus: AccountStatusView = {
          initialized: true,
          kdfParams: boot.kdfParams,
          keyVersion: data.keyVersion,
          publicKey: data.publicKey,
          personalVaultId: data.personalVaultId,
          rotatedAt: null,
          pendingInvitesCount: 0,
        }
        await sendBgMessage({
          action: "ACCOUNT_INITIALIZED",
          payload: {
            accountStatus,
            protectedSymmetricKey: boot.protectedSymmetricKey,
            protectedPrivateKey: boot.protectedPrivateKey,
            publicKeySpki: boot.publicKey,
            keyVersion: data.keyVersion,
            unlocked: {
              userSymmetricKeyB64: bytesToBase64(boot.unlocked.userSymmetricKey.raw),
              privateKeyPkcs8B64: bytesToBase64(boot.unlocked.privateKeyPkcs8),
              publicKeySpki: boot.unlocked.publicKeySpki,
              keyVersion: boot.unlocked.keyVersion,
            },
          },
        })
        toast.success("Vault initialized")
        await refreshSnapshot()
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Initialization failed"
        setError(msg)
        throw err
      } finally {
        setIsBusy(false)
      }
    },
    [getApi, refreshSnapshot],
  )

  const unlockWithPassword = React.useCallback(
    async (masterPassword: string) => {
      setIsBusy(true)
      setError(null)
      try {
        const res = await sendBgMessage<{ ok: boolean; offlineMode?: boolean; error?: string }>({
          action: "UNLOCK_WITH_PASSWORD",
          masterPassword,
        })
        if (!res?.ok) throw new Error(res?.error ?? "Invalid master password")
        if (res.offlineMode) toast.info("Unlocked offline using encrypted cache")
        await refreshSnapshot()
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to unlock vault"
        setError(msg)
        throw err
      } finally {
        setIsBusy(false)
      }
    },
    [refreshSnapshot],
  )

  const unlockWithLocalPin = React.useCallback(
    async (pin: string) => {
      setIsBusy(true)
      setError(null)
      try {
        const res = await sendBgMessage<{ ok: boolean; wiped: boolean; remainingAttempts: number; error?: string }>({
          action: "UNLOCK_WITH_PIN",
          pin,
        })
        if (res?.ok) await refreshSnapshot()
        return res
      } finally {
        setIsBusy(false)
      }
    },
    [refreshSnapshot],
  )

  const lockVault = React.useCallback(async () => {
    await sendBgMessage({ action: "LOCK_VAULT" })
    await refreshSnapshot()
  }, [refreshSnapshot])

  const enablePin = React.useCallback(
    async (pin: string, persistAcrossReloads: boolean) => {
      const res = await sendBgMessage<{ ok: boolean; error?: string }>({
        action: "SETUP_PIN",
        pin,
        persistAcrossReloads,
      })
      if (!res?.ok) throw new Error(res?.error ?? "Failed to enable PIN")
      toast.success("PIN unlock enabled")
      await refreshSnapshot()
    },
    [refreshSnapshot],
  )

  const disablePin = React.useCallback(async () => {
    await sendBgMessage({ action: "DISABLE_PIN" })
    toast.success("PIN unlock disabled")
    await refreshSnapshot()
  }, [refreshSnapshot])

  const syncNow = React.useCallback(async () => {
    setIsBusy(true)
    try {
      const res = await sendBgMessage<{ ok: boolean; offlineMode: boolean; error?: string }>({
        action: "SYNC_VAULT",
        force: true,
      })
      if (res?.ok) toast.success("Vault synced")
      else toast.warning(res?.error ?? "Offline mode")
      await refreshSnapshot()
    } finally {
      setIsBusy(false)
    }
  }, [refreshSnapshot])

  const clearOfflineCache = React.useCallback(async () => {
    await sendBgMessage({ action: "CLEAR_OFFLINE_CACHE" })
    toast.success("Offline cache cleared")
    await refreshSnapshot()
  }, [refreshSnapshot])

  const updateSettings = React.useCallback(
    async (patch: Partial<AkaromiSettingsData>) => {
      const api = getApi()
      const res = await api.settings.put(patch)
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to save settings"))
      setSettings((prev) => ({ ...prev, ...patch }))
      await sendBgMessage({ action: "SYNC_VAULT", force: true })
    },
    [getApi],
  )

  const updatePreferences = React.useCallback(
    async (patch: Partial<ExtensionPreferences>) => {
      const next = await sendBgMessage<ExtensionPreferences>({ action: "UPDATE_PREFERENCES", patch })
      if (next) setPreferences(next)
    },
    [],
  )

  const changeMasterPassword = React.useCallback(
    async (currentPassword: string, newPassword: string, nextKdfType?: KdfType) => {
      if (!keysRef.current || !account?.kdfParams) throw new Error("Unlock vault first")
      const api = getApi()
      const newKdfParams = {
        ...account.kdfParams,
        ...(nextKdfType ? { kdfType: nextKdfType, kdfIterations: nextKdfType === "argon2id" ? 3 : 600_000, kdfMemoryMb: nextKdfType === "argon2id" ? 64 : null, kdfParallelism: nextKdfType === "argon2id" ? 4 : null } : {}),
      }
      const wrapped = await rewrapSymmetricKeyForPassword({
        currentMasterPassword: currentPassword,
        currentKdfParams: account.kdfParams,
        newMasterPassword: newPassword,
        newKdfParams,
        userSymmetricKey: keysRef.current.userSymmetricKey,
        keyVersion: keysRef.current.keyVersion,
      })
      const res = await api.account["master-password"].put({
        currentClientAuthHash: wrapped.currentClientAuthHash,
        newClientAuthHash: wrapped.newClientAuthHash,
        kdfParams: newKdfParams,
        protectedSymmetricKey: wrapped.protectedSymmetricKey,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to change master password"))
      await syncNow()
    },
    [account, getApi, syncNow],
  )

  const rotatePersonalKey = React.useCallback(
    async (currentPassword: string) => {
      void currentPassword
      toast.info("Use the Akaromi web app for full personal key rotation, or sync after rotating.")
    },
    [],
  )

  const requireUnlockedVault = (id: string): DecryptedVault => {
    const v = vaults.find((x) => x.id === id)
    if (!v) throw new Error("Vault not found")
    return v
  }

  const createVault = React.useCallback(
    async (meta: VaultMetaPlain): Promise<DecryptedVault> => {
      if (!keysRef.current) throw new Error("Vault is locked")
      const api = getApi()
      const vaultKey = generateSymmetricKey64()
      const wrappedVaultKey = await wrapVaultKeyForUser(vaultKey, keysRef.current.userSymmetricKey, 1)
      const encryptedMeta = await encryptVaultMeta(meta, vaultKey, 1)
      const res = await api.vaults.post({ encryptedMeta, wrappedVaultKey })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to create vault"))
      await sendBgMessage({ action: "SYNC_VAULT", force: true })
      await refreshSnapshot()
      const createdId = (res.data as { vault?: { id: string } })?.vault?.id
      const found = (await sendBgMessage<SnapshotResponse>({ action: "GET_SNAPSHOT", includeKeys: true })).vaults.find(
        (v) => v.id === createdId,
      )
      if (!found) throw new Error("Vault created; reload to view")
      return {
        ...found,
        vaultKey,
      }
    },
    [getApi, refreshSnapshot],
  )

  const updateVaultMeta = React.useCallback(
    async (vaultId: string, meta: VaultMetaPlain) => {
      const vault = requireUnlockedVault(vaultId)
      const api = getApi()
      const encryptedMeta = await encryptVaultMeta(meta, vault.vaultKey, vault.keyVersion)
      const res = await api.vaults({ vaultId }).patch({ encryptedMeta })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update vault"))
      await syncNow()
    },
    [getApi, syncNow, vaults],
  )

  const deleteVault = React.useCallback(
    async (vaultId: string) => {
      const api = getApi()
      const res = await api.vaults({ vaultId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to delete vault"))
      await syncNow()
    },
    [getApi, syncNow],
  )

  const prepareInvite = React.useCallback(
    async (vaultId: string, identifier: string) => {
      const api = getApi()
      const res = await api.vaults({ vaultId }).invites.prepare.post({ identifier })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "User lookup failed"))
      return res.data as {
        targetUser: { id: string; username: string; displayName: string | null; avatarUrl: string | null }
        akaromiPublicKey: string | null
        initialized: boolean
      }
    },
    [getApi],
  )

  const sendInvite = React.useCallback(
    async (
      vaultId: string,
      targetUserId: string,
      role: Exclude<VaultRole, "owner">,
      akaromiPublicKey: string | null,
      customMessage?: string,
    ) => {
      const vault = requireUnlockedVault(vaultId)
      const api = getApi()
      const wrappedVaultKey = akaromiPublicKey
        ? await wrapVaultKeyForMember(vault.vaultKey, akaromiPublicKey)
        : null
      const res = await api.vaults({ vaultId }).invites.post({
        targetUserId,
        role,
        wrappedVaultKey,
        customMessage,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to send invite"))
      await syncNow()
    },
    [getApi, syncNow, vaults],
  )

  const respondInvite = React.useCallback(
    async (vaultId: string, accept: boolean) => {
      const api = getApi()
      const res = await api.vaults({ vaultId }).invites.respond.post({ accept })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to respond to invite"))
      await syncNow()
      return res.data as { status: string }
    },
    [getApi, syncNow],
  )

  const confirmAwaitingMember = React.useCallback(
    async (vaultId: string, memberId: string, publicKeySpki: string) => {
      const vault = requireUnlockedVault(vaultId)
      const api = getApi()
      const wrappedVaultKey = await wrapVaultKeyForMember(vault.vaultKey, publicKeySpki)
      const res = await api.vaults({ vaultId }).members({ memberId }).confirm.post({ wrappedVaultKey })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to confirm member"))
      await syncNow()
    },
    [getApi, syncNow, vaults],
  )

  const updateMemberRole = React.useCallback(
    async (vaultId: string, memberId: string, role: Exclude<VaultRole, "owner">) => {
      const api = getApi()
      const res = await api.vaults({ vaultId }).members({ memberId }).patch({ role })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update member role"))
      await syncNow()
    },
    [getApi, syncNow],
  )

  const rotateSharedVaultKey = React.useCallback(
    async (vaultId: string, removeMemberId?: string) => {
      const vault = requireUnlockedVault(vaultId)
      const api = getApi()
      const nextKeyVersion = vault.keyVersion + 1
      const newVaultKey = generateSymmetricKey64()
      const encryptedMeta = await encryptVaultMeta(vault.meta, newVaultKey, nextKeyVersion)

      const memberWraps: Array<{ memberId: string; wrappedVaultKey: string }> = []
      for (const m of vault.members) {
        if (m.status !== "active" || m.id === removeMemberId || !m.publicKey) continue
        memberWraps.push({
          memberId: m.id,
          wrappedVaultKey: await wrapVaultKeyForMember(newVaultKey, m.publicKey),
        })
      }

      const folderUpdates = await Promise.all(
        folders
          .filter((f) => f.vaultId === vaultId)
          .map(async (f) => ({
            id: f.id,
            encryptedName: await encryptFolderName(f.name, newVaultKey, nextKeyVersion),
          })),
      )

      const storage = await browser.storage.local.get([STORAGE_KEYS.OFFLINE_CACHE])
      const rawCiphers = ((storage[STORAGE_KEYS.OFFLINE_CACHE] as { rawCiphers?: Array<{ id: string; vaultId: string; wrappedItemKey: string; keyVersion: number }> })?.rawCiphers ?? []).filter(
        (rc) => rc.vaultId === vaultId,
      )
      const cipherWraps = await Promise.all(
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
        encryptedMeta,
        nextKeyVersion,
        members: memberWraps,
        folders: folderUpdates,
        ciphers: cipherWraps,
        ...(removeMemberId ? { removeMemberId } : {}),
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to rotate vault key"))
      await syncNow()
    },
    [folders, getApi, syncNow, vaults],
  )

  const cancelOrLeaveMembership = React.useCallback(
    async (vaultId: string, memberId: string) => {
      const api = getApi()
      const res = await api.vaults({ vaultId }).members({ memberId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to remove member"))
      await syncNow()
    },
    [getApi, syncNow],
  )

  const createFolder = React.useCallback(
    async (vaultId: string, name: string, parentId: string | null = null): Promise<DecryptedFolder> => {
      const vault = requireUnlockedVault(vaultId)
      const api = getApi()
      const encryptedName = await encryptFolderName(name, vault.vaultKey, vault.keyVersion)
      const res = await api.folders.post({ vaultId, parentId, encryptedName, sortOrder: folders.length })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to create folder"))
      await syncNow()
      const f = (res.data as { folder: { id: string; createdAt: string; updatedAt: string } }).folder
      return {
        id: f.id,
        vaultId,
        parentId,
        name,
        sortOrder: folders.length,
        keyVersion: vault.keyVersion,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      }
    },
    [folders.length, getApi, syncNow, vaults],
  )

  const updateFolder = React.useCallback(
    async (folderId: string, patch: { name?: string; parentId?: string | null; sortOrder?: number }) => {
      const existing = folders.find((f) => f.id === folderId)
      if (!existing) throw new Error("Folder not found")
      const vault = requireUnlockedVault(existing.vaultId)
      const api = getApi()
      const encryptedName = patch.name !== undefined ? await encryptFolderName(patch.name, vault.vaultKey, vault.keyVersion) : undefined
      const res = await api.folders({ id: folderId }).patch({
        ...(encryptedName ? { encryptedName } : {}),
        ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update folder"))
      await syncNow()
    },
    [folders, getApi, syncNow, vaults],
  )

  const deleteFolder = React.useCallback(
    async (folderId: string) => {
      const api = getApi()
      const res = await api.folders({ id: folderId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to delete folder"))
      await syncNow()
    },
    [getApi, syncNow],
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
      const vault = requireUnlockedVault(input.vaultId)
      const api = getApi()
      const encrypted = await encryptCipherPayload(
        { title: input.title, data: input.data },
        vault.vaultKey,
        vault.keyVersion,
      )
      const res = await api.ciphers.post({
        vaultId: vault.id,
        folderId: input.folderId ?? null,
        type: input.type,
        wrappedItemKey: encrypted.wrappedItemKey,
        encryptedPayload: encrypted.encryptedPayload,
        favorite: input.favorite ?? false,
        pinned: input.pinned ?? false,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to create item"))
      const rc = (res.data as unknown as { cipher: Omit<DecryptedCipher, "title" | "data"> }).cipher
      await sendBgMessage({ action: "SYNC_VAULT", force: true })
      await refreshSnapshot()
      return {
        ...rc,
        title: input.title,
        data: input.data,
      }
    },
    [getApi, refreshSnapshot, vaults],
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
      const vault = requireUnlockedVault(input.vaultId ?? existing.vaultId)
      const api = getApi()
      const encrypted = await encryptCipherPayload(
        { title: input.title, data: input.data },
        vault.vaultKey,
        vault.keyVersion,
      )
      const res = await api.ciphers({ id: cipherId }).patch({
        vaultId: vault.id,
        folderId: input.folderId !== undefined ? input.folderId : existing.folderId,
        type: input.type ?? existing.type,
        wrappedItemKey: encrypted.wrappedItemKey,
        encryptedPayload: encrypted.encryptedPayload,
        expectedRevision: existing.revision,
      })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to update item"))
      const rc = (res.data as unknown as { cipher: Omit<DecryptedCipher, "title" | "data"> }).cipher
      await sendBgMessage({ action: "SYNC_VAULT", force: true })
      await refreshSnapshot()
      return {
        ...rc,
        title: input.title,
        data: input.data,
      }
    },
    [ciphers, getApi, refreshSnapshot, vaults],
  )

  const toggleCipherMeta = React.useCallback(
    async (cipherId: string, patch: { favorite?: boolean; pinned?: boolean; touchLastUsed?: boolean }) => {
      const api = getApi()
      await api.ciphers({ id: cipherId }).meta.put(patch)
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
      void sendBgMessage({ action: "SYNC_VAULT", force: true })
    },
    [getApi],
  )

  const trashCipher = React.useCallback(
    async (cipherId: string) => {
      const api = getApi()
      const res = await api.ciphers({ id: cipherId }).trash.post({})
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to move item to Trash"))
      await syncNow()
    },
    [getApi, syncNow],
  )

  const restoreCipher = React.useCallback(
    async (cipherId: string) => {
      const api = getApi()
      const res = await api.ciphers({ id: cipherId }).restore.post({})
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to restore item"))
      await syncNow()
    },
    [getApi, syncNow],
  )

  const deleteCipherPermanently = React.useCallback(
    async (cipherId: string) => {
      const api = getApi()
      const res = await api.ciphers({ id: cipherId }).delete()
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to delete item"))
      await syncNow()
    },
    [getApi, syncNow],
  )

  const emptyTrash = React.useCallback(
    async (vaultId?: string) => {
      const api = getApi()
      const res = await api.ciphers.trash.delete(vaultId ? { query: { vaultId } } : undefined)
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to empty Trash"))
      await syncNow()
    },
    [getApi, syncNow],
  )

  const importIntoVault = React.useCallback(
    async (vaultId: string, folderDrafts: ImportedFolderDraft[], items: ImportedItemDraft[]): Promise<number> => {
      const vault = requireUnlockedVault(vaultId)
      const api = getApi()
      const folderMap = new Map<string, string>()

      for (const fd of folderDrafts) {
        const encryptedName = await encryptFolderName(fd.name, vault.vaultKey, vault.keyVersion)
        const res = await api.folders.post({ vaultId, parentId: null, encryptedName, sortOrder: 0 })
        if (!res.error) {
          const fid = (res.data as { folder: { id: string } }).folder.id
          folderMap.set(fd.name.toLowerCase(), fid)
        }
      }

      const encryptedItems = await Promise.all(
        items.map(async (item) => {
          const encrypted = await encryptCipherPayload(
            { title: item.title, data: item.data },
            vault.vaultKey,
            vault.keyVersion,
          )
          return {
            folderId: item.folderName ? folderMap.get(item.folderName.toLowerCase()) ?? null : null,
            type: item.type,
            wrappedItemKey: encrypted.wrappedItemKey,
            encryptedPayload: encrypted.encryptedPayload,
            keyVersion: vault.keyVersion,
            favorite: Boolean(item.favorite),
          }
        }),
      )

      let imported = 0
      for (let i = 0; i < encryptedItems.length; i += 200) {
        const batch = encryptedItems.slice(i, i + 200)
        const res = await api.ciphers.batch.post({ vaultId, items: batch })
        if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Import batch failed"))
        imported += batch.length
      }

      await syncNow()
      return imported
    },
    [getApi, syncNow, vaults],
  )

  const copySecret = React.useCallback(async (value: string, label?: string) => {
    if (!value) return
    await navigator.clipboard.writeText(value)
    void sendBgMessage({ action: "COPY_TO_CLIPBOARD", text: value }).catch(() => {})
    toast.success(label ? `${label} copied` : "Copied to clipboard")
  }, [])

  const autofillCipher = React.useCallback(
    async (cipherId: string) => {
      const res = await sendBgMessage<{ ok: boolean; copiedTotp?: boolean; error?: string }>({
        action: "PERFORM_AUTOFILL_ACTIVE_TAB",
        cipherId,
        tabId: activeTabId ?? undefined,
      })
      if (!res?.ok) {
        toast.error(res?.error ?? "Could not autofill active tab")
        return
      }
      toast.success(res.copiedTotp ? "Autofilled & copied 2FA code" : "Autofilled active tab")
    },
    [activeTabId],
  )

  const dismissDraft = React.useCallback(
    async (draftId: string) => {
      await sendBgMessage({ action: "DISMISS_PENDING_DRAFT", draftId })
      await refreshSnapshot()
    },
    [refreshSnapshot],
  )

  // Suppress unused import warning on decryptType2Bytes/encryptType2Bytes if tree-shaken
  void decryptType2Bytes
  void encryptType2Bytes

  const value: ExtensionVaultContextValue = {
    hydrated,
    isAuthenticated,
    lifecycle,
    offlineMode,
    lastSyncedAt,
    error,
    user,
    serverConfig,
    account,
    settings,
    preferences,
    vaults,
    incomingInvites,
    folders,
    ciphers,
    pendingDrafts,
    pinEnabled,
    isBusy,
    activeTabUrl,
    activeTabId,
    refreshSnapshot,
    refreshActiveTab,
    setServerUrl,
    completeAuthLogin,
    logout,
    initializeAccount,
    unlockWithPassword,
    unlockWithLocalPin,
    lockVault,
    enablePin,
    disablePin,
    syncNow,
    clearOfflineCache,
    updateSettings,
    updatePreferences,
    changeMasterPassword,
    rotatePersonalKey,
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
    autofillCipher,
    dismissDraft,
  }

  return <ExtensionVaultContext.Provider value={value}>{children}</ExtensionVaultContext.Provider>
}

export function useExtensionVault(): ExtensionVaultContextValue {
  const ctx = React.useContext(ExtensionVaultContext)
  if (!ctx) throw new Error("useExtensionVault must be used within ExtensionVaultProvider")
  return ctx
}
