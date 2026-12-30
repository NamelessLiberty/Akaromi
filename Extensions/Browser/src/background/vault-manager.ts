import { browser } from "wxt/browser"
import {
  base64ToBytes,
  bytesToBase64,
  decryptType2Bytes,
  deriveClientAuthHash,
  deriveMasterKey,
  encryptCipherPayload,
  encryptType2Bytes,
  generateTotpCode,
  getCipherSubtitle,
  getRandomBytes,
  splitSymmetricKey,
  stretchMasterKey,
  toArrayBuffer,
  utf8ToBytes,
  zeroBytes,
  type AccountStatusView,
  type AkaromiSettingsData,
  type DecryptedCipher,
  type DecryptedCipherData,
  type DecryptedFolder,
  type DecryptedVault,
  type IncomingVaultInvite,
  type StoredPasskeyRecord,
  type StretchedKey,
  type UnlockedKeyBundle,
  type VaultCipherType,
} from "@NamelessLiberty/akaromi-lib"
import { decryptVaultCollection, restoreUnlockedBundle, unlockFromOfflineCache } from "../lib/offline-vault"
import {
  buildServerConfig,
  DEFAULT_SERVER_URL,
  extensionApiFetch,
  getActiveServerConfig,
  hydrateActiveServerFromStorage,
  setActiveAccessToken,
  setActiveServerConfig,
  setOnSessionInvalid,
} from "../lib/server-url"
import {
  DEFAULT_EXTENSION_PREFERENCES,
  STORAGE_KEYS,
  type EncryptedOfflineVaultCache,
  type ExtensionPinEnvelope,
  type ExtensionPreferences,
  type FillPayload,
  type InlineMatchItem,
  type PendingCredentialDraft,
  type PublicVaultStateSnapshot,
  type RawCipherDto,
  type RawFolderDto,
  type RawVaultDto,
  type ServerConfig,
  type SessionUnlockedKeys,
  type SpecificFillTarget,
  type StoredAuthSession,
  type TotpPreviewPayload,
} from "../lib/storage-types"
import { getBestCipherMatchRank, isDomainInList, isHttpDowngradeRisk, URI_MATCH_RANK } from "../lib/uri-matching"

const AUTO_LOCK_ALARM = "akaromi-auto-lock"
const PIN_PBKDF2_ITERATIONS = 600_000
const PIN_MAX_ATTEMPTS = 5
const DEFAULT_SETTINGS: AkaromiSettingsData = {
  autoLockMinutes: 15,
  lockOnHidden: false,
  defaultVaultId: null,
}

let inMemorySession: StoredAuthSession | null = null
let inMemoryKeys: UnlockedKeyBundle | null = null
let inMemoryAccount: AccountStatusView | null = null
let inMemorySettings: AkaromiSettingsData = { ...DEFAULT_SETTINGS }
let inMemoryVaults: DecryptedVault[] = []
let inMemoryInvites: IncomingVaultInvite[] = []
let inMemoryFolders: DecryptedFolder[] = []
let inMemoryCiphers: DecryptedCipher[] = []
let inMemoryOfflineMode = false
let inMemoryLastSyncedAt: number | null = null
let inMemoryPreferences: ExtensionPreferences = { ...DEFAULT_EXTENSION_PREFERENCES }
let inMemoryPendingDrafts: PendingCredentialDraft[] = []
let stateChangeListener: (() => void) | null = null
let initialized = false

export function setVaultStateChangeListener(cb: () => void): void {
  stateChangeListener = cb
}

function broadcastStateChanged(): void {
  stateChangeListener?.()
  void browser.runtime.sendMessage({ action: "VAULT_STATE_CHANGED" }).catch(() => {})
}

async function apiJson<T>(
  path: string,
  targetApp: "eleuthia" | "akaromi",
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T }> {
  const config = getActiveServerConfig()
  const headers = new Headers(init?.headers)
  headers.set("x-target-app", targetApp)
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json")
  }
  const res = await extensionApiFetch(`${config.apiBaseUrl}${path}`, {
    ...init,
    headers,
    credentials: "omit",
  })
  const data = (await res.json().catch(() => ({}))) as T
  return { ok: res.ok, status: res.status, data }
}

async function derivePinKey(pin: string, saltB64: string): Promise<StretchedKey> {
  const keyMat = await crypto.subtle.importKey("raw", toArrayBuffer(utf8ToBytes(pin)), "PBKDF2", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(base64ToBytes(saltB64)),
      iterations: PIN_PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMat,
    256,
  )
  return stretchMasterKey(new Uint8Array(bits))
}

async function getStoredPinEnvelope(userId: string): Promise<ExtensionPinEnvelope | null> {
  const sessionData = await browser.storage.session?.get([STORAGE_KEYS.SESSION_PIN_ENVELOPE]).catch(() => ({}))
  const memEnv = (sessionData as Record<string, unknown>)[STORAGE_KEYS.SESSION_PIN_ENVELOPE] as ExtensionPinEnvelope | undefined
  if (memEnv && memEnv.userId === userId) return memEnv

  const localData = await browser.storage.local.get([STORAGE_KEYS.PIN_ENVELOPE])
  const localEnv = localData[STORAGE_KEYS.PIN_ENVELOPE] as ExtensionPinEnvelope | undefined
  if (localEnv && localEnv.userId === userId) return localEnv
  return null
}

async function saveSessionKeys(userId: string, bundle: UnlockedKeyBundle, offlineMode: boolean): Promise<void> {
  const payload: SessionUnlockedKeys = {
    userId,
    userSymmetricKeyB64: bytesToBase64(bundle.userSymmetricKey.raw),
    privateKeyPkcs8B64: bytesToBase64(bundle.privateKeyPkcs8),
    publicKeySpki: bundle.publicKeySpki,
    keyVersion: bundle.keyVersion,
    lastActiveAt: Date.now(),
    offlineMode,
  }
  await browser.storage.session?.set({ [STORAGE_KEYS.SESSION_KEYS]: payload }).catch(() => {})
}

export async function resetAutoLockAlarm(preserveLastActive = false): Promise<void> {
  await browser.alarms.clear(AUTO_LOCK_ALARM).catch(() => {})
  if (!inMemoryKeys) return
  const minutes = inMemorySettings.autoLockMinutes ?? 15
  if (!preserveLastActive && inMemorySession) {
    await saveSessionKeys(inMemorySession.user.id, inMemoryKeys, inMemoryOfflineMode)
  }
  if (minutes > 0) {
    browser.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: minutes })
  }
}

export async function handleAlarm(name: string): Promise<void> {
  if (name === AUTO_LOCK_ALARM) {
    await lockVault()
  }
}

