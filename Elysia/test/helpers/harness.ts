import { mock } from "bun:test"
import { Elysia } from "elysia"
import { treaty } from "@elysia/eden"
import {
    ALICE,
    BOB,
    CHARLIE,
    MemoryCollection as BaseMemoryCollection,
    TOKEN_ALICE,
    TOKEN_BOB,
    TOKEN_CHARLIE,
    USERS_BY_ID,
    authHeaders,
    createMockRedis,
    createMockSessionPlugin,
    handleRequest as baseHandleRequest,
    type MockUser,
} from "@namelessliberty/shared/testing"

export {
    ALICE,
    BOB,
    CHARLIE,
    TOKEN_ALICE,
    TOKEN_BOB,
    TOKEN_CHARLIE,
    USERS_BY_ID,
    authHeaders,
    type MockUser,
}

// ---------------------------------------------------------------------------
// Valid synthetic EncString envelopes & SPKI public keys for route validation
// ---------------------------------------------------------------------------
export const VALID_TYPE2 =
    "2.AAAAAAAAAAAAAAAAAAAAAA==|BBBBBBBBBBBBBBBBBBBBBB==|CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC="
export const VALID_TYPE2_ALT =
    "2.DDDDDDDDDDDDDDDDDDDDDD==|EEEEEEEEEEEEEEEEEEEEEE==|FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF="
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

export class MemoryCollection extends BaseMemoryCollection {
    override async create(data: Record<string, any>) {
        return super.create({
            invitedAt: new Date(),
            ...data,
        })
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
    redis: createMockRedis(mockRedisStore),
}))

mock.module("../../src/libs/session.ts", () => ({
    sessionPlugin: createMockSessionPlugin(USERS_BY_ID),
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
        const map = new Map<
            string,
            { id: string; username: string; displayName: string | null; avatarUrl: string | null }
        >()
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

export const api = treaty(testApp)

export function handleRequest(
    path: string,
    init: {
        method?: string
        token?: string
        headers?: Record<string, string>
        body?: unknown
    } = {},
): Promise<Response> {
    return baseHandleRequest(testApp, path, init)
}

export function resetAllMocks() {
    for (const col of Object.values(mockDb)) {
        col.clear()
    }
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
