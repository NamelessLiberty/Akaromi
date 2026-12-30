import { browser } from "wxt/browser"
import type { StoredPasskeyRecord } from "@NamelessLiberty/akaromi-lib"
import {
  clampWebAuthnTimeout,
  compareCredentialIds,
  createFido2Credential,
  isUserVerificationRequired,
  shouldFallbackForHardwareTransports,
  signFido2Assertion,
  validateRpId,
  type Fido2CreateParams,
  type Fido2CreateResult,
  type Fido2GetParams,
  type Fido2GetResult,
} from "../lib/fido2-core"
import { isDomainInList } from "../lib/uri-matching"
import {
  appendPasskeyToCipher,
  ensureHydrated,
  getPreferences,
  getUnlockedCiphers,
  isAuthenticated,
  isVaultUnlocked,
  updatePasskeySignCount,
} from "./vault-manager"
import { closeWindowById, openPasskeyWindow } from "./window-coordinator"

export interface PasskeyCandidate {
  cipherId: string
  vaultId: string
  title: string
  credentialId: string
  rpId: string
  rpName?: string
  userName?: string
  userDisplayName?: string
}

export interface PasskeyUiSessionPayload {
  sessionId: string
  mode: "create" | "get"
  rpId: string
  rpName?: string
  origin: string
  userName?: string
  userDisplayName?: string
  userVerificationRequired: boolean
  fallbackSupported: boolean
  candidates: PasskeyCandidate[]
  excludedCredentialFound: boolean
  matchingLoginIds: string[]
}

interface ActiveFido2Session {
  sessionId: string
  requestId: string
  mode: "create" | "get"
  tabId?: number
  originWindowId?: number
  popoutWindowId?: number
  rpId: string
  params: Fido2CreateParams | Fido2GetParams
  fallbackSupported: boolean
  timeoutTimer: ReturnType<typeof setTimeout>
  resolve: (value: Fido2Response) => void
  settled: boolean
  payload: PasskeyUiSessionPayload
}

export type Fido2Response =
  | { ok: true; result: Fido2CreateResult | Fido2GetResult }
  | { ok: false; fallback: true }
  | { ok: false; errorName: string; errorMessage: string }

const sessions = new Map<string, ActiveFido2Session>()
const requestToSession = new Map<string, string>()

async function refocusOriginTab(session: ActiveFido2Session): Promise<void> {
  try {
    if (session.tabId !== undefined) {
      await browser.tabs.update(session.tabId, { active: true })
    }
    if (session.originWindowId !== undefined) {
      await browser.windows.update(session.originWindowId, { focused: true })
    }
  } catch {
    // Tab may have been closed
  }
}

function finalizeSession(session: ActiveFido2Session, response: Fido2Response, closePopout = true): void {
  if (session.settled) return
  session.settled = true
  clearTimeout(session.timeoutTimer)
  sessions.delete(session.sessionId)
  requestToSession.delete(session.requestId)
  if (closePopout && session.popoutWindowId !== undefined) {
    void closeWindowById(session.popoutWindowId)
  }
  if (!response.ok && "fallback" in response && response.fallback) {
    void refocusOriginTab(session)
  }
  session.resolve(response)
}

function findMatchingPasskeys(rpId: string, allowCredentials?: Fido2GetParams["allowCredentials"]): Array<{
  cipherId: string
  vaultId: string
  title: string
  record: StoredPasskeyRecord
}> {
  const results: Array<{ cipherId: string; vaultId: string; title: string; record: StoredPasskeyRecord }> = []
  const allowList = allowCredentials && allowCredentials.length > 0 ? allowCredentials : null

  for (const cipher of getUnlockedCiphers()) {
    if (cipher.deletedAt || cipher.data.itemType !== "login") continue
    for (const pk of cipher.data.passkeys ?? []) {
      if (pk.kind !== "software-fido2" || !pk.privateKey) continue
      if (pk.rpId.toLowerCase().trim() !== rpId.toLowerCase().trim()) continue
      if (allowList) {
        if (!allowList.some((d) => compareCredentialIds(d.id, pk.credentialId))) continue
      }
      results.push({
        cipherId: cipher.id,
        vaultId: cipher.vaultId,
        title: cipher.title,
        record: pk,
      })
    }
  }
  return results
}

