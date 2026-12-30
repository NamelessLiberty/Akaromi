import { browser } from "wxt/browser"
import { DEFAULT_PASSPHRASE_OPTIONS, DEFAULT_PASSWORD_OPTIONS, generatePassphrases, generatePasswords } from "@NamelessLiberty/akaromi-lib"
import {
  copyViaTab,
  handleContextMenuClick,
  scheduleRebuildContextMenus,
  updateBadgeForTab,
} from "../background/badge-and-menus"
import {
  abortFido2ByRequestId,
  cancelFido2Session,
  confirmFido2Create,
  confirmFido2Get,
  getPasskeySessionPayload,
  handleFido2CreateRequest,
  handleFido2GetRequest,
  handlePasskeyWindowClosed,
  requestFido2Fallback,
} from "../background/fido2-service"
import {
  buildFillPayload,
  buildSpecificFillValue,
  clearOfflineCache,
  createCipherInBackground,
  disablePin,
  dismissPendingDraft,
  ensureHydrated,
  getInlineMatches,
  getPendingDraft,
  getPreferences,
  getPublicSnapshot,
  getTotpPreviewForCipher,
  handleAccountInitialized,
  handleAlarm,
  lockVault,
  logout,
  resetAutoLockAlarm,
  saveAuthSession,
  setServerConfig,
  setupPin,
  setVaultStateChangeListener,
  stageCredentialDraft,
  syncVaultOnline,
  unlockWithPassword,
  unlockWithPin,
  updateCipherInBackground,
  updatePreferences,
} from "../background/vault-manager"
import {
  consumePendingUnlockAction,
  handleWindowRemoved,
  openFullTab,
  openSidePanelForTab,
  openUnlockWindow,
} from "../background/window-coordinator"
import { buildServerConfig, probeAndResolveServerConfig } from "../lib/server-url"
import type { BgMessage } from "../lib/messages"
import type { AccountStatusView } from "@NamelessLiberty/akaromi-lib"
import type { Fido2CreateParams, Fido2GetParams } from "../lib/fido2-core"
import type { StoredAuthSession } from "../lib/storage-types"

async function executePendingUnlockAction(): Promise<void> {
  const pending = await consumePendingUnlockAction()
  if (!pending) return

  if (pending.type === "autofill-cipher" && pending.cipherId && pending.tabId !== undefined) {
    const res = await buildFillPayload(pending.cipherId, pending.url ?? "")
    if (res.ok && res.payload) {
      await browser.tabs
        .sendMessage(
          pending.tabId,
          { action: "FILL_PAYLOAD", payload: res.payload, httpDowngrade: res.httpDowngrade },
          pending.frameId !== undefined ? { frameId: pending.frameId } : undefined,
        )
        .catch(() => {})
      const prefs = await getPreferences()
      if (prefs.autoCopyTotpOnAutofill && res.totpCode) {
        await copyViaTab(pending.tabId, res.totpCode)
      }
    }
  } else if (pending.type === "show-inline" && pending.tabId !== undefined) {
    await browser.tabs
      .sendMessage(pending.tabId, { action: "REFRESH_INLINE_OVERLAY" })
      .catch(() => {})
  }
}