function clearInMemorySecrets(): void {
  if (inMemoryKeys) {
    zeroBytes(inMemoryKeys.userSymmetricKey.raw)
    zeroBytes(inMemoryKeys.privateKeyPkcs8)
    inMemoryKeys = null
  }
  for (const v of inMemoryVaults) {
    zeroBytes(v.vaultKey.raw)
  }
  inMemoryVaults = []
  inMemoryFolders = []
  inMemoryCiphers = []
  inMemoryOfflineMode = false
}

export async function lockVault(): Promise<void> {
  clearInMemorySecrets()
  await browser.storage.session?.remove([STORAGE_KEYS.SESSION_KEYS]).catch(() => {})
  await browser.alarms.clear(AUTO_LOCK_ALARM).catch(() => {})
  broadcastStateChanged()
}

export async function ensureHydrated(): Promise<void> {
  if (initialized) {
    if (!inMemoryKeys && inMemorySession) {
      await tryRestoreSessionKeys()
    }
    return
  }
  initialized = true

  setOnSessionInvalid(() => {
    void logout()
  })

  await hydrateActiveServerFromStorage()
  const data = await browser.storage.local.get([
    STORAGE_KEYS.AUTH_SESSION,
    STORAGE_KEYS.SERVER_CONFIG,
    STORAGE_KEYS.OFFLINE_CACHE,
    STORAGE_KEYS.PREFERENCES,
    STORAGE_KEYS.PENDING_DRAFTS,
  ])

  const savedPrefs = data[STORAGE_KEYS.PREFERENCES] as Partial<ExtensionPreferences> | undefined
  inMemoryPreferences = { ...DEFAULT_EXTENSION_PREFERENCES, ...savedPrefs }

  const savedDrafts = data[STORAGE_KEYS.PENDING_DRAFTS] as PendingCredentialDraft[] | undefined
  if (Array.isArray(savedDrafts)) {
    inMemoryPendingDrafts = savedDrafts.filter((d) => Date.now() - d.createdAt < 30 * 60 * 1000)
  }

  const savedSession = data[STORAGE_KEYS.AUTH_SESSION] as StoredAuthSession | undefined
  if (savedSession?.accessToken && savedSession.user) {
    inMemorySession = savedSession
    setActiveServerConfig(savedSession.serverConfig)
    setActiveAccessToken(savedSession.accessToken)
  } else {
    const serverCfg = data[STORAGE_KEYS.SERVER_CONFIG] as ServerConfig | undefined
    if (serverCfg?.apiBaseUrl) {
      setActiveServerConfig(serverCfg)
    } else {
      setActiveServerConfig(buildServerConfig(DEFAULT_SERVER_URL))
    }
  }

  const cache = data[STORAGE_KEYS.OFFLINE_CACHE] as EncryptedOfflineVaultCache | undefined
  if (cache && inMemorySession && cache.userId === inMemorySession.user.id) {
    inMemoryAccount = cache.accountStatus
    inMemorySettings = cache.settings ?? { ...DEFAULT_SETTINGS }
    inMemoryInvites = cache.incomingInvites ?? []
    inMemoryLastSyncedAt = cache.lastSyncedAt
  }

  if (inMemorySession) {
    await tryRestoreSessionKeys()
  }
}

async function tryRestoreSessionKeys(): Promise<boolean> {
  if (!inMemorySession || !browser.storage.session) return false
  try {
    const sess = await browser.storage.session.get([STORAGE_KEYS.SESSION_KEYS])
    const saved = sess[STORAGE_KEYS.SESSION_KEYS] as SessionUnlockedKeys | undefined
    if (!saved || saved.userId !== inMemorySession.user.id) return false

    const autoLockMin = inMemorySettings.autoLockMinutes ?? 15
    if (autoLockMin > 0 && Date.now() - saved.lastActiveAt >= autoLockMin * 60 * 1000) {
      await lockVault()
      return false
    }

    const bundle = restoreUnlockedBundle(saved)
    inMemoryKeys = bundle
    inMemoryOfflineMode = saved.offlineMode

    const local = await browser.storage.local.get([STORAGE_KEYS.OFFLINE_CACHE])
    const cache = local[STORAGE_KEYS.OFFLINE_CACHE] as EncryptedOfflineVaultCache | undefined
    if (cache && cache.userId === inMemorySession.user.id) {
      const hydrated = await decryptVaultCollection(cache, bundle)
      inMemoryVaults = hydrated.vaults
      inMemoryFolders = hydrated.folders
      inMemoryCiphers = hydrated.ciphers
      inMemoryInvites = cache.incomingInvites ?? []
      inMemoryAccount = cache.accountStatus
      inMemorySettings = cache.settings ?? { ...DEFAULT_SETTINGS }
      inMemoryLastSyncedAt = cache.lastSyncedAt
    }

    await resetAutoLockAlarm(true)
    return true
  } catch {
    return false
  }
}

export async function getPreferences(): Promise<ExtensionPreferences> {
  await ensureHydrated()
  return inMemoryPreferences
}

export async function updatePreferences(patch: Partial<ExtensionPreferences>): Promise<ExtensionPreferences> {
  await ensureHydrated()
  inMemoryPreferences = {
    ...inMemoryPreferences,
    ...patch,
  }
  await browser.storage.local.set({ [STORAGE_KEYS.PREFERENCES]: inMemoryPreferences })
  broadcastStateChanged()
  return inMemoryPreferences
}

export async function setServerConfig(config: ServerConfig): Promise<void> {
  await ensureHydrated()
  setActiveServerConfig(config)
  await browser.storage.local.set({ [STORAGE_KEYS.SERVER_CONFIG]: config })
  broadcastStateChanged()
}

export async function saveAuthSession(session: StoredAuthSession): Promise<void> {
  await ensureHydrated()
  const changedUser = inMemorySession?.user?.id !== session.user.id || inMemorySession?.serverConfig?.serverUrl !== session.serverConfig.serverUrl
  inMemorySession = session
  setActiveServerConfig(session.serverConfig)
  setActiveAccessToken(session.accessToken)
  await browser.storage.local.set({
    [STORAGE_KEYS.AUTH_SESSION]: session,
    [STORAGE_KEYS.SERVER_CONFIG]: session.serverConfig,
  })
  if (changedUser) {
    clearInMemorySecrets()
    inMemoryAccount = null
    await browser.storage.session?.remove([STORAGE_KEYS.SESSION_KEYS]).catch(() => {})
    await refreshAccountStatusOnline().catch(() => {})
  }
  broadcastStateChanged()
}

