"use client"

import * as React from "react"
import { useEleuthia } from "@NamelessLiberty/eleuthia-lib/react"
import { toast } from "@NamelessLiberty/hephaestus"
import { eleuthia, elysia, getEdenErrorMessage } from "../../elysia"
import { syncClockOffset } from "../../crypto/clock-sync"
import { zeroize } from "../../crypto/csprng"
import {
  deletePinRecord,
  getPinRecord,
  MAX_PIN_ATTEMPTS,
  savePinRecord,
  saveVaultMetaRecord,
  unwrapSecretKeyWithPin,
  validatePin,
  wipeAllLocalVaultData,
  wrapSecretKeyWithPin,
} from "../../crypto/pin-vault"
import {
  calculatePublicKeyFingerprint,
  decryptVaultObject,
  decryptVaultPayload,
  encryptVaultObject,
  encryptVaultPayload,
  generatePqeKeypair,
  PQE_ALGORITHM,
  PQE_ENVELOPE_VERSION,
  unwrapPqePrivateKey,
  wrapPqePrivateKey,
} from "../../crypto/pqe"
import type { VaultAadContext, WrapKeyAadContext } from "../../crypto/pqe"
import {
  broadcastVaultLock,
  DEFAULT_PREFERENCES,
  loadPreferences,
  LOCK_CHANNEL_NAME,
  savePreferences,
} from "../../preferences"
import type { AkaromiPreferences, PreferencesEventDetail } from "../../preferences"
import type {
  DecryptedCipher,
  DecryptedCipherData,
  VaultCipherType,
  VaultRepromptType,
  VaultSortOption,
} from "../../vault/types"
import type { ImportedItemDraft } from "../../vault/importers"

export type VaultKeyStatus = "loading" | "error" | "missing" | "present"

export interface VaultContextValue {
  userId: string | null
  isAuthLoading: boolean
  isAuthenticated: boolean
  hasServerKeys: boolean
  keyStatus: VaultKeyStatus
  keyError: string | null
  retryKeyFetch: () => void
  isCheckingKeys: boolean
  isUnlocked: boolean
  isLoading: boolean
  error: string | null
  fingerprint: string | null
  ciphers: DecryptedCipher[]
  preferences: AkaromiPreferences
  updatePreferences: (next: AkaromiPreferences) => Promise<void>
  sortOption: VaultSortOption
  setSortOption: (opt: VaultSortOption) => void
  pinAvailable: boolean
  pinRemainingAttempts: number
  pinLocked: boolean
  initializeKeys: (password: string) => Promise<{ ok: boolean; error?: string }>
  unlockWithPassword: (password: string) => Promise<{ ok: boolean; error?: string }>
  unlockWithPin: (pin: string) => Promise<{ ok: boolean; error?: string; loggedOut?: boolean }>
  verifyMasterPassword: (password: string) => Promise<boolean>
  setupPin: (pin: string) => Promise<{ ok: boolean; error?: string }>
  disablePin: () => Promise<void>
  lockVault: (broadcast?: boolean) => void
  refreshVault: () => Promise<void>
  copySensitiveText: (text: string, label?: string, durationMs?: number) => Promise<void>
  createCipher: (input: {
    type: VaultCipherType
    title: string
    favorite?: boolean
    reprompt?: VaultRepromptType
    data: DecryptedCipherData
  }) => Promise<DecryptedCipher | null>
  updateCipher: (
    id: string,
    input: {
      type?: VaultCipherType
      title?: string
      favorite?: boolean
      reprompt?: VaultRepromptType
      data?: DecryptedCipherData
    }
  ) => Promise<boolean>
  deleteCipher: (id: string, permanent?: boolean) => Promise<boolean>
  restoreCipher: (id: string) => Promise<boolean>
  toggleFavorite: (id: string) => Promise<boolean>
  batchDelete: (ids: readonly string[], permanent?: boolean) => Promise<number>
  batchRestore: (ids: readonly string[]) => Promise<number>
  batchSetFavorite: (ids: readonly string[], favorite: boolean) => Promise<number>
  markUsed: (id: string) => void
  emptyTrash: () => Promise<boolean>
  importDrafts: (
    drafts: readonly ImportedItemDraft[],
    duplicateMode: "skip" | "keep" | "update",
    onProgress?: (done: number, total: number) => void
  ) => Promise<{ imported: number; updated: number; skipped: number }>
}

const VaultContext = React.createContext<VaultContextValue | null>(null)
const SORT_STORAGE_KEY = "akaromi:sort-option"

