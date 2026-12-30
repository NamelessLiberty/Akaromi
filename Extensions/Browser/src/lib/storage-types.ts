import type {
  AccountStatusView,
  AkaromiSettingsData,
  DecryptedCipher,
  DecryptedCipherData,
  DecryptedFolder,
  DecryptedVault,
  IncomingVaultInvite,
  VaultCipherType,
  VaultRole,
} from "@NamelessLiberty/akaromi-lib"
import type { SafeUser } from "@NamelessLiberty/eleuthia-lib/react"

export interface ExtensionPreferences {
  enableInlineAutofill: boolean
  enableCardIdentityAutofill: boolean
  autoCopyTotpOnAutofill: boolean
  promptToSaveLogins: boolean
  enablePasskeys: boolean
  showBadgeCount: boolean
  neverSaveDomains: string[]
  excludedPasskeyDomains: string[]
}

export const DEFAULT_EXTENSION_PREFERENCES: ExtensionPreferences = {
  enableInlineAutofill: true,
  enableCardIdentityAutofill: true,
  autoCopyTotpOnAutofill: true,
  promptToSaveLogins: true,
  enablePasskeys: true,
  showBadgeCount: true,
  neverSaveDomains: [],
  excludedPasskeyDomains: [],
}

export interface ServerConfig {
  serverUrl: string
  apiBaseUrl: string
  wsBaseUrl: string
}

export interface StoredAuthSession {
  serverConfig: ServerConfig
  accessToken: string
  refreshToken: string
  expiresAt: string
  user: SafeUser
}

export interface RawVaultDto {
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

export interface RawFolderDto {
  id: string
  vaultId: string
  parentId: string | null
  encryptedName: string
  sortOrder: number
  keyVersion: number
  createdAt: string
  updatedAt: string
}

export interface RawCipherDto {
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

/**
 * Zero-knowledge encrypted cache stored in `browser.storage.local`.
 * Never contains plaintext master passwords, user symmetric keys, private keys, or decrypted secrets.
 */
export interface EncryptedOfflineVaultCache {
  userId: string
  serverUrl: string
  accountStatus: AccountStatusView
  protectedSymmetricKey: string
  protectedPrivateKey: string
  publicKeySpki: string
  keyVersion: number
  rawVaults: RawVaultDto[]
  incomingInvites: IncomingVaultInvite[]
  rawFolders: RawFolderDto[]
  rawCiphers: RawCipherDto[]
  settings: AkaromiSettingsData
  lastSyncedAt: number
}

/**
 * Ephemeral unlocked key bundle kept in background memory & `browser.storage.session` only.
 * Cleared immediately on lock, logout, auto-lock alarm, or browser restart.
 */
export interface SessionUnlockedKeys {
  userId: string
  userSymmetricKeyB64: string
  privateKeyPkcs8B64: string
  publicKeySpki: string
  keyVersion: number
  lastActiveAt: number
  offlineMode: boolean
}

export interface ExtensionPinEnvelope {
  userId: string
  salt: string
  wrappedUserSymmetricKey: string
  wrappedPrivateKey?: string
  failedAttempts: number
  persisted: boolean
  cooldownUntil: number
}

export interface PendingCredentialDraft {
  id: string
  url: string
  origin: string
  hostname: string
  username: string
  email?: string
  password: string
  isPasswordChange: boolean
  existingCipherId?: string
  createdAt: number
}

export interface PendingUnlockAction {
  type: "autofill-cipher" | "open-popup" | "show-inline" | "none"
  tabId?: number
  frameId?: number
  opid?: string
  cipherId?: string
  url?: string
}

export interface PublicVaultStateSnapshot {
  isAuthenticated: boolean
  lifecycle: "loading" | "uninitialized" | "locked" | "unlocked"
  offlineMode: boolean
  lastSyncedAt: number | null
  user: SafeUser | null
  serverConfig: ServerConfig
  account: AccountStatusView | null
  settings: AkaromiSettingsData
  pinEnabled: boolean
  vaults: Array<{
    id: string
    ownerId: string
    isPersonal: boolean
    meta: DecryptedVault["meta"]
    keyVersion: number
    role: VaultRole
    vaultKeyB64: string
    members: DecryptedVault["members"]
    createdAt: string
    updatedAt: string
  }>
  incomingInvites: IncomingVaultInvite[]
  folders: DecryptedFolder[]
  ciphers: DecryptedCipher[]
  pendingDrafts: PendingCredentialDraft[]
  preferences: ExtensionPreferences
  unlockedKeys?: {
    userSymmetricKeyB64: string
    privateKeyPkcs8B64: string
    publicKeySpki: string
    keyVersion: number
  } | null
}

export interface InlineMatchItem {
  id: string
  vaultId: string
  type: VaultCipherType
  title: string
  subtitle: string
  matchTier: number
  username?: string
  email?: string
  hasUsername?: boolean
  hasEmail?: boolean
  hasPassword: boolean
  additionalPasswords?: Array<{ id: string; name: string }>
  passwordCustomFields?: Array<{ id: string; name: string }>
  hasTotp: boolean
  hasPasskey: boolean
  cardLast4?: string
  cardBrand?: string
  fullName?: string
}

export type SpecificFillTarget =
  | { kind: "username" }
  | { kind: "email" }
  | { kind: "password" }
  | { kind: "additional-password"; id: string }
  | { kind: "custom-field"; id: string }
  | { kind: "totp-current" }
  | { kind: "totp-next" }

export interface TotpPreviewPayload {
  ok: boolean
  code?: string
  nextCode?: string
  remainingSeconds?: number
  period?: number
}

export interface FillPayload {
  type: VaultCipherType
  title: string
  username?: string
  email?: string
  password?: string
  totpCode?: string
  cardHolder?: string
  cardNumber?: string
  cardExp?: string
  cardCvv?: string
  cardPin?: string
  brand?: string
  fullName?: string
  phone?: string
  address?: string
  company?: string
  idNumber?: string
  customFields?: Array<{ name: string; value: string; type: string }>
  cipherData?: DecryptedCipherData
}

export const STORAGE_KEYS = {
  AUTH_SESSION: "akaromi_auth_session_v1",
  SERVER_CONFIG: "akaromi_server_config_v1",
  OFFLINE_CACHE: "akaromi_offline_cache_v1",
  PREFERENCES: "akaromi_preferences_v1",
  PIN_ENVELOPE: "akaromi_pin_envelope_v1",
  PENDING_DRAFTS: "akaromi_pending_drafts_v1",
  SESSION_KEYS: "akaromi_session_keys_v1",
  SESSION_PENDING_UNLOCK: "akaromi_pending_unlock_v1",
  SESSION_PIN_ENVELOPE: "akaromi_session_pin_envelope_v1",
  SESSION_SEARCH_QUERY: "akaromi_session_search_query_v1",
  UI_ROUTE: "akaromi_ui_route_v1",
} as const