export async function logout(): Promise<void> {
  clearInMemorySecrets()
  if (inMemorySession?.accessToken) {
    void apiJson("/auth/logout", "eleuthia", { method: "POST", body: "{}" }).catch(() => {})
  }
  inMemorySession = null
  inMemoryAccount = null
  inMemoryInvites = []
  inMemoryLastSyncedAt = null
  inMemoryPendingDrafts = []
  setActiveAccessToken(null)
  await browser.storage.local.remove([
    STORAGE_KEYS.AUTH_SESSION,
    STORAGE_KEYS.OFFLINE_CACHE,
    STORAGE_KEYS.PIN_ENVELOPE,
    STORAGE_KEYS.PENDING_DRAFTS,
  ])
  await browser.storage.session?.remove([
    STORAGE_KEYS.SESSION_KEYS,
    STORAGE_KEYS.SESSION_PENDING_UNLOCK,
    STORAGE_KEYS.SESSION_PIN_ENVELOPE,
  ]).catch(() => {})
  await browser.alarms.clear(AUTO_LOCK_ALARM).catch(() => {})
  broadcastStateChanged()
}

export async function refreshAccountStatusOnline(): Promise<AccountStatusView | null> {
  if (!inMemorySession) return null
  const res = await apiJson<AccountStatusView>("/account/status", "akaromi")
  if (!res.ok) return null
  inMemoryAccount = res.data
  return res.data
}

export async function handleAccountInitialized(payload: {
  accountStatus: AccountStatusView
  protectedSymmetricKey: string
  protectedPrivateKey: string
  publicKeySpki: string
  keyVersion: number
  unlocked: {
    userSymmetricKeyB64: string
    privateKeyPkcs8B64: string
    publicKeySpki: string
    keyVersion: number
  }
}): Promise<void> {
  await ensureHydrated()
  if (!inMemorySession) return
  inMemoryAccount = payload.accountStatus
  const bundle = restoreUnlockedBundle(payload.unlocked)
  inMemoryKeys = bundle
  inMemoryOfflineMode = false
  await saveSessionKeys(inMemorySession.user.id, bundle, false)

  const cache: EncryptedOfflineVaultCache = {
    userId: inMemorySession.user.id,
    serverUrl: inMemorySession.serverConfig.serverUrl,
    accountStatus: payload.accountStatus,
    protectedSymmetricKey: payload.protectedSymmetricKey,
    protectedPrivateKey: payload.protectedPrivateKey,
    publicKeySpki: payload.publicKeySpki,
    keyVersion: payload.keyVersion,
    rawVaults: [],
    incomingInvites: [],
    rawFolders: [],
    rawCiphers: [],
    settings: inMemorySettings,
    lastSyncedAt: Date.now(),
  }
  await browser.storage.local.set({ [STORAGE_KEYS.OFFLINE_CACHE]: cache })
  await syncVaultOnline(true).catch(() => {})
  await resetAutoLockAlarm()
  broadcastStateChanged()
}

async function fetchAndCacheEncryptedVault(
  bundle: UnlockedKeyBundle,
  accountStatus: AccountStatusView,
  keyEnvelope: {
    protectedSymmetricKey: string
    protectedPrivateKey: string
    publicKeySpki: string
    keyVersion: number
  },
): Promise<void> {
  if (!inMemorySession) return
  const [vaultRes, folderRes, cipherRes, settingsRes] = await Promise.all([
    apiJson<{ vaults: RawVaultDto[]; incomingInvites: IncomingVaultInvite[] }>("/vaults", "akaromi"),
    apiJson<{ folders: RawFolderDto[] }>("/folders", "akaromi"),
    apiJson<{ ciphers: RawCipherDto[] }>("/ciphers?includeTrash=true", "akaromi"),
    apiJson<{ settings?: AkaromiSettingsData }>("/settings", "akaromi"),
  ])

  if (!vaultRes.ok || !folderRes.ok || !cipherRes.ok) {
    throw new Error("Failed to sync encrypted vault data from server")
  }

  const nextSettings: AkaromiSettingsData = settingsRes.data?.settings ?? inMemorySettings
  const cache: EncryptedOfflineVaultCache = {
    userId: inMemorySession.user.id,
    serverUrl: inMemorySession.serverConfig.serverUrl,
    accountStatus,
    protectedSymmetricKey: keyEnvelope.protectedSymmetricKey,
    protectedPrivateKey: keyEnvelope.protectedPrivateKey,
    publicKeySpki: keyEnvelope.publicKeySpki,
    keyVersion: keyEnvelope.keyVersion,
    rawVaults: vaultRes.data.vaults ?? [],
    incomingInvites: vaultRes.data.incomingInvites ?? [],
    rawFolders: folderRes.data.folders ?? [],
    rawCiphers: cipherRes.data.ciphers ?? [],
    settings: nextSettings,
    lastSyncedAt: Date.now(),
  }

  await browser.storage.local.set({ [STORAGE_KEYS.OFFLINE_CACHE]: cache })
  const hydrated = await decryptVaultCollection(cache, bundle)
  inMemoryAccount = accountStatus
  inMemorySettings = nextSettings
  inMemoryInvites = cache.incomingInvites
  inMemoryVaults = hydrated.vaults
  inMemoryFolders = hydrated.folders
  inMemoryCiphers = hydrated.ciphers
  inMemoryLastSyncedAt = cache.lastSyncedAt
  inMemoryOfflineMode = false
}

