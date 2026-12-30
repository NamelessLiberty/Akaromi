import type { StoredPasskeyRecord } from "./crypto/fido2-passkey"
import type { KdfParams, StretchedKey } from "./crypto/kdf"
import type { TotpConfig } from "./crypto/totp"
import type { VaultMetaPlain } from "./crypto/key-hierarchy"

export type VaultCipherType = "LOGIN" | "NOTE" | "CARD" | "KEY" | "IDENTITY"
export type VaultRole = "owner" | "admin" | "editor" | "viewer"
export type VaultMemberStatus =
  | "invited_pending_setup"
  | "invited"
  | "accepted_awaiting_key"
  | "active"

export type UriMatchMode =
  | "BASE_DOMAIN"
  | "HOST"
  | "STARTS_WITH"
  | "EXACT"
  | "REGULAR_EXPRESSION"
  | "NEVER"

export const URI_MATCH_LABELS: Record<UriMatchMode, string> = {
  BASE_DOMAIN: "Base domain",
  HOST: "Host",
  STARTS_WITH: "Starts with",
  EXACT: "Exact",
  REGULAR_EXPRESSION: "Regex",
  NEVER: "Never",
}

export interface LoginUri {
  id: string
  uri: string
  match: UriMatchMode
}

export type CustomFieldType = "text" | "hidden" | "multiline" | "url" | "email" | "boolean"

export interface CustomField {
  id: string
  name: string
  type: CustomFieldType
  value: string
}

export interface AdditionalPassword {
  id: string
  name: string
  value: string
}

export interface DecryptedLoginData {
  itemType: "login"
  username: string
  email?: string
  password: string
  additionalPasswords?: AdditionalPassword[]
  uris: LoginUri[]
  totp?: TotpConfig
  passkeys?: StoredPasskeyRecord[]
  notes?: string
  customFields?: CustomField[]
}

export interface DecryptedNoteData {
  itemType: "note"
  notes: string
  customFields?: CustomField[]
}

export interface DecryptedCardData {
  itemType: "card"
  cardHolder: string
  cardNumber: string
  cardExp: string
  cardCvv: string
  cardPin?: string
  brand?: string
  notes?: string
  customFields?: CustomField[]
}

export type KeySubtype = "SSH" | "RSA"

export interface DecryptedKeyData {
  itemType: "key"
  keySubtype: KeySubtype
  algorithm: string
  publicKey: string
  privateKey: string
  passphrase?: string
  fingerprint: string
  comment?: string
  notes?: string
  customFields?: CustomField[]
}

export interface DecryptedIdentityData {
  itemType: "identity"
  fullName: string
  email: string
  phone: string
  address: string
  company?: string
  idNumber?: string
  notes?: string
  customFields?: CustomField[]
}

export type DecryptedCipherData =
  | DecryptedLoginData
  | DecryptedNoteData
  | DecryptedCardData
  | DecryptedKeyData
  | DecryptedIdentityData

export interface DecryptedCipherPayload {
  title: string
  data: DecryptedCipherData
}

