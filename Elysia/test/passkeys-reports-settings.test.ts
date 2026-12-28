import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { MAX_PASSKEY_CHALLENGES_PER_USER } from "../src/libs/security.ts"
import {
    api,
    authHeaders,
    handleRequest,
    mockDb,
    mockRedisStore,
    resetAllMocks,
    setupAccountFor,
    TOKEN_ALICE,
    TOKEN_BOB,
    VALID_TYPE2,
    VALID_TYPE4,
} from "./helpers/harness.ts"

const originalFetch = globalThis.fetch

beforeEach(() => {
    resetAllMocks()
})

afterEach(() => {
    globalThis.fetch = originalFetch
})

describe("Passkeys, Breach Reports, Settings & Notification Callbacks", () => {
    test("passkey registration rejects missing origin and enforces per-user challenge cap", async () => {
        const missing = await handleRequest("/passkeys/register/options", {
            method: "POST",
            token: TOKEN_ALICE,
            body: {},
        })
        expect(missing.status).toBe(400)

        for (let i = 0; i < MAX_PASSKEY_CHALLENGES_PER_USER; i++) {
            const r = await handleRequest("/passkeys/register/options", {
                method: "POST",
                token: TOKEN_ALICE,
                headers: { origin: "http://localhost:10005" },
                body: { rpName: "Akaromi Test" },
            })
            expect(r.status).toBe(200)
        }

        const overflow = await handleRequest("/passkeys/register/options", {
            method: "POST",
            token: TOKEN_ALICE,
            headers: { origin: "http://localhost:10005" },
            body: {},
        })
        expect(overflow.status).toBe(429)
    })

    test("POST /reports/breach-check normalizes XposedOrNot response and caches in Redis by SHA-256", async () => {
        let fetchCalls = 0
        globalThis.fetch = (async () => {
            fetchCalls++
            return new Response(
                JSON.stringify({
                    ExposedBreaches: {
                        breaches_details: [
                            {
                                breach: "ExampleLeak",
                                domain: "example.com",
                                xposed_date: "2024-05-01",
                                xposed_records: 50000,
                                xposed_data: "Email addresses; Passwords",
                                industry: "Tech",
                                password_risk: "hardtocrack",
                                details: "Sample leak details",
                            },
                        ],
                    },
                    BreachMetrics: {
                        risk: [{ risk_score: 72, risk_label: "High" }],
                    },
                }),
                { status: 200, headers: { "content-type": "application/json" } },
            )
        }) as unknown as typeof fetch

        const first = await api.reports["breach-check"].post(
            { email: "alice@example.com" },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(first.status).toBe(200)
        expect((first.data as { cached: boolean }).cached).toBe(false)
        expect((first.data as { report: { breached: boolean; totalBreaches: number } }).report.breached).toBe(true)
        expect((first.data as { report: { totalBreaches: number } }).report.totalBreaches).toBe(1)

        // Second call served from Redis cache (raw email NOT stored as Redis key)
        const second = await api.reports["breach-check"].post(
            { email: "alice@example.com" },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(second.status).toBe(200)
        expect((second.data as { cached: boolean }).cached).toBe(true)
        expect(fetchCalls).toBe(1)
        expect(Array.from(mockRedisStore.keys()).some((k) => k.includes("alice@example.com"))).toBe(false)
    })

    test("POST /reports/breach-check handles 404 (clean email) gracefully", async () => {
        globalThis.fetch = (async () => new Response("", { status: 404 })) as unknown as typeof fetch

        const res = await api.reports["breach-check"].post(
            { email: "clean@example.com" },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(res.status).toBe(200)
        expect((res.data as { report: { breached: boolean; totalBreaches: number } }).report.breached).toBe(false)
        expect((res.data as { report: { totalBreaches: number } }).report.totalBreaches).toBe(0)
    })

    test("GET & PUT /settings persist lock preferences", async () => {
        const def = await api.settings.get({ headers: authHeaders(TOKEN_ALICE) })
        expect(def.status).toBe(200)
        expect(def.data?.settings.autoLockMinutes).toBe(15)

        const upd = await api.settings.put(
            { autoLockMinutes: 5, lockOnHidden: true },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(upd.status).toBe(200)
        expect(upd.data?.settings.autoLockMinutes).toBe(5)
        expect(upd.data?.settings.lockOnHidden).toBe(true)
    })

    test("POST /notifications/action rejects unsigned callers with 403 and accept logic transitions invite to active", async () => {
        await setupAccountFor(TOKEN_ALICE)
        await setupAccountFor(TOKEN_BOB)

        const created = await api.vaults.post(
            { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE4 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const vaultId = (created.data as { vault: { id: string } }).vault.id

        await api.vaults({ vaultId }).invites.post(
            { targetUserId: "user-bob", role: "editor", wrappedVaultKey: VALID_TYPE4 },
            { headers: authHeaders(TOKEN_ALICE) },
        )

        // Unsigned call must be blocked by internalOnly guard
        const unsigned = await handleRequest("/notifications/action", {
            method: "POST",
            token: TOKEN_BOB,
            body: {
                notificationId: "notif-1",
                userId: "user-bob",
                actionId: `accept_vault_invite:${vaultId}`,
            },
        })
        expect(unsigned.status).toBe(403)

        // Accepting the invite transitions Bob's membership to active
        const accepted = await api.vaults({ vaultId }).invites.respond.post(
            { accept: true },
            { headers: authHeaders(TOKEN_BOB) },
        )
        expect(accepted.status).toBe(200)
        const bobMem = await mockDb.vault_members.where({ vaultId, userId: "user-bob" }).first()
        expect(bobMem?.status).toBe("active")
    })
})
