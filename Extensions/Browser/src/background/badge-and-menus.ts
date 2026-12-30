import { browser } from "wxt/browser"
import { DEFAULT_PASSWORD_OPTIONS, generatePasswords, generateTotpCode } from "@NamelessLiberty/akaromi-lib"
import {
  buildFillPayload,
  getMatchingLoginsForUrl,
  getPreferences,
  getUnlockedCiphers,
  isAuthenticated,
  isVaultUnlocked,
} from "./vault-manager"
import { openUnlockWindow } from "./window-coordinator"

const ROOT_MENU_ID = "akaromi-root"
const MENU_UNLOCK = "akaromi-unlock"
const MENU_AUTOFILL_LOGIN = "akaromi-autofill-login"
const MENU_AUTOFILL_CARD = "akaromi-autofill-card"
const MENU_AUTOFILL_IDENTITY = "akaromi-autofill-identity"
const MENU_COPY_USER = "akaromi-copy-user"
const MENU_COPY_PASS = "akaromi-copy-pass"
const MENU_COPY_TOTP = "akaromi-copy-totp"
const MENU_GEN_PASS = "akaromi-generate-password"

export async function updateBadgeForTab(tabId?: number, tabUrl?: string): Promise<void> {
  try {
    const actionApi = browser.action ?? (browser as unknown as { browserAction?: typeof browser.action }).browserAction
    if (!actionApi) return

    const prefs = await getPreferences()
    if (!prefs.showBadgeCount || !isAuthenticated()) {
      await actionApi.setBadgeText?.({ text: "", ...(tabId !== undefined ? { tabId } : {}) })
      return
    }

    let url = tabUrl
    if (!url && tabId !== undefined) {
      const tab = await browser.tabs.get(tabId).catch(() => null)
      url = tab?.url
    }
    if (!url) {
      const [active] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
      tabId = active?.id
      url = active?.url
    }

    if (!isVaultUnlocked()) {
      await actionApi.setBadgeBackgroundColor?.({ color: "#64748b", ...(tabId !== undefined ? { tabId } : {}) })
      await actionApi.setBadgeText?.({ text: "", ...(tabId !== undefined ? { tabId } : {}) })
      return
    }

    const matches = url && /^https?:/i.test(url) ? getMatchingLoginsForUrl(url) : []
    const text = matches.length > 0 ? String(Math.min(matches.length, 99)) : ""
    await actionApi.setBadgeBackgroundColor?.({ color: "#6366f1", ...(tabId !== undefined ? { tabId } : {}) })
    await actionApi.setBadgeText?.({ text, ...(tabId !== undefined ? { tabId } : {}) })
  } catch {
    // Ignore restricted pages
  }
}

export async function copyViaTab(tabId: number | undefined, text: string): Promise<void> {
  if (tabId === undefined) return
  try {
    await browser.tabs.sendMessage(tabId, { action: "COPY_TEXT", text })
  } catch {
    // Fallback if content script unavailable
  }
}

let rebuildTimer: ReturnType<typeof setTimeout> | null = null

export function scheduleRebuildContextMenus(tabUrl?: string): void {
  if (rebuildTimer) clearTimeout(rebuildTimer)
  rebuildTimer = setTimeout(() => {
    void rebuildContextMenus(tabUrl)
  }, 150)
}

