import { beforeEach, describe, expect, test } from "bun:test"
import {
    ALICE,
    api,
    authHeaders,
    BOB,
    CHARLIE,
    mockDb,
    resetAllMocks,
    sentNotifications,
    setupAccountFor,
    TOKEN_ALICE,
    TOKEN_BOB,
    TOKEN_CHARLIE,
    VALID_TYPE2,
    VALID_TYPE2_ALT,
    VALID_TYPE4,
} from "./helpers/harness.ts"

beforeEach(() => {
    resetAllMocks()
})

describe("Vaults, two-phase invites, roles & shared key rotation", () => {
    test("personal vault cannot be deleted or shared", async () => {
        const alice = await setupAccountFor(TOKEN_ALICE)

        const delRes = await api.vaults({ vaultId: alice.personalVaultId }).delete(undefined, {
            headers: authHeaders(TOKEN_ALICE),
        })
        expect(delRes.status).toBe(403)

        const prepRes = await api.vaults({ vaultId: alice.personalVaultId }).invites.prepare.post(
            { identifier: BOB.username },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(prepRes.status).toBe(403)
    })

    test("supports creating multiple custom vaults with no limit", async () => {
        await setupAccountFor(TOKEN_ALICE)

        for (let i = 0; i < 4; i++) {
            const res = await api.vaults.post(
                { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE4 },
                { headers: authHeaders(TOKEN_ALICE) },
            )
            expect(res.status).toBe(201)
        }

        const list = await api.vaults.get({ headers: authHeaders(TOKEN_ALICE) })
        expect(list.status).toBe(200)
        // 1 personal + 4 custom
        expect(list.data?.vaults).toHaveLength(5)
        expect(list.data?.vaults[0]?.isPersonal).toBe(true)
    })

    test("full invite flow with custom message, Eleuthia notification, acceptance, and key rotation on removal", async () => {
        await setupAccountFor(TOKEN_ALICE)
        await setupAccountFor(TOKEN_BOB)
        await setupAccountFor(TOKEN_CHARLIE)

        const created = await api.vaults.post(
            { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE4 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const vaultId = (created.data as { vault: { id: string } }).vault.id

        // Exact lookup by email returns Bob + his public key
        const prep = await api.vaults({ vaultId }).invites.prepare.post(
            { identifier: BOB.email },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(prep.status).toBe(200)
        expect(prep.data?.targetUser.id).toBe(BOB.id)
        expect(prep.data?.initialized).toBe(true)

        // Substring lookup must NOT match (prevents enumeration)
        const partial = await api.vaults({ vaultId }).invites.prepare.post(
            { identifier: "bo" },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(partial.status).toBe(404)

        // Invite Bob with a custom message
        const invBob = await api.vaults({ vaultId }).invites.post(
            {
                targetUserId: BOB.id,
                role: "editor",
                wrappedVaultKey: VALID_TYPE4,
                customMessage: "Welcome to the team vault!",
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(invBob.status).toBe(201)
        const bobMemberId = (invBob.data as { member: { id: string } }).member.id

        // Verify notification sent to Bob with custom message and actionConfirm block
        const bobNotif = sentNotifications.find((n) => n.userId === BOB.id && n.tag === `vault-invite-${vaultId}`)
        expect(bobNotif).toBeDefined()
        expect(bobNotif?.body).toContain("Welcome to the team vault!")
        expect(Array.isArray(bobNotif?.blocks)).toBe(true)

        // Bob sees pending invite and accepts
        const bobListBefore = await api.vaults.get({ headers: authHeaders(TOKEN_BOB) })
        expect(bobListBefore.data?.incomingInvites).toHaveLength(1)

        const accept = await api.vaults({ vaultId }).invites.respond.post(
            { accept: true },
            { headers: authHeaders(TOKEN_BOB) },
        )
        expect(accept.status).toBe(200)
        expect(accept.data?.status).toBe("active")

        // Add folder & cipher in shared vault
        const fRes = await api.folders.post(
            { vaultId, encryptedName: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_BOB) },
        )
        expect(fRes.status).toBe(201)
        const folderId = (fRes.data as { folder: { id: string } }).folder.id

        const cRes = await api.ciphers.post(
            {
                vaultId,
                folderId,
                type: "LOGIN",
                wrappedItemKey: VALID_TYPE2,
                encryptedPayload: VALID_TYPE2,
            },
            { headers: authHeaders(TOKEN_BOB) },
        )
        expect(cRes.status).toBe(201)
        const cipherId = (cRes.data as { cipher: { id: string } }).cipher.id

        // Remove Bob atomically while rotating Shared Vault Key to v2
        const aliceMember = await mockDb.vault_members.where({ vaultId, userId: ALICE.id }).first()
        const rot = await api.vaults({ vaultId })["rotate-key"].post(
            {
                nextKeyVersion: 2,
                encryptedMeta: VALID_TYPE2_ALT,
                removeMemberId: bobMemberId,
                members: [{ memberId: aliceMember!.id, wrappedVaultKey: VALID_TYPE4 }],
                folders: [{ id: folderId, encryptedName: VALID_TYPE2_ALT }],
                ciphers: [{ id: cipherId, wrappedItemKey: VALID_TYPE2_ALT }],
            },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(rot.status).toBe(200)
        expect(rot.data?.keyVersion).toBe(2)

        // Bob removed & received removal notification
        expect(await mockDb.vault_members.where({ vaultId, userId: BOB.id }).first()).toBeNull()
        const removedNotif = sentNotifications.find(
            (n) => n.userId === BOB.id && n.tag === `vault-removed-${vaultId}`,
        )
        expect(removedNotif).toBeDefined()
        expect(removedNotif?.body).toContain("rotated")
    })

    test("two-phase invite for user who has not yet set up Akaromi", async () => {
        await setupAccountFor(TOKEN_ALICE)

        const created = await api.vaults.post(
            { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE4 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const vaultId = (created.data as { vault: { id: string } }).vault.id

        // Charlie has NOT initialized Akaromi yet
        const prep = await api.vaults({ vaultId }).invites.prepare.post(
            { identifier: CHARLIE.username },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(prep.data?.initialized).toBe(false)
        expect(prep.data?.akaromiPublicKey).toBeNull()

        const inv = await api.vaults({ vaultId }).invites.post(
            { targetUserId: CHARLIE.id, role: "viewer", wrappedVaultKey: null },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(inv.status).toBe(201)
        const memberId = (inv.data as { member: { id: string; status: string } }).member.id
        expect((inv.data as { member: { status: string } }).member.status).toBe("invited_pending_setup")

        // Accepting before setup returns 409 SETUP_REQUIRED
        const blocked = await api.vaults({ vaultId }).invites.respond.post(
            { accept: true },
            { headers: authHeaders(TOKEN_CHARLIE) },
        )
        expect(blocked.status).toBe(409)

        // Charlie initializes Akaromi, then accepts -> accepted_awaiting_key
        await setupAccountFor(TOKEN_CHARLIE)
        const accepted = await api.vaults({ vaultId }).invites.respond.post(
            { accept: true },
            { headers: authHeaders(TOKEN_CHARLIE) },
        )
        expect(accepted.status).toBe(200)
        expect(accepted.data?.status).toBe("accepted_awaiting_key")

        // Alice confirms and wraps the shared vault key for Charlie
        const confirm = await api.vaults({ vaultId }).members({ memberId }).confirm.post(
            { wrappedVaultKey: VALID_TYPE4 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(confirm.status).toBe(200)

        const charlieMem = await mockDb.vault_members.where({ id: memberId }).first()
        expect(charlieMem?.status).toBe("active")
        expect(sentNotifications.some((n) => n.userId === CHARLIE.id && n.tag === `vault-access-granted-${vaultId}`)).toBe(true)
    })

    test("viewer role cannot write ciphers or folders, owner can change roles", async () => {
        await setupAccountFor(TOKEN_ALICE)
        await setupAccountFor(TOKEN_BOB)

        const created = await api.vaults.post(
            { encryptedMeta: VALID_TYPE2, wrappedVaultKey: VALID_TYPE4 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const vaultId = (created.data as { vault: { id: string } }).vault.id

        const inv = await api.vaults({ vaultId }).invites.post(
            { targetUserId: BOB.id, role: "viewer", wrappedVaultKey: VALID_TYPE4 },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        const bobMemberId = (inv.data as { member: { id: string } }).member.id
        await api.vaults({ vaultId }).invites.respond.post({ accept: true }, { headers: authHeaders(TOKEN_BOB) })

        // Viewer denied creating cipher / folder
        const deniedFolder = await api.folders.post(
            { vaultId, encryptedName: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_BOB) },
        )
        expect(deniedFolder.status).toBe(403)

        const deniedCipher = await api.ciphers.post(
            { vaultId, type: "NOTE", wrappedItemKey: VALID_TYPE2, encryptedPayload: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_BOB) },
        )
        expect(deniedCipher.status).toBe(403)

        // Owner promotes Bob to editor -> now can write
        const promote = await api.vaults({ vaultId }).members({ memberId: bobMemberId }).patch(
            { role: "editor" },
            { headers: authHeaders(TOKEN_ALICE) },
        )
        expect(promote.status).toBe(200)

        const allowed = await api.ciphers.post(
            { vaultId, type: "NOTE", wrappedItemKey: VALID_TYPE2, encryptedPayload: VALID_TYPE2 },
            { headers: authHeaders(TOKEN_BOB) },
        )
        expect(allowed.status).toBe(201)
    })
})