export async function unlockWithPassword(masterPassword: string): Promise<{ ok: boolean; offlineMode?: boolean; error?: string }> {
  await ensureHydrated()
  if (!inMemorySession) return { ok: false, error: "Not signed in" }

  const localData = await browser.storage.local.get([STORAGE_KEYS.OFFLINE_CACHE])
  const cached = localData[STORAGE_KEYS.OFFLINE_CACHE] as EncryptedOfflineVaultCache | undefined
  const validCache = cached && cached.userId === inMemorySession.user.id ? cached : null

  try {
    // Attempt live server verification & sync first
    const statusRes = await apiJson<AccountStatusView>("/account/status", "akaromi")
    if (!statusRes.ok) {
      throw new Error(`NETWORK_OR_SERVER:${statusRes.status}`)
    }
    inMemoryAccount = statusRes.data
    if (!statusRes.data.initialized || !statusRes.data.kdfParams) {
      return { ok: false, error: "Akaromi account is not initialized yet." }
    }

    const masterKey = await deriveMasterKey(masterPassword, statusRes.data.kdfParams)
    const clientAuthHash = await deriveClientAuthHash(masterKey, masterPassword)
    const verifyRes = await apiJson<{
      verified?: boolean
      keyVersion?: number
      publicKey?: string
      protectedSymmetricKey?: string
      protectedPrivateKey?: string
      error?: string
    }>("/account/verify", "akaromi", {
      method: "POST",
      body: JSON.stringify({ clientAuthHash }),
    })

    if (!verifyRes.ok) {
      if (verifyRes.status === 401) {
        return { ok: false, error: verifyRes.data.error ?? "Invalid master password" }
      }
      throw new Error(`NETWORK_OR_SERVER:${verifyRes.status}`)
    }

    const keyEnvelope = {
      protectedSymmetricKey: verifyRes.data.protectedSymmetricKey!,
      protectedPrivateKey: verifyRes.data.protectedPrivateKey!,
      publicKeySpki: verifyRes.data.publicKey!,
      keyVersion: verifyRes.data.keyVersion ?? 1,
    }

    const stretched = stretchMasterKey(masterKey)
    const rawUsk = await decryptType2Bytes(keyEnvelope.protectedSymmetricKey, stretched, {
      recordType: "account",
      keyVersion: keyEnvelope.keyVersion,
    })
    const userSymmetricKey = splitSymmetricKey(rawUsk)
    const privateKeyPkcs8 = await decryptType2Bytes(keyEnvelope.protectedPrivateKey, userSymmetricKey, {
      recordType: "account",
      keyVersion: keyEnvelope.keyVersion,
    })
    const bundle: UnlockedKeyBundle = {
      userSymmetricKey,
      privateKeyPkcs8,
      publicKeySpki: keyEnvelope.publicKeySpki,
      keyVersion: keyEnvelope.keyVersion,
    }

    inMemoryKeys = bundle
    await fetchAndCacheEncryptedVault(bundle, statusRes.data, keyEnvelope)
    await saveSessionKeys(inMemorySession.user.id, bundle, false)
    await resetAutoLockAlarm()
    broadcastStateChanged()
    return { ok: true, offlineMode: false }
  } catch (err) {
    // Graceful offline zero-knowledge fallback when server is unreachable
    if (validCache) {
      try {
        const bundle = await unlockFromOfflineCache(validCache, masterPassword)
        const hydrated = await decryptVaultCollection(validCache, bundle)
        inMemoryKeys = bundle
        inMemoryAccount = validCache.accountStatus
        inMemorySettings = validCache.settings ?? { ...DEFAULT_SETTINGS }
        inMemoryInvites = validCache.incomingInvites ?? []
        inMemoryVaults = hydrated.vaults
        inMemoryFolders = hydrated.folders
        inMemoryCiphers = hydrated.ciphers
        inMemoryLastSyncedAt = validCache.lastSyncedAt
        inMemoryOfflineMode = true
        await saveSessionKeys(inMemorySession.user.id, bundle, true)
        await resetAutoLockAlarm()
        broadcastStateChanged()
        return { ok: true, offlineMode: true }
      } catch {
        return { ok: false, error: "Invalid master password (offline cache verification failed)" }
      }
    }
    const msg = err instanceof Error ? err.message : "Failed to unlock vault"
    return { ok: false, error: msg.startsWith("NETWORK_OR_SERVER:") ? "Cannot reach server and no offline cache is available." : msg }
  }
}

export async function setupPin(pin: string, persistAcrossReloads: boolean): Promise<{ ok: boolean; error?: string }> {
  await ensureHydrated()
  if (!inMemorySession || !inMemoryKeys) return { ok: false, error: "Unlock vault first" }
  if (pin.trim().length < 4) return { ok: false, error: "PIN must be at least 4 characters" }

  const salt = bytesToBase64(getRandomBytes(32))
  const pinKey = await derivePinKey(pin, salt)
  const wrappedUserSymmetricKey = await encryptType2Bytes(inMemoryKeys.userSymmetricKey.raw, pinKey, {
    recordType: "account",
  })
  const wrappedPrivateKey = await encryptType2Bytes(inMemoryKeys.privateKeyPkcs8, pinKey, {
    recordType: "account",
  })

  const env: ExtensionPinEnvelope = {
    userId: inMemorySession.user.id,
    salt,
    wrappedUserSymmetricKey,
    wrappedPrivateKey,
    failedAttempts: 0,
    persisted: persistAcrossReloads,
    cooldownUntil: 0,
  }

  await browser.storage.session?.set({ [STORAGE_KEYS.SESSION_PIN_ENVELOPE]: env }).catch(() => {})
  if (persistAcrossReloads) {
    await browser.storage.local.set({ [STORAGE_KEYS.PIN_ENVELOPE]: env })
  } else {
    await browser.storage.local.remove([STORAGE_KEYS.PIN_ENVELOPE])
  }
  broadcastStateChanged()
  return { ok: true }
}

export async function disablePin(): Promise<void> {
  await browser.storage.session?.remove([STORAGE_KEYS.SESSION_PIN_ENVELOPE]).catch(() => {})
  await browser.storage.local.remove([STORAGE_KEYS.PIN_ENVELOPE])
  broadcastStateChanged()
}

