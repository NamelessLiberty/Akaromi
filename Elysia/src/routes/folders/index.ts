import { Elysia, t } from "elysia"
import { db } from "../../libs/prisma/db.ts"
import { sessionPlugin } from "../../libs/session.ts"
import { canWriteVault, generateId, isValidEncString } from "../../libs/security.ts"

export const folderRoutes = new Elysia({
    name: "akaromi-folder-routes",
    prefix: "/folders",
})
    .use(sessionPlugin)
    .get(
        "/",
        {
            query: t.Object({
                vaultId: t.Optional(t.String()),
            }),
            detail: { summary: "List encrypted folders for accessible vaults", tags: ["Folders"] },
        },
        async ({ user, query, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })

            const memberships = await db.orm.vault_members.where({ userId: user.id }).all()
            const activeVaultIds = new Set(
                memberships.filter((m) => m.status === "active").map((m) => m.vaultId),
            )

            const targetVaultIds = query.vaultId
                ? activeVaultIds.has(query.vaultId)
                    ? [query.vaultId]
                    : []
                : Array.from(activeVaultIds)

            const batches = await Promise.all(
                targetVaultIds.map((vaultId) => db.orm.vault_folders.where({ vaultId }).all()),
            )
            const folders = batches
                .flat()
                .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime())
                .map((f) => ({
                    id: f.id,
                    vaultId: f.vaultId,
                    parentId: f.parentId ?? null,
                    encryptedName: f.encryptedName,
                    sortOrder: f.sortOrder,
                    keyVersion: f.keyVersion,
                    createdAt: f.createdAt.toISOString(),
                    updatedAt: f.updatedAt.toISOString(),
                }))

            return { folders }
        },
    )
    .post(
        "/",
        {
            body: t.Object({
                vaultId: t.String({ minLength: 1 }),
                parentId: t.Optional(t.Nullable(t.String())),
                encryptedName: t.String({ minLength: 10, maxLength: 8192 }),
                sortOrder: t.Optional(t.Integer({ minimum: 0 })),
            }),
            detail: { summary: "Create an encrypted folder in a vault", tags: ["Folders"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })

            const [vault, mem] = await Promise.all([
                db.orm.vaults.where({ id: body.vaultId }).first(),
                db.orm.vault_members.where({ vaultId: body.vaultId, userId: user.id }).first(),
            ])
            if (!vault || !mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions to create folders in this vault" })
            }
            if (!isValidEncString(body.encryptedName, [2])) {
                return status(400, { error: "Invalid encrypted folder name" })
            }

            if (body.parentId) {
                const parent = await db.orm.vault_folders.where({ id: body.parentId }).first()
                if (!parent || parent.vaultId !== vault.id) {
                    return status(400, { error: "Parent folder not found in this vault" })
                }
            }

            const now = new Date()
            const folder = await db.orm.vault_folders.create({
                id: generateId(),
                vaultId: vault.id,
                parentId: body.parentId ?? null,
                encryptedName: body.encryptedName,
                sortOrder: body.sortOrder ?? 0,
                keyVersion: vault.keyVersion,
                updatedAt: now,
            })

            return status(201, {
                folder: {
                    id: folder.id,
                    vaultId: folder.vaultId,
                    parentId: folder.parentId ?? null,
                    encryptedName: folder.encryptedName,
                    sortOrder: folder.sortOrder,
                    keyVersion: folder.keyVersion,
                    createdAt: folder.createdAt.toISOString(),
                    updatedAt: folder.updatedAt.toISOString(),
                },
            })
        },
    )
    .patch(
        "/:id",
        {
            params: t.Object({ id: t.String() }),
            body: t.Object({
                parentId: t.Optional(t.Nullable(t.String())),
                encryptedName: t.Optional(t.String({ minLength: 10, maxLength: 8192 })),
                sortOrder: t.Optional(t.Integer({ minimum: 0 })),
            }),
            detail: { summary: "Rename, move, or reorder an encrypted folder", tags: ["Folders"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const folder = await db.orm.vault_folders.where({ id: params.id }).first()
            if (!folder) return status(404, { error: "Folder not found" })

            const [vault, mem] = await Promise.all([
                db.orm.vaults.where({ id: folder.vaultId }).first(),
                db.orm.vault_members.where({ vaultId: folder.vaultId, userId: user.id }).first(),
            ])
            if (!vault || !mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions" })
            }

            if (body.encryptedName !== undefined && !isValidEncString(body.encryptedName, [2])) {
                return status(400, { error: "Invalid encrypted folder name" })
            }

            if (body.parentId !== undefined && body.parentId !== null) {
                if (body.parentId === folder.id) {
                    return status(400, { error: "A folder cannot be its own parent" })
                }
                const allInVault = await db.orm.vault_folders.where({ vaultId: folder.vaultId }).all()
                const byId = new Map(allInVault.map((f) => [f.id, f]))
                if (!byId.has(body.parentId)) {
                    return status(400, { error: "Target parent folder not found in this vault" })
                }
                let cursor: string | null = body.parentId
                const visited = new Set<string>()
                while (cursor) {
                    if (cursor === folder.id) {
                        return status(400, { error: "Cannot move a folder into its own descendant" })
                    }
                    if (visited.has(cursor)) break
                    visited.add(cursor)
                    cursor = byId.get(cursor)?.parentId ?? null
                }
            }

            const now = new Date()
            const updated = await db.orm.vault_folders.where({ id: folder.id }).updateFirst({
                ...(body.parentId !== undefined ? { parentId: body.parentId } : {}),
                ...(body.encryptedName !== undefined
                    ? { encryptedName: body.encryptedName, keyVersion: vault.keyVersion }
                    : {}),
                ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
                updatedAt: now,
            })

            return {
                folder: {
                    id: folder.id,
                    vaultId: folder.vaultId,
                    parentId: updated?.parentId ?? folder.parentId ?? null,
                    encryptedName: updated?.encryptedName ?? folder.encryptedName,
                    sortOrder: updated?.sortOrder ?? folder.sortOrder,
                    keyVersion: updated?.keyVersion ?? folder.keyVersion,
                    createdAt: folder.createdAt.toISOString(),
                    updatedAt: now.toISOString(),
                },
            }
        },
    )
    .delete(
        "/:id",
        {
            params: t.Object({ id: t.String() }),
            detail: { summary: "Delete a folder (reparenting children and unassigning ciphers)", tags: ["Folders"] },
        },
        async ({ user, params, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const folder = await db.orm.vault_folders.where({ id: params.id }).first()
            if (!folder) return status(404, { error: "Folder not found" })

            const mem = await db.orm.vault_members
                .where({ vaultId: folder.vaultId, userId: user.id })
                .first()
            if (!mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions" })
            }

            const [children, ciphers] = await Promise.all([
                db.orm.vault_folders.where({ vaultId: folder.vaultId, parentId: folder.id }).all(),
                db.orm.vault_ciphers.where({ vaultId: folder.vaultId, folderId: folder.id }).all(),
            ])

            const now = new Date()
            await Promise.all([
                ...children.map((child) =>
                    db.orm.vault_folders.where({ id: child.id }).updateFirst({
                        parentId: folder.parentId ?? null,
                        updatedAt: now,
                    }),
                ),
                ...ciphers.map((c) =>
                    db.orm.vault_ciphers.where({ id: c.id }).updateFirst({
                        folderId: folder.parentId ?? null,
                        updatedAt: now,
                    }),
                ),
                db.orm.vault_folders.where({ id: folder.id }).deleteFirst(),
            ])

            return { ok: true }
        },
    )
