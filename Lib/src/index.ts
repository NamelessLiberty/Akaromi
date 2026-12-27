export { generatePasswords, generatePassphrases, scorePasswordStrength, BATCH_SIZES, DEFAULT_PASSWORD_OPTIONS, DEFAULT_PASSPHRASE_OPTIONS, PASSPHRASE_SEPARATOR_PRESETS } from "./crypto/generators"
export type { BatchSize, GeneratedSecretResult, PassphraseCasing, PassphraseGeneratorOptions, PasswordGeneratorOptions } from "./crypto/generators"
export {
  generatePqeKeypair,
  wrapPqePrivateKey,
  unwrapPqePrivateKey,
  encryptVaultPayload,
  decryptVaultPayload,
  encryptVaultObject,
  decryptVaultObject,
  calculatePublicKeyFingerprint,
  PQE_ALGORITHM,
  PQE_ENVELOPE_PREFIX,
  PQE_ENVELOPE_VERSION,
} from "./crypto/pqe"
export { validatePin, wrapSecretKeyWithPin, unwrapSecretKeyWithPin, MAX_PIN_ATTEMPTS } from "./crypto/pin-vault"
export { randomInt, shuffleInPlace, zeroize, bytesToBase64, base64ToBytes, bytesToBase64Url, base64UrlToBytes, bytesToHex, hexToBytes } from "./crypto/csprng"
export { encodeBase64Utf8, decodeBase64Utf8, encodeBase64Bytes, decodeBase64ToBytes } from "./crypto/base64"
export { base32Decode, generateHotpFromBytes, generateTotpFromBytes, generateTotpCode, generateTotpCodePair, getTotpRemainingSeconds, parseOtpAuthUri, buildOtpAuthUri } from "./crypto/totp"
export { syncClockOffset, getSyncedNowMs, getClockOffsetMs, setClockOffsetMs, getLastClockSyncMs } from "./crypto/clock-sync"
export type { TotpAlgorithm, TotpConfig, TotpCodePair } from "./crypto/totp"
export { generateRsaKeypair, generatePqeBundle, generateSshKeypair, sha256Fingerprint } from "./crypto/keys"
export type { GeneratedRsaKeypair, GeneratedPqeBundle, GeneratedSshKeypair, PqeDsaAlgorithm, PqeKemAlgorithm, RsaBitLength, SshAlgorithm } from "./crypto/keys"
export { buildUnencryptedJsonExport, buildLoginCsvExport, buildEncryptedExport, decryptAkaromiExport, sanitizeCsvCell, EXPORT_FORMAT_UNENCRYPTED, EXPORT_FORMAT_ENCRYPTED } from "./crypto/export-envelope"

export { SORT_OPTIONS, DEFAULT_URI_MATCH_MODE, URI_MATCH_LABELS, CUSTOM_FIELD_TYPES, subtypeToCipherType, getDefaultPassword } from "./vault/types"
export type * from "./vault/types"
export { matchUri, validateSafeRegex, getBaseDomain, extractDomain } from "./vault/uri-match"
export { sortCiphers } from "./vault/sort"
export { parseSearchQuery, combineSearchFilters, filterCiphersBySearch, VAULT_SEARCH_TOKENS } from "./vault/search"
export { parseImportInput, detectImportSource } from "./vault/importers"
export type { ImportedItemDraft, ImportSource, ParseImportResult } from "./vault/importers"
export { OPENSSL_PRESETS } from "./vault/openssl"
export { loadPreferences, savePreferences, broadcastVaultLock, DEFAULT_PREFERENCES, MASK_STYLE_OPTIONS } from "./preferences"
export type { AkaromiPreferences } from "./preferences"
export { akaromiI18n, useAkaromiI18n } from "./i18n"

export { PasswordGeneratorTool } from "./components/tools/PasswordGeneratorTool"
export { PassphraseGeneratorTool } from "./components/tools/PassphraseGeneratorTool"
export { Base64Tool } from "./components/tools/Base64Tool"
export { RsaKeyGenTool } from "./components/tools/RsaKeyGenTool"
export { PqeKeyGenTool } from "./components/tools/PqeKeyGenTool"
export { OpenSslTool } from "./components/tools/OpenSslTool"
export { SshKeyGenTool } from "./components/tools/SshKeyGenTool"
export { HashTool } from "./components/tools/HashTool"

export { VaultProvider, useVault } from "./components/vault/VaultContext"
export { VaultWorkspace } from "./components/vault/VaultWorkspace"
export type { VaultFilter } from "./components/vault/VaultWorkspace"
export { VaultUnlockView } from "./components/vault/VaultUnlockView"
export { CipherDetailView } from "./components/vault/CipherDetailView"
export { CipherEditorModal } from "./components/vault/CipherEditorModal"
export { GeneratorModal } from "./components/vault/GeneratorModal"
export { ImportExportView } from "./components/vault/ImportExportView"
export { TotpLiveViewer, TotpEditor } from "./components/vault/TotpWidget"
export { PasskeySection } from "./components/vault/PasskeySection"
export { BackupCodesSection } from "./components/vault/BackupCodesSection"
export { CustomFieldsEditor, CustomFieldsViewer } from "./components/vault/CustomFieldsSection"

export { elysia, eleuthia, createAkaromiTreaty, createEleuthiaTreaty, getEdenErrorMessage } from "./elysia"
export type { AkaromiTreatyClient } from "./elysia"
export type { App as AkaromiApp } from "../../Elysia/src/app"
