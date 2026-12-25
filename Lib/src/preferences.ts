import type { PasswordMaskStyle } from "@NamelessLiberty/hephaestus"

export const PREFS_STORAGE_KEY = "akaromi:preferences:v1"
export const LOCK_CHANNEL_NAME = "akaromi:vault-events"

export interface AkaromiPreferences {
  autoLockMinutes: number
  clipboardTimeoutSeconds: number
  maskStyle: PasswordMaskStyle
  fixedMaskLength: number
}

export const DEFAULT_PREFERENCES: AkaromiPreferences = {
  autoLockMinutes: 15,
  clipboardTimeoutSeconds: 30,
  maskStyle: "pixel",
  fixedMaskLength: 0,
}

export const MASK_STYLE_OPTIONS: readonly { value: PasswordMaskStyle; label: string; description: string }[] = [
  { value: "pixel", label: "Pixel", description: "Mixed geometric Material You glyphs (default)" },
  { value: "diamonds", label: "Diamonds", description: "Rotated faceted squares" },
  { value: "blocks", label: "Blocks", description: "Compact rounded squircles" },
  { value: "bars", label: "Bars", description: "Minimal horizontal dashes" },
  { value: "dots", label: "Dots", description: "Standard circles" },
]

export interface PreferencesEventDetail {
  userId: string | null
  preferences: AkaromiPreferences
}

function getPrefsStorageKey(userId?: string | null): string {
  return userId ? `${PREFS_STORAGE_KEY}:${userId}` : PREFS_STORAGE_KEY
}

export function loadPreferences(userId?: string | null): AkaromiPreferences {
  if (typeof window === "undefined") return { ...DEFAULT_PREFERENCES }
  try {
    const raw = window.localStorage.getItem(getPrefsStorageKey(userId))
    if (!raw) return { ...DEFAULT_PREFERENCES }
    const parsed = JSON.parse(raw) as Partial<AkaromiPreferences>
    return {
      autoLockMinutes:
        typeof parsed.autoLockMinutes === "number" && parsed.autoLockMinutes >= 0 && parsed.autoLockMinutes <= 1440
          ? parsed.autoLockMinutes
          : DEFAULT_PREFERENCES.autoLockMinutes,
      clipboardTimeoutSeconds:
        typeof parsed.clipboardTimeoutSeconds === "number" &&
        parsed.clipboardTimeoutSeconds >= 0 &&
        parsed.clipboardTimeoutSeconds <= 600
          ? parsed.clipboardTimeoutSeconds
          : DEFAULT_PREFERENCES.clipboardTimeoutSeconds,
      maskStyle:
        parsed.maskStyle === "pixel" ||
        parsed.maskStyle === "diamonds" ||
        parsed.maskStyle === "blocks" ||
        parsed.maskStyle === "bars" ||
        parsed.maskStyle === "dots"
          ? parsed.maskStyle
          : DEFAULT_PREFERENCES.maskStyle,
      fixedMaskLength:
        typeof parsed.fixedMaskLength === "number" && parsed.fixedMaskLength >= 0 && parsed.fixedMaskLength <= 32
          ? parsed.fixedMaskLength
          : DEFAULT_PREFERENCES.fixedMaskLength,
    }
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

export function savePreferences(next: AkaromiPreferences, userId?: string | null): void {
  if (typeof window === "undefined") return
  try {
    const scopedUserId = userId ?? null
    window.localStorage.setItem(getPrefsStorageKey(scopedUserId), JSON.stringify(next))
    const detail: PreferencesEventDetail = { userId: scopedUserId, preferences: next }
    window.dispatchEvent(new CustomEvent<PreferencesEventDetail>("akaromi:preferences-updated", { detail }))
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(LOCK_CHANNEL_NAME)
      ch.postMessage({ type: "preferences", userId: scopedUserId, preferences: next })
      ch.close()
    }
  } catch {
    // Ignore storage errors
  }
}

export function broadcastVaultLock(): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem("akaromi:last-lock", String(Date.now()))
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(LOCK_CHANNEL_NAME)
      ch.postMessage({ type: "lock", at: Date.now() })
      ch.close()
    }
  } catch {
    // Ignore channel errors
  }
}
