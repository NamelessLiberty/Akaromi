import { Elysia, t } from "elysia"
import { randomBytes } from "node:crypto"
import { db } from "../../libs/prisma/db.ts"
import { sessionPlugin } from "../../libs/session.ts"
import { sendEleuthiaNotification } from "../../libs/eleuthia-peer.ts"
import {
    generateId,
    hashVerifier,
    isValidEncString,
    validateSpkiBase64,
    verifyVerifier,
} from "../../libs/security.ts"

const KdfTypeSchema = t.Union([t.Literal("argon2id"), t.Literal("pbkdf2-sha256")])

const KdfParamsSchema = t.Object({
    kdfType: KdfTypeSchema,
    kdfIterations: t.Integer({ minimum: 1, maximum: 5_000_000 }),
    kdfMemoryMb: t.Optional(t.Nullable(t.Integer({ minimum: 8, maximum: 1024 }))),
    kdfParallelism: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: 16 }))),
    kdfSalt: t.String({ minLength: 16, maxLength: 256 }),
})

function validateKdfBounds(kdf: {
    kdfType: "argon2id" | "pbkdf2-sha256"
    kdfIterations: number
    kdfMemoryMb?: number | null
    kdfParallelism?: number | null
}): string | null {
    if (kdf.kdfType === "argon2id") {
        if (kdf.kdfIterations < 2 || kdf.kdfIterations > 20) {
            return "Argon2id iterations must be between 2 and 20"
        }
        const mem = kdf.kdfMemoryMb ?? 64
        if (mem < 16 || mem > 1024) {
            return "Argon2id memory must be between 16 MiB and 1024 MiB"
        }
        const par = kdf.kdfParallelism ?? 4
        if (par < 1 || par > 16) {
            return "Argon2id parallelism must be between 1 and 16"
        }
    } else if (kdf.kdfIterations < 600_000 || kdf.kdfIterations > 5_000_000) {
        return "PBKDF2-SHA256 requires at least 600,000 iterations"
    }
    return null
}

