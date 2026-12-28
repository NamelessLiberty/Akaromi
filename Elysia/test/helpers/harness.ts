import { mock } from "bun:test"
import { Elysia } from "elysia"
import { treaty } from "@elysia/eden"
import { generateId } from "../../src/libs/security.ts"

export interface MockUser {
    id: string
    username: string
    email: string
    displayName: string | null
    avatarUrl: string | null
    totpEnabled: boolean
    emailMfaEnabled: boolean
    securityVersion: number
}

export const ALICE: MockUser = {
    id: "user-alice",
    username: "alice",
    email: "alice@example.com",
    displayName: "Alice",
    avatarUrl: null,
    totpEnabled: false,
    emailMfaEnabled: false,
    securityVersion: 1,
}

export const BOB: MockUser = {
    id: "user-bob",
    username: "bob",
    email: "bob@example.com",
    displayName: "Bob",
    avatarUrl: null,
    totpEnabled: false,
    emailMfaEnabled: false,
    securityVersion: 1,
}

export const CHARLIE: MockUser = {
    id: "user-charlie",
    username: "charlie",
    email: "charlie@example.com",
    displayName: "Charlie",
    avatarUrl: null,
    totpEnabled: false,
    emailMfaEnabled: false,
    securityVersion: 1,
}

export const USERS_BY_ID = new Map<string, MockUser>([
    [ALICE.id, ALICE],
    [BOB.id, BOB],
    [CHARLIE.id, CHARLIE],
])

export const TOKEN_ALICE = "test-user-alice"
export const TOKEN_BOB = "test-user-bob"
export const TOKEN_CHARLIE = "test-user-charlie"

// ---------------------------------------------------------------------------
// Valid synthetic EncString envelopes & SPKI public keys for route validation
// ---------------------------------------------------------------------------
export const VALID_TYPE2 = "2.AAAAAAAAAAAAAAAAAAAAAA==|BBBBBBBBBBBBBBBBBBBBBB==|CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC="
export const VALID_TYPE2_ALT = "2.DDDDDDDDDDDDDDDDDDDDDD==|EEEEEEEEEEEEEEEEEEEEEE==|FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF="
export const VALID_TYPE4 = `4.${"A".repeat(344)}`
export const VALID_SPKI = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA" + "A".repeat(348)
export const VALID_SPKI_2 = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA" + "B".repeat(348)
export const VALID_AUTH_HASH = "a".repeat(44)
export const VALID_KDF_PARAMS = {
    kdfType: "argon2id" as const,
    kdfIterations: 3,
    kdfMemoryMb: 64,
    kdfParallelism: 4,
    kdfSalt: "s".repeat(44),
}

// ---------------------------------------------------------------------------
// In-memory Prisma Mongo ORM collection
// ---------------------------------------------------------------------------
type Row = Record<string, any>

export class MemoryCollection {
    rows: Row[] = []

    clear() {
        this.rows = []
    }

    where(filter: Record<string, any>) {
        const matches = (row: Row) =>
            Object.entries(filter).every(([k, v]) => {
                if (v === undefined) return true
                return (row[k] ?? null) === (v ?? null)
            })

        return {
            first: async () => {
                const found = this.rows.find(matches)
                return found ? { ...found } : null
            },
            all: async () => this.rows.filter(matches).map((r) => ({ ...r })),
            updateFirst: async (data: Record<string, any>) => {
                const idx = this.rows.findIndex(matches)
                if (idx === -1) return null
                const updated = { ...this.rows[idx]!, ...data }
                this.rows[idx] = updated
                return { ...updated }
            },
            deleteFirst: async () => {
                const idx = this.rows.findIndex(matches)
                if (idx === -1) return null
                const [removed] = this.rows.splice(idx, 1)
                return removed ? { ...removed } : null
            },
        }
    }

    async all() {
        return this.rows.map((r) => ({ ...r }))
    }

    async create(data: Record<string, any>) {
        const row: Row = {
            ...data,
            id: data.id ?? generateId(),
            invitedAt: data.invitedAt ?? new Date(),
            createdAt: data.createdAt ?? new Date(),
            updatedAt: data.updatedAt ?? new Date(),
        }
        this.rows.push(row)
        return { ...row }
    }
}

export const mockDb = {
    akaromi_accounts: new MemoryCollection(),
    vaults: new MemoryCollection(),
    vault_members: new MemoryCollection(),
    vault_folders: new MemoryCollection(),
    vault_ciphers: new MemoryCollection(),
    user_cipher_meta: new MemoryCollection(),
    passkey_challenges: new MemoryCollection(),
    user_settings: new MemoryCollection(),
}

export const mockRedisStore = new Map<string, string>()

export interface RecordedNotification {
    userId: string
    tag?: string
    title: string
    body?: string
    link?: string
    priority?: string
    blocks?: unknown[]
    callbackPath?: string
}

export const sentNotifications: RecordedNotification[] = []

// Register module mocks BEFORE importing routes
mock.module("../../src/libs/prisma/db.ts", () => ({
    db: { orm: mockDb },
    mongoDb: undefined,
    mongoClient: undefined,
    mongoDbName: undefined,
    contract: {},
}))

