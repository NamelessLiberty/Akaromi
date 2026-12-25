import type { TotpAlgorithm } from "../crypto/totp"
import type { SshAlgorithm } from "../crypto/keys"

export type VaultCipherType = "LOGIN" | "NOTE" | "CARD" | "SSH_KEY" | "IDENTITY" | "OTHER"
export type VaultItemSubtype = "login" | "note" | "card" | "ssh" | "identity" | "other"
export type VaultRepromptType = "NONE" | "REQUIRE_MASTER_PASSWORD"

export type VaultSortOption =
  | "title_asc"
  | "title_desc"
  | "favorites_first"
  | "updated_desc"
  | "updated_asc"
  | "created_desc"
  | "created_asc"
  | "recent_used"
  | "strength_asc"
  | "strength_desc"
  | "type"

export const SORT_OPTIONS: readonly { value: VaultSortOption; labelKey: string; defaultLabel: string }[] = [
  { value: "title_asc", labelKey: "sort.titleAsc", defaultLabel: "Title (A → Z)" },
  { value: "title_desc", labelKey: "sort.titleDesc", defaultLabel: "Title (Z → A)" },
  { value: "favorites_first", labelKey: "sort.favoritesFirst", defaultLabel: "Favorites first" },
  { value: "updated_desc", labelKey: "sort.updatedDesc", defaultLabel: "Recently updated" },
  { value: "updated_asc", labelKey: "sort.updatedAsc", defaultLabel: "Least recently updated" },
  { value: "created_desc", labelKey: "sort.createdDesc", defaultLabel: "Created (Newest first)" },
  { value: "created_asc", labelKey: "sort.createdAsc", defaultLabel: "Created (Oldest first)" },
  { value: "recent_used", labelKey: "sort.recentUsed", defaultLabel: "Recently used" },
  { value: "strength_asc", labelKey: "sort.strengthAsc", defaultLabel: "Password strength (Weakest first)" },
  { value: "strength_desc", labelKey: "sort.strengthDesc", defaultLabel: "Password strength (Strongest first)" },
  { value: "type", labelKey: "sort.type", defaultLabel: "Item type" },
]

export type UriMatchMode = "BASE_DOMAIN" | "HOST" | "STARTS_WITH" | "EXACT" | "REGULAR_EXPRESSION" | "NEVER"

export const DEFAULT_URI_MATCH_MODE: UriMatchMode = "HOST"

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

export interface PasswordEntry {
  id: string
  label: string
  value: string
}

export interface TotpEntry {
  secret: string
  algorithm: TotpAlgorithm
  digits: 6 | 7 | 8
  period: number
  issuer?: string
  label?: string
}

export interface PasskeyRecord {
  credentialId: string
  rpId: string
  rpName?: string
  userHandle?: string
  userName?: string
  publicKey?: string
  privateKeyEncrypted?: string
  counter: number
  transports?: string[]
  deviceType?: string
  backedUp?: boolean
  createdAt: string
}

export interface BackupCodeEntry {
  id: string
  code: string
  used: boolean
}

export type CustomFieldType =
  | "text"
  | "hidden"
  | "multiline"
  | "url"
  | "email"
  | "number"
  | "date"
  | "boolean"
  | "json"

export const CUSTOM_FIELD_TYPES: readonly { value: CustomFieldType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "hidden", label: "Hidden / Secret" },
  { value: "multiline", label: "Multiline" },
  { value: "url", label: "URL" },
  { value: "email", label: "Email" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "boolean", label: "Boolean / Toggle" },
  { value: "json", label: "JSON / Code" },
]

export interface CustomField {
  id: string
  name: string
  type: CustomFieldType
  value: string
}

export interface BaseItemFields {
  notes?: string
  customFields?: CustomField[]
}

export interface DecryptedLoginData extends BaseItemFields {
  itemType: "login"
  username: string
  email?: string
  /** True when user explicitly split Username and Email into separate fields. */
  hasSeparateEmail?: boolean
  /** Ordered list of passwords; index 0 is ALWAYS the default password. */
  passwords: PasswordEntry[]
  uris: LoginUri[]
  totp?: TotpEntry
  passkeys?: PasskeyRecord[]
  backupCodes?: BackupCodeEntry[]
}

export interface DecryptedNoteData extends BaseItemFields {
  itemType: "note"
  notes: string
}

export interface DecryptedCardData extends BaseItemFields {
  itemType: "card"
  cardHolder: string
  cardNumber: string
  cardExp: string
  cardCvv: string
  cardPin?: string
  brand?: string
}

export interface DecryptedSshKeyData extends BaseItemFields {
  itemType: "ssh"
  keyType: SshAlgorithm
  publicKey: string
  privateKey: string
  passphrase?: string
  fingerprint: string
  comment?: string
}

export interface DecryptedIdentityData extends BaseItemFields {
  itemType: "identity"
  fullName: string
  email: string
  phone: string
  address: string
  company?: string
  idNumber?: string
}

export interface DecryptedOtherData extends BaseItemFields {
  itemType: "other"
  customFields: CustomField[]
}

export type DecryptedCipherData =
  | DecryptedLoginData
  | DecryptedNoteData
  | DecryptedCardData
  | DecryptedSshKeyData
  | DecryptedIdentityData
  | DecryptedOtherData

export interface DecryptedCipher {
  id: string
  type: VaultCipherType
  title: string
  favorite: boolean
  reprompt: VaultRepromptType
  data: DecryptedCipherData
  algorithm: string
  envelopeVersion: number
  deletedAt: string | null
  lastUsedAt: string | null
  createdAt: string
  updatedAt: string
}

export function subtypeToCipherType(subtype: VaultItemSubtype): VaultCipherType {
  switch (subtype) {
    case "note":
      return "NOTE"
    case "card":
      return "CARD"
    case "ssh":
      return "SSH_KEY"
    case "identity":
      return "IDENTITY"
    case "other":
      return "OTHER"
    default:
      return "LOGIN"
  }
}

export function getDefaultPassword(cipher: DecryptedCipher): string {
  if (cipher.data.itemType !== "login") return ""
  return cipher.data.passwords[0]?.value ?? ""
}