export async function unlockWithPin(pin: string): Promise<{ ok: boolean; wiped: boolean; remainingAttempts: number; error?: string }> {
  await ensureHydrated()
  if (!inMemorySession) return { ok: false, wiped: false, remainingAttempts: 0, error: "Not signed in" }
  const env = await getStoredPinEnvelope(inMemorySession.user.id)
  if (!env) return { ok: false, wiped: true, remainingAttempts: 0, error: "PIN is not enabled" }

  if (env.cooldownUntil > Date.now()) {
    const secs = Math.ceil((env.cooldownUntil - Date.now()) / 1000)
    return { ok: false, wiped: false, remainingAttempts: PIN_MAX_ATTEMPTS - env.failedAttempts, error: `Wait ${secs}s before retrying` }
  }

  try {
    const pinKey = await derivePinKey(pin, env.salt)
    const rawUsk = await decryptType2Bytes(env.wrappedUserSymmetricKey, pinKey, { recordType: "account" })
    const userSymmetricKey = splitSymmetricKey(rawUsk)

    const localData = await browser.storage.local.get([STORAGE_KEYS.OFFLINE_CACHE])
    const cache = localData[STORAGE_KEYS.OFFLINE_CACHE] as EncryptedOfflineVaultCache | undefined
    let privateKeyPkcs8: Uint8Array
    if (env.wrappedPrivateKey) {
      privateKeyPkcs8 = await decryptType2Bytes(env.wrappedPrivateKey, pinKey, { recordType: "account" })
    } else if (cache && cache.userId === inMemorySession.user.id) {
      privateKeyPkcs8 = await decryptType2Bytes(cache.protectedPrivateKey, userSymmetricKey, {
        recordType: "account",
        keyVersion: cache.keyVersion,
      })
    } else {
      throw new Error("Missing wrapped private key — unlock with Master Password")
    }

    const bundle: UnlockedKeyBundle = {
      userSymmetricKey,
      privateKeyPkcs8,
      publicKeySpki: cache?.publicKeySpki ?? inMemoryAccount?.publicKey ?? "",
      keyVersion: cache?.keyVersion ?? inMemoryAccount?.keyVersion ?? 1,
    }

    // Reset failed attempts
    const resetEnv: ExtensionPinEnvelope = { ...env, failedAttempts: 0, cooldownUntil: 0 }
    await browser.storage.session?.set({ [STORAGE_KEYS.SESSION_PIN_ENVELOPE]: resetEnv }).catch(() => {})
    if (resetEnv.persisted) {
      await browser.storage.local.set({ [STORAGE_KEYS.PIN_ENVELOPE]: resetEnv })
    }

    inMemoryKeys = bundle
    if (cache && cache.userId === inMemorySession.user.id) {
      const hydrated = await decryptVaultCollection(cache, bundle)
      inMemoryVaults = hydrated.vaults
      inMemoryFolders = hydrated.folders
      inMemoryCiphers = hydrated.ciphers
      inMemoryAccount = cache.accountStatus
      inMemorySettings = cache.settings ?? { ...DEFAULT_SETTINGS }
      inMemoryInvites = cache.incomingInvites ?? []
      inMemoryLastSyncedAt = cache.lastSyncedAt
      inMemoryOfflineMode = true
    }

    await saveSessionKeys(inMemorySession.user.id, bundle, inMemoryOfflineMode)
    await resetAutoLockAlarm()

    // Try silent live refresh in the background
    void syncVaultOnline(true).catch(() => {})
    broadcastStateChanged()
    return { ok: true, wiped: false, remainingAttempts: PIN_MAX_ATTEMPTS }
  } catch {
    const failedAttempts = env.failedAttempts + 1
    if (failedAttempts >= PIN_MAX_ATTEMPTS) {
      await disablePin()
      return { ok: false, wiped: true, remainingAttempts: 0, error: "PIN wiped after 5 failed attempts. Use Master Password." }
    }
    const cooldownUntil = failedAttempts >= 3 ? Date.now() + 5_000 : 0
    const nextEnv: ExtensionPinEnvelope = { ...env, failedAttempts, cooldownUntil }
    await browser.storage.session?.set({ [STORAGE_KEYS.SESSION_PIN_ENVELOPE]: nextEnv }).catch(() => {})
    if (nextEnv.persisted) {
      await browser.storage.local.set({ [STORAGE_KEYS.PIN_ENVELOPE]: nextEnv })
    }
    return {
      ok: false,
      wiped: false,
      remainingAttempts: PIN_MAX_ATTEMPTS - failedAttempts,
      error: `Incorrect PIN (${PIN_MAX_ATTEMPTS - failedAttempts} attempts left)`,
    }
  }
}

export async function syncVaultOnline(force = false): Promise<{ ok: boolean; offlineMode: boolean; error?: string }> {
  await ensureHydrated()
  if (!inMemorySession || !inMemoryKeys) {
    return { ok: false, offlineMode: inMemoryOfflineMode, error: "Vault is locked" }
  }
  if (!force && inMemoryLastSyncedAt && Date.now() - inMemoryLastSyncedAt < 10_000) {
    return { ok: true, offlineMode: inMemoryOfflineMode }
  }
  try {
    const localData = await browser.storage.local.get([STORAGE_KEYS.OFFLINE_CACHE])
    const cache = localData[STORAGE_KEYS.OFFLINE_CACHE] as EncryptedOfflineVaultCache | undefined
    const statusRes = await apiJson<AccountStatusView>("/account/status", "akaromi")
    if (!statusRes.ok || !cache) {
      inMemoryOfflineMode = true
      return { ok: false, offlineMode: true, error: "Server unreachable (using offline cache)" }
    }
    await fetchAndCacheEncryptedVault(inMemoryKeys, statusRes.data, {
      protectedSymmetricKey: cache.protectedSymmetricKey,
      protectedPrivateKey: cache.protectedPrivateKey,
      publicKeySpki: cache.publicKeySpki,
      keyVersion: cache.keyVersion,
    })
    await saveSessionKeys(inMemorySession.user.id, inMemoryKeys, false)
    broadcastStateChanged()
    return { ok: true, offlineMode: false }
  } catch {
    inMemoryOfflineMode = true
    broadcastStateChanged()
    return { ok: false, offlineMode: true, error: "Server unreachable (using offline cache)" }
  }
}

export async function clearOfflineCache(): Promise<void> {
  await browser.storage.local.remove([STORAGE_KEYS.OFFLINE_CACHE])
  inMemoryLastSyncedAt = null
  broadcastStateChanged()
}

export async function getPublicSnapshot(includeKeys = false): Promise<PublicVaultStateSnapshot> {
  await ensureHydrated()
  const pinEnabled = inMemorySession ? (await getStoredPinEnvelope(inMemorySession.user.id)) !== null : false

  const lifecycle: PublicVaultStateSnapshot["lifecycle"] = !inMemorySession
    ? "locked"
    : inMemoryKeys
      ? "unlocked"
      : inMemoryAccount && !inMemoryAccount.initialized
        ? "uninitialized"
        : "locked"

  return {
    isAuthenticated: Boolean(inMemorySession),
    lifecycle,
    offlineMode: inMemoryOfflineMode,
    lastSyncedAt: inMemoryLastSyncedAt,
    user: inMemorySession?.user ?? null,
    serverConfig: getActiveServerConfig(),
    account: inMemoryAccount,
    settings: inMemorySettings,
    pinEnabled,
    vaults: inMemoryVaults.map((v) => ({
      id: v.id,
      ownerId: v.ownerId,
      isPersonal: v.isPersonal,
      meta: v.meta,
      keyVersion: v.keyVersion,
      role: v.role,
      vaultKeyB64: includeKeys ? bytesToBase64(v.vaultKey.raw) : "",
      members: v.members,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    })),
    incomingInvites: inMemoryInvites,
    folders: inMemoryFolders,
    ciphers: inMemoryCiphers,
    pendingDrafts: inMemoryPendingDrafts,
    preferences: inMemoryPreferences,
    unlockedKeys:
      includeKeys && inMemoryKeys
        ? {
            userSymmetricKeyB64: bytesToBase64(inMemoryKeys.userSymmetricKey.raw),
            privateKeyPkcs8B64: bytesToBase64(inMemoryKeys.privateKeyPkcs8),
            publicKeySpki: inMemoryKeys.publicKeySpki,
            keyVersion: inMemoryKeys.keyVersion,
          }
        : null,
  }
}

export function isVaultUnlocked(): boolean {
  return Boolean(inMemoryKeys && inMemorySession)
}

export function isAuthenticated(): boolean {
  return Boolean(inMemorySession)
}

