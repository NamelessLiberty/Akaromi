import { Elysia, t } from "elysia"
import { db } from "../../libs/prisma/db.ts"
import { sessionPlugin } from "../../libs/session.ts"
import {
    fetchEleuthiaUsersByIds,
    lookupEleuthiaUser,
    sendEleuthiaNotification,
} from "../../libs/eleuthia-peer.ts"
import {
    canManageVault,
    generateId,
    isValidEncString,
    sanitizeCustomMessage,
    type VaultRole,
} from "../../libs/security.ts"

const ShareableRoleSchema = t.Union([
    t.Literal("admin"),
    t.Literal("editor"),
    t.Literal("viewer"),
])

export async function respondToVaultInvite(
    userId: string,
    username: string,
    vaultId: string,
    accept: boolean,
): Promise<{ ok: true; status: string } | { ok: false; httpStatus: number; code: string; error: string }> {
    const membership = await db.orm.vault_members.where({ vaultId, userId }).first()
    if (!membership || (membership.status !== "invited" && membership.status !== "invited_pending_setup")) {
        return { ok: false, httpStatus: 404, code: "NOT_FOUND", error: "Pending vault invite not found" }
    }

    const vault = await db.orm.vaults.where({ id: vaultId }).first()
    if (!vault || vault.isPersonal) {
        return { ok: false, httpStatus: 404, code: "NOT_FOUND", error: "Vault not found" }
    }

    if (!accept) {
        await db.orm.vault_members.where({ id: membership.id }).deleteFirst()
        void sendEleuthiaNotification({
            userId: membership.invitedByUserId,
            tag: `vault-invite-declined-${vaultId}-${userId}`,
            title: "Vault invite declined",
            body: `@${username} declined your shared vault invite.`,
            priority: "low",
            link: `/vault?vault=${vaultId}`,
        })
        return { ok: true, status: "declined" }
    }

    const account = await db.orm.akaromi_accounts.where({ userId }).first()
    if (!account) {
        return {
            ok: false,
            httpStatus: 409,
            code: "SETUP_REQUIRED",
            error: "Please set up your Akaromi Master Password before accepting this vault invite.",
        }
    }

    const now = new Date()
    if (membership.wrappedVaultKey && membership.status === "invited") {
        await db.orm.vault_members.where({ id: membership.id }).updateFirst({
            status: "active",
            acceptedAt: now,
            updatedAt: now,
        })
        void sendEleuthiaNotification({
            userId: membership.invitedByUserId,
            tag: `vault-invite-accepted-${vaultId}-${userId}`,
            title: "Vault invite accepted",
            body: `@${username} joined your shared vault.`,
            priority: "low",
            link: `/vault?vault=${vaultId}`,
        })
        return { ok: true, status: "active" }
    }

    // Invitee just initialized Akaromi; Owner/Admin needs to wrap the vault key for them.
    await db.orm.vault_members.where({ id: membership.id }).updateFirst({
        status: "accepted_awaiting_key",
        acceptedAt: now,
        updatedAt: now,
    })

    const allMembers = await db.orm.vault_members.where({ vaultId }).all()
    const managers = allMembers.filter(
        (m) => m.status === "active" && canManageVault(m.role) && m.userId !== userId,
    )
    await Promise.all(
        managers.map((m) =>
            sendEleuthiaNotification({
                userId: m.userId,
                tag: `vault-awaiting-key-${vaultId}-${userId}`,
                title: "Confirm shared vault member",
                body: `@${username} accepted your invite and is ready to receive encrypted vault access.`,
                priority: "medium",
                link: `/vault?vault=${vaultId}&manage=1`,
            }),
        ),
    )

    return { ok: true, status: "accepted_awaiting_key" }
}