function findMatchingLoginIdsForRp(rpId: string): string[] {
  const ids: string[] = []
  const target = rpId.toLowerCase().trim()
  for (const cipher of getUnlockedCiphers()) {
    if (cipher.deletedAt || cipher.data.itemType !== "login") continue
    const matchesUri = cipher.data.uris.some((u) => {
      try {
        const host = new URL(u.uri.includes("://") ? u.uri : `https://${u.uri}`).hostname.toLowerCase()
        return host === target || host.endsWith(`.${target}`)
      } catch {
        return false
      }
    })
    if (matchesUri) ids.push(cipher.id)
  }
  return ids
}

export async function handleFido2CreateRequest(params: {
  requestId: string
  createParams: Fido2CreateParams
  fallbackSupported: boolean
  tabId?: number
  windowId?: number
}): Promise<Fido2Response> {
  await ensureHydrated()
  const prefs = await getPreferences()
  if (!prefs.enablePasskeys || !isAuthenticated()) {
    return { ok: false, fallback: true }
  }
  if (isDomainInList(params.createParams.origin, prefs.excludedPasskeyDomains)) {
    return { ok: false, fallback: true }
  }

  const rpCheck = await validateRpId(params.createParams.origin, params.createParams.rp?.id)
  if (!rpCheck.ok) {
    return { ok: false, errorName: rpCheck.name, errorMessage: rpCheck.message }
  }

  const sessionId = crypto.randomUUID()
  const uvRequired = isUserVerificationRequired(params.createParams.authenticatorSelection?.userVerification)

  const excludedCredentialFound = isVaultUnlocked() && (params.createParams.excludeCredentials ?? []).some((desc) =>
    getUnlockedCiphers().some(
      (c) =>
        !c.deletedAt &&
        c.data.itemType === "login" &&
        (c.data.passkeys ?? []).some(
          (pk) => pk.rpId.toLowerCase() === rpCheck.rpId && compareCredentialIds(desc.id, pk.credentialId),
        ),
    ),
  )

  const matchingLoginIds = isVaultUnlocked() ? findMatchingLoginIdsForRp(rpCheck.rpId) : []

  const uiPayload: PasskeyUiSessionPayload = {
    sessionId,
    mode: "create",
    rpId: rpCheck.rpId,
    rpName: params.createParams.rp?.name,
    origin: params.createParams.origin,
    userName: params.createParams.user?.name,
    userDisplayName: params.createParams.user?.displayName,
    userVerificationRequired: uvRequired,
    fallbackSupported: params.fallbackSupported,
    candidates: [],
    excludedCredentialFound,
    matchingLoginIds,
  }

  return new Promise<Fido2Response>((resolve) => {
    const timeoutMs = clampWebAuthnTimeout(params.createParams.timeout, uvRequired)
    const timeoutTimer = setTimeout(() => {
      const s = sessions.get(sessionId)
      if (s) finalizeSession(s, { ok: false, errorName: "AbortError", errorMessage: "Passkey request timed out" })
    }, timeoutMs)

    const session: ActiveFido2Session = {
      sessionId,
      requestId: params.requestId,
      mode: "create",
      tabId: params.tabId,
      originWindowId: params.windowId,
      rpId: rpCheck.rpId,
      params: params.createParams,
      fallbackSupported: params.fallbackSupported,
      timeoutTimer,
      resolve,
      settled: false,
      payload: uiPayload,
    }
    sessions.set(sessionId, session)
    requestToSession.set(params.requestId, sessionId)

    void openPasskeyWindow(sessionId).then((winId) => {
      if (session.settled) {
        void closeWindowById(winId)
        return
      }
      session.popoutWindowId = winId
    })
  })
}