export function getUnlockedCiphers(): DecryptedCipher[] {
  return inMemoryCiphers
}

export function getUnlockedVaults(): DecryptedVault[] {
  return inMemoryVaults
}

export function getUnlockedFolders(): DecryptedFolder[] {
  return inMemoryFolders
}

export function getMatchingLoginsForUrl(url: string): Array<{ cipher: DecryptedCipher; rank: number }> {
  if (!inMemoryKeys || !url) return []
  const matches: Array<{ cipher: DecryptedCipher; rank: number }> = []
  for (const c of inMemoryCiphers) {
    if (c.deletedAt || c.type !== "LOGIN") continue
    const rank = getBestCipherMatchRank(c, url)
    if (rank > URI_MATCH_RANK.NONE) {
      matches.push({ cipher: c, rank })
    }
  }
  matches.sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank
    const usedDiff = (b.cipher.lastUsedAt ?? "").localeCompare(a.cipher.lastUsedAt ?? "")
    if (usedDiff !== 0) return usedDiff
    return a.cipher.title.localeCompare(b.cipher.title)
  })
  return matches
}

function toInlineMatchItem(cipher: DecryptedCipher, matchTier: number): InlineMatchItem {
  if (cipher.data.itemType === "login") {
    const passwordCustomFields = (cipher.data.customFields ?? [])
      .filter((cf) => Boolean(cf.value) && (cf.type === "hidden" || /pass(word)?|pwd|secret|pin/i.test(cf.name)))
      .map((cf) => ({ id: cf.id, name: cf.name || "Hidden" }))
    const additionalPasswords = (cipher.data.additionalPasswords ?? [])
      .filter((ap) => Boolean(ap.value))
      .map((ap) => ({ id: ap.id, name: ap.name || "Additional password" }))
    return {
      id: cipher.id,
      vaultId: cipher.vaultId,
      type: cipher.type,
      title: cipher.title,
      subtitle: cipher.data.username || cipher.data.email || getCipherSubtitle(cipher),
      matchTier,
      username: cipher.data.username,
      email: cipher.data.email,
      hasUsername: Boolean(cipher.data.username),
      hasEmail: Boolean(cipher.data.email),
      hasPassword: Boolean(cipher.data.password),
      additionalPasswords,
      passwordCustomFields,
      hasTotp: Boolean(cipher.data.totp?.secret),
      hasPasskey: Boolean(cipher.data.passkeys?.length),
    }
  }

  if (cipher.data.itemType === "card") {
    const digits = cipher.data.cardNumber.replace(/\D/g, "")
    return {
      id: cipher.id,
      vaultId: cipher.vaultId,
      type: cipher.type,
      title: cipher.title,
      subtitle: getCipherSubtitle(cipher),
      matchTier,
      cardLast4: digits.slice(-4),
      cardBrand: cipher.data.brand,
      hasPassword: false,
      hasTotp: false,
      hasPasskey: false,
    }
  }

  if (cipher.data.itemType === "identity") {
    return {
      id: cipher.id,
      vaultId: cipher.vaultId,
      type: cipher.type,
      title: cipher.title,
      subtitle: getCipherSubtitle(cipher),
      matchTier,
      fullName: cipher.data.fullName,
      email: cipher.data.email,
      hasPassword: false,
      hasTotp: false,
      hasPasskey: false,
    }
  }

  return {
    id: cipher.id,
    vaultId: cipher.vaultId,
    type: cipher.type,
    title: cipher.title,
    subtitle: getCipherSubtitle(cipher),
    matchTier,
    hasPassword: false,
    hasTotp: false,
    hasPasskey: false,
  }
}

function cipherMatchesQuery(cipher: DecryptedCipher, q: string): boolean {
  if (cipher.title.toLowerCase().includes(q)) return true
  if (getCipherSubtitle(cipher).toLowerCase().includes(q)) return true
  if ((cipher.data.notes ?? "").toLowerCase().includes(q)) return true
  if ((cipher.data.customFields ?? []).some((cf) => cf.name.toLowerCase().includes(q))) return true
  if (cipher.data.itemType === "login") {
    if (cipher.data.username.toLowerCase().includes(q)) return true
    if ((cipher.data.email ?? "").toLowerCase().includes(q)) return true
    if (cipher.data.uris.some((u) => u.uri.toLowerCase().includes(q))) return true
    if ((cipher.data.additionalPasswords ?? []).some((ap) => ap.name.toLowerCase().includes(q))) return true
  } else if (cipher.data.itemType === "card") {
    if (cipher.data.cardHolder.toLowerCase().includes(q)) return true
    if ((cipher.data.brand ?? "").toLowerCase().includes(q)) return true
  } else if (cipher.data.itemType === "identity") {
    if (cipher.data.fullName.toLowerCase().includes(q)) return true
    if (cipher.data.email.toLowerCase().includes(q)) return true
    if ((cipher.data.company ?? "").toLowerCase().includes(q)) return true
  }
  return false
}

export function getInlineMatches(
  url: string,
  fieldKind: "login" | "new-password" | "totp" | "card" | "identity",
  query?: string,
): { locked: boolean; enabled: boolean; matches: InlineMatchItem[]; matchCount: number } {
  if (!inMemoryPreferences.enableInlineAutofill) {
    return { locked: !inMemoryKeys, enabled: false, matches: [], matchCount: 0 }
  }
  if ((fieldKind === "card" || fieldKind === "identity") && !inMemoryPreferences.enableCardIdentityAutofill) {
    return { locked: !inMemoryKeys, enabled: false, matches: [], matchCount: 0 }
  }
  if (!inMemoryKeys) {
    return { locked: true, enabled: true, matches: [], matchCount: 0 }
  }

  const q = (query ?? "").trim().toLowerCase()
  const rankedLogins = getMatchingLoginsForUrl(url)
  const siteRankMap = new Map<string, number>()
  let matchCount = 0
  for (const { cipher, rank } of rankedLogins) {
    if (cipher.data.itemType !== "login") continue
    if (fieldKind === "totp" && !cipher.data.totp?.secret) continue
    siteRankMap.set(cipher.id, rank)
    matchCount++
  }

  // When searching explicitly inside the popover, search ALL non-deleted vault entries
  // (site-matched entries still ranked first).
  if (q) {
    const matches: InlineMatchItem[] = []
    for (const cipher of inMemoryCiphers) {
      if (cipher.deletedAt) continue
      if (!cipherMatchesQuery(cipher, q)) continue
      matches.push(toInlineMatchItem(cipher, siteRankMap.get(cipher.id) ?? 0))
    }
    matches.sort((a, b) => {
      if (b.matchTier !== a.matchTier) return b.matchTier - a.matchTier
      return a.title.localeCompare(b.title)
    })
    return { locked: false, enabled: true, matches, matchCount }
  }

  if (fieldKind === "card") {
    const items = inMemoryCiphers
      .filter((c) => !c.deletedAt && c.data.itemType === "card")
      .map((c) => toInlineMatchItem(c, 0))
    return { locked: false, enabled: true, matches: items, matchCount: items.length }
  }

  if (fieldKind === "identity") {
    const items = inMemoryCiphers
      .filter((c) => !c.deletedAt && c.data.itemType === "identity")
      .map((c) => toInlineMatchItem(c, 0))
    return { locked: false, enabled: true, matches: items, matchCount: items.length }
  }

  const items: InlineMatchItem[] = []
  for (const { cipher, rank } of rankedLogins) {
    if (cipher.data.itemType !== "login") continue
    if (fieldKind === "totp" && !cipher.data.totp?.secret) continue
    items.push(toInlineMatchItem(cipher, rank))
  }

  return { locked: false, enabled: true, matches: items, matchCount }
}