export interface DecryptedCipher {
  id: string
  vaultId: string
  folderId: string | null
  type: VaultCipherType
  title: string
  data: DecryptedCipherData
  favorite: boolean
  pinned: boolean
  keyVersion: number
  revision: number
  lastUsedAt: string | null
  createdByUserId: string
  updatedByUserId: string
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface DecryptedFolder {
  id: string
  vaultId: string
  parentId: string | null
  name: string
  sortOrder: number
  keyVersion: number
  createdAt: string
  updatedAt: string
}

export interface VaultMemberView {
  id: string
  userId: string
  username: string
  displayName: string | null
  avatarUrl: string | null
  role: VaultRole
  status: VaultMemberStatus
  publicKey: string | null
  customMessage: string | null
  invitedAt: string
  acceptedAt: string | null
}

export interface DecryptedVault {
  id: string
  ownerId: string
  isPersonal: boolean
  meta: VaultMetaPlain
  keyVersion: number
  role: VaultRole
  vaultKey: StretchedKey
  members: VaultMemberView[]
  createdAt: string
  updatedAt: string
}

export interface IncomingVaultInvite {
  memberId: string
  vaultId: string
  role: VaultRole
  status: VaultMemberStatus
  customMessage: string | null
  invitedAt: string
  invitedBy: {
    id: string
    username: string
    displayName: string | null
    avatarUrl: string | null
  }
}

export interface AkaromiSettingsData {
  autoLockMinutes: number
  lockOnHidden: boolean
  defaultVaultId: string | null
}

export interface AccountStatusView {
  initialized: boolean
  kdfParams: KdfParams | null
  keyVersion: number | null
  publicKey: string | null
  personalVaultId: string | null
  rotatedAt: string | null
  pendingInvitesCount: number
}

export type CipherFilter =
  | "all"
  | "favorites"
  | "login"
  | "note"
  | "card"
  | "key"
  | "identity"
  | "trash"

export type VaultSortOption = "title_asc" | "title_desc" | "updated_desc" | "created_desc" | "recent_used"

export function cipherSubtypeToType(subtype: DecryptedCipherData["itemType"]): VaultCipherType {
  switch (subtype) {
    case "note":
      return "NOTE"
    case "card":
      return "CARD"
    case "key":
      return "KEY"
    case "identity":
      return "IDENTITY"
    default:
      return "LOGIN"
  }
}

export function getCipherSubtitle(cipher: DecryptedCipher): string {
  switch (cipher.data.itemType) {
    case "login":
      return cipher.data.username || cipher.data.email || cipher.data.uris[0]?.uri || "Login"
    case "card": {
      const digits = cipher.data.cardNumber.replace(/\D/g, "")
      return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : cipher.data.cardHolder || "Card"
    }
    case "key":
      return `${cipher.data.keySubtype} · ${cipher.data.algorithm}`
    case "identity":
      return cipher.data.email || cipher.data.fullName || "Identity"
    case "note":
      return cipher.data.notes.split(/\r?\n/)[0]?.slice(0, 60) || "Secure note"
  }
}

export function createEmptyCipherData(type: VaultCipherType): DecryptedCipherData {
  switch (type) {
    case "NOTE":
      return { itemType: "note", notes: "", customFields: [] }
    case "CARD":
      return {
        itemType: "card",
        cardHolder: "",
        cardNumber: "",
        cardExp: "",
        cardCvv: "",
        cardPin: "",
        brand: "",
        notes: "",
        customFields: [],
      }
    case "KEY":
      return {
        itemType: "key",
        keySubtype: "SSH",
        algorithm: "ED25519",
        publicKey: "",
        privateKey: "",
        passphrase: "",
        fingerprint: "",
        comment: "",
        notes: "",
        customFields: [],
      }
    case "IDENTITY":
      return {
        itemType: "identity",
        fullName: "",
        email: "",
        phone: "",
        address: "",
        company: "",
        idNumber: "",
        notes: "",
        customFields: [],
      }
    default:
      return {
        itemType: "login",
        username: "",
        email: "",
        password: "",
        uris: [],
        notes: "",
        passkeys: [],
        customFields: [],
      }
  }
}

export interface LoginCopyItem {
  key: string
  kind: "username" | "email" | "totp" | "password" | "extra-password"
  label: string
  value: string
}

const PASSWORD_FIELD_NAME_RE = /pass(word)?|pwd|secret|pin/i

export function getLoginCopyItems(data: DecryptedLoginData): LoginCopyItem[] {
  const items: LoginCopyItem[] = []
  if (data.username) {
    items.push({ key: "username", kind: "username", label: "Username", value: data.username })
  }
  if (data.email) {
    items.push({ key: "email", kind: "email", label: "Email", value: data.email })
  }
  if (data.totp?.secret) {
    items.push({ key: "totp", kind: "totp", label: "Code", value: "" })
  }
  if (data.password) {
    items.push({ key: "password", kind: "password", label: "Password", value: data.password })
  }
  for (const ap of data.additionalPasswords ?? []) {
    if (!ap.value) continue
    items.push({
      key: `ap-${ap.id}`,
      kind: "extra-password",
      label: ap.name || "Additional password",
      value: ap.value,
    })
  }
  for (const cf of data.customFields ?? []) {
    if (!cf.value) continue
    if (cf.type === "hidden" || PASSWORD_FIELD_NAME_RE.test(cf.name)) {
      items.push({
        key: `cf-${cf.id}`,
        kind: "extra-password",
        label: cf.name || "Password",
        value: cf.value,
      })
    }
  }
  return items
}