mock.module("../../src/libs/redis/index.ts", () => ({
    redis: {
        ping: async () => "PONG",
        get: async (key: string) => mockRedisStore.get(key) ?? null,
        set: async (key: string, val: string) => {
            mockRedisStore.set(key, val)
            return "OK"
        },
        expire: async () => 1,
    },
}))

mock.module("../../src/libs/session.ts", () => ({
    sessionPlugin: new Elysia({ name: "mock-session-plugin" }).derive(
        "global",
        ({ headers }) => {
            const auth = headers.authorization ?? ""
            const match = /^Bearer test-(.+)$/.exec(auth)
            const user = match ? (USERS_BY_ID.get(match[1]!) ?? null) : null
            return {
                user,
                isService: headers["x-test-service"] === "1",
            }
        },
    ),
}))

mock.module("../../src/libs/eleuthia-peer.ts", () => ({
    lookupEleuthiaUser: async (identifier: string) => {
        const lower = identifier.trim().toLowerCase()
        for (const u of USERS_BY_ID.values()) {
            if (u.username.toLowerCase() === lower || u.email.toLowerCase() === lower) {
                return {
                    id: u.id,
                    username: u.username,
                    displayName: u.displayName,
                    avatarUrl: u.avatarUrl,
                }
            }
        }
        return null
    },
    fetchEleuthiaUsersByIds: async (userIds: readonly string[]) => {
        const map = new Map<string, { id: string; username: string; displayName: string | null; avatarUrl: string | null }>()
        for (const id of userIds) {
            const u = USERS_BY_ID.get(id)
            if (u) {
                map.set(id, {
                    id: u.id,
                    username: u.username,
                    displayName: u.displayName,
                    avatarUrl: u.avatarUrl,
                })
            }
        }
        return map
    },
    sendEleuthiaNotification: async (payload: RecordedNotification) => {
        sentNotifications.push(payload)
        return true
    },
}))

const { accountRoutes } = await import("../../src/routes/account/index.ts")
const { vaultRoutes } = await import("../../src/routes/vaults/index.ts")
const { folderRoutes } = await import("../../src/routes/folders/index.ts")
const { cipherRoutes, purgeExpiredTrash } = await import("../../src/routes/ciphers/index.ts")
const { passkeyRoutes } = await import("../../src/routes/passkeys/index.ts")
const { reportRoutes } = await import("../../src/routes/reports/index.ts")
const { settingsRoutes } = await import("../../src/routes/settings/index.ts")
const { notificationCallbackRoutes } = await import("../../src/routes/notifications/index.ts")

export { purgeExpiredTrash }

export const testApp = new Elysia({ name: "akaromi-test-app", strictPath: false })
    .use(accountRoutes)
    .use(vaultRoutes)
    .use(folderRoutes)
    .use(cipherRoutes)
    .use(passkeyRoutes)
    .use(reportRoutes)
    .use(settingsRoutes)
    .use(notificationCallbackRoutes)

export type TestApp = typeof testApp

/**
 * In-memory Eden Treaty client as documented at https://next.elysiajs.com/patterns/unit-test/
 */
export const api = treaty(testApp)

export function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
    return {
        authorization: `Bearer ${token}`,
        ...extra,
    }
}

/**
 * Direct `app.handle(new Request(...))` helper as documented at https://next.elysiajs.com/patterns/unit-test/
 */
export async function handleRequest(
    path: string,
    init: {
        method?: string
        token?: string
        headers?: Record<string, string>
        body?: unknown
    } = {},
): Promise<Response> {
    const headers = new Headers(init.headers)
    if (init.token) {
        headers.set("authorization", `Bearer ${init.token}`)
    }
    if (init.body !== undefined && !headers.has("content-type")) {
        headers.set("content-type", "application/json")
    }
    const req = new Request(`http://localhost${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
    return testApp.handle(req)
}

export function resetAllMocks() {
    mockDb.akaromi_accounts.clear()
    mockDb.vaults.clear()
    mockDb.vault_members.clear()
    mockDb.vault_folders.clear()
    mockDb.vault_ciphers.clear()
    mockDb.user_cipher_meta.clear()
    mockDb.passkey_challenges.clear()
    mockDb.user_settings.clear()
    mockRedisStore.clear()
    sentNotifications.length = 0
}

export async function setupAccountFor(token: string) {
    const { data, error, status } = await api.account.setup.post(
        {
            kdfParams: VALID_KDF_PARAMS,
            clientAuthHash: VALID_AUTH_HASH,
            protectedSymmetricKey: VALID_TYPE2,
            publicKey: VALID_SPKI,
            protectedPrivateKey: VALID_TYPE2,
            personalVault: {
                encryptedMeta: VALID_TYPE2,
                wrappedVaultKey: VALID_TYPE2,
            },
        },
        { headers: authHeaders(token) },
    )
    if (error || status !== 201) {
        throw new Error(`setupAccountFor failed: ${status} ${JSON.stringify(error)}`)
    }
    return data as {
        initialized: boolean
        keyVersion: number
        personalVaultId: string
        publicKey: string
        protectedSymmetricKey: string
        protectedPrivateKey: string
    }
}