export async function buildFillPayload(
  cipherId: string,
  pageUrl: string,
): Promise<{ ok: boolean; payload?: FillPayload; error?: string; httpDowngrade?: boolean; totpCode?: string }> {
  await ensureHydrated()
  if (!inMemoryKeys) return { ok: false, error: "Vault is locked" }
  const cipher = inMemoryCiphers.find((c) => c.id === cipherId && !c.deletedAt)
  if (!cipher) return { ok: false, error: "Item not found" }

  await resetAutoLockAlarm()
  const httpDowngrade = isHttpDowngradeRisk(cipher, pageUrl)

  const customFields = cipher.data.customFields?.map((f) => ({
    name: f.name,
    value: f.value,
    type: f.type,
  }))

  let payload: FillPayload
  let totpCode: string | undefined

  if (cipher.data.itemType === "login") {
    if (cipher.data.totp?.secret) {
      try {
        const res = await generateTotpCode(cipher.data.totp)
        totpCode = res.code
      } catch {
        totpCode = undefined
      }
    }
    payload = {
      type: cipher.type,
      title: cipher.title,
      username: cipher.data.username,
      email: cipher.data.email,
      password: cipher.data.password,
      totpCode,
      customFields,
    }
  } else if (cipher.data.itemType === "card") {
    payload = {
      type: cipher.type,
      title: cipher.title,
      cardHolder: cipher.data.cardHolder,
      cardNumber: cipher.data.cardNumber,
      cardExp: cipher.data.cardExp,
      cardCvv: cipher.data.cardCvv,
      cardPin: cipher.data.cardPin,
      brand: cipher.data.brand,
      customFields,
    }
  } else if (cipher.data.itemType === "identity") {
    payload = {
      type: cipher.type,
      title: cipher.title,
      fullName: cipher.data.fullName,
      email: cipher.data.email,
      phone: cipher.data.phone,
      address: cipher.data.address,
      company: cipher.data.company,
      idNumber: cipher.data.idNumber,
      customFields,
    }
  } else {
    payload = {
      type: cipher.type,
      title: cipher.title,
      customFields,
    }
  }

  // Best-effort touch lastUsedAt on server
  void apiJson(`/ciphers/${encodeURIComponent(cipher.id)}/meta`, "akaromi", {
    method: "PUT",
    body: JSON.stringify({ touchLastUsed: true }),
  }).catch(() => {})

  return { ok: true, payload, httpDowngrade, totpCode }
}

export async function getTotpPreviewForCipher(cipherId: string): Promise<TotpPreviewPayload> {
  await ensureHydrated()
  if (!inMemoryKeys) return { ok: false }
  const cipher = inMemoryCiphers.find((c) => c.id === cipherId && !c.deletedAt)
  if (!cipher || cipher.data.itemType !== "login" || !cipher.data.totp?.secret) return { ok: false }
  try {
    const period = cipher.data.totp.period || 30
    const now = Date.now()
    const [cur, nxt] = await Promise.all([
      generateTotpCode(cipher.data.totp, now),
      generateTotpCode(cipher.data.totp, now + period * 1000),
    ])
    return {
      ok: true,
      code: cur.code,
      nextCode: nxt.code,
      remainingSeconds: cur.remainingSeconds,
      period,
    }
  } catch {
    return { ok: false }
  }
}

export async function buildSpecificFillValue(
  cipherId: string,
  pageUrl: string,
  target: SpecificFillTarget,
): Promise<{ ok: boolean; value?: string; error?: string; httpDowngrade?: boolean }> {
  await ensureHydrated()
  if (!inMemoryKeys) return { ok: false, error: "Vault is locked" }
  const cipher = inMemoryCiphers.find((c) => c.id === cipherId && !c.deletedAt)
  if (!cipher || cipher.data.itemType !== "login") return { ok: false, error: "Login item not found" }

  await resetAutoLockAlarm()
  const httpDowngrade = isHttpDowngradeRisk(cipher, pageUrl)
  let value: string | undefined

  switch (target.kind) {
    case "username":
      value = cipher.data.username
      break
    case "email":
      value = cipher.data.email
      break
    case "password":
      value = cipher.data.password
      break
    case "additional-password":
      value = cipher.data.additionalPasswords?.find((ap) => ap.id === target.id)?.value
      break
    case "custom-field":
      value = cipher.data.customFields?.find((cf) => cf.id === target.id)?.value
      break
    case "totp-current":
      if (cipher.data.totp?.secret) {
        value = (await generateTotpCode(cipher.data.totp, Date.now())).code
      }
      break
    case "totp-next":
      if (cipher.data.totp?.secret) {
        const period = cipher.data.totp.period || 30
        value = (await generateTotpCode(cipher.data.totp, Date.now() + period * 1000)).code
      }
      break
  }

  if (!value) return { ok: false, error: "Value not available" }

  void apiJson(`/ciphers/${encodeURIComponent(cipher.id)}/meta`, "akaromi", {
    method: "PUT",
    body: JSON.stringify({ touchLastUsed: true }),
  }).catch(() => {})

  return { ok: true, value, httpDowngrade }
}

