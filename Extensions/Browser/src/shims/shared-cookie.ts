import { browser } from "wxt/browser"

const PREF_PREFIX = "akaromi.pref."
const memoryCache = new Map<string, string>()

function safeStorageGet(key: string): string | null {
  if (memoryCache.has(key)) return memoryCache.get(key) ?? null
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const val = window.localStorage.getItem(`${PREF_PREFIX}${key}`)
      if (val !== null) {
        memoryCache.set(key, val)
        return val
      }
    }
  } catch {
    // Content scripts or restricted contexts may deny localStorage
  }
  return null
}

function safeStorageSet(key: string, value: string): void {
  memoryCache.set(key, value)
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(`${PREF_PREFIX}${key}`, value)
    }
  } catch {
    // Ignore localStorage restrictions
  }
  try {
    if (browser?.storage?.local) {
      void browser.storage.local.set({ [`${PREF_PREFIX}${key}`]: value }).catch(() => {})
    }
  } catch {
    // Ignore outside extension context (e.g., unit tests)
  }
}

export function resolveSharedCookieDomain(_explicitDomain?: string): string | undefined {
  return undefined
}

export function readSharedCookie(name: string): string | null {
  return safeStorageGet(name)
}

export function writeSharedCookie(
  name: string,
  value: string,
  _options?: { domain?: string; maxAgeSeconds?: number },
): void {
  safeStorageSet(name, value)
}

export function readSharedPreference(key: string): string | null {
  const value = readSharedCookie(key)
  return value !== null && value.length > 0 ? value : null
}

export async function hydrateSharedPreferences(keys: readonly string[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  try {
    if (!browser?.storage?.local) return result
    const storageKeys = keys.map((k) => `${PREF_PREFIX}${k}`)
    const data = await browser.storage.local.get(storageKeys)
    for (const k of keys) {
      const raw = data[`${PREF_PREFIX}${k}`]
      if (typeof raw === "string" && raw.length > 0) {
        memoryCache.set(k, raw)
        result[k] = raw
        try {
          window.localStorage?.setItem(`${PREF_PREFIX}${k}`, raw)
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  return result
}
