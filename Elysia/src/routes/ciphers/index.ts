import { Elysia, t } from "elysia"
import { db } from "../../libs/prisma/db.ts"
import { sessionPlugin } from "../../libs/session.ts"
import {
    canWriteVault,
    CIPHER_TYPES,
    generateId,
    isValidEncString,
    MAX_CIPHER_BATCH_SIZE,
    TRASH_RETENTION_MS,
    type VaultCipherType,
} from "../../libs/security.ts"

const CipherTypeSchema = t.Union([
    t.Literal("LOGIN"),
    t.Literal("NOTE"),
    t.Literal("CARD"),
    t.Literal("KEY"),
    t.Literal("IDENTITY"),
])

/**
 * Purges soft-deleted vault ciphers older than 30 days.
 */
export async function purgeExpiredTrash(): Promise<number> {
    if (!db) return 0
    const cutoff = Date.now() - TRASH_RETENTION_MS
    const allDeleted = await db.orm.vault_ciphers.all()
    const expired = allDeleted.filter(
        (c) => c.deletedAt && c.deletedAt.getTime() < cutoff,
    )
    if (expired.length === 0) return 0

    for (const c of expired) {
        const metas = await db.orm.user_cipher_meta.where({ cipherId: c.id }).all()
        await Promise.all([
            ...metas.map((m) => db.orm.user_cipher_meta.where({ id: m.id }).deleteFirst()),
            db.orm.vault_ciphers.where({ id: c.id }).deleteFirst(),
        ])
    }
    return expired.length
}

