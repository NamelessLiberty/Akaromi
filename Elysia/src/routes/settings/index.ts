import { Elysia, t } from "elysia"
import { db } from "../../libs/prisma/db.ts"
import { sessionPlugin } from "../../libs/session.ts"
import { generateId } from "../../libs/security.ts"

const DEFAULT_SETTINGS = {
    autoLockMinutes: 15,
    lockOnHidden: false,
    defaultVaultId: null as string | null,
}

export const settingsRoutes = new Elysia({
    name: "akaromi-settings-routes",
    prefix: "/settings",
})
    .use(sessionPlugin)
    .get(
        "/",
        {
            detail: { summary: "Get Akaromi lock preferences", tags: ["Settings"] },
        },
        async ({ user, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const row = await db.orm.user_settings.where({ userId: user.id }).first()
            if (!row) {
                return { settings: DEFAULT_SETTINGS }
            }
            return {
                settings: {
                    autoLockMinutes: row.autoLockMinutes,
                    lockOnHidden: row.lockOnHidden,
                    defaultVaultId: row.defaultVaultId ?? null,
                },
            }
        },
    )
    .put(
        "/",
        {
            body: t.Object({
                autoLockMinutes: t.Optional(t.Integer({ minimum: 0, maximum: 1440 })),
                lockOnHidden: t.Optional(t.Boolean()),
                defaultVaultId: t.Optional(t.Nullable(t.String())),
            }),
            detail: { summary: "Update Akaromi lock preferences", tags: ["Settings"] },
        },
        async ({ user, body, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const existing = await db.orm.user_settings.where({ userId: user.id }).first()
            const now = new Date()

            const next = {
                autoLockMinutes:
                    body.autoLockMinutes ?? existing?.autoLockMinutes ?? DEFAULT_SETTINGS.autoLockMinutes,
                lockOnHidden:
                    body.lockOnHidden ?? existing?.lockOnHidden ?? DEFAULT_SETTINGS.lockOnHidden,
                defaultVaultId:
                    body.defaultVaultId !== undefined
                        ? body.defaultVaultId
                        : (existing?.defaultVaultId ?? null),
            }

            if (existing) {
                await db.orm.user_settings.where({ id: existing.id }).updateFirst({
                    ...next,
                    updatedAt: now,
                })
            } else {
                await db.orm.user_settings.create({
                    id: generateId(),
                    userId: user.id,
                    ...next,
                    clipboardTimeoutSeconds: 0,
                    updatedAt: now,
                })
            }

            return { settings: next }
        },
    )