export async function rebuildContextMenus(activeUrl?: string): Promise<void> {
  if (!browser.contextMenus) return
  try {
    await browser.contextMenus.removeAll()
    browser.contextMenus.create({
      id: ROOT_MENU_ID,
      title: "Akaromi",
      contexts: ["editable", "page"],
    })

    if (!isVaultUnlocked()) {
      browser.contextMenus.create({
        id: MENU_UNLOCK,
        parentId: ROOT_MENU_ID,
        title: "Unlock Akaromi Vault…",
        contexts: ["editable", "page"],
      })
      return
    }

    let url = activeUrl
    if (!url) {
      const [active] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => [])
      url = active?.url
    }

    const matchingLogins = url ? getMatchingLoginsForUrl(url).slice(0, 12) : []
    const cards = getUnlockedCiphers().filter((c) => !c.deletedAt && c.type === "CARD").slice(0, 10)
    const identities = getUnlockedCiphers().filter((c) => !c.deletedAt && c.type === "IDENTITY").slice(0, 10)

    if (matchingLogins.length > 0) {
      browser.contextMenus.create({
        id: MENU_AUTOFILL_LOGIN,
        parentId: ROOT_MENU_ID,
        title: "Autofill Login",
        contexts: ["editable", "page"],
      })
      browser.contextMenus.create({
        id: MENU_COPY_USER,
        parentId: ROOT_MENU_ID,
        title: "Copy Username",
        contexts: ["editable", "page"],
      })
      browser.contextMenus.create({
        id: MENU_COPY_PASS,
        parentId: ROOT_MENU_ID,
        title: "Copy Password",
        contexts: ["editable", "page"],
      })
      browser.contextMenus.create({
        id: MENU_COPY_TOTP,
        parentId: ROOT_MENU_ID,
        title: "Copy Verification Code (TOTP)",
        contexts: ["editable", "page"],
      })

      for (const { cipher } of matchingLogins) {
        const sub = cipher.data.itemType === "login" ? cipher.data.username || cipher.data.email || "" : ""
        const label = sub ? `${cipher.title} (${sub})` : cipher.title
        browser.contextMenus.create({
          id: `fill:${cipher.id}`,
          parentId: MENU_AUTOFILL_LOGIN,
          title: label,
          contexts: ["editable", "page"],
        })
        if (sub) {
          browser.contextMenus.create({
            id: `copy-user:${cipher.id}`,
            parentId: MENU_COPY_USER,
            title: label,
            contexts: ["editable", "page"],
          })
        }
        if (cipher.data.itemType === "login" && cipher.data.password) {
          browser.contextMenus.create({
            id: `copy-pass:${cipher.id}`,
            parentId: MENU_COPY_PASS,
            title: label,
            contexts: ["editable", "page"],
          })
        }
        if (cipher.data.itemType === "login" && cipher.data.totp?.secret) {
          browser.contextMenus.create({
            id: `copy-totp:${cipher.id}`,
            parentId: MENU_COPY_TOTP,
            title: label,
            contexts: ["editable", "page"],
          })
        }
      }
    }

    if (cards.length > 0) {
      browser.contextMenus.create({
        id: MENU_AUTOFILL_CARD,
        parentId: ROOT_MENU_ID,
        title: "Autofill Card",
        contexts: ["editable", "page"],
      })
      for (const card of cards) {
        const last4 = card.data.itemType === "card" ? card.data.cardNumber.replace(/\D/g, "").slice(-4) : ""
        browser.contextMenus.create({
          id: `fill:${card.id}`,
          parentId: MENU_AUTOFILL_CARD,
          title: last4 ? `${card.title} (•••• ${last4})` : card.title,
          contexts: ["editable", "page"],
        })
      }
    }

    if (identities.length > 0) {
      browser.contextMenus.create({
        id: MENU_AUTOFILL_IDENTITY,
        parentId: ROOT_MENU_ID,
        title: "Autofill Identity",
        contexts: ["editable", "page"],
      })
      for (const identity of identities) {
        browser.contextMenus.create({
          id: `fill:${identity.id}`,
          parentId: MENU_AUTOFILL_IDENTITY,
          title: identity.title,
          contexts: ["editable", "page"],
        })
      }
    }

    browser.contextMenus.create({
      id: MENU_GEN_PASS,
      parentId: ROOT_MENU_ID,
      title: "Generate & Copy Password",
      contexts: ["editable", "page"],
    })
  } catch {
    // Ignore menu race conditions
  }
}

export async function handleContextMenuClick(
  info: { menuItemId: string | number; frameId?: number },
  tab?: { id?: number; url?: string },
): Promise<void> {
  const id = String(info.menuItemId)
  const tabId = tab?.id
  const tabUrl = tab?.url ?? ""

  if (id === MENU_UNLOCK) {
    await openUnlockWindow({ type: "open-popup", tabId, url: tabUrl })
    return
  }

  if (id === MENU_GEN_PASS) {
    const res = generatePasswords({
      ...DEFAULT_PASSWORD_OPTIONS,
      length: 20,
      batch: 1,
    })
    await copyViaTab(tabId, res.passwords[0] ?? "")
    return
  }

  if (id.startsWith("fill:") && tabId !== undefined) {
    const cipherId = id.slice("fill:".length)
    const res = await buildFillPayload(cipherId, tabUrl)
    if (res.ok && res.payload) {
      await browser.tabs
        .sendMessage(
          tabId,
          { action: "FILL_PAYLOAD", payload: res.payload, httpDowngrade: res.httpDowngrade },
          info.frameId !== undefined ? { frameId: info.frameId } : undefined,
        )
        .catch(() => {})
      const prefs = await getPreferences()
      if (prefs.autoCopyTotpOnAutofill && res.totpCode) {
        await copyViaTab(tabId, res.totpCode)
      }
    }
    return
  }

  if (id.startsWith("copy-user:")) {
    const cipherId = id.slice("copy-user:".length)
    const cipher = getUnlockedCiphers().find((c) => c.id === cipherId)
    if (cipher?.data.itemType === "login") {
      await copyViaTab(tabId, cipher.data.username || cipher.data.email || "")
    }
    return
  }

  if (id.startsWith("copy-pass:")) {
    const cipherId = id.slice("copy-pass:".length)
    const cipher = getUnlockedCiphers().find((c) => c.id === cipherId)
    if (cipher?.data.itemType === "login" && cipher.data.password) {
      await copyViaTab(tabId, cipher.data.password)
    }
    return
  }

  if (id.startsWith("copy-totp:")) {
    const cipherId = id.slice("copy-totp:".length)
    const cipher = getUnlockedCiphers().find((c) => c.id === cipherId)
    if (cipher?.data.itemType === "login" && cipher.data.totp?.secret) {
      try {
        const { code } = await generateTotpCode(cipher.data.totp)
        await copyViaTab(tabId, code)
      } catch {
        // ignore invalid secret
      }
    }
  }
}