export const accountRoutes = new Elysia({
    name: "akaromi-account-routes",
    prefix: "/account",
})
    .use(sessionPlugin)
    .get(
        "/status",
        {
            detail: { summary: "Get Akaromi account initialization & KDF status", tags: ["Account"] },
        },
        async ({ user, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const [account, memberships] = await Promise.all([
                db.orm.akaromi_accounts.where({ userId: user.id }).first(),
                db.orm.vault_members.where({ userId: user.id }).all(),
            ])

            const pendingInvitesCount = memberships.filter(
                (m) => m.status === "invited" || m.status === "invited_pending_setup",
            ).length

            if (!account) {
                return {
                    initialized: false,
                    kdfParams: null,
                    keyVersion: null,
                    publicKey: null,
                    personalVaultId: null,
                    rotatedAt: null,
                    pendingInvitesCount,
                }
            }

            return {
                initialized: true,
                kdfParams: {
                    kdfType: account.kdfType as "argon2id" | "pbkdf2-sha256",
                    kdfIterations: account.kdfIterations,
                    kdfMemoryMb: account.kdfMemoryMb ?? null,
                    kdfParallelism: account.kdfParallelism ?? null,
                    kdfSalt: account.kdfSalt,
                },
                keyVersion: account.keyVersion,
                publicKey: account.publicKey,
                personalVaultId: account.personalVaultId,
                rotatedAt: account.rotatedAt ? account.rotatedAt.toISOString() : null,
                pendingInvitesCount,
            }
        },
    )
    .post(
        "/setup",
        {
            body: t.Object({
                kdfParams: KdfParamsSchema,
                clientAuthHash: t.String({ minLength: 32, maxLength: 512 }),
                protectedSymmetricKey: t.String({ minLength: 10, maxLength: 8192 }),
                publicKey: t.String({ minLength: 100, maxLength: 4096 }),
                protectedPrivateKey: t.String({ minLength: 10, maxLength: 32768 }),
                personalVault: t.Object({
                    encryptedMeta: t.String({ minLength: 10, maxLength: 16384 }),
                    wrappedVaultKey: t.String({ minLength: 10, maxLength: 8192 }),
                }),
            }),
            detail: { summary: "Initialize zero-knowledge Akaromi account and personal vault", tags: ["Account"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })

            const existing = await db.orm.akaromi_accounts.where({ userId: user.id }).first()
            if (existing) {
                return status(409, { error: "Akaromi account is already initialized" })
            }

            const kdfErr = validateKdfBounds(body.kdfParams)
            if (kdfErr) return status(400, { error: kdfErr })

            if (!validateSpkiBase64(body.publicKey)) {
                return status(400, { error: "Invalid public key format" })
            }
            if (
                !isValidEncString(body.protectedSymmetricKey, [2]) ||
                !isValidEncString(body.protectedPrivateKey, [2]) ||
                !isValidEncString(body.personalVault.encryptedMeta, [2]) ||
                !isValidEncString(body.personalVault.wrappedVaultKey, [2])
            ) {
                return status(400, { error: "Invalid encrypted key envelope format" })
            }

            const now = new Date()
            const serverSalt = randomBytes(16).toString("base64")
            const masterPasswordHash = await hashVerifier(body.clientAuthHash, serverSalt)
            const personalVaultId = generateId()

            await db.orm.vaults.create({
                id: personalVaultId,
                ownerId: user.id,
                isPersonal: true,
                encryptedMeta: body.personalVault.encryptedMeta,
                keyVersion: 1,
                updatedAt: now,
            })

            await db.orm.vault_members.create({
                id: generateId(),
                vaultId: personalVaultId,
                userId: user.id,
                invitedByUserId: user.id,
                role: "owner",
                status: "active",
                wrappedVaultKey: body.personalVault.wrappedVaultKey,
                keyVersion: 1,
                customMessage: null,
                acceptedAt: now,
                updatedAt: now,
            })

            const account = await db.orm.akaromi_accounts.create({
                id: generateId(),
                userId: user.id,
                kdfType: body.kdfParams.kdfType,
                kdfIterations: body.kdfParams.kdfIterations,
                kdfMemoryMb: body.kdfParams.kdfType === "argon2id" ? (body.kdfParams.kdfMemoryMb ?? 64) : null,
                kdfParallelism: body.kdfParams.kdfType === "argon2id" ? (body.kdfParams.kdfParallelism ?? 4) : null,
                kdfSalt: body.kdfParams.kdfSalt,
                masterPasswordHash,
                masterPasswordSalt: serverSalt,
                protectedSymmetricKey: body.protectedSymmetricKey,
                publicKey: body.publicKey.trim(),
                protectedPrivateKey: body.protectedPrivateKey,
                keyVersion: 1,
                personalVaultId,
                rotatedAt: null,
                updatedAt: now,
            })

            // Default settings row
            const existingSettings = await db.orm.user_settings.where({ userId: user.id }).first()
            if (!existingSettings) {
                await db.orm.user_settings.create({
                    id: generateId(),
                    userId: user.id,
                    autoLockMinutes: 15,
                    lockOnHidden: false,
                    clipboardTimeoutSeconds: 30,
                    defaultVaultId: personalVaultId,
                    updatedAt: now,
                })
            }

            return status(201, {
                initialized: true,
                keyVersion: account.keyVersion,
                personalVaultId: account.personalVaultId,
                publicKey: account.publicKey,
                protectedSymmetricKey: account.protectedSymmetricKey,
                protectedPrivateKey: account.protectedPrivateKey,
            })
        },
    )
    .post(
        "/verify",
        {
            body: t.Object({
                clientAuthHash: t.String({ minLength: 32, maxLength: 512 }),
            }),
            detail: { summary: "Verify Master Password auth hash and fetch wrapped key bundle", tags: ["Account"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const account = await db.orm.akaromi_accounts.where({ userId: user.id }).first()
            if (!account) return status(404, { error: "Akaromi account is not initialized" })

            const ok = await verifyVerifier(
                body.clientAuthHash,
                account.masterPasswordSalt,
                account.masterPasswordHash,
            )
            if (!ok) {
                return status(401, { error: "Invalid master password" })
            }

            return {
                verified: true,
                keyVersion: account.keyVersion,
                publicKey: account.publicKey,
                protectedSymmetricKey: account.protectedSymmetricKey,
                protectedPrivateKey: account.protectedPrivateKey,
                personalVaultId: account.personalVaultId,
                rotatedAt: account.rotatedAt ? account.rotatedAt.toISOString() : null,
            }
        },
    )
    .put(
        "/master-password",
        {
            body: t.Object({
                currentClientAuthHash: t.String({ minLength: 32, maxLength: 512 }),
                newClientAuthHash: t.String({ minLength: 32, maxLength: 512 }),
                kdfParams: KdfParamsSchema,
                protectedSymmetricKey: t.String({ minLength: 10, maxLength: 8192 }),
            }),
            detail: { summary: "Change Master Password and re-wrap User Symmetric Key", tags: ["Account"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const account = await db.orm.akaromi_accounts.where({ userId: user.id }).first()
            if (!account) return status(404, { error: "Akaromi account is not initialized" })

            const ok = await verifyVerifier(
                body.currentClientAuthHash,
                account.masterPasswordSalt,
                account.masterPasswordHash,
            )
            if (!ok) return status(401, { error: "Current master password is incorrect" })

            const kdfErr = validateKdfBounds(body.kdfParams)
            if (kdfErr) return status(400, { error: kdfErr })
            if (!isValidEncString(body.protectedSymmetricKey, [2])) {
                return status(400, { error: "Invalid encrypted symmetric key envelope" })
            }

            const serverSalt = randomBytes(16).toString("base64")
            const masterPasswordHash = await hashVerifier(body.newClientAuthHash, serverSalt)

            await db.orm.akaromi_accounts.where({ id: account.id }).updateFirst({
                kdfType: body.kdfParams.kdfType,
                kdfIterations: body.kdfParams.kdfIterations,
                kdfMemoryMb: body.kdfParams.kdfType === "argon2id" ? (body.kdfParams.kdfMemoryMb ?? 64) : null,
                kdfParallelism: body.kdfParams.kdfType === "argon2id" ? (body.kdfParams.kdfParallelism ?? 4) : null,
                kdfSalt: body.kdfParams.kdfSalt,
                masterPasswordHash,
                masterPasswordSalt: serverSalt,
                protectedSymmetricKey: body.protectedSymmetricKey,
                updatedAt: new Date(),
            })

            return { ok: true }
        },
    )
    .post(
        "/rotate-key",
        {
            body: t.Object({
                currentClientAuthHash: t.String({ minLength: 32, maxLength: 512 }),
                nextKeyVersion: t.Integer({ minimum: 2 }),
                protectedSymmetricKey: t.String({ minLength: 10, maxLength: 8192 }),
                publicKey: t.String({ minLength: 100, maxLength: 4096 }),
                protectedPrivateKey: t.String({ minLength: 10, maxLength: 32768 }),
                personalVault: t.Object({
                    encryptedMeta: t.String({ minLength: 10, maxLength: 16384 }),
                    wrappedVaultKey: t.String({ minLength: 10, maxLength: 8192 }),
                    nextVaultKeyVersion: t.Integer({ minimum: 2 }),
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
                            encryptedPayload: t.String({ minLength: 10, maxLength: 262144 }),
                        }),
                        { maxItems: 20_000 },
                    ),
                }),
                sharedVaultKeyUpdates: t.Array(
                    t.Object({
                        vaultId: t.String(),
                        wrappedVaultKey: t.String({ minLength: 10, maxLength: 8192 }),
                    }),
                    { maxItems: 500 },
                ),
            }),
            detail: { summary: "Rotate personal encryption key, RSA keypair, and re-wrap vault keys", tags: ["Account"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const account = await db.orm.akaromi_accounts.where({ userId: user.id }).first()
            if (!account) return status(404, { error: "Akaromi account is not initialized" })

            const ok = await verifyVerifier(
                body.currentClientAuthHash,
                account.masterPasswordSalt,
                account.masterPasswordHash,
            )
            if (!ok) return status(401, { error: "Current master password is incorrect" })

            if (body.nextKeyVersion !== account.keyVersion + 1) {
                return status(409, {
                    error: `Expected nextKeyVersion ${account.keyVersion + 1}, received ${body.nextKeyVersion}`,
                })
            }
            if (!validateSpkiBase64(body.publicKey)) {
                return status(400, { error: "Invalid public key format" })
            }
            if (
                !isValidEncString(body.protectedSymmetricKey, [2]) ||
                !isValidEncString(body.protectedPrivateKey, [2]) ||
                !isValidEncString(body.personalVault.encryptedMeta, [2]) ||
                !isValidEncString(body.personalVault.wrappedVaultKey, [2])
            ) {
                return status(400, { error: "Invalid encrypted envelope format" })
            }

            const personalVault = await db.orm.vaults.where({ id: account.personalVaultId }).first()
            if (!personalVault || personalVault.ownerId !== user.id || !personalVault.isPersonal) {
                return status(404, { error: "Personal vault not found" })
            }
            if (body.personalVault.nextVaultKeyVersion !== personalVault.keyVersion + 1) {
                return status(409, { error: "Personal vault keyVersion conflict" })
            }

            // Validate every cipher/folder belongs to the personal vault
            const [existingFolders, existingCiphers] = await Promise.all([
                db.orm.vault_folders.where({ vaultId: personalVault.id }).all(),
                db.orm.vault_ciphers.where({ vaultId: personalVault.id }).all(),
            ])
            const folderSet = new Set(existingFolders.map((f) => f.id))
            const cipherSet = new Set(existingCiphers.map((c) => c.id))

            for (const f of body.personalVault.folders) {
                if (!folderSet.has(f.id) || !isValidEncString(f.encryptedName, [2])) {
                    return status(400, { error: `Invalid folder update for ${f.id}` })
                }
            }
            for (const c of body.personalVault.ciphers) {
                if (
                    !cipherSet.has(c.id) ||
                    !isValidEncString(c.wrappedItemKey, [2]) ||
                    !isValidEncString(c.encryptedPayload, [2])
                ) {
                    return status(400, { error: `Invalid cipher update for ${c.id}` })
                }
            }

            const now = new Date()

            // Re-encrypt personal vault metadata, folders, and ciphers
            await db.orm.vaults.where({ id: personalVault.id }).updateFirst({
                encryptedMeta: body.personalVault.encryptedMeta,
                keyVersion: body.personalVault.nextVaultKeyVersion,
                updatedAt: now,
            })

            await db.orm.vault_members
                .where({ vaultId: personalVault.id, userId: user.id })
                .updateFirst({
                    wrappedVaultKey: body.personalVault.wrappedVaultKey,
                    keyVersion: body.personalVault.nextVaultKeyVersion,
                    updatedAt: now,
                })

            await Promise.all(
                body.personalVault.folders.map((f) =>
                    db.orm.vault_folders.where({ id: f.id }).updateFirst({
                        encryptedName: f.encryptedName,
                        keyVersion: body.personalVault.nextVaultKeyVersion,
                        updatedAt: now,
                    }),
                ),
            )

            await Promise.all(
                body.personalVault.ciphers.map((c) =>
                    db.orm.vault_ciphers.where({ id: c.id }).updateFirst({
                        wrappedItemKey: c.wrappedItemKey,
                        encryptedPayload: c.encryptedPayload,
                        keyVersion: body.personalVault.nextVaultKeyVersion,
                        updatedAt: now,
                    }),
                ),
            )

            // Re-wrap user's own shared vault membership keys with their new RSA public key
            for (const update of body.sharedVaultKeyUpdates) {
                if (!isValidEncString(update.wrappedVaultKey, [2, 4])) continue
                const membership = await db.orm.vault_members
                    .where({ vaultId: update.vaultId, userId: user.id })
                    .first()
                if (membership && membership.status === "active" && update.vaultId !== personalVault.id) {
                    await db.orm.vault_members.where({ id: membership.id }).updateFirst({
                        wrappedVaultKey: update.wrappedVaultKey,
                        updatedAt: now,
                    })
                }
            }

            await db.orm.akaromi_accounts.where({ id: account.id }).updateFirst({
                protectedSymmetricKey: body.protectedSymmetricKey,
                publicKey: body.publicKey.trim(),
                protectedPrivateKey: body.protectedPrivateKey,
                keyVersion: body.nextKeyVersion,
                rotatedAt: now,
                updatedAt: now,
            })

            void sendEleuthiaNotification({
                userId: user.id,
                tag: "akaromi-key-rotated",
                title: "Akaromi encryption key rotated",
                body: `Your personal encryption key was rotated to version ${body.nextKeyVersion}.`,
                priority: "medium",
                link: "/vault",
            })

            return {
                ok: true,
                keyVersion: body.nextKeyVersion,
                personalVaultKeyVersion: body.personalVault.nextVaultKeyVersion,
                rotatedAt: now.toISOString(),
            }
        },
    )
