/**
 * Timezone-independent, server-clock-drift-resistant UTC time helper for RFC 6238 TOTP.
 * Date.now() is always UTC epoch ms (immune to local timezones).
 * syncClockOffset() adjusts for local system clock skew using RTT midpoint compensation.
 */

let clockOffsetMs = 0
let lastSyncAtMs = 0

export function setClockOffsetMs(offsetMs: number): void {
  if (Number.isFinite(offsetMs)) {
    clockOffsetMs = Math.round(offsetMs)
    lastSyncAtMs = Date.now()
  }
}

export function getClockOffsetMs(): number {
  return clockOffsetMs
}

export function getLastClockSyncMs(): number {
  return lastSyncAtMs
}

export function getSyncedNowMs(): number {
  return Date.now() + clockOffsetMs
}

export async function syncClockOffset(fetchServerTimeMs: () => Promise<number | null>): Promise<number> {
  const t0 = Date.now()
  const serverTimeMs = await fetchServerTimeMs()
  const t1 = Date.now()
  if (typeof serverTimeMs === "number" && Number.isFinite(serverTimeMs)) {
    const midpoint = t0 + (t1 - t0) / 2
    clockOffsetMs = Math.round(serverTimeMs - midpoint)
    lastSyncAtMs = t1
  }
  return clockOffsetMs
}