export async function handleFido2GetRequest(params: {
  requestId: string
  getParams: Fido2GetParams
  fallbackSupported: boolean
  tabId?: number
  windowId?: number
}): Promise<Fido2Response> {
  await ensureHydrated()
  const prefs = await getPreferences()
  if (!prefs.enablePasskeys || !isAuthenticated()) {
    return { ok: false, fallback: true }
  }
  if (isDomainInList(params.getParams.origin, prefs.excludedPasskeyDomains)) {
    return { ok: false, fallback: true }
  }

  // Immediate native fallback when RP explicitly requires hardware security key transports (USB/NFC/BLE)
  if (shouldFallbackForHardwareTransports(params.getParams.allowCredentials)) {
    return { ok: false, fallback: true }
  }

  const rpCheck = await validateRpId(params.getParams.origin, params.getParams.rpId)
  if (!rpCheck.ok) {
    return { ok: false, errorName: rpCheck.name, errorMessage: rpCheck.message }
  }

  const unlocked = isVaultUnlocked()
  const matches = unlocked ? findMatchingPasskeys(rpCheck.rpId, params.getParams.allowCredentials) : []

  // Per design: if unlocked and 0 matching passkeys, silently fall back to native browser/OS WebAuthn
  if (unlocked && matches.length === 0) {
    return { ok: false, fallback: true }
  }

  const sessionId = crypto.randomUUID()
  const uvRequired = isUserVerificationRequired(params.getParams.userVerification)

  const uiPayload: PasskeyUiSessionPayload = {
    sessionId,
    mode: "get",
    rpId: rpCheck.rpId,
    origin: params.getParams.origin,
    userVerificationRequired: uvRequired,
    fallbackSupported: params.fallbackSupported,
    candidates: matches.map((m) => ({
      cipherId: m.cipherId,
      vaultId: m.vaultId,
      title: m.title,
      credentialId: m.record.credentialId,
      rpId: m.record.rpId,
      rpName: m.record.rpName,
      userName: m.record.userName,
      userDisplayName: m.record.userDisplayName,
    })),
    excludedCredentialFound: false,
    matchingLoginIds: [],
  }

  return new Promise<Fido2Response>((resolve) => {
    const timeoutMs = clampWebAuthnTimeout(params.getParams.timeout, uvRequired)
    const timeoutTimer = setTimeout(() => {
      const s = sessions.get(sessionId)
      if (s) finalizeSession(s, { ok: false, errorName: "AbortError", errorMessage: "Passkey request timed out" })
    }, timeoutMs)

    const session: ActiveFido2Session = {
      sessionId,
      requestId: params.requestId,
      mode: "get",
      tabId: params.tabId,
      originWindowId: params.windowId,
      rpId: rpCheck.rpId,
      params: params.getParams,
      fallbackSupported: params.fallbackSupported,
      timeoutTimer,
      resolve,
      settled: false,
      payload: uiPayload,
    }
    sessions.set(sessionId, session)
    requestToSession.set(params.requestId, sessionId)

    void openPasskeyWindow(sessionId).then((winId) => {
      if (session.settled) {
        void closeWindowById(winId)
        return
      }
      session.popoutWindowId = winId
    })
  })
}

export function abortFido2ByRequestId(requestId: string): void {
  const sessionId = requestToSession.get(requestId)
  if (!sessionId) return
  const session = sessions.get(sessionId)
  if (session) {
    finalizeSession(session, { ok: false, errorName: "AbortError", errorMessage: "Request aborted by page" })
  }
}

export function handlePasskeyWindowClosed(sessionId: string): void {
  const session = sessions.get(sessionId)
  if (!session) return
  // Closing the window triggers fallback to native browser/hardware passkey if supported
  if (session.fallbackSupported) {
    finalizeSession(session, { ok: false, fallback: true }, false)
  } else {
    finalizeSession(session, { ok: false, errorName: "NotAllowedError", errorMessage: "Passkey request cancelled" }, false)
  }
}

