import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mockDb, mockEleuthia, req, resetAllMocks, TOKEN_A, TOKEN_B } from "./helpers/harness"

const { createPinService } = await import("../src/routes/pin")

const originalFetch = globalThis.fetch
let fetchCalls: Array<{ url: string; init?: RequestInit }> = []

beforeEach(() => {
  resetAllMocks()
  fetchCalls = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    fetchCalls.push({ url: String(input), init })
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe("GET /akaromi/pin/status", () => {
  test("returns default unlocked status for new user", async () => {
    const res = await req("/akaromi/pin/status", { token: TOKEN_A })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      failedAttempts: 0,
      remainingAttempts: 5,
      maxAttempts: 5,
      locked: false,
    })
  })
})

describe("POST /akaromi/pin/attempt & POST /akaromi/pin/reset", () => {
  test("decrements remaining attempts 1..4, locks on 5th (429 + logout + notification), does not re-notify on 6th, and resets cleanly", async () => {
    for (let i = 1; i <= 4; i++) {
      const res = await req("/akaromi/pin/attempt", {
        method: "POST",
        token: TOKEN_A,
        headers: { "user-agent": "TestBrowser/1.0" },
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { failedAttempts: number; remainingAttempts: number; locked: boolean; shouldLogout: boolean }
      expect(body.failedAttempts).toBe(i)
      expect(body.remainingAttempts).toBe(5 - i)
      expect(body.locked).toBe(false)
      expect(body.shouldLogout).toBe(false)
    }

    // Bob's status must be unaffected (tenant isolation)
    const bobStatus = (await (await req("/akaromi/pin/status", { token: TOKEN_B })).json()) as { failedAttempts: number }
    expect(bobStatus.failedAttempts).toBe(0)

    // 5th attempt triggers lockout, logout, and notification
    const fifth = await req("/akaromi/pin/attempt", {
      method: "POST",
      token: TOKEN_A,
      headers: { "user-agent": "TestBrowser/1.0" },
    })
    expect(fifth.status).toBe(429)
    const fifthBody = (await fifth.json()) as {
      locked: boolean
      shouldLogout: boolean
      sessionRevoked: boolean
      failedAttempts: number
      remainingAttempts: number
      error: string
    }
    expect(fifthBody.locked).toBe(true)
    expect(fifthBody.shouldLogout).toBe(true)
    expect(fifthBody.sessionRevoked).toBe(true)
    expect(fifthBody.error).toContain("Session revoked.")
    expect(fifthBody.failedAttempts).toBe(5)
    expect(fifthBody.remainingAttempts).toBe(0)
    expect(mockEleuthia.logoutCalls).toHaveLength(1)
    expect(fetchCalls.length).toBe(1)

    // 6th attempt stays locked without duplicate logout/notification (same token already revoked)
    const sixth = await req("/akaromi/pin/attempt", { method: "POST", token: TOKEN_A })
    expect(sixth.status).toBe(429)
    expect(mockEleuthia.logoutCalls).toHaveLength(1)
    expect(fetchCalls.length).toBe(1)

    // Status reflects locked state
    const lockedStatus = (await (await req("/akaromi/pin/status", { token: TOKEN_A })).json()) as { locked: boolean; remainingAttempts: number }
    expect(lockedStatus.locked).toBe(true)
    expect(lockedStatus.remainingAttempts).toBe(0)

    // Unverified reset while locked must fail with 403
    const unverifiedReset = await req("/akaromi/pin/reset", {
      method: "POST",
      token: TOKEN_A,
      body: { reason: "master_password" },
    })
    expect(unverifiedReset.status).toBe(403)
    expect(((await unverifiedReset.json()) as { code: string }).code).toBe("reauth-required")

    // Wrong password reset must fail with 403
    const wrongPassReset = await req("/akaromi/pin/reset", {
      method: "POST",
      token: TOKEN_A,
      body: { reason: "master_password", password: "wrong-password" },
    })
    expect(wrongPassReset.status).toBe(403)

    // Verified master password reset clears lockout
    const resetRes = await req("/akaromi/pin/reset", {
      method: "POST",
      token: TOKEN_A,
      body: { reason: "master_password", password: "alice-master-pass" },
    })
    expect(resetRes.status).toBe(200)
    expect(await resetRes.json()).toEqual({
      success: true,
      failedAttempts: 0,
      remainingAttempts: 5,
      maxAttempts: 5,
      locked: false,
    })

    // Invalid reset reason rejected
    expect(
      (await req("/akaromi/pin/reset", { method: "POST", token: TOKEN_A, body: { reason: "bypass" } })).status
    ).toBe(422)
  })

  test("does not falsely claim session revoked when logout fails, and retries on next locked attempt", async () => {
    for (let i = 1; i <= 4; i++) {
      await req("/akaromi/pin/attempt", { method: "POST", token: TOKEN_A })
    }

    mockEleuthia.logoutResult = { data: null, error: { status: 500 } }
    const fifth = await req("/akaromi/pin/attempt", { method: "POST", token: TOKEN_A })
    expect(fifth.status).toBe(429)
    const fifthBody = (await fifth.json()) as { sessionRevoked: boolean; error: string }
    expect(fifthBody.sessionRevoked).toBe(false)
    expect(fifthBody.error).not.toContain("Session revoked.")
    expect(fifthBody.error).toContain("revocation failed")
    expect(mockEleuthia.logoutCalls).toHaveLength(1)

    // Retry succeeds on subsequent locked attempt
    mockEleuthia.logoutResult = { data: { ok: true }, error: null }
    const sixth = await req("/akaromi/pin/attempt", { method: "POST", token: TOKEN_A })
    expect(sixth.status).toBe(429)
    const sixthBody = (await sixth.json()) as { sessionRevoked: boolean; error: string }
    expect(sixthBody.sessionRevoked).toBe(true)
    expect(sixthBody.error).toContain("Session revoked.")
    expect(mockEleuthia.logoutCalls).toHaveLength(2)
  })

  test("concurrent HTTP burst cannot bypass 5/5 lockout limit", async () => {
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => req("/akaromi/pin/attempt", { method: "POST", token: TOKEN_A }))
    )
    const statuses = responses.map((r) => r.status)
    expect(statuses.filter((s) => s === 200)).toHaveLength(4)
    expect(statuses.filter((s) => s === 429)).toHaveLength(8)
    expect(fetchCalls.length).toBe(1)
    expect(mockDb.pin_lockouts.rows[0]?.failedAttempts).toBe(5)
  })

  test("createPinService atomic mutex guarantees single lockout notification", async () => {
    const mem = new Map<string, { failedAttempts: number; lockedAt: Date | null }>()
    let logoutCalls = 0
    let notifyCalls = 0

    const svc = createPinService(
      {
        async get(userId) {
          return mem.get(userId) ?? null
        },
        async save(userId, failedAttempts, lockedAt) {
          mem.set(userId, { failedAttempts, lockedAt })
        },
      },
      {
        async logoutUserSession() {
          logoutCalls++
          return true
        },
        async notifyLockout() {
          notifyCalls++
          return true
        },
      }
    )

    const results = await Promise.all(
      Array.from({ length: 12 }, () => svc.recordFailure("user-1", "tok-1", "TestAgent/1.0"))
    )

    expect(results.filter((r) => r.locked)).toHaveLength(8)
    expect(mem.get("user-1")?.failedAttempts).toBe(5)
    expect(logoutCalls).toBe(1)
    expect(notifyCalls).toBe(1)
  })
})