export function VaultProvider({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, isLoading: isAuthLoading, refresh: refreshAuth } = useEleuthia()
  const userId = user?.id ?? null

  const secretKeyRef = React.useRef<Uint8Array | null>(null)
  const publicKeyRef = React.useRef<string | null>(null)
  const keyVersionRef = React.useRef<number | null>(null)
  const clipboardTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastCopiedSecretRef = React.useRef<string | null>(null)
  const sessionGenRef = React.useRef(0)
  const prevUserIdRef = React.useRef<string | null>(userId)
  const userIdRef = React.useRef<string | null>(userId)
  userIdRef.current = userId

  const [keyStatus, setKeyStatus] = React.useState<VaultKeyStatus>("loading")
  const [keyError, setKeyError] = React.useState<string | null>(null)
  const [keyFetchNonce, setKeyFetchNonce] = React.useState(0)
  const hasServerKeys = keyStatus === "present"
  const [isCheckingKeys, setIsCheckingKeys] = React.useState(false)
  const [isUnlocked, setIsUnlocked] = React.useState(false)
  const [isLoading, setIsLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [fingerprint, setFingerprint] = React.useState<string | null>(null)
  const [ciphers, setCiphers] = React.useState<DecryptedCipher[]>([])
  const [preferences, setPreferences] = React.useState<AkaromiPreferences>(DEFAULT_PREFERENCES)
  const [sortOption, setSortOptionState] = React.useState<VaultSortOption>("title_asc")
  const [pinAvailable, setPinAvailable] = React.useState(false)
  const [pinRemainingAttempts, setPinRemainingAttempts] = React.useState(MAX_PIN_ATTEMPTS)
  const [pinLocked, setPinLocked] = React.useState(false)
  const [encryptedPrivateKey, setEncryptedPrivateKey] = React.useState<string | null>(null)

  const buildCipherAad = React.useCallback(
    (uid: string, field: "title" | "data", keyVersion: number | null): VaultAadContext => ({
      userId: uid,
      field,
      keyVersion: keyVersion ?? 1,
    }),
    []
  )

  const buildWrapAad = React.useCallback(
    (uid: string, keyVersion: number | null): WrapKeyAadContext => ({
      userId: uid,
      keyVersion: keyVersion ?? 1,
    }),
    []
  )

  const clearClipboardIfOwned = React.useCallback((expectedSecret: string | null) => {
    if (!expectedSecret) return
    if (typeof navigator === "undefined" || !navigator.clipboard) return
    void navigator.clipboard
      .readText()
      .then((current) => {
        if (current === expectedSecret) {
          return navigator.clipboard.writeText("")
        }
      })
      .catch(() => {
        return navigator.clipboard.writeText("").catch(() => undefined)
      })
  }, [])

  React.useEffect(() => {
    setPreferences(userId ? loadPreferences(userId) : DEFAULT_PREFERENCES)
    try {
      const savedSort = window.localStorage.getItem(SORT_STORAGE_KEY) as VaultSortOption | null
      if (savedSort) setSortOptionState(savedSort)
    } catch {
      // Ignore storage errors
    }
    const onPrefsEvent = (e: Event) => {
      const detail = (e as CustomEvent<PreferencesEventDetail | AkaromiPreferences>).detail
      if (!detail) return
      if ("preferences" in detail && "userId" in detail) {
        if (!userIdRef.current || detail.userId !== userIdRef.current) return
        setPreferences(detail.preferences)
      }
    }
    window.addEventListener("akaromi:preferences-updated", onPrefsEvent)
    return () => window.removeEventListener("akaromi:preferences-updated", onPrefsEvent)
  }, [userId])

  const lockVault = React.useCallback(
    (shouldBroadcast = true) => {
      sessionGenRef.current += 1
      if (secretKeyRef.current) {
        zeroize(secretKeyRef.current)
        secretKeyRef.current = null
      }
      if (clipboardTimerRef.current) {
        clearTimeout(clipboardTimerRef.current)
        clipboardTimerRef.current = null
        const expected = lastCopiedSecretRef.current
        lastCopiedSecretRef.current = null
        clearClipboardIfOwned(expected)
      } else {
        lastCopiedSecretRef.current = null
      }
      setIsUnlocked(false)
      setIsLoading(false)
      setCiphers([])
      setError(null)
      if (shouldBroadcast) broadcastVaultLock()
    },
    [clearClipboardIfOwned]
  )

  const retryKeyFetch = React.useCallback(() => {
    setKeyStatus("loading")
    setKeyError(null)
    setKeyFetchNonce((n) => n + 1)
  }, [])

  // Cross-tab lock & preference sync via BroadcastChannel + storage event
  React.useEffect(() => {
    if (typeof window === "undefined") return
    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(LOCK_CHANNEL_NAME)
      channel.onmessage = (ev) => {
        const msg = ev.data as { type?: string; userId?: string | null; preferences?: AkaromiPreferences }
        if (msg?.type === "lock") {
          lockVault(false)
        } else if (msg?.type === "preferences" && msg.preferences) {
          if (!userIdRef.current || msg.userId !== userIdRef.current) return
          setPreferences(msg.preferences)
        }
      }
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === "akaromi:last-lock") lockVault(false)
    }
    window.addEventListener("storage", onStorage)
    return () => {
      channel?.close()
      window.removeEventListener("storage", onStorage)
    }
  }, [lockVault])

  // Check server PQE keys + PIN status + server settings when signed in
  React.useEffect(() => {
    const userChanged = prevUserIdRef.current !== userId
    if (userChanged) {
      prevUserIdRef.current = userId
      lockVault(false)
      publicKeyRef.current = null
      keyVersionRef.current = null
      setEncryptedPrivateKey(null)
      setFingerprint(null)
      setKeyStatus("loading")
      setKeyError(null)
      setPinAvailable(false)
      setPinRemainingAttempts(MAX_PIN_ATTEMPTS)
      setPinLocked(false)
      setPreferences(userId ? loadPreferences(userId) : DEFAULT_PREFERENCES)
    }

    if (!isAuthenticated || !userId) {
      lockVault(false)
      publicKeyRef.current = null
      keyVersionRef.current = null
      setEncryptedPrivateKey(null)
      setFingerprint(null)
      setKeyStatus("loading")
      setKeyError(null)
      setPinAvailable(false)
      setPinRemainingAttempts(MAX_PIN_ATTEMPTS)
      setPinLocked(false)
      setPreferences(DEFAULT_PREFERENCES)
      setIsCheckingKeys(false)
      return
    }

    let cancelled = false
    const fetchUserId = userId
    const gen = sessionGenRef.current
    setIsCheckingKeys(true)
    setKeyStatus("loading")
    setKeyError(null)
    Promise.allSettled([
      elysia.akaromi.encryption.keys.get(),
      getPinRecord(fetchUserId),
      elysia.akaromi.pin.status.get(),
      elysia.akaromi.settings.get(),
    ])
      .then(([keysRes, localPinRes, pinStatusRes, settingsRes]) => {
        if (cancelled || userIdRef.current !== fetchUserId || gen !== sessionGenRef.current) return

        if (keysRes.status === "fulfilled" && !keysRes.value.error && keysRes.value.data && "pqePublicKey" in keysRes.value.data) {
          const keysData = keysRes.value.data
          if (keysData.pqePublicKey && keysData.pqeEncryptedPrivateKey) {
            const resolvedVersion = keysData.pqeKeyVersion ?? 1
            publicKeyRef.current = keysData.pqePublicKey
            keyVersionRef.current = resolvedVersion
            setEncryptedPrivateKey(keysData.pqeEncryptedPrivateKey)
            setFingerprint(calculatePublicKeyFingerprint(keysData.pqePublicKey))
            setKeyStatus("present")
            setKeyError(null)
            void saveVaultMetaRecord({
              userId: fetchUserId,
              publicKey: keysData.pqePublicKey,
              encryptedPrivateKey: keysData.pqeEncryptedPrivateKey,
              algorithm: PQE_ALGORITHM,
              keyVersion: resolvedVersion,
              lastUnlockedAt: null,
              updatedAt: Date.now(),
            })
          } else if (keysData.pqePublicKey === null && keysData.pqeEncryptedPrivateKey === null) {
            publicKeyRef.current = null
            keyVersionRef.current = null
            setEncryptedPrivateKey(null)
            setFingerprint(null)
            setKeyStatus("missing")
            setKeyError(null)
          } else {
            publicKeyRef.current = null
            keyVersionRef.current = null
            setEncryptedPrivateKey(null)
            setFingerprint(null)
            setKeyStatus("error")
            setKeyError("Server returned incomplete encryption key metadata.")
          }
        } else {
          publicKeyRef.current = null
          keyVersionRef.current = null
          setEncryptedPrivateKey(null)
          setFingerprint(null)
          setKeyStatus("error")
          setKeyError(
            keysRes.status === "fulfilled"
              ? getEdenErrorMessage(keysRes.value.error, "Unable to verify vault encryption keys.")
              : "Unable to reach the server to verify vault encryption keys."
          )
        }

        const localPin = localPinRes.status === "fulfilled" ? localPinRes.value : null
        setPinAvailable(Boolean(localPin))
        const localFailed = Math.max(0, localPin?.failedAttempts ?? 0)
        const localRemaining = Math.max(0, MAX_PIN_ATTEMPTS - localFailed)
        const pinData = pinStatusRes.status === "fulfilled" && !pinStatusRes.value.error ? pinStatusRes.value.data : null
        if (pinData) {
          setPinRemainingAttempts(Math.min(pinData.remainingAttempts, localRemaining))
          setPinLocked(Boolean(pinData.locked) || localFailed >= MAX_PIN_ATTEMPTS)
        } else {
          setPinRemainingAttempts(localRemaining)
          setPinLocked(localFailed >= MAX_PIN_ATTEMPTS)
        }

        const settingsData = settingsRes.status === "fulfilled" && !settingsRes.value.error ? settingsRes.value.data : null
        if (settingsData?.settings) {
          const normalized = settingsData.settings as AkaromiPreferences
          setPreferences(normalized)
          savePreferences(normalized, fetchUserId)
        }
      })
      .finally(() => {
        if (!cancelled && userIdRef.current === fetchUserId && gen === sessionGenRef.current) {
          setIsCheckingKeys(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [isAuthenticated, userId, lockVault, keyFetchNonce])

  // Inactivity auto-lock
  React.useEffect(() => {
    if (!isUnlocked || preferences.autoLockMinutes <= 0) return
    let timer: ReturnType<typeof setTimeout>
    const reset = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        lockVault(true)
        toast.info("Vault locked due to inactivity")
      }, preferences.autoLockMinutes * 60_000)
    }
    reset()
    const events = ["pointerdown", "keydown", "mousemove", "touchstart", "scroll"] as const
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }))
    return () => {
      clearTimeout(timer)
      events.forEach((ev) => window.removeEventListener(ev, reset))
    }
  }, [isUnlocked, preferences.autoLockMinutes, lockVault])

  // Wipe key material on page unload
  React.useEffect(() => {
    const onUnload = () => {
      if (secretKeyRef.current) {
        zeroize(secretKeyRef.current)
        secretKeyRef.current = null
      }
    }
    window.addEventListener("beforeunload", onUnload)
    return () => window.removeEventListener("beforeunload", onUnload)
  }, [])

  const loadAndDecryptCiphers = React.useCallback(async () => {
    const sk = secretKeyRef.current
    const activeUserId = userIdRef.current
    const activeKeyVersion = keyVersionRef.current
    if (!sk || !activeUserId) return
    const gen = sessionGenRef.current
    setIsLoading(true)
    setError(null)
    try {
      void syncClockOffset(async () => {
        const res = await elysia.akaromi.time.get()
        return res.data && typeof res.data.serverTimeMs === "number" ? res.data.serverTimeMs : null
      }).catch(() => 0)
      const { data, error: listError } = await elysia.akaromi.ciphers.get()
      if (gen !== sessionGenRef.current) return
      if (listError || !data) throw new Error(getEdenErrorMessage(listError, "Failed to load vault items."))
      const titleAad = buildCipherAad(activeUserId, "title", activeKeyVersion)
      const dataAad = buildCipherAad(activeUserId, "data", activeKeyVersion)
      const decrypted: DecryptedCipher[] = []
      for (const row of data.ciphers) {
        if (gen !== sessionGenRef.current) return
        try {
          const title = await decryptVaultPayload(row.encryptedTitle, sk, titleAad)
          const payload = await decryptVaultObject<DecryptedCipherData>(row.encryptedData, sk, dataAad)
          if (gen !== sessionGenRef.current) return
          decrypted.push({
            id: row.id,
            type: row.type as VaultCipherType,
            title,
            favorite: row.favorite,
            reprompt: row.reprompt as VaultRepromptType,
            data: payload,
            algorithm: row.algorithm,
            envelopeVersion: row.envelopeVersion,
            deletedAt: row.deletedAt,
            lastUsedAt: row.lastUsedAt,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          })
        } catch {
          // Skip items encrypted with a different key version
        }
      }
      if (gen !== sessionGenRef.current) return
      setCiphers(decrypted)
    } catch (err) {
      if (gen !== sessionGenRef.current) return
      setError(err instanceof Error ? err.message : "Failed to load vault items.")
    } finally {
      if (gen === sessionGenRef.current) setIsLoading(false)
    }
  }, [buildCipherAad])

  const initializeKeys = async (password: string): Promise<{ ok: boolean; error?: string }> => {
    if (!userId) return { ok: false, error: "Not signed in." }
    if (keyStatus !== "missing") {
      return { ok: false, error: "Cannot initialize vault keys because existing key status is not confirmed missing." }
    }
    if (!password || password.length < 8) return { ok: false, error: "Enter a passphrase of at least 8 characters." }
    const gen = sessionGenRef.current
    const activeUserId = userId
    const kp = generatePqeKeypair()
    try {
      const targetKeyVersion = 2
      const wrapped = await wrapPqePrivateKey(kp.secretKey, password, buildWrapAad(activeUserId, targetKeyVersion))
      if (gen !== sessionGenRef.current) {
        zeroize(kp.secretKey)
        return { ok: false, error: "Vault session changed." }
      }
      const { error: putErr } = await elysia.akaromi.encryption.keys.put({
        pqePublicKey: kp.publicKeyBase64,
        pqeEncryptedPrivateKey: wrapped,
        pqeKeyVersion: targetKeyVersion,
      })
      if (gen !== sessionGenRef.current) {
        zeroize(kp.secretKey)
        return { ok: false, error: "Vault session changed." }
      }
      if (putErr) throw new Error(getEdenErrorMessage(putErr, "Failed to save vault keys."))
      publicKeyRef.current = kp.publicKeyBase64
      keyVersionRef.current = targetKeyVersion
      secretKeyRef.current = kp.secretKey
      setEncryptedPrivateKey(wrapped)
      setFingerprint(calculatePublicKeyFingerprint(kp.publicKeyBase64))
      setKeyStatus("present")
      setKeyError(null)
      setIsUnlocked(true)
      setCiphers([])
      await saveVaultMetaRecord({
        userId: activeUserId,
        publicKey: kp.publicKeyBase64,
        encryptedPrivateKey: wrapped,
        algorithm: PQE_ALGORITHM,
        keyVersion: targetKeyVersion,
        lastUnlockedAt: Date.now(),
        updatedAt: Date.now(),
      })
      if (gen !== sessionGenRef.current) return { ok: false, error: "Vault session changed." }
      toast.success("Post-quantum ML-KEM-768 vault initialized")
      return { ok: true }
    } catch (err) {
      if (secretKeyRef.current !== kp.secretKey) zeroize(kp.secretKey)
      return { ok: false, error: err instanceof Error ? err.message : "Failed to initialize vault keys." }
    }
  }

  const unlockWithPassword = async (password: string): Promise<{ ok: boolean; error?: string }> => {
    if (!userId || !encryptedPrivateKey) return { ok: false, error: "Vault keys are not initialized." }
    const gen = sessionGenRef.current
    const activeUserId = userId
    try {
      const secretKey = await unwrapPqePrivateKey(
        encryptedPrivateKey,
        password,
        buildWrapAad(activeUserId, keyVersionRef.current)
      )
      if (gen !== sessionGenRef.current) {
        zeroize(secretKey)
        return { ok: false, error: "Vault session changed." }
      }
      secretKeyRef.current = secretKey
      setIsUnlocked(true)
      setPinLocked(false)
      setPinRemainingAttempts(MAX_PIN_ATTEMPTS)
      void getPinRecord(activeUserId)
        .then((rec) => {
          if (rec && rec.failedAttempts > 0) {
            return savePinRecord({ ...rec, failedAttempts: 0, updatedAt: Date.now() })
          }
        })
        .catch(() => undefined)
      void elysia.akaromi.pin.reset.post({ reason: "master_password", password }).catch(() => undefined)
      await loadAndDecryptCiphers()
      return { ok: true }
    } catch {
      return { ok: false, error: "Incorrect password. Unable to decrypt your ML-KEM-768 vault key." }
    }
  }

  const verifyMasterPassword = React.useCallback(
    async (password: string): Promise<boolean> => {
      if (!userIdRef.current || !encryptedPrivateKey || !password) return false
      try {
        const sk = await unwrapPqePrivateKey(
          encryptedPrivateKey,
          password,
          buildWrapAad(userIdRef.current, keyVersionRef.current)
        )
        zeroize(sk)
        return true
      } catch {
        return false
      }
    },
    [encryptedPrivateKey, buildWrapAad]
  )

  const unlockWithPin = async (pin: string): Promise<{ ok: boolean; error?: string; loggedOut?: boolean }> => {
    if (!userId) return { ok: false, error: "Not signed in." }
    const check = validatePin(pin)
    if (!check.valid) return { ok: false, error: check.error }
    if (pinLocked) return { ok: false, error: "PIN unlock is locked. Sign in again and use your master password." }

    const gen = sessionGenRef.current
    const attemptUserId = userId
    const record = await getPinRecord(attemptUserId)
    if (gen !== sessionGenRef.current) return { ok: false, error: "Vault session changed." }
    if (!record) return { ok: false, error: "No PIN configured on this device." }

    const persistedFailed = Math.max(0, record.failedAttempts ?? 0)
    if (persistedFailed >= MAX_PIN_ATTEMPTS) {
      await wipeAllLocalVaultData(attemptUserId)
      if (gen === sessionGenRef.current) {
        setPinLocked(true)
        setPinRemainingAttempts(0)
        setPinAvailable(false)
        lockVault(true)
      }
      await eleuthia.eleuthia.auth.logout.post().catch(() => undefined)
      if (gen === sessionGenRef.current) await refreshAuth()
      return {
        ok: false,
        loggedOut: true,
        error: "5/5 failed PIN attempts. Local keys wiped and logged out.",
      }
    }

    // Reserve and durably persist the attempt BEFORE unwrapping so crashes/offline retries cannot bypass lockout
    const nextLocalFailed = Math.min(MAX_PIN_ATTEMPTS, Math.max(persistedFailed, MAX_PIN_ATTEMPTS - pinRemainingAttempts) + 1)
    try {
      await savePinRecord({ ...record, failedAttempts: nextLocalFailed, updatedAt: Date.now() })
    } catch {
      return { ok: false, error: "Unable to persist PIN attempt state. Use your master password to unlock." }
    }
    if (gen !== sessionGenRef.current) return { ok: false, error: "Vault session changed." }

    try {
      const secretKey = await unwrapSecretKeyWithPin(record, pin)
      if (gen !== sessionGenRef.current) {
        zeroize(secretKey)
        return { ok: false, error: "Vault session changed." }
      }
      await savePinRecord({ ...record, failedAttempts: 0, updatedAt: Date.now() }).catch(() => undefined)
      if (gen !== sessionGenRef.current) {
        zeroize(secretKey)
        return { ok: false, error: "Vault session changed." }
      }
      secretKeyRef.current = secretKey
      setIsUnlocked(true)
      setPinRemainingAttempts(MAX_PIN_ATTEMPTS)
      void elysia.akaromi.pin.reset.post({ reason: "pin_success" }).catch(() => undefined)
      await loadAndDecryptCiphers()
      return { ok: true }
    } catch {
      const localRemaining = Math.max(0, MAX_PIN_ATTEMPTS - nextLocalFailed)
      let serverRemaining: number | null = null
      let serverLocked = false
      let serverOfflineOrErrored = false

      try {
        const res = await elysia.akaromi.pin.attempt.post()
        const payload = (res.data ?? (res.error as { value?: unknown } | undefined)?.value) as
          | { remainingAttempts?: number; locked?: boolean }
          | undefined
        if (payload && typeof payload.remainingAttempts === "number") {
          serverRemaining = Math.max(0, payload.remainingAttempts)
          serverLocked = Boolean(payload.locked) || serverRemaining <= 0
        } else {
          serverOfflineOrErrored = true
        }
      } catch {
        serverOfflineOrErrored = true
      }

      const remaining = serverRemaining !== null ? Math.min(serverRemaining, localRemaining) : localRemaining
      const locked = serverLocked || nextLocalFailed >= MAX_PIN_ATTEMPTS || remaining <= 0

      if (locked) {
        await wipeAllLocalVaultData(attemptUserId)
        if (gen === sessionGenRef.current) {
          setPinLocked(true)
          setPinRemainingAttempts(0)
          setPinAvailable(false)
          lockVault(true)
        }
        await eleuthia.eleuthia.auth.logout.post().catch(() => undefined)
        if (gen === sessionGenRef.current) await refreshAuth()
        return {
          ok: false,
          loggedOut: true,
          error: serverOfflineOrErrored
            ? "5/5 failed PIN attempts. Local keys wiped and logged out."
            : "5/5 failed PIN attempts. Local keys wiped, logged out, and security alert sent.",
        }
      }

      if (gen === sessionGenRef.current) {
        setPinRemainingAttempts(remaining)
      }
      return {
        ok: false,
        error: serverOfflineOrErrored
          ? `Incorrect PIN (offline — attempt counted locally). ${remaining} attempt(s) remaining before lockout.`
          : `Incorrect PIN. ${remaining} attempt(s) remaining before lockout.`,
      }
    }
  }

  const setupPin = async (pin: string): Promise<{ ok: boolean; error?: string }> => {
    if (!userId || !secretKeyRef.current) return { ok: false, error: "Unlock your vault first." }
    const check = validatePin(pin)
    if (!check.valid) return { ok: false, error: check.error }
    try {
      const record = await wrapSecretKeyWithPin(userId, secretKeyRef.current, pin)
      await savePinRecord(record)
      setPinAvailable(true)
      setPinLocked(false)
      setPinRemainingAttempts(MAX_PIN_ATTEMPTS)
      void elysia.akaromi.pin.reset.post({ reason: "pin_success" }).catch(() => undefined)
      toast.success("Device PIN unlock enabled")
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Failed to save PIN." }
    }
  }

  const disablePin = async () => {
    if (!userId) return
    await deletePinRecord(userId)
    setPinAvailable(false)
    toast.success("Device PIN unlock disabled")
  }

  const copySensitiveText = React.useCallback(
    async (text: string, label = "Secret", durationMs?: number) => {
      if (!text) return
      try {
        await navigator.clipboard.writeText(text)
        lastCopiedSecretRef.current = text
        const delay = preferences.clipboardTimeoutSeconds
        toast.success(`${label} copied`, {
          description: delay > 0 ? `Clipboard clears automatically in ${delay}s` : undefined,
          ...(durationMs !== undefined ? { duration: durationMs } : {}),
        })
        if (clipboardTimerRef.current) clearTimeout(clipboardTimerRef.current)
        if (delay > 0) {
          clipboardTimerRef.current = setTimeout(() => {
            clipboardTimerRef.current = null
            const expected = lastCopiedSecretRef.current
            lastCopiedSecretRef.current = null
            clearClipboardIfOwned(expected)
          }, delay * 1000)
        }
      } catch {
        toast.error("Failed to copy to clipboard")
      }
    },
    [preferences.clipboardTimeoutSeconds, clearClipboardIfOwned]
  )

  const updatePreferences = async (next: AkaromiPreferences) => {
    setPreferences(next)
    savePreferences(next, userId)
    await elysia.akaromi.settings.put(next).catch(() => undefined)
  }

  const setSortOption = (opt: VaultSortOption) => {
    setSortOptionState(opt)
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, opt)
    } catch {
      // Ignore storage errors
    }
  }

  const createCipher: VaultContextValue["createCipher"] = async (input) => {
    const pk = publicKeyRef.current
    const activeUserId = userIdRef.current
    if (!pk || !activeUserId) return null
    const gen = sessionGenRef.current
    const keyVersion = keyVersionRef.current
    try {
      const encryptedTitle = await encryptVaultPayload(input.title, pk, buildCipherAad(activeUserId, "title", keyVersion))
      const encryptedData = await encryptVaultObject(input.data, pk, buildCipherAad(activeUserId, "data", keyVersion))
      if (gen !== sessionGenRef.current) return null
      const { data: res, error: createErr } = await elysia.akaromi.ciphers.post({
        type: input.type,
        encryptedTitle,
        encryptedData,
        favorite: input.favorite ?? false,
        reprompt: input.reprompt ?? "NONE",
        algorithm: PQE_ALGORITHM,
        envelopeVersion: PQE_ENVELOPE_VERSION,
      })
      if (gen !== sessionGenRef.current) return null
      if (createErr || !res || !("cipher" in res)) {
        throw new Error(getEdenErrorMessage(createErr, "Failed to save item"))
      }
      const created: DecryptedCipher = {
        id: res.cipher.id,
        type: res.cipher.type as VaultCipherType,
        title: input.title,
        favorite: res.cipher.favorite,
        reprompt: res.cipher.reprompt as VaultRepromptType,
        data: input.data,
        algorithm: res.cipher.algorithm,
        envelopeVersion: res.cipher.envelopeVersion,
        deletedAt: null,
        lastUsedAt: null,
        createdAt: res.cipher.createdAt,
        updatedAt: res.cipher.updatedAt,
      }
      setCiphers((prev) => [created, ...prev])
      toast.success("Item saved to vault")
      return created
    } catch (err) {
      if (gen === sessionGenRef.current) {
        toast.error(err instanceof Error ? err.message : "Failed to save item")
      }
      return null
    }
  }

  const updateCipher: VaultContextValue["updateCipher"] = async (id, input) => {
    const pk = publicKeyRef.current
    const activeUserId = userIdRef.current
    if (!pk || !activeUserId) return false
    const gen = sessionGenRef.current
    const keyVersion = keyVersionRef.current
    try {
      const body: {
        type?: VaultCipherType
        encryptedTitle?: string
        encryptedData?: string
        favorite?: boolean
        reprompt?: VaultRepromptType
        algorithm?: string
        envelopeVersion?: number
      } = {}
      if (input.type !== undefined) body.type = input.type
      if (input.title !== undefined) {
        body.encryptedTitle = await encryptVaultPayload(input.title, pk, buildCipherAad(activeUserId, "title", keyVersion))
      }
      if (input.data !== undefined) {
        body.encryptedData = await encryptVaultObject(input.data, pk, buildCipherAad(activeUserId, "data", keyVersion))
      }
      if (gen !== sessionGenRef.current) return false
      if (input.favorite !== undefined) body.favorite = input.favorite
      if (input.reprompt !== undefined) body.reprompt = input.reprompt
      body.algorithm = PQE_ALGORITHM
      body.envelopeVersion = PQE_ENVELOPE_VERSION

      const { data: res, error: updateErr } = await elysia.akaromi.ciphers({ cipherId: id }).put(body)
      if (gen !== sessionGenRef.current) return false
      if (updateErr || !res || !("cipher" in res)) {
        throw new Error(getEdenErrorMessage(updateErr, "Failed to update item"))
      }
      setCiphers((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                type: input.type ?? item.type,
                title: input.title ?? item.title,
                favorite: input.favorite ?? item.favorite,
                reprompt: input.reprompt ?? item.reprompt,
                data: input.data ?? item.data,
                updatedAt: res.cipher.updatedAt,
              }
            : item
        )
      )
      toast.success("Item updated")
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update item")
      return false
    }
  }

  const deleteCipher = async (id: string, permanent = false) => {
    try {
      const { error: delErr } = await elysia.akaromi.ciphers({ cipherId: id }).delete({
        query: { permanent: permanent ? "true" : "false" },
      })
      if (delErr) throw new Error(getEdenErrorMessage(delErr, "Failed to delete item"))
      if (permanent) {
        setCiphers((prev) => prev.filter((c) => c.id !== id))
      } else {
        setCiphers((prev) => prev.map((c) => (c.id === id ? { ...c, deletedAt: new Date().toISOString() } : c)))
      }
      toast.success(permanent ? "Item permanently deleted" : "Moved to Trash")
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete item")
      return false
    }
  }

  const restoreCipher = async (id: string) => {
    try {
      const { error: restoreErr } = await elysia.akaromi.ciphers({ cipherId: id }).restore.post()
      if (restoreErr) throw new Error(getEdenErrorMessage(restoreErr, "Failed to restore item"))
      setCiphers((prev) => prev.map((c) => (c.id === id ? { ...c, deletedAt: null } : c)))
      toast.success("Item restored")
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restore item")
      return false
    }
  }

  const toggleFavorite = async (id: string) => {
    const existing = ciphers.find((c) => c.id === id)
    if (!existing) return false
    const next = !existing.favorite
    try {
      const { error: patchErr } = await elysia.akaromi.ciphers({ cipherId: id }).patch({ favorite: next })
      if (patchErr) throw new Error(getEdenErrorMessage(patchErr, "Failed to update favorite"))
      setCiphers((prev) => prev.map((c) => (c.id === id ? { ...c, favorite: next } : c)))
      return true
    } catch {
      toast.error("Failed to update favorite")
      return false
    }
  }

  const BATCH_LIMIT = 500

  const runBatchAction = async (
    ids: readonly string[],
    action: "trash" | "delete" | "restore" | "favorite",
    favorite?: boolean
  ): Promise<Set<string>> => {
    const unique = [...new Set(ids)]
    const succeeded = new Set<string>()
    for (let i = 0; i < unique.length; i += BATCH_LIMIT) {
      const slice = unique.slice(i, i + BATCH_LIMIT)
      const { data, error: batchErr } = await elysia.akaromi.ciphers.batch.post({
        ids: slice,
        action,
        ...(action === "favorite" ? { favorite: favorite ?? true } : {}),
      })
      if (batchErr || !data) {
        throw new Error(getEdenErrorMessage(batchErr, "Batch operation failed"))
      }
      for (const id of data.ids) succeeded.add(id)
    }
    return succeeded
  }

  const batchDelete = async (ids: readonly string[], permanent = false): Promise<number> => {
    if (ids.length === 0) return 0
    try {
      const succeeded = await runBatchAction(ids, permanent ? "delete" : "trash")
      if (succeeded.size > 0) {
        const nowIso = new Date().toISOString()
        setCiphers((prev) =>
          permanent ? prev.filter((c) => !succeeded.has(c.id)) : prev.map((c) => (succeeded.has(c.id) ? { ...c, deletedAt: nowIso } : c))
        )
        toast.success(permanent ? `Permanently deleted ${succeeded.size} item(s)` : `Moved ${succeeded.size} item(s) to Trash`)
      }
      return succeeded.size
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete selected items")
      return 0
    }
  }

  const batchRestore = async (ids: readonly string[]): Promise<number> => {
    if (ids.length === 0) return 0
    try {
      const succeeded = await runBatchAction(ids, "restore")
      if (succeeded.size > 0) {
        setCiphers((prev) => prev.map((c) => (succeeded.has(c.id) ? { ...c, deletedAt: null } : c)))
        toast.success(`Restored ${succeeded.size} item(s)`)
      }
      return succeeded.size
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restore selected items")
      return 0
    }
  }

  const batchSetFavorite = async (ids: readonly string[], favorite: boolean): Promise<number> => {
    if (ids.length === 0) return 0
    try {
      const succeeded = await runBatchAction(ids, "favorite", favorite)
      if (succeeded.size > 0) {
        setCiphers((prev) => prev.map((c) => (succeeded.has(c.id) ? { ...c, favorite } : c)))
        toast.success(`${favorite ? "Favorited" : "Unfavorited"} ${succeeded.size} item(s)`)
      }
      return succeeded.size
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update selected items")
      return 0
    }
  }

  const markUsed = (id: string) => {
    const nowIso = new Date().toISOString()
    setCiphers((prev) => prev.map((c) => (c.id === id ? { ...c, lastUsedAt: nowIso } : c)))
  }

  const emptyTrash = async () => {
    try {
      const { error: trashErr } = await elysia.akaromi.ciphers.trash.delete()
      if (trashErr) throw new Error(getEdenErrorMessage(trashErr, "Failed to empty trash"))
      setCiphers((prev) => prev.filter((c) => c.deletedAt === null))
      toast.success("Trash emptied")
      return true
    } catch {
      toast.error("Failed to empty trash")
      return false
    }
  }

  const importDrafts: VaultContextValue["importDrafts"] = async (drafts, duplicateMode, onProgress) => {
    const pk = publicKeyRef.current
    const activeUserId = userIdRef.current
    if (!pk || !activeUserId) throw new Error("Vault is locked.")
    const gen = sessionGenRef.current
    const keyVersion = keyVersionRef.current
    const titleAad = buildCipherAad(activeUserId, "title", keyVersion)
    const dataAad = buildCipherAad(activeUserId, "data", keyVersion)
    let imported = 0
    let updated = 0
    let skipped = 0
    const batchPayload: Array<{
      id?: string
      type: VaultCipherType
      encryptedTitle: string
      encryptedData: string
      favorite?: boolean
      reprompt?: VaultRepromptType
      algorithm?: string
      envelopeVersion?: number
    }> = []

    const existingByTitle = new Map(ciphers.map((c) => [c.title.toLowerCase(), c]))

    for (let i = 0; i < drafts.length; i++) {
      if (gen !== sessionGenRef.current) throw new Error("Vault session changed.")
      const draft = drafts[i]!
      const dup = existingByTitle.get(draft.title.toLowerCase())
      if (dup && duplicateMode === "skip") {
        skipped++
        onProgress?.(i + 1, drafts.length)
        continue
      }
      const encryptedTitle = await encryptVaultPayload(draft.title, pk, titleAad)
      const encryptedData = await encryptVaultObject(draft.data, pk, dataAad)
      batchPayload.push({
        ...(dup && duplicateMode === "update" ? { id: dup.id } : {}),
        type: draft.type,
        encryptedTitle,
        encryptedData,
        favorite: draft.favorite,
        algorithm: PQE_ALGORITHM,
        envelopeVersion: PQE_ENVELOPE_VERSION,
      })
      onProgress?.(i + 1, drafts.length)
    }

    const CHUNK = 500
    for (let i = 0; i < batchPayload.length; i += CHUNK) {
      if (gen !== sessionGenRef.current) throw new Error("Vault session changed.")
      const slice = batchPayload.slice(i, i + CHUNK)
      const { data: res, error: impErr } = await elysia.akaromi.vault.import.post({
        ciphers: slice,
        overwriteExisting: duplicateMode === "update",
      })
      if (impErr || !res || !("importedCount" in res)) {
        throw new Error(getEdenErrorMessage(impErr, "Import failed"))
      }
      imported += res.importedCount
      updated += res.updatedCount
    }

    if (gen === sessionGenRef.current) {
      await loadAndDecryptCiphers()
    }
    return { imported, updated, skipped }
  }

  return (
    <VaultContext.Provider
      value={{
        userId,
        isAuthLoading,
        isAuthenticated,
        hasServerKeys,
        keyStatus,
        keyError,
        retryKeyFetch,
        isCheckingKeys,
        isUnlocked,
        isLoading,
        error,
        fingerprint,
        ciphers,
        preferences,
        updatePreferences,
        sortOption,
        setSortOption,
        pinAvailable,
        pinRemainingAttempts,
        pinLocked,
        initializeKeys,
        unlockWithPassword,
        unlockWithPin,
        verifyMasterPassword,
        setupPin,
        disablePin,
        lockVault,
        refreshVault: loadAndDecryptCiphers,
        copySensitiveText,
        createCipher,
        updateCipher,
        deleteCipher,
        restoreCipher,
        toggleFavorite,
        batchDelete,
        batchRestore,
        batchSetFavorite,
        markUsed,
        emptyTrash,
        importDrafts,
      }}
    >
      {children}
    </VaultContext.Provider>
  )
}

export function useVault(): VaultContextValue {
  const ctx = React.useContext(VaultContext)
  if (!ctx) throw new Error("useVault must be used within a VaultProvider")
  return ctx
}