export function getPasskeySessionPayload(sessionId: string): PasskeyUiSessionPayload | null {
  const session = sessions.get(sessionId)
  if (!session) return null

  // Refresh candidates dynamically after user unlocks vault inside the passkey window
  if (isVaultUnlocked()) {
    if (session.mode === "get") {
      const getParams = session.params as Fido2GetParams
      const matches = findMatchingPasskeys(session.rpId, getParams.allowCredentials)
      session.payload.candidates = matches.map((m) => ({
        cipherId: m.cipherId,
        vaultId: m.vaultId,
        title: m.title,
        credentialId: m.record.credentialId,
        rpId: m.record.rpId,
        rpName: m.record.rpName,
        userName: m.record.userName,
        userDisplayName: m.record.userDisplayName,
      }))
    } else {
      const createParams = session.params as Fido2CreateParams
      session.payload.matchingLoginIds = findMatchingLoginIdsForRp(session.rpId)
      session.payload.excludedCredentialFound = (createParams.excludeCredentials ?? []).some((desc) =>
        getUnlockedCiphers().some(
          (c) =>
            !c.deletedAt &&
            c.data.itemType === "login" &&
            (c.data.passkeys ?? []).some(
              (pk) => pk.rpId.toLowerCase() === session.rpId && compareCredentialIds(desc.id, pk.credentialId),
            ),
        ),
      )
    }
  }
  return session.payload
}

export async function confirmFido2Create(input: {
  sessionId: string
  vaultId: string
  folderId: string | null
  existingCipherId?: string
  title?: string
  userVerified: boolean
}): Promise<{ ok: boolean; error?: string }> {
  const session = sessions.get(input.sessionId)
  if (!session || session.mode !== "create") return { ok: false, error: "Session expired" }
  const createParams = session.params as Fido2CreateParams

  try {
    const { record, response } = await createFido2Credential({
      request: createParams,
      rpId: session.rpId,
      userVerified: input.userVerified,
    })

    await appendPasskeyToCipher({
      record,
      vaultId: input.vaultId,
      folderId: input.folderId,
      existingCipherId: input.existingCipherId,
      title: input.title,
      origin: createParams.origin,
    })

    finalizeSession(session, { ok: true, result: response })
    return { ok: true }
  } catch (err) {
    const e = err instanceof Error ? err : new Error("Failed to create passkey")
    finalizeSession(session, { ok: false, errorName: e.name || "OperationError", errorMessage: e.message })
    return { ok: false, error: e.message }
  }
}

export async function confirmFido2Get(input: {
  sessionId: string
  cipherId: string
  credentialId: string
  userVerified: boolean
}): Promise<{ ok: boolean; error?: string }> {
  const session = sessions.get(input.sessionId)
  if (!session || session.mode !== "get") return { ok: false, error: "Session expired" }
  const getParams = session.params as Fido2GetParams

  const cipher = getUnlockedCiphers().find((c) => c.id === input.cipherId && !c.deletedAt)
  if (!cipher || cipher.data.itemType !== "login") {
    return { ok: false, error: "Selected login item not found" }
  }
  const record = (cipher.data.passkeys ?? []).find((p) => compareCredentialIds(p.credentialId, input.credentialId))
  if (!record) {
    return { ok: false, error: "Passkey credential not found" }
  }

  try {
    const { nextSignCount, response } = await signFido2Assertion({
      request: getParams,
      rpId: session.rpId,
      record,
      userVerified: input.userVerified,
    })
    void updatePasskeySignCount(cipher.id, record.credentialId, nextSignCount)
    finalizeSession(session, { ok: true, result: response })
    return { ok: true }
  } catch (err) {
    const e = err instanceof Error ? err : new Error("Failed to sign assertion")
    finalizeSession(session, { ok: false, errorName: e.name || "OperationError", errorMessage: e.message })
    return { ok: false, error: e.message }
  }
}

export function requestFido2Fallback(sessionId: string): void {
  const session = sessions.get(sessionId)
  if (!session) return
  finalizeSession(session, { ok: false, fallback: true })
}

export function cancelFido2Session(sessionId: string, errorMessage?: string): void {
  const session = sessions.get(sessionId)
  if (!session) return
  finalizeSession(session, {
    ok: false,
    errorName: "NotAllowedError",
    errorMessage: errorMessage ?? "The operation was cancelled by the user.",
  })
}
