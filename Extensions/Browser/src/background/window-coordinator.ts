import { browser } from "wxt/browser"
import { STORAGE_KEYS, type PendingUnlockAction } from "../lib/storage-types"

const activeWindows = new Map<string, number>()

async function openTopRightPopup(key: string, query: string, width = 430, height = 620): Promise<number | undefined> {
  const existingId = activeWindows.get(key)
  if (existingId !== undefined) {
    try {
      await browser.windows.update(existingId, { focused: true })
      return existingId
    } catch {
      activeWindows.delete(key)
    }
  }

  let left: number | undefined
  let top: number | undefined
  try {
    const win = await browser.windows.getLastFocused()
    if (win.left !== undefined && win.top !== undefined && win.width !== undefined) {
      left = Math.max(0, Math.round(win.left + win.width - width - 16))
      top = Math.max(0, Math.round(win.top + 48))
    }
  } catch {
    // Fallback to browser default placement
  }

  const url = browser.runtime.getURL(`/popup.html?${query}`)
  const created = await browser.windows.create({
    url,
    type: "popup",
    width,
    height,
    ...(left !== undefined && top !== undefined ? { left, top } : {}),
    focused: true,
  })
  if (created?.id !== undefined) {
    activeWindows.set(key, created.id)
  }
  return created?.id
}

export async function openUnlockWindow(pendingAction?: PendingUnlockAction): Promise<number | undefined> {
  if (pendingAction) {
    await browser.storage.session?.set({ [STORAGE_KEYS.SESSION_PENDING_UNLOCK]: pendingAction }).catch(() => {})
  }
  return openTopRightPopup("unlock", "window=unlock", 420, 560)
}

export async function consumePendingUnlockAction(): Promise<PendingUnlockAction | null> {
  try {
    const data = await browser.storage.session?.get([STORAGE_KEYS.SESSION_PENDING_UNLOCK])
    const pending = (data as Record<string, unknown> | undefined)?.[STORAGE_KEYS.SESSION_PENDING_UNLOCK] as PendingUnlockAction | undefined
    await browser.storage.session?.remove([STORAGE_KEYS.SESSION_PENDING_UNLOCK])
    return pending ?? null
  } catch {
    return null
  }
}

export async function openPasskeyWindow(sessionId: string): Promise<number | undefined> {
  return openTopRightPopup(`passkey:${sessionId}`, `window=passkey&sessionId=${encodeURIComponent(sessionId)}`, 440, 610)
}

export async function openSaveCredentialWindow(draftId: string): Promise<number | undefined> {
  return openTopRightPopup(`save:${draftId}`, `window=save-credential&draftId=${encodeURIComponent(draftId)}`, 430, 540)
}

export async function openFullTab(route?: string): Promise<void> {
  const qs = route ? `?view=tab&route=${encodeURIComponent(route)}` : "?view=tab"
  const url = browser.runtime.getURL(`/popup.html${qs}`)
  await browser.tabs.create({ url })
}

export async function openSidePanelForTab(tabId?: number): Promise<void> {
  const chromeAny = (globalThis as unknown as { chrome?: { sidePanel?: { open: (opts: { tabId?: number; windowId?: number }) => Promise<void> } } }).chrome
  if (chromeAny?.sidePanel?.open) {
    try {
      if (tabId !== undefined) {
        await chromeAny.sidePanel.open({ tabId })
      } else {
        const win = await browser.windows.getLastFocused()
        if (win.id !== undefined) {
          await chromeAny.sidePanel.open({ windowId: win.id })
        }
      }
      return
    } catch {
      // Fallback below
    }
  }
  const ffAny = (browser as unknown as { sidebarAction?: { open?: () => Promise<void> } }).sidebarAction
  if (ffAny?.open) {
    try {
      await ffAny.open()
      return
    } catch {
      // Fallback below
    }
  }
  await openFullTab()
}

export async function closeWindowById(windowId: number | undefined): Promise<void> {
  if (windowId === undefined) return
  try {
    await browser.windows.remove(windowId)
  } catch {
    // Already closed
  }
}

export function handleWindowRemoved(windowId: number, onPasskeyWindowClosed?: (sessionId: string) => void): void {
  for (const [key, id] of activeWindows.entries()) {
    if (id === windowId) {
      activeWindows.delete(key)
      if (key.startsWith("passkey:")) {
        onPasskeyWindowClosed?.(key.slice("passkey:".length))
      }
    }
  }
}