export const vaultRoutes = new Elysia({
    name: "akaromi-vault-routes",
    prefix: "/vaults",
})
    .use(sessionPlugin)
    .get(
        "/",
        {
            detail: { summary: "List accessible vaults, pending invites, and live Eleuthia member profiles", tags: ["Vaults"] },
        },
        async ({ user, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })

            const myMemberships = await db.orm.vault_members.where({ userId: user.id }).all()
            const vaultIds = myMemberships.map((m) => m.vaultId)

            const [vaultRows, allMemberRows] = await Promise.all([
                Promise.all(vaultIds.map((id) => db.orm.vaults.where({ id }).first())),
                Promise.all(vaultIds.map((id) => db.orm.vault_members.where({ vaultId: id }).all())),
            ])

            const vaultMap = new Map<string, NonNullable<(typeof vaultRows)[number]>>()
            for (const v of vaultRows) {
                if (v) vaultMap.set(v.id, v)
            }

            const membersByVault = new Map<string, typeof allMemberRows[number]>()
            const userIdsToResolve = new Set<string>()
            for (let i = 0; i < vaultIds.length; i++) {
                const list = allMemberRows[i] ?? []
                membersByVault.set(vaultIds[i]!, list)
                for (const m of list) {
                    userIdsToResolve.add(m.userId)
                    userIdsToResolve.add(m.invitedByUserId)
                }
            }

            const [userProfiles, memberAccounts] = await Promise.all([
                fetchEleuthiaUsersByIds(Array.from(userIdsToResolve)),
                Promise.all(
                    Array.from(userIdsToResolve).map((uid) =>
                        db.orm.akaromi_accounts.where({ userId: uid }).first(),
                    ),
                ),
            ])

            const pubKeyMap = new Map<string, string | null>()
            const uidArr = Array.from(userIdsToResolve)
            for (let i = 0; i < uidArr.length; i++) {
                pubKeyMap.set(uidArr[i]!, memberAccounts[i]?.publicKey ?? null)
            }

            const vaults = []
            const incomingInvites = []

            for (const myMem of myMemberships) {
                const vault = vaultMap.get(myMem.vaultId)
                if (!vault) continue

                if (myMem.status === "invited" || myMem.status === "invited_pending_setup" || myMem.status === "accepted_awaiting_key") {
                    const inviter = userProfiles.get(myMem.invitedByUserId)
                    incomingInvites.push({
                        memberId: myMem.id,
                        vaultId: vault.id,
                        role: myMem.role as VaultRole,
                        status: myMem.status,
                        customMessage: myMem.customMessage ?? null,
                        invitedAt: myMem.invitedAt.toISOString(),
                        invitedBy: {
                            id: myMem.invitedByUserId,
                            username: inviter?.username ?? "Unknown",
                            displayName: inviter?.displayName ?? null,
                            avatarUrl: inviter?.avatarUrl ?? null,
                        },
                    })
                    continue
                }

                const roster = (membersByVault.get(vault.id) ?? []).map((m) => {
                    const prof = userProfiles.get(m.userId)
                    return {
                        id: m.id,
                        userId: m.userId,
                        username: prof?.username ?? m.userId,
                        displayName: prof?.displayName ?? null,
                        avatarUrl: prof?.avatarUrl ?? null,
                        role: m.role as VaultRole,
                        status: m.status,
                        publicKey: pubKeyMap.get(m.userId) ?? null,
                        customMessage: m.customMessage ?? null,
                        invitedAt: m.invitedAt.toISOString(),
                        acceptedAt: m.acceptedAt ? m.acceptedAt.toISOString() : null,
                    }
                })

                vaults.push({
                    id: vault.id,
                    ownerId: vault.ownerId,
                    isPersonal: vault.isPersonal,
                    encryptedMeta: vault.encryptedMeta,
                    keyVersion: vault.keyVersion,
                    role: myMem.role as VaultRole,
                    wrappedVaultKey: myMem.wrappedVaultKey ?? null,
                    memberKeyVersion: myMem.keyVersion ?? null,
                    members: vault.isPersonal ? [] : roster,
                    createdAt: vault.createdAt.toISOString(),
                    updatedAt: vault.updatedAt.toISOString(),
                })
            }

            // Personal vault always first, then by createdAt ascending
            vaults.sort((a, b) => {
                if (a.isPersonal !== b.isPersonal) return a.isPersonal ? -1 : 1
                return a.createdAt.localeCompare(b.createdAt)
            })

            return { vaults, incomingInvites }
        },
    )
    .post(
        "/",
        {
            body: t.Object({
                encryptedMeta: t.String({ minLength: 10, maxLength: 16384 }),
                wrappedVaultKey: t.String({ minLength: 10, maxLength: 8192 }),
            }),
            detail: { summary: "Create a new custom/shared vault (no creation limit)", tags: ["Vaults"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const account = await db.orm.akaromi_accounts.where({ userId: user.id }).first()
            if (!account) return status(409, { error: "Initialize Akaromi before creating vaults" })

            if (!isValidEncString(body.encryptedMeta, [2]) || !isValidEncString(body.wrappedVaultKey, [2, 4])) {
                return status(400, { error: "Invalid encrypted vault envelope" })
            }

            const now = new Date()
            const vaultId = generateId()
            const vault = await db.orm.vaults.create({
                id: vaultId,
                ownerId: user.id,
                isPersonal: false,
                encryptedMeta: body.encryptedMeta,
                keyVersion: 1,
                updatedAt: now,
            })

            await db.orm.vault_members.create({
                id: generateId(),
                vaultId,
                userId: user.id,
                invitedByUserId: user.id,
                role: "owner",
                status: "active",
                wrappedVaultKey: body.wrappedVaultKey,
                keyVersion: 1,
                customMessage: null,
                acceptedAt: now,
                updatedAt: now,
            })

            return status(201, {
                vault: {
                    id: vault.id,
                    ownerId: vault.ownerId,
                    isPersonal: false,
                    encryptedMeta: vault.encryptedMeta,
                    keyVersion: vault.keyVersion,
                    role: "owner" as const,
                    wrappedVaultKey: body.wrappedVaultKey,
                    memberKeyVersion: 1,
                    members: [
                        {
                            id: "",
                            userId: user.id,
                            username: user.username,
                            displayName: user.displayName ?? null,
                            avatarUrl: user.avatarUrl ?? null,
                            role: "owner" as const,
                            status: "active",
                            publicKey: account.publicKey,
                            customMessage: null,
                            invitedAt: now.toISOString(),
                            acceptedAt: now.toISOString(),
                        },
                    ],
                    createdAt: vault.createdAt.toISOString(),
                    updatedAt: vault.updatedAt.toISOString(),
                },
            })
        },
    )
    .patch(
        "/:vaultId",
        {
            params: t.Object({ vaultId: t.String() }),
            body: t.Object({
                encryptedMeta: t.String({ minLength: 10, maxLength: 16384 }),
            }),
            detail: { summary: "Update encrypted vault metadata", tags: ["Vaults"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const mem = await db.orm.vault_members
                .where({ vaultId: params.vaultId, userId: user.id })
                .first()
            if (!mem || mem.status !== "active" || !canManageVault(mem.role)) {
                return status(403, { error: "Insufficient permissions to edit this vault" })
            }
            if (!isValidEncString(body.encryptedMeta, [2])) {
                return status(400, { error: "Invalid encryptedMeta envelope" })
            }

            const now = new Date()
            await db.orm.vaults.where({ id: params.vaultId }).updateFirst({
                encryptedMeta: body.encryptedMeta,
                updatedAt: now,
            })
            return { ok: true, updatedAt: now.toISOString() }
        },
    )
    .delete(
        "/:vaultId",
        {
            params: t.Object({ vaultId: t.String() }),
            detail: { summary: "Delete a non-personal vault and cascade its contents", tags: ["Vaults"] },
        },
        async ({ user, params, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const vault = await db.orm.vaults.where({ id: params.vaultId }).first()
            if (!vault) return status(404, { error: "Vault not found" })
            if (vault.isPersonal) {
                return status(403, { error: "Your personal vault cannot be deleted" })
            }
            if (vault.ownerId !== user.id) {
                return status(403, { error: "Only the vault owner can delete this vault" })
            }

            const [members, folders, ciphers, metas] = await Promise.all([
                db.orm.vault_members.where({ vaultId: vault.id }).all(),
                db.orm.vault_folders.where({ vaultId: vault.id }).all(),
                db.orm.vault_ciphers.where({ vaultId: vault.id }).all(),
                db.orm.user_cipher_meta.where({ vaultId: vault.id }).all(),
            ])

            const notifyUsers = members.filter((m) => m.userId !== user.id).map((m) => m.userId)

            await Promise.all([
                ...metas.map((m) => db.orm.user_cipher_meta.where({ id: m.id }).deleteFirst()),
                ...ciphers.map((c) => db.orm.vault_ciphers.where({ id: c.id }).deleteFirst()),
                ...folders.map((f) => db.orm.vault_folders.where({ id: f.id }).deleteFirst()),
                ...members.map((m) => db.orm.vault_members.where({ id: m.id }).deleteFirst()),
                db.orm.vaults.where({ id: vault.id }).deleteFirst(),
            ])

            await Promise.all(
                notifyUsers.map((uid) =>
                    sendEleuthiaNotification({
                        userId: uid,
                        tag: `vault-deleted-${vault.id}`,
                        title: "Shared vault deleted",
                        body: `@${user.username} deleted a shared vault you had access to.`,
                        priority: "medium",
                        link: "/vault",
                    }),
                ),
            )

            return { ok: true }
        },
    )
    .post(
        "/:vaultId/invites/prepare",
        {
            params: t.Object({ vaultId: t.String() }),
            body: t.Object({
                identifier: t.String({ minLength: 1, maxLength: 254 }),
            }),
            detail: { summary: "Lookup exact Eleuthia user and Akaromi public key before sending invite", tags: ["Vaults"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const vault = await db.orm.vaults.where({ id: params.vaultId }).first()
            if (!vault) return status(404, { error: "Vault not found" })
            if (vault.isPersonal) {
                return status(403, { error: "Personal vaults cannot be shared" })
            }
            const mem = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: user.id })
                .first()
            if (!mem || mem.status !== "active" || !canManageVault(mem.role)) {
                return status(403, { error: "Only owners and admins can invite users" })
            }

            const targetUser = await lookupEleuthiaUser(body.identifier)
            if (!targetUser) {
                return status(404, { error: "No Eleuthia user found with that exact username or email" })
            }
            if (targetUser.id === user.id) {
                return status(400, { error: "You are already a member of this vault" })
            }

            const existingMember = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: targetUser.id })
                .first()
            if (existingMember) {
                return status(409, { error: "User is already a member or has a pending invite" })
            }

            const targetAccount = await db.orm.akaromi_accounts
                .where({ userId: targetUser.id })
                .first()

            return {
                targetUser,
                akaromiPublicKey: targetAccount?.publicKey ?? null,
                initialized: Boolean(targetAccount),
            }
        },
    )
    .post(
        "/:vaultId/invites",
        {
            params: t.Object({ vaultId: t.String() }),
            body: t.Object({
                targetUserId: t.String({ minLength: 1, maxLength: 128 }),
                role: ShareableRoleSchema,
                wrappedVaultKey: t.Optional(t.Nullable(t.String({ maxLength: 8192 }))),
                customMessage: t.Optional(t.Nullable(t.String({ maxLength: 280 }))),
            }),
            detail: { summary: "Invite an Eleuthia user to a shared vault with optional custom message", tags: ["Vaults"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const vault = await db.orm.vaults.where({ id: params.vaultId }).first()
            if (!vault) return status(404, { error: "Vault not found" })
            if (vault.isPersonal) {
                return status(403, { error: "Personal vaults cannot be shared" })
            }
            const mem = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: user.id })
                .first()
            if (!mem || mem.status !== "active" || !canManageVault(mem.role)) {
                return status(403, { error: "Only owners and admins can invite users" })
            }
            if (body.role === "admin" && mem.role !== "owner") {
                return status(403, { error: "Only the vault owner can grant admin privileges" })
            }

            const existing = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: body.targetUserId })
                .first()
            if (existing) {
                return status(409, { error: "User is already invited or a member" })
            }

            const targetAccount = await db.orm.akaromi_accounts
                .where({ userId: body.targetUserId })
                .first()

            const hasKey = Boolean(targetAccount && body.wrappedVaultKey)
            if (hasKey && !isValidEncString(body.wrappedVaultKey!, [4])) {
                return status(400, { error: "Shared vault keys must be RSA-OAEP encrypted (Type 4)" })
            }

            const customMessage = sanitizeCustomMessage(body.customMessage)
            const now = new Date()
            const member = await db.orm.vault_members.create({
                id: generateId(),
                vaultId: vault.id,
                userId: body.targetUserId,
                invitedByUserId: user.id,
                role: body.role,
                status: hasKey ? "invited" : "invited_pending_setup",
                wrappedVaultKey: hasKey ? body.wrappedVaultKey! : null,
                keyVersion: hasKey ? vault.keyVersion : null,
                customMessage,
                acceptedAt: null,
                updatedAt: now,
            })

            const baseBody = hasKey
                ? `@${user.username} invited you to join a shared vault as ${body.role}.`
                : `@${user.username} invited you to a shared vault as ${body.role}. Set up Akaromi to accept.`
            const notifBody = customMessage ? `${baseBody}\n"${customMessage}"` : baseBody

            void sendEleuthiaNotification({
                userId: body.targetUserId,
                tag: `vault-invite-${vault.id}`,
                title: "Shared vault invitation",
                body: notifBody,
                priority: "high",
                link: "/vault",
                callbackPath: "/notifications/action",
                blocks: hasKey
                    ? [
                          {
                              type: "actionConfirm",
                              id: `vault-invite-actions-${member.id}`,
                              confirmLabel: "Accept",
                              denyLabel: "Decline",
                              confirmActionId: `accept_vault_invite:${vault.id}`,
                              denyActionId: `decline_vault_invite:${vault.id}`,
                          },
                      ]
                    : undefined,
            })

            return status(201, {
                member: {
                    id: member.id,
                    userId: member.userId,
                    role: member.role,
                    status: member.status,
                    customMessage: member.customMessage ?? null,
                    invitedAt: member.invitedAt.toISOString(),
                },
            })
        },
    )
    .post(
        "/:vaultId/invites/respond",
        {
            params: t.Object({ vaultId: t.String() }),
            body: t.Object({
                accept: t.Boolean(),
            }),
            detail: { summary: "Accept or decline a shared vault invitation", tags: ["Vaults"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const result = await respondToVaultInvite(
                user.id,
                user.username,
                params.vaultId,
                body.accept,
            )
            if (!result.ok) {
                return status(result.httpStatus as 404 | 409, {
                    error: result.error,
                    code: result.code,
                })
            }
            return { ok: true, status: result.status }
        },
    )
    .post(
        "/:vaultId/members/:memberId/confirm",
        {
            params: t.Object({ vaultId: t.String(), memberId: t.String() }),
            body: t.Object({
                wrappedVaultKey: t.String({ minLength: 10, maxLength: 8192 }),
            }),
            detail: { summary: "Seal and deliver shared vault key to a member who accepted after setup", tags: ["Vaults"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const vault = await db.orm.vaults.where({ id: params.vaultId }).first()
            if (!vault || vault.isPersonal) return status(404, { error: "Vault not found" })

            const myMem = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: user.id })
                .first()
            if (!myMem || myMem.status !== "active" || !canManageVault(myMem.role)) {
                return status(403, { error: "Insufficient permissions" })
            }
            if (!isValidEncString(body.wrappedVaultKey, [4])) {
                return status(400, { error: "Invalid Type 4 wrapped vault key" })
            }

            const target = await db.orm.vault_members.where({ id: params.memberId }).first()
            if (!target || target.vaultId !== vault.id || target.status !== "accepted_awaiting_key") {
                return status(404, { error: "Member awaiting key not found" })
            }

            await db.orm.vault_members.where({ id: target.id }).updateFirst({
                status: "active",
                wrappedVaultKey: body.wrappedVaultKey,
                keyVersion: vault.keyVersion,
                updatedAt: new Date(),
            })

            void sendEleuthiaNotification({
                userId: target.userId,
                tag: `vault-access-granted-${vault.id}`,
                title: "Shared vault access granted",
                body: `@${user.username} unlocked your access to the shared vault.`,
                priority: "medium",
                link: `/vault?vault=${vault.id}`,
            })

            return { ok: true }
        },
    )
    .patch(
        "/:vaultId/members/:memberId",
        {
            params: t.Object({ vaultId: t.String(), memberId: t.String() }),
            body: t.Object({
                role: ShareableRoleSchema,
            }),
            detail: { summary: "Update a vault member's role", tags: ["Vaults"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const vault = await db.orm.vaults.where({ id: params.vaultId }).first()
            if (!vault || vault.isPersonal) return status(404, { error: "Vault not found" })

            const myMem = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: user.id })
                .first()
            if (!myMem || myMem.status !== "active" || myMem.role !== "owner") {
                return status(403, { error: "Only the vault owner can change member roles" })
            }

            const target = await db.orm.vault_members.where({ id: params.memberId }).first()
            if (!target || target.vaultId !== vault.id || target.role === "owner") {
                return status(404, { error: "Member not found" })
            }

            await db.orm.vault_members.where({ id: target.id }).updateFirst({
                role: body.role,
                updatedAt: new Date(),
            })
            return { ok: true }
        },
    )
    .post(
        "/:vaultId/rotate-key",
        {
            params: t.Object({ vaultId: t.String() }),
            body: t.Object({
                nextKeyVersion: t.Integer({ minimum: 2 }),
                encryptedMeta: t.String({ minLength: 10, maxLength: 16384 }),
                removeMemberId: t.Optional(t.String()),
                members: t.Array(
                    t.Object({
                        memberId: t.String(),
                        wrappedVaultKey: t.String({ minLength: 10, maxLength: 8192 }),
                    }),
                    { minItems: 1, maxItems: 500 },
                ),
                folders: t.Array(
                    t.Object({
                        id: t.String(),
                        encryptedName: t.String({ minLength: 10, maxLength: 8192 }),
                    }),
                    { maxItems: 5000 },
                ),
                ciphers: t.Array(
                    t.Object({
                        id: t.String(),
                        wrappedItemKey: t.String({ minLength: 10, maxLength: 8192 }),
                    }),
                    { maxItems: 20_000 },
                ),
            }),
            detail: { summary: "Rotate shared vault key (optionally removing a member atomically)", tags: ["Vaults"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const vault = await db.orm.vaults.where({ id: params.vaultId }).first()
            if (!vault) return status(404, { error: "Vault not found" })
            if (vault.isPersonal) {
                return status(400, { error: "Use personal account key rotation for your personal vault" })
            }

            const myMem = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: user.id })
                .first()
            if (!myMem || myMem.status !== "active" || !canManageVault(myMem.role)) {
                return status(403, { error: "Insufficient permissions to rotate this vault key" })
            }
            if (body.nextKeyVersion !== vault.keyVersion + 1) {
                return status(409, { error: `Expected nextKeyVersion ${vault.keyVersion + 1}` })
            }
            if (!isValidEncString(body.encryptedMeta, [2])) {
                return status(400, { error: "Invalid encryptedMeta envelope" })
            }

            const allMembers = await db.orm.vault_members.where({ vaultId: vault.id }).all()
            let removedMember: (typeof allMembers)[number] | null = null
            if (body.removeMemberId) {
                removedMember = allMembers.find((m) => m.id === body.removeMemberId) ?? null
                if (!removedMember) {
                    return status(404, { error: "Member to remove not found" })
                }
                if (removedMember.role === "owner") {
                    return status(403, { error: "The vault owner cannot be removed" })
                }
                if (removedMember.role === "admin" && myMem.role !== "owner") {
                    return status(403, { error: "Only the vault owner can remove an admin" })
                }
            }

            const remainingActiveIds = new Set(
                allMembers
                    .filter((m) => m.status === "active" && m.id !== body.removeMemberId)
                    .map((m) => m.id),
            )
            const providedIds = new Set(body.members.map((m) => m.memberId))
            for (const reqId of remainingActiveIds) {
                if (!providedIds.has(reqId)) {
                    return status(400, { error: "Missing re-wrapped vault key for an active member" })
                }
            }

            const [existingFolders, existingCiphers] = await Promise.all([
                db.orm.vault_folders.where({ vaultId: vault.id }).all(),
                db.orm.vault_ciphers.where({ vaultId: vault.id }).all(),
            ])
            const folderSet = new Set(existingFolders.map((f) => f.id))
            const cipherSet = new Set(existingCiphers.map((c) => c.id))

            for (const m of body.members) {
                if (!isValidEncString(m.wrappedVaultKey, [2, 4])) {
                    return status(400, { error: "Invalid wrappedVaultKey envelope" })
                }
            }
            for (const f of body.folders) {
                if (!folderSet.has(f.id) || !isValidEncString(f.encryptedName, [2])) {
                    return status(400, { error: `Invalid folder update for ${f.id}` })
                }
            }
            for (const c of body.ciphers) {
                if (!cipherSet.has(c.id) || !isValidEncString(c.wrappedItemKey, [2])) {
                    return status(400, { error: `Invalid cipher key update for ${c.id}` })
                }
            }

            const now = new Date()

            if (removedMember) {
                await db.orm.vault_members.where({ id: removedMember.id }).deleteFirst()
                const metas = await db.orm.user_cipher_meta
                    .where({ userId: removedMember.userId, vaultId: vault.id })
                    .all()
                await Promise.all(
                    metas.map((mt) => db.orm.user_cipher_meta.where({ id: mt.id }).deleteFirst()),
                )
            }

            await db.orm.vaults.where({ id: vault.id }).updateFirst({
                encryptedMeta: body.encryptedMeta,
                keyVersion: body.nextKeyVersion,
                updatedAt: now,
            })

            await Promise.all(
                body.members
                    .filter((m) => remainingActiveIds.has(m.memberId))
                    .map((m) =>
                        db.orm.vault_members.where({ id: m.memberId }).updateFirst({
                            wrappedVaultKey: m.wrappedVaultKey,
                            keyVersion: body.nextKeyVersion,
                            updatedAt: now,
                        }),
                    ),
            )

            await Promise.all(
                body.folders.map((f) =>
                    db.orm.vault_folders.where({ id: f.id }).updateFirst({
                        encryptedName: f.encryptedName,
                        keyVersion: body.nextKeyVersion,
                        updatedAt: now,
                    }),
                ),
            )

            await Promise.all(
                body.ciphers.map((c) =>
                    db.orm.vault_ciphers.where({ id: c.id }).updateFirst({
                        wrappedItemKey: c.wrappedItemKey,
                        keyVersion: body.nextKeyVersion,
                        updatedAt: now,
                    }),
                ),
            )

            if (removedMember) {
                void sendEleuthiaNotification({
                    userId: removedMember.userId,
                    tag: `vault-removed-${vault.id}`,
                    title: "Removed from shared vault",
                    body: `@${user.username} removed you from a shared vault. The vault key has been rotated.`,
                    priority: "high",
                    link: "/vault",
                })
            }

            return { ok: true, keyVersion: body.nextKeyVersion }
        },
    )
    .delete(
        "/:vaultId/members/:memberId",
        {
            params: t.Object({ vaultId: t.String(), memberId: t.String() }),
            detail: { summary: "Cancel a pending invite or allow a member to leave", tags: ["Vaults"] },
        },
        async ({ user, params, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const vault = await db.orm.vaults.where({ id: params.vaultId }).first()
            if (!vault || vault.isPersonal) return status(404, { error: "Vault not found" })

            const target = await db.orm.vault_members.where({ id: params.memberId }).first()
            if (!target || target.vaultId !== vault.id) return status(404, { error: "Member not found" })
            if (target.role === "owner") {
                return status(403, { error: "The vault owner cannot be removed" })
            }

            const myMem = await db.orm.vault_members
                .where({ vaultId: vault.id, userId: user.id })
                .first()
            const isSelfLeave = target.userId === user.id
            const canCancel = Boolean(myMem && myMem.status === "active" && canManageVault(myMem.role))

            if (!isSelfLeave && !canCancel) {
                return status(403, { error: "Insufficient permissions" })
            }

            await db.orm.vault_members.where({ id: target.id }).deleteFirst()
            const metas = await db.orm.user_cipher_meta
                .where({ userId: target.userId, vaultId: vault.id })
                .all()
            await Promise.all(
                metas.map((mt) => db.orm.user_cipher_meta.where({ id: mt.id }).deleteFirst()),
            )

            if (!isSelfLeave) {
                void sendEleuthiaNotification({
                    userId: target.userId,
                    tag: `vault-removed-${vault.id}`,
                    title: "Removed from shared vault",
                    body: `@${user.username} revoked your access to a shared vault.`,
                    priority: "medium",
                    link: "/vault",
                })
            }

            return { ok: true }
        },
    )