export async function createCipherInBackground(input: {
  vaultId: string
  folderId?: string | null
  type: VaultCipherType
  title: string
  data: DecryptedCipherData
}): Promise<DecryptedCipher> {
  await ensureHydrated()
  if (!inMemoryKeys) throw new Error("Vault is locked")
  const vault = inMemoryVaults.find((v) => v.id === input.vaultId)
  if (!vault) throw new Error("Target vault not found")

  const encrypted = await encryptCipherPayload(
    { title: input.title, data: input.data },
    vault.vaultKey,
    vault.keyVersion,
  )

  const res = await apiJson<{ cipher: RawCipherDto }>("/ciphers", "akaromi", {
    method: "POST",
    body: JSON.stringify({
      vaultId: vault.id,
      folderId: input.folderId ?? null,
      type: input.type,
      wrappedItemKey: encrypted.wrappedItemKey,
      encryptedPayload: encrypted.encryptedPayload,
    }),
  })

  if (!res.ok || !res.data.cipher) {
    throw new Error("Failed to save item to server")
  }

  const rc = res.data.cipher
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
  inMemoryCiphers = [created, ...inMemoryCiphers]
  await syncVaultOnline(true).catch(() => {})
  broadcastStateChanged()
  return created
}

export async function updateCipherInBackground(
  cipherId: string,
  input: {
    vaultId?: string
    folderId?: string | null
    type?: VaultCipherType
    title: string
    data: DecryptedCipherData
  },
): Promise<DecryptedCipher> {
  await ensureHydrated()
  if (!inMemoryKeys) throw new Error("Vault is locked")
  const existing = inMemoryCiphers.find((c) => c.id === cipherId)
  if (!existing) throw new Error("Item not found")
  const vault = inMemoryVaults.find((v) => v.id === (input.vaultId ?? existing.vaultId))
  if (!vault) throw new Error("Vault not found")

  const encrypted = await encryptCipherPayload(
    { title: input.title, data: input.data },
    vault.vaultKey,
    vault.keyVersion,
  )

  const res = await apiJson<{ cipher: RawCipherDto }>(`/ciphers/${encodeURIComponent(cipherId)}`, "akaromi", {
    method: "PATCH",
    body: JSON.stringify({
      vaultId: vault.id,
      folderId: input.folderId !== undefined ? input.folderId : existing.folderId,
      type: input.type ?? existing.type,
      wrappedItemKey: encrypted.wrappedItemKey,
      encryptedPayload: encrypted.encryptedPayload,
      expectedRevision: existing.revision,
    }),
  })

  if (!res.ok || !res.data.cipher) {
    throw new Error("Failed to update item on server")
  }

  const rc = res.data.cipher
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
  inMemoryCiphers = inMemoryCiphers.map((c) => (c.id === cipherId ? updated : c))
  await syncVaultOnline(true).catch(() => {})
  broadcastStateChanged()
  return updated
}

export async function appendPasskeyToCipher(params: {
  record: StoredPasskeyRecord
  vaultId: string
  folderId: string | null
  existingCipherId?: string
  title?: string
  origin: string
}): Promise<DecryptedCipher> {
  if (params.existingCipherId) {
    const existing = inMemoryCiphers.find((c) => c.id === params.existingCipherId && c.data.itemType === "login")
    if (existing && existing.data.itemType === "login") {
      const nextPasskeys = [...(existing.data.passkeys ?? []), params.record]
      return updateCipherInBackground(existing.id, {
        title: existing.title,
        data: { ...existing.data, passkeys: nextPasskeys },
      })
    }
  }

  return createCipherInBackground({
    vaultId: params.vaultId,
    folderId: params.folderId,
    type: "LOGIN",
    title: params.title || params.record.rpName || params.record.rpId,
    data: {
      itemType: "login",
      username: params.record.userName ?? params.record.userDisplayName ?? "",
      password: "",
      uris: [{ id: crypto.randomUUID(), uri: params.origin, match: "BASE_DOMAIN" }],
      passkeys: [params.record],
      notes: "",
      customFields: [],
    },
  })
}

export async function updatePasskeySignCount(
  cipherId: string,
  credentialId: string,
  nextSignCount: number,
): Promise<void> {
  const existing = inMemoryCiphers.find((c) => c.id === cipherId && c.data.itemType === "login")
  if (!existing || existing.data.itemType !== "login") return
  const target = existing.data.passkeys?.find((p) => p.credentialId === credentialId)
  if (!target || target.signCount === nextSignCount) return
  const updatedPasskeys = (existing.data.passkeys ?? []).map((p) =>
    p.credentialId === credentialId ? { ...p, signCount: nextSignCount } : p,
  )
  await updateCipherInBackground(existing.id, {
    title: existing.title,
    data: { ...existing.data, passkeys: updatedPasskeys },
  }).catch(() => {})
}

export async function stageCredentialDraft(
  raw: Omit<PendingCredentialDraft, "id" | "createdAt">,
): Promise<PendingCredentialDraft | null> {
  await ensureHydrated()
  if (!inMemoryPreferences.promptToSaveLogins) return null
  if (isDomainInList(raw.url, inMemoryPreferences.neverSaveDomains)) return null
  if (!raw.password || raw.password.length < 1) return null

  let existingCipherId: string | undefined
  let isPasswordChange = raw.isPasswordChange

  if (inMemoryKeys) {
    const matches = getMatchingLoginsForUrl(raw.url)
    const exactUserMatch = matches.find(
      (m) =>
        m.cipher.data.itemType === "login" &&
        (raw.username
          ? m.cipher.data.username.toLowerCase() === raw.username.toLowerCase() ||
            (m.cipher.data.email ?? "").toLowerCase() === raw.username.toLowerCase()
          : true),
    )
    if (exactUserMatch && exactUserMatch.cipher.data.itemType === "login") {
      if (exactUserMatch.cipher.data.password === raw.password) {
        return null // Already saved with identical password
      }
      existingCipherId = exactUserMatch.cipher.id
      isPasswordChange = true
    }
  }

  // Dedupe recent identical draft for same origin + username
  inMemoryPendingDrafts = inMemoryPendingDrafts.filter(
    (d) => !(d.origin === raw.origin && d.username === raw.username),
  )

  const draft: PendingCredentialDraft = {
    ...raw,
    id: crypto.randomUUID(),
    isPasswordChange,
    existingCipherId,
    createdAt: Date.now(),
  }
  inMemoryPendingDrafts = [draft, ...inMemoryPendingDrafts].slice(0, 10)
  await browser.storage.local.set({ [STORAGE_KEYS.PENDING_DRAFTS]: inMemoryPendingDrafts })
  broadcastStateChanged()
  return draft
}

export async function getPendingDraft(draftId?: string): Promise<PendingCredentialDraft | null> {
  await ensureHydrated()
  if (!draftId) return inMemoryPendingDrafts[0] ?? null
  return inMemoryPendingDrafts.find((d) => d.id === draftId) ?? null
}

export async function dismissPendingDraft(draftId: string): Promise<void> {
  await ensureHydrated()
  inMemoryPendingDrafts = inMemoryPendingDrafts.filter((d) => d.id !== draftId)
  await browser.storage.local.set({ [STORAGE_KEYS.PENDING_DRAFTS]: inMemoryPendingDrafts })
  broadcastStateChanged()
}