export default defineBackground(() => {
  void ensureHydrated().then(() => {
    void updateBadgeForTab()
    scheduleRebuildContextMenus()
  })

  setVaultStateChangeListener(() => {
    void updateBadgeForTab()
    scheduleRebuildContextMenus()
  })

  browser.alarms.onAlarm.addListener((alarm) => {
    void handleAlarm(alarm.name)
  })

  browser.windows.onRemoved.addListener((windowId) => {
    handleWindowRemoved(windowId, handlePasskeyWindowClosed)
  })

  browser.tabs.onActivated.addListener(({ tabId }) => {
    void updateBadgeForTab(tabId)
    void browser.tabs
      .get(tabId)
      .then((t) => scheduleRebuildContextMenus(t.url))
      .catch(() => {})
  })

  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === "complete") {
      void updateBadgeForTab(tabId, tab.url)
      if (tab.active) scheduleRebuildContextMenus(tab.url)
    }
  })

  browser.contextMenus?.onClicked.addListener((info, tab) => {
    void handleContextMenuClick(info, tab)
  })

  // Inject content scripts into already-open tabs after install/update
  browser.runtime.onInstalled.addListener(() => {
    void (async () => {
      try {
        const tabs = await browser.tabs.query({ url: ["http://*/*", "https://*/*"] })
        for (const tab of tabs) {
          if (!tab.id) continue
          void browser.scripting
            ?.executeScript({
              target: { tabId: tab.id, allFrames: true },
              files: ["/content-scripts/autofill.js"],
            })
            .catch(() => {})
        }
      } catch {
        // Ignore
      }
      scheduleRebuildContextMenus()
    })()
  })

  browser.runtime.onMessage.addListener((rawMsg, sender, sendResponse) => {
    const msg = rawMsg as BgMessage
    if (!msg || typeof msg !== "object" || !("action" in msg)) {
      return false
    }

    const handle = async (): Promise<unknown> => {
      await ensureHydrated()

      switch (msg.action) {
        case "GET_SNAPSHOT":
          return getPublicSnapshot(Boolean(msg.includeKeys))

        case "PROBE_SERVER_URL":
          return probeAndResolveServerConfig(msg.serverUrl)

        case "SET_SERVER_URL": {
          const probe = await probeAndResolveServerConfig(msg.serverUrl)
          await setServerConfig(probe.ok ? probe.config : buildServerConfig(msg.serverUrl))
          return probe
        }

        case "AUTH_SESSION_SAVED":
          await saveAuthSession(msg.session as StoredAuthSession)
          return { ok: true }

        case "AUTH_LOGOUT":
          await logout()
          return { ok: true }

        case "ACCOUNT_INITIALIZED":
          await handleAccountInitialized({
            ...msg.payload,
            accountStatus: msg.payload.accountStatus as AccountStatusView,
          })
          return { ok: true }

        case "UNLOCK_WITH_PASSWORD": {
          const res = await unlockWithPassword(msg.masterPassword)
          if (res.ok) await executePendingUnlockAction()
          return res
        }

        case "UNLOCK_WITH_PIN": {
          const res = await unlockWithPin(msg.pin)
          if (res.ok) await executePendingUnlockAction()
          return res
        }

        case "SETUP_PIN":
          return setupPin(msg.pin, msg.persistAcrossReloads)

        case "DISABLE_PIN":
          await disablePin()
          return { ok: true }

        case "LOCK_VAULT":
          await lockVault()
          return { ok: true }

        case "SYNC_VAULT":
          return syncVaultOnline(Boolean(msg.force))

        case "CLEAR_OFFLINE_CACHE":
          await clearOfflineCache()
          return { ok: true }

        case "UPDATE_PREFERENCES":
          return updatePreferences(msg.patch)

        case "NEVER_SAVE_DOMAIN": {
          const prefs = await getPreferences()
          const host = msg.domain.toLowerCase().trim()
          if (host && !prefs.neverSaveDomains.includes(host)) {
            return updatePreferences({ neverSaveDomains: [...prefs.neverSaveDomains, host] })
          }
          return prefs
        }

        case "EXCLUDE_PASSKEY_DOMAIN": {
          const prefs = await getPreferences()
          const host = msg.domain.toLowerCase().trim()
          if (host && !prefs.excludedPasskeyDomains.includes(host)) {
            return updatePreferences({ excludedPasskeyDomains: [...prefs.excludedPasskeyDomains, host] })
          }
          return prefs
        }

        case "PING_ACTIVITY":
          await resetAutoLockAlarm()
          return { ok: true }

        case "COPY_TO_CLIPBOARD":
          return { ok: true }

        case "GET_INLINE_MATCHES":
          return getInlineMatches(msg.url, msg.fieldKind, msg.query)

        case "GET_FILL_PAYLOAD": {
          const res = await buildFillPayload(msg.cipherId, msg.url)
          const prefs = await getPreferences()
          let copiedTotp = false
          if (res.ok && res.totpCode && (msg.autoCopyTotp ?? prefs.autoCopyTotpOnAutofill)) {
            if (sender.tab?.id !== undefined) {
              await copyViaTab(sender.tab.id, res.totpCode)
              copiedTotp = true
            }
          }
          return { ok: res.ok, payload: res.payload, error: res.error, httpDowngrade: res.httpDowngrade, copiedTotp }
        }

        case "GET_SPECIFIC_FILL_VALUE":
          return buildSpecificFillValue(msg.cipherId, msg.url, msg.target)

        case "GET_TOTP_PREVIEW":
          return getTotpPreviewForCipher(msg.cipherId)

        case "PERFORM_AUTOFILL_ACTIVE_TAB": {
          let tabId = msg.tabId
          let tabUrl = ""
          if (tabId !== undefined) {
            const tab = await browser.tabs.get(tabId).catch(() => null)
            tabUrl = tab?.url ?? ""
          } else {
            const [active] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
            tabId = active?.id
            tabUrl = active?.url ?? ""
          }
          if (tabId === undefined) return { ok: false, error: "No active tab found" }
          const res = await buildFillPayload(msg.cipherId, tabUrl)
          if (!res.ok || !res.payload) return { ok: false, error: res.error ?? "Failed to prepare autofill" }
          await browser.tabs
            .sendMessage(tabId, {
              action: "FILL_PAYLOAD",
              payload: res.payload,
              httpDowngrade: res.httpDowngrade,
            })
            .catch(() => {})
          const prefs = await getPreferences()
          if (prefs.autoCopyTotpOnAutofill && res.totpCode) {
            await copyViaTab(tabId, res.totpCode)
          }
          return { ok: true, copiedTotp: Boolean(prefs.autoCopyTotpOnAutofill && res.totpCode) }
        }

        case "GENERATE_QUICK_PASSWORD": {
          if (msg.options?.passphrase) {
            const res = generatePassphrases({
              ...DEFAULT_PASSPHRASE_OPTIONS,
              words: 5,
              batch: 1,
            })
            return { value: res.passphrases[0] ?? "" }
          }
          const res = generatePasswords({
            ...DEFAULT_PASSWORD_OPTIONS,
            length: msg.options?.length ?? 20,
            batch: 1,
          })
          return { value: res.passwords[0] ?? "" }
        }

        case "OPEN_UNLOCK_WINDOW":
          await openUnlockWindow({
            type: "show-inline",
            tabId: sender.tab?.id,
            frameId: sender.frameId,
            url: sender.url ?? sender.tab?.url,
            ...(typeof msg.pendingAction === "object" && msg.pendingAction !== null ? msg.pendingAction : {}),
          })
          return { ok: true }

        case "OPEN_ADD_LOGIN_FROM_PAGE":
          await openFullTab(`/vault?new=login&url=${encodeURIComponent(msg.url)}`)
          return { ok: true }

        case "OPEN_SIDE_PANEL":
          await openSidePanelForTab(sender.tab?.id)
          return { ok: true }

        case "OPEN_FULL_TAB":
          await openFullTab(msg.route)
          return { ok: true }

        case "SUBMIT_CREDENTIAL_DETECTED": {
          const draft = await stageCredentialDraft(msg.draft)
          return { ok: true, draftId: draft?.id ?? null }
        }

        case "GET_PENDING_DRAFT":
          return getPendingDraft(msg.draftId)

        case "DISMISS_PENDING_DRAFT":
          await dismissPendingDraft(msg.draftId)
          return { ok: true }

        case "SAVE_PENDING_DRAFT": {
          const draft = await getPendingDraft(msg.draftId)
          if (msg.updateCipherId) {
            const snap = await getPublicSnapshot(false)
            const existing = snap.ciphers.find((c) => c.id === msg.updateCipherId)
            if (!existing || existing.data.itemType !== "login") {
              return { ok: false, error: "Item to update not found" }
            }
            const nextUris = existing.data.uris.some((u) => u.uri === msg.uri)
              ? existing.data.uris
              : [...existing.data.uris, { id: crypto.randomUUID(), uri: msg.uri, match: "BASE_DOMAIN" as const }]
            await updateCipherInBackground(existing.id, {
              title: msg.title || existing.title,
              data: {
                ...existing.data,
                username: msg.username || existing.data.username,
                password: msg.password,
                uris: nextUris,
              },
            })
          } else {
            await createCipherInBackground({
              vaultId: msg.vaultId,
              folderId: msg.folderId,
              type: "LOGIN",
              title: msg.title || draft?.hostname || "New Login",
              data: {
                itemType: "login",
                username: msg.username,
                password: msg.password,
                uris: msg.uri ? [{ id: crypto.randomUUID(), uri: msg.uri, match: "BASE_DOMAIN" }] : [],
                notes: "",
                passkeys: [],
                customFields: [],
              },
            })
          }
          await dismissPendingDraft(msg.draftId)
          return { ok: true }
        }

        case "GET_ACTIVE_TAB_INFO": {
          const [active] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
          return {
            tabId: active?.id ?? null,
            url: active?.url ?? "",
            title: active?.title ?? "",
          }
        }

        case "FIDO2_CREATE_REQUEST":
          return handleFido2CreateRequest({
            requestId: msg.requestId,
            createParams: msg.params as Fido2CreateParams,
            fallbackSupported: msg.fallbackSupported,
            tabId: sender.tab?.id,
            windowId: sender.tab?.windowId,
          })

        case "FIDO2_GET_REQUEST":
          return handleFido2GetRequest({
            requestId: msg.requestId,
            getParams: msg.params as Fido2GetParams,
            fallbackSupported: msg.fallbackSupported,
            tabId: sender.tab?.id,
            windowId: sender.tab?.windowId,
          })

        case "FIDO2_ABORT_REQUEST":
          abortFido2ByRequestId(msg.requestId)
          return { ok: true }

        case "FIDO2_SESSION_CONNECT":
          return getPasskeySessionPayload(msg.sessionId)

        case "FIDO2_SESSION_CONFIRM_CREATE":
          return confirmFido2Create(msg)

        case "FIDO2_SESSION_CONFIRM_GET":
          return confirmFido2Get(msg)

        case "FIDO2_SESSION_FALLBACK":
          requestFido2Fallback(msg.sessionId)
          return { ok: true }

        case "FIDO2_SESSION_CANCEL":
          cancelFido2Session(msg.sessionId, msg.errorMessage)
          return { ok: true }

        default:
          return { ok: false, error: "Unknown action" }
      }
    }

    handle()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : "Background error" }))

    return true
  })
})
