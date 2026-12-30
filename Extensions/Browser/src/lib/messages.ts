import { browser } from "wxt/browser"
import type { ExtensionPreferences, FillPayload, InlineMatchItem, PendingCredentialDraft, PublicVaultStateSnapshot, ServerConfig, SpecificFillTarget, TotpPreviewPayload } from "./storage-types"

export type BgMessage =
  | { action: "GET_SNAPSHOT"; includeKeys?: boolean }
  | { action: "SET_SERVER_URL"; serverUrl: string }
  | { action: "PROBE_SERVER_URL"; serverUrl: string }
  | { action: "AUTH_SESSION_SAVED"; session: unknown }
  | { action: "AUTH_LOGOUT" }
  | { action: "ACCOUNT_INITIALIZED"; payload: { accountStatus: unknown; protectedSymmetricKey: string; protectedPrivateKey: string; publicKeySpki: string; keyVersion: number; unlocked: { userSymmetricKeyB64: string; privateKeyPkcs8B64: string; publicKeySpki: string; keyVersion: number } } }
  | { action: "UNLOCK_WITH_PASSWORD"; masterPassword: string }
  | { action: "UNLOCK_WITH_PIN"; pin: string }
  | { action: "SETUP_PIN"; pin: string; persistAcrossReloads: boolean }
  | { action: "DISABLE_PIN" }
  | { action: "LOCK_VAULT" }
  | { action: "SYNC_VAULT"; force?: boolean }
  | { action: "CLEAR_OFFLINE_CACHE" }
  | { action: "UPDATE_PREFERENCES"; patch: Partial<ExtensionPreferences> }
  | { action: "NEVER_SAVE_DOMAIN"; domain: string }
  | { action: "EXCLUDE_PASSKEY_DOMAIN"; domain: string }
  | { action: "PING_ACTIVITY" }
  | { action: "COPY_TO_CLIPBOARD"; text: string }
  | { action: "GET_INLINE_MATCHES"; url: string; fieldKind: "login" | "new-password" | "totp" | "card" | "identity"; query?: string }
  | { action: "GET_FILL_PAYLOAD"; cipherId: string; url: string; autoCopyTotp?: boolean }
  | { action: "GET_SPECIFIC_FILL_VALUE"; cipherId: string; url: string; target: SpecificFillTarget }
  | { action: "GET_TOTP_PREVIEW"; cipherId: string }
  | { action: "PERFORM_AUTOFILL_ACTIVE_TAB"; cipherId: string; tabId?: number }
  | { action: "GENERATE_QUICK_PASSWORD"; options?: { length?: number; passphrase?: boolean } }
  | { action: "OPEN_UNLOCK_WINDOW"; pendingAction?: unknown }
  | { action: "OPEN_ADD_LOGIN_FROM_PAGE"; url: string }
  | { action: "OPEN_SIDE_PANEL" }
  | { action: "OPEN_FULL_TAB"; route?: string }
  | { action: "SUBMIT_CREDENTIAL_DETECTED"; draft: Omit<PendingCredentialDraft, "id" | "createdAt"> }
  | { action: "GET_PENDING_DRAFT"; draftId?: string }
  | { action: "DISMISS_PENDING_DRAFT"; draftId: string }
  | { action: "SAVE_PENDING_DRAFT"; draftId: string; vaultId: string; folderId: string | null; title: string; username: string; password: string; uri: string; updateCipherId?: string }
  | { action: "GET_ACTIVE_TAB_INFO" }
  | { action: "FIDO2_CREATE_REQUEST"; requestId: string; params: unknown; fallbackSupported: boolean }
  | { action: "FIDO2_GET_REQUEST"; requestId: string; params: unknown; fallbackSupported: boolean }
  | { action: "FIDO2_ABORT_REQUEST"; requestId: string }
  | { action: "FIDO2_SESSION_CONNECT"; sessionId: string }
  | { action: "FIDO2_SESSION_CONFIRM_CREATE"; sessionId: string; vaultId: string; folderId: string | null; existingCipherId?: string; title?: string; userVerified: boolean }
  | { action: "FIDO2_SESSION_CONFIRM_GET"; sessionId: string; cipherId: string; credentialId: string; userVerified: boolean }
  | { action: "FIDO2_SESSION_FALLBACK"; sessionId: string }
  | { action: "FIDO2_SESSION_CANCEL"; sessionId: string; errorMessage?: string }
  | { action: "GET_SUBFRAME_OFFSET"; childSrc?: string }

export async function sendBgMessage<T = unknown>(message: BgMessage): Promise<T> {
  return (await browser.runtime.sendMessage(message)) as T
}

export type SnapshotResponse = PublicVaultStateSnapshot
export type InlineMatchesResponse = {
  locked: boolean
  enabled: boolean
  matches: InlineMatchItem[]
  matchCount: number
}
export type FillPayloadResponse = {
  ok: boolean
  payload?: FillPayload
  error?: string
  httpDowngrade?: boolean
  copiedTotp?: boolean
}
export type SpecificFillValueResponse = {
  ok: boolean
  value?: string
  error?: string
  httpDowngrade?: boolean
}
export type { TotpPreviewPayload }
export type ServerProbeResponse = {
  ok: boolean
  config: ServerConfig
  error?: string
}
