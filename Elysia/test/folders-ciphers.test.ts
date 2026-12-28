import { beforeEach, describe, expect, test } from "bun:test"
import {
    api,
    authHeaders,
    mockDb,
    purgeExpiredTrash,
    resetAllMocks,
    setupAccountFor,
    TOKEN_ALICE,
    VALID_TYPE2,
    VALID_TYPE2_ALT,
} from "./helpers/harness.ts"

beforeEach(() => {
    resetAllMocks()
})

describe("Folders & Ciphers routes", () => {
    test("nested folders enforce cycle detection and reparent cleanly on delete", async () => {
        const alice = await setupAccountFor(TOKEN_ALICE)
        const f1Res = await api.folders.post(
            { vaultId: alice.personalVaultId, encryptedName: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const f1Id = (f1Res.data as { folder: { id: string } }).folder.id

        const f2Res = await api.folders.post(
            { vaultId: alice.personalVaultId, parentId: f1Id, encryptedName: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const f2Id = (f2Res.data as { folder: { id: string } }).folder.id

        // Moving parent into child must fail (cycle)
        const cycle = await api.folders({ id: f1Id }).patch(
            { parentId: f2Id },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(cycle.status).toBe(400)

        // Delete parent f1 -> child f2 reparented to null
        const del = await api.folders({ id: f1Id }).delete(undefined, {
            headers: authHeaders(TOKEN_ALICE),
        })
        expect(del.status).toBe(200)

        const f2Row = await mockDb.vault_folders.where({ id: f2Id }).first()
        expect(f2Row?.parentId ?? null).toBeNull()
    })

    test("cipher CRUD, optimistic revision conflict, pin/favorite meta, batch import", async () => {
        const alice = await setupAccountFor(TOKEN_ALICE)

        // Create
        const created = await api.ciphers.post(
            {
                vaultId: alice.personalVaultId,
                type: "LOGIN",
                wrappedItemKey: VALID_TYPE2,
                encryptedPayload: VALID_TYPE2,
                favorite: true,
                pinned: false,
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(created.status).toBe(201)
        const cipherId = (created.data as { cipher: { id: string } }).cipher.id

        // Optimistic revision update succeeds with revision 1 -> becomes 2
        const upd = await api.ciphers({ id: cipherId }).patch(
            { encryptedPayload: VALID_TYPE2_ALT, expectedRevision: 1 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(upd.status).toBe(200)
        expect((upd.data as { cipher: { revision: number } }).cipher.revision).toBe(2)

        // Stale revision 1 fails with 409
        const stale = await api.ciphers({ id: cipherId }).patch(
            { encryptedPayload: VALID_TYPE2, expectedRevision: 1 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(stale.status).toBe(409)

        // Pin on top via per-user meta
        const meta = await api.ciphers({ id: cipherId }).meta.put(
            { pinned: true, touchLastUsed: true },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(meta.status).toBe(200)
        expect(meta.data?.pinned).toBe(true)
        expect(meta.data?.favorite).toBe(true)

        // Batch import
        const batch = await api.ciphers.batch.post(
            {
                vaultId: alice.personalVaultId,
                items: [
                    { type: "KEY", wrappedItemKey: VALID_TYPE2, encryptedPayload: VALID_TYPE2 },
                    { type: "CARD", wrappedItemKey: VALID_TYPE2, encryptedPayload: VALID_TYPE2 },
                ],
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(batch.status).toBe(201)
        expect((batch.data as { importedCount: number }).importedCount).toBe(2)
    })

    test("trash, restore, empty trash, and 30-day automatic purge", async () => {
        const alice = await setupAccountFor(TOKEN_ALICE)

        const c1 = await api.ciphers.post(
            { vaultId: alice.personalVaultId, type: "NOTE", wrappedItemKey: VALID_TYPE2, encryptedPayload: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const c1Id = (c1.data as { cipher: { id: string } }).cipher.id

        // Move to trash & restore
        const trashRes = await api.ciphers({ id: c1Id }).trash.post({}, { headers: authHeaders(TOKEN_ALICE) })
        expect(trashRes.status).toBe(200)

        const restoreRes = await api.ciphers({ id: c1Id }).restore.post({}, { headers: authHeaders(TOKEN_ALICE) })
        expect(restoreRes.status).toBe(200)

        // Simulate item deleted 31 days ago -> auto-purged
        await mockDb.vault_ciphers.where({ id: c1Id }).updateFirst({
            deletedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
        })
        const purged = await purgeExpiredTrash()
        expect(purged).toBe(1)
        expect(await mockDb.vault_ciphers.where({ id: c1Id }).first()).toBeNull()

        // Empty trash endpoint
        const c2 = await api.ciphers.post(
            { vaultId: alice.personalVaultId, type: "IDENTITY", wrappedItemKey: VALID_TYPE2, encryptedPayload: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const c2Id = (c2.data as { cipher: { id: string } }).cipher.id
        await api.ciphers({ id: c2Id }).trash.post({}, { headers: authHeaders(TOKEN_ALICE) })

        const emptyRes = await api.ciphers.trash.delete(
            { query: { vaultId: alice.personalVaultId } },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(emptyRes.status).toBe(200)
        expect((emptyRes.data as { deletedCount: number }).deletedCount).toBe(1)
    })
})
