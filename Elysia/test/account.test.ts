import { beforeEach, describe, expect, test } from "bun:test"
import {
    api,
    authHeaders,
    handleRequest,
    mockDb,
    resetAllMocks,
    sentNotifications,
    setupAccountFor,
    TOKEN_ALICE,
    VALID_AUTH_HASH,
    VALID_KDF_PARAMS,
    VALID_SPKI,
    VALID_SPKI_2,
    VALID_TYPE2,
    VALID_TYPE2_ALT,
} from "./helpers/harness.ts"

beforeEach(() => {
    resetAllMocks()
})

describe("Account routes (Eden Treaty & app.handle)", () => {
    test("rejects unauthenticated access with 401", async () => {
        const res = await handleRequest("/account/status")
        expect(res.status).toBe(401)
    })

    test("GET /account/status reports uninitialized before setup", async () => {
        const { data, error, status } = await api.account.status.get({
            headers: authHeaders(TOKEN_ALICE),
        })
        expect(error).toBeNull()
        expect(status).toBe(200)
        expect(data?.initialized).toBe(false)
        expect(data?.personalVaultId).toBeNull()
    })

    test("POST /account/setup initializes account + mandatory personal vault + default settings", async () => {
        const created = await setupAccountFor(TOKEN_ALICE)
        expect(created.initialized).toBe(true)
        expect(created.keyVersion).toBe(1)
        expect(created.personalVaultId).toBeTruthy()

        // Cannot initialize twice
        const dup = await api.account.setup.post(
            {
                kdfParams: VALID_KDF_PARAMS,
                clientAuthHash: VALID_AUTH_HASH,
                protectedSymmetricKey: VALID_TYPE2,
                publicKey: VALID_SPKI,
                protectedPrivateKey: VALID_TYPE2,
                personalVault: { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE2 },
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(dup.status).toBe(409)

        // Personal vault created and marked isPersonal: true
        const pv = await mockDb.vaults.where({ id: created.personalVaultId }).first()
        expect(pv?.isPersonal).toBe(true)
    })

    test("POST /account/setup rejects invalid KDF bounds and plaintext envelopes", async () => {
        const badKdf = await api.account.setup.post(
            {
                kdfParams: { ...VALID_KDF_PARAMS, kdfType: "pbkdf2-sha256", kdfIterations: 1000 },
                clientAuthHash: VALID_AUTH_HASH,
                protectedSymmetricKey: VALID_TYPE2,
                publicKey: VALID_SPKI,
                protectedPrivateKey: VALID_TYPE2,
                personalVault: { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE2 },
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(badKdf.status).toBe(400)

        const badEnvelope = await api.account.setup.post(
            {
                kdfParams: VALID_KDF_PARAMS,
                clientAuthHash: VALID_AUTH_HASH,
                protectedSymmetricKey: "plaintext-not-encstring",
                publicKey: VALID_SPKI,
                protectedPrivateKey: VALID_TYPE2,
                personalVault: { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE2 },
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(badEnvelope.status).toBe(400)
    })

    test("POST /account/verify checks auth hash verifier", async () => {
        await setupAccountFor(TOKEN_ALICE)

        const wrong = await api.account.verify.post(
            { clientAuthHash: "z".repeat(44) },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(wrong.status).toBe(401)

        const ok = await api.account.verify.post(
            { clientAuthHash: VALID_AUTH_HASH },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(ok.status).toBe(200)
        expect(ok.data?.verified).toBe(true)
    })

    test("PUT /account/master-password updates verifier and KDF params", async () => {
        await setupAccountFor(TOKEN_ALICE)
        const nextAuthHash = "b".repeat(44)
        const res = await api.account["master-password"].put(
            {
                currentClientAuthHash: VALID_AUTH_HASH,
                newClientAuthHash: nextAuthHash,
                kdfParams: { ...VALID_KDF_PARAMS, kdfIterations: 4 },
                protectedSymmetricKey: VALID_TYPE2_ALT,
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(res.status).toBe(200)

        const oldVerify = await api.account.verify.post(
            { clientAuthHash: VALID_AUTH_HASH },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(oldVerify.status).toBe(401)

        const newVerify = await api.account.verify.post(
            { clientAuthHash: nextAuthHash },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(newVerify.status).toBe(200)
        expect(newVerify.data?.protectedSymmetricKey).toBe(VALID_TYPE2_ALT)
    })

    test("POST /account/rotate-key rotates personal key, vault meta, folders, ciphers & notifies user", async () => {
        const alice = await setupAccountFor(TOKEN_ALICE)

        // Add a folder & cipher in the personal vault
        const fRes = await api.folders.post(
            { vaultId: alice.personalVaultId, encryptedName: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const folderId = (fRes.data as { folder: { id: string } }).folder.id

        const cRes = await api.ciphers.post(
            {
                vaultId: alice.personalVaultId,
                folderId,
                type: "LOGIN",
                wrappedItemKey: VALID_TYPE2,
                encryptedPayload: VALID_TYPE2,
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const cipherId = (cRes.data as { cipher: { id: string } }).cipher.id

        // Wrong nextKeyVersion rejected with 409
        const badVer = await api.account["rotate-key"].post(
            {
                currentClientAuthHash: VALID_AUTH_HASH,
                nextKeyVersion: 5,
                protectedSymmetricKey: VALID_TYPE2_ALT,
                publicKey: VALID_SPKI_2,
                protectedPrivateKey: VALID_TYPE2_ALT,
                personalVault: {
                    encryptedMeta: VALID_TYPE2_ALT,
                    wrappedVaultKey: VALID_TYPE2_ALT,
                    nextVaultKeyVersion: 2,
                    folders: [{ id: folderId, encryptedName: VALID_TYPE2_ALT }],
                    ciphers: [{ id: cipherId, wrappedItemKey: VALID_TYPE2_ALT, encryptedPayload: VALID_TYPE2_ALT }],
                },
                sharedVaultKeyUpdates: [],
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(badVer.status).toBe(409)

        // Valid rotation succeeds
        const rot = await api.account["rotate-key"].post(
            {
                currentClientAuthHash: VALID_AUTH_HASH,
                nextKeyVersion: 2,
                protectedSymmetricKey: VALID_TYPE2_ALT,
                publicKey: VALID_SPKI_2,
                protectedPrivateKey: VALID_TYPE2_ALT,
                personalVault: {
                    encryptedMeta: VALID_TYPE2_ALT,
                    wrappedVaultKey: VALID_TYPE2_ALT,
                    nextVaultKeyVersion: 2,
                    folders: [{ id: folderId, encryptedName: VALID_TYPE2_ALT }],
                    ciphers: [{ id: cipherId, wrappedItemKey: VALID_TYPE2_ALT, encryptedPayload: VALID_TYPE2_ALT }],
                },
                sharedVaultKeyUpdates: [],
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(rot.status).toBe(200)
        expect(rot.data?.keyVersion).toBe(2)

        const acc = await mockDb.akaromi_accounts.where({ userId: "user-alice" }).first()
        expect(acc?.publicKey).toBe(VALID_SPKI_2)
        expect(sentNotifications.some((n) => n.tag === "akaromi-key-rotated")).toBe(true)
    })
})