function serializeCipher(
    row: {
        id: string
        vaultId: string
        folderId: string | null
        type: string
        wrappedItemKey: string
        encryptedPayload: string
        keyVersion: number
        revision: number
        createdByUserId: string
        updatedByUserId: string
        deletedAt: Date | null
        createdAt: Date
        updatedAt: Date
    },
    meta?: { favorite: boolean; pinned: boolean; lastUsedAt: Date | null } | null,
) {
    return {
        id: row.id,
        vaultId: row.vaultId,
        folderId: row.folderId ?? null,
        type: row.type as VaultCipherType,
        wrappedItemKey: row.wrappedItemKey,
        encryptedPayload: row.encryptedPayload,
        keyVersion: row.keyVersion,
        revision: row.revision,
        favorite: Boolean(meta?.favorite),
        pinned: Boolean(meta?.pinned),
        lastUsedAt: meta?.lastUsedAt ? meta.lastUsedAt.toISOString() : null,
        createdByUserId: row.createdByUserId,
        updatedByUserId: row.updatedByUserId,
        deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export const cipherRoutes = new Elysia({
    name: "akaromi-cipher-routes",
    prefix: "/ciphers",
})
    .use(sessionPlugin)
    .get(
        "/",
        {
            query: t.Object({
                vaultId: t.Optional(t.String()),
                includeTrash: t.Optional(t.String()),
            }),
            detail: { summary: "List encrypted ciphers with caller pin/favorite metadata", tags: ["Ciphers"] },
        },
        async ({ user, query, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })

            void purgeExpiredTrash().catch(() => undefined)

            const memberships = await db.orm.vault_members.where({ userId: user.id }).all()
            const activeVaultIds = new Set(
                memberships.filter((m) => m.status === "active").map((m) => m.vaultId),
            )
            const targetVaultIds = query.vaultId
                ? activeVaultIds.has(query.vaultId)
                    ? [query.vaultId]
                    : []
                : Array.from(activeVaultIds)

            const includeTrash = query.includeTrash !== "false"

            const [cipherBatches, metaRows] = await Promise.all([
                Promise.all(
                    targetVaultIds.map((vaultId) => db.orm.vault_ciphers.where({ vaultId }).all()),
                ),
                db.orm.user_cipher_meta.where({ userId: user.id }).all(),
            ])

            const metaMap = new Map(metaRows.map((m) => [m.cipherId, m]))
            const ciphers = cipherBatches
                .flat()
                .filter((c) => includeTrash || !c.deletedAt)
                .map((c) => serializeCipher(c, metaMap.get(c.id)))

            return { ciphers }
        },
    )
    .post(
        "/",
        {
            body: t.Object({
                vaultId: t.String({ minLength: 1 }),
                folderId: t.Optional(t.Nullable(t.String())),
                type: CipherTypeSchema,
                wrappedItemKey: t.String({ minLength: 10, maxLength: 8192 }),
                encryptedPayload: t.String({ minLength: 10, maxLength: 262144 }),
                favorite: t.Optional(t.Boolean()),
                pinned: t.Optional(t.Boolean()),
            }),
            detail: { summary: "Create an encrypted cipher item", tags: ["Ciphers"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })

            const [vault, mem] = await Promise.all([
                db.orm.vaults.where({ id: body.vaultId }).first(),
                db.orm.vault_members.where({ vaultId: body.vaultId, userId: user.id }).first(),
            ])
            if (!vault || !mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions to add items to this vault" })
            }
            if (!CIPHER_TYPES.includes(body.type)) {
                return status(400, { error: "Unsupported cipher type" })
            }
            if (
                !isValidEncString(body.wrappedItemKey, [2]) ||
                !isValidEncString(body.encryptedPayload, [2])
            ) {
                return status(400, { error: "Invalid encrypted cipher envelope" })
            }
            if (body.folderId) {
                const folder = await db.orm.vault_folders.where({ id: body.folderId }).first()
                if (!folder || folder.vaultId !== vault.id) {
                    return status(400, { error: "Folder not found in this vault" })
                }
            }

            const now = new Date()
            const cipher = await db.orm.vault_ciphers.create({
                id: generateId(),
                vaultId: vault.id,
                folderId: body.folderId ?? null,
                type: body.type,
                wrappedItemKey: body.wrappedItemKey,
                encryptedPayload: body.encryptedPayload,
                keyVersion: vault.keyVersion,
                revision: 1,
                createdByUserId: user.id,
                updatedByUserId: user.id,
                deletedAt: null,
                updatedAt: now,
            })

            const favorite = Boolean(body.favorite)
            const pinned = Boolean(body.pinned)
            if (favorite || pinned) {
                await db.orm.user_cipher_meta.create({
                    id: generateId(),
                    userId: user.id,
                    cipherId: cipher.id,
                    vaultId: vault.id,
                    favorite,
                    pinned,
                    lastUsedAt: null,
                    updatedAt: now,
                })
            }

            return status(201, {
                cipher: serializeCipher(cipher, { favorite, pinned, lastUsedAt: null }),
            })
        },
    )
    .post(
        "/batch",
        {
            body: t.Object({
                vaultId: t.String({ minLength: 1 }),
                items: t.Array(
                    t.Object({
                        folderId: t.Optional(t.Nullable(t.String())),
                        type: CipherTypeSchema,
                        wrappedItemKey: t.String({ minLength: 10, maxLength: 8192 }),
                        encryptedPayload: t.String({ minLength: 10, maxLength: 262144 }),
                        favorite: t.Optional(t.Boolean()),
                        pinned: t.Optional(t.Boolean()),
                    }),
                    { minItems: 1, maxItems: MAX_CIPHER_BATCH_SIZE },
                ),
            }),
            detail: { summary: "Bulk-import encrypted cipher items into a vault", tags: ["Ciphers"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })

            const [vault, mem] = await Promise.all([
                db.orm.vaults.where({ id: body.vaultId }).first(),
                db.orm.vault_members.where({ vaultId: body.vaultId, userId: user.id }).first(),
            ])
            if (!vault || !mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions to import items into this vault" })
            }

            const existingFolders = await db.orm.vault_folders.where({ vaultId: vault.id }).all()
            const folderSet = new Set(existingFolders.map((f) => f.id))
            const now = new Date()
            const created = []

            for (const item of body.items) {
                if (
                    !isValidEncString(item.wrappedItemKey, [2]) ||
                    !isValidEncString(item.encryptedPayload, [2])
                ) {
                    continue
                }
                const folderId = item.folderId && folderSet.has(item.folderId) ? item.folderId : null
                const row = await db.orm.vault_ciphers.create({
                    id: generateId(),
                    vaultId: vault.id,
                    folderId,
                    type: item.type,
                    wrappedItemKey: item.wrappedItemKey,
                    encryptedPayload: item.encryptedPayload,
                    keyVersion: vault.keyVersion,
                    revision: 1,
                    createdByUserId: user.id,
                    updatedByUserId: user.id,
                    deletedAt: null,
                    updatedAt: now,
                })
                const favorite = Boolean(item.favorite)
                const pinned = Boolean(item.pinned)
                if (favorite || pinned) {
                    await db.orm.user_cipher_meta.create({
                        id: generateId(),
                        userId: user.id,
                        cipherId: row.id,
                        vaultId: vault.id,
                        favorite,
                        pinned,
                        lastUsedAt: null,
                        updatedAt: now,
                    })
                }
                created.push(serializeCipher(row, { favorite, pinned, lastUsedAt: null }))
            }

            return status(201, { importedCount: created.length, ciphers: created })
        },
    )
    .patch(
        "/:id",
        {
            params: t.Object({ id: t.String() }),
            body: t.Object({
                vaultId: t.Optional(t.String()),
                folderId: t.Optional(t.Nullable(t.String())),
                type: t.Optional(CipherTypeSchema),
                wrappedItemKey: t.Optional(t.String({ minLength: 10, maxLength: 8192 })),
                encryptedPayload: t.Optional(t.String({ minLength: 10, maxLength: 262144 })),
                expectedRevision: t.Optional(t.Integer({ minimum: 1 })),
            }),
            detail: { summary: "Update an encrypted cipher item with optimistic concurrency", tags: ["Ciphers"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const existing = await db.orm.vault_ciphers.where({ id: params.id }).first()
            if (!existing) return status(404, { error: "Item not found" })

            const [vault, mem] = await Promise.all([
                db.orm.vaults.where({ id: existing.vaultId }).first(),
                db.orm.vault_members.where({ vaultId: existing.vaultId, userId: user.id }).first(),
            ])
            if (!vault || !mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions to edit this item" })
            }
            if (body.expectedRevision !== undefined && body.expectedRevision !== existing.revision) {
                return status(409, {
                    error: "This item was modified elsewhere. Please reload and try again.",
                })
            }

            let nextVaultId = existing.vaultId
            let nextKeyVersion = existing.keyVersion
            if (body.vaultId && body.vaultId !== existing.vaultId) {
                const [destVault, destMem] = await Promise.all([
                    db.orm.vaults.where({ id: body.vaultId }).first(),
                    db.orm.vault_members.where({ vaultId: body.vaultId, userId: user.id }).first(),
                ])
                if (!destVault || !destMem || destMem.status !== "active" || !canWriteVault(destMem.role)) {
                    return status(403, { error: "Insufficient permissions for target vault" })
                }
                if (!body.wrappedItemKey || !body.encryptedPayload) {
                    return status(400, {
                        error: "Moving an item between vaults requires re-encrypted wrappedItemKey and encryptedPayload",
                    })
                }
                nextVaultId = destVault.id
                nextKeyVersion = destVault.keyVersion
            }

            if (body.wrappedItemKey !== undefined && !isValidEncString(body.wrappedItemKey, [2])) {
                return status(400, { error: "Invalid wrappedItemKey envelope" })
            }
            if (body.encryptedPayload !== undefined && !isValidEncString(body.encryptedPayload, [2])) {
                return status(400, { error: "Invalid encryptedPayload envelope" })
            }
            if (body.folderId) {
                const folder = await db.orm.vault_folders.where({ id: body.folderId }).first()
                if (!folder || folder.vaultId !== nextVaultId) {
                    return status(400, { error: "Folder not found in target vault" })
                }
            }

            const now = new Date()
            const nextRevision = existing.revision + 1
            await db.orm.vault_ciphers.where({ id: existing.id }).updateFirst({
                vaultId: nextVaultId,
                ...(body.folderId !== undefined ? { folderId: body.folderId } : nextVaultId !== existing.vaultId ? { folderId: null } : {}),
                ...(body.type !== undefined ? { type: body.type } : {}),
                ...(body.wrappedItemKey !== undefined ? { wrappedItemKey: body.wrappedItemKey } : {}),
                ...(body.encryptedPayload !== undefined
                    ? { encryptedPayload: body.encryptedPayload, keyVersion: nextVaultId !== existing.vaultId ? nextKeyVersion : vault.keyVersion }
                    : {}),
                revision: nextRevision,
                updatedByUserId: user.id,
                updatedAt: now,
            })

            if (nextVaultId !== existing.vaultId) {
                const metas = await db.orm.user_cipher_meta.where({ cipherId: existing.id }).all()
                await Promise.all(
                    metas.map((mt) =>
                        db.orm.user_cipher_meta.where({ id: mt.id }).updateFirst({
                            vaultId: nextVaultId,
                            updatedAt: now,
                        }),
                    ),
                )
            }

            const [reloaded, meta] = await Promise.all([
                db.orm.vault_ciphers.where({ id: existing.id }).first(),
                db.orm.user_cipher_meta.where({ userId: user.id, cipherId: existing.id }).first(),
            ])

            return { cipher: serializeCipher(reloaded!, meta) }
        },
    )
    .put(
        "/:id/meta",
        {
            params: t.Object({ id: t.String() }),
            body: t.Object({
                favorite: t.Optional(t.Boolean()),
                pinned: t.Optional(t.Boolean()),
                touchLastUsed: t.Optional(t.Boolean()),
            }),
            detail: { summary: "Update per-user pin, favorite, or last-used metadata", tags: ["Ciphers"] },
        },
        async ({ user, params, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const cipher = await db.orm.vault_ciphers.where({ id: params.id }).first()
            if (!cipher) return status(404, { error: "Item not found" })

            const mem = await db.orm.vault_members
                .where({ vaultId: cipher.vaultId, userId: user.id })
                .first()
            if (!mem || mem.status !== "active") {
                return status(403, { error: "Access denied" })
            }

            const now = new Date()
            const existingMeta = await db.orm.user_cipher_meta
                .where({ userId: user.id, cipherId: cipher.id })
                .first()

            const nextFavorite = body.favorite ?? existingMeta?.favorite ?? false
            const nextPinned = body.pinned ?? existingMeta?.pinned ?? false
            const nextLastUsedAt = body.touchLastUsed ? now : (existingMeta?.lastUsedAt ?? null)

            if (existingMeta) {
                await db.orm.user_cipher_meta.where({ id: existingMeta.id }).updateFirst({
                    favorite: nextFavorite,
                    pinned: nextPinned,
                    lastUsedAt: nextLastUsedAt,
                    updatedAt: now,
                })
            } else {
                await db.orm.user_cipher_meta.create({
                    id: generateId(),
                    userId: user.id,
                    cipherId: cipher.id,
                    vaultId: cipher.vaultId,
                    favorite: nextFavorite,
                    pinned: nextPinned,
                    lastUsedAt: nextLastUsedAt,
                    updatedAt: now,
                })
            }

            return {
                ok: true,
                favorite: nextFavorite,
                pinned: nextPinned,
                lastUsedAt: nextLastUsedAt ? nextLastUsedAt.toISOString() : null,
            }
        },
    )
    .post(
        "/:id/trash",
        {
            params: t.Object({ id: t.String() }),
            detail: { summary: "Move a cipher item to Trash (30-day retention)", tags: ["Ciphers"] },
        },
        async ({ user, params, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const cipher = await db.orm.vault_ciphers.where({ id: params.id }).first()
            if (!cipher) return status(404, { error: "Item not found" })

            const mem = await db.orm.vault_members
                .where({ vaultId: cipher.vaultId, userId: user.id })
                .first()
            if (!mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions" })
            }

            const now = new Date()
            await db.orm.vault_ciphers.where({ id: cipher.id }).updateFirst({
                deletedAt: now,
                updatedByUserId: user.id,
                updatedAt: now,
            })
            return { ok: true, deletedAt: now.toISOString() }
        },
    )
    .post(
        "/:id/restore",
        {
            params: t.Object({ id: t.String() }),
            detail: { summary: "Restore a cipher item from Trash", tags: ["Ciphers"] },
        },
        async ({ user, params, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const cipher = await db.orm.vault_ciphers.where({ id: params.id }).first()
            if (!cipher) return status(404, { error: "Item not found" })

            const mem = await db.orm.vault_members
                .where({ vaultId: cipher.vaultId, userId: user.id })
                .first()
            if (!mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions" })
            }

            const now = new Date()
            await db.orm.vault_ciphers.where({ id: cipher.id }).updateFirst({
                deletedAt: null,
                updatedByUserId: user.id,
                updatedAt: now,
            })
            return { ok: true }
        },
    )
    .delete(
        "/trash",
        {
            query: t.Object({ vaultId: t.Optional(t.String()) }),
            detail: { summary: "Permanently empty Trash for a vault", tags: ["Ciphers"] },
        },
        async ({ user, query, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const memberships = await db.orm.vault_members.where({ userId: user.id }).all()
            const writableVaultIds = memberships
                .filter((m) => m.status === "active" && canWriteVault(m.role))
                .map((m) => m.vaultId)

            const targets = query.vaultId
                ? writableVaultIds.filter((id) => id === query.vaultId)
                : writableVaultIds

            let deletedCount = 0
            for (const vid of targets) {
                const items = await db.orm.vault_ciphers.where({ vaultId: vid }).all()
                const trashed = items.filter((i) => i.deletedAt)
                for (const c of trashed) {
                    const metas = await db.orm.user_cipher_meta.where({ cipherId: c.id }).all()
                    await Promise.all([
                        ...metas.map((m) => db.orm.user_cipher_meta.where({ id: m.id }).deleteFirst()),
                        db.orm.vault_ciphers.where({ id: c.id }).deleteFirst(),
                    ])
                    deletedCount++
                }
            }
            return { ok: true, deletedCount }
        },
    )
    .delete(
        "/:id",
        {
            params: t.Object({ id: t.String() }),
            detail: { summary: "Permanently delete a cipher item", tags: ["Ciphers"] },
        },
        async ({ user, params, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const cipher = await db.orm.vault_ciphers.where({ id: params.id }).first()
            if (!cipher) return status(404, { error: "Item not found" })

            const mem = await db.orm.vault_members
                .where({ vaultId: cipher.vaultId, userId: user.id })
                .first()
            if (!mem || mem.status !== "active" || !canWriteVault(mem.role)) {
                return status(403, { error: "Insufficient permissions" })
            }

            const metas = await db.orm.user_cipher_meta.where({ cipherId: cipher.id }).all()
            await Promise.all([
                ...metas.map((m) => db.orm.user_cipher_meta.where({ id: m.id }).deleteFirst()),
                db.orm.vault_ciphers.where({ id: cipher.id }).deleteFirst(),
            ])
            return { ok: true }
        },
    )
