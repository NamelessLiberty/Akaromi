import { Elysia, t } from "elysia"
import {
  DEFAULT_AUTO_LOCK_MINUTES,
  DEFAULT_CLIPBOARD_TIMEOUT_SECONDS,
  DEFAULT_FIXED_MASK_LENGTH,
  DEFAULT_MASK_STYLE,
  MASK_STYLES,
} from "../../constants"
import { akaromiAuthPlugin } from "../../plugins/auth"
import { db } from "../../prisma/db"

const maskStyleSchema = t.Union(MASK_STYLES.map((v) => t.Literal(v)))

export const userSettingsRoutes = new Elysia({ name: "akaromi-user-settings-routes", prefix: "/akaromi/settings" })
  .use(akaromiAuthPlugin)
  .get(
    "/",
    {
      requireAuth: true,
      detail: { summary: "Get authenticated user's Akaromi preferences", tags: ["Settings"] },
    },
    async ({ auth }) => {
      const user = auth.user!
      const row = await db.orm.user_settings.where({ userId: user.id }).first()
      return {
        success: true,
        settings: {
          autoLockMinutes: row?.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES,
          clipboardTimeoutSeconds: row?.clipboardTimeoutSeconds ?? DEFAULT_CLIPBOARD_TIMEOUT_SECONDS,
          maskStyle: row?.maskStyle ?? DEFAULT_MASK_STYLE,
          fixedMaskLength: row?.fixedMaskLength ?? DEFAULT_FIXED_MASK_LENGTH,
        },
      }
    }
  )
  .put(
    "/",
    {
      requireAuth: true,
      body: t.Object({
        autoLockMinutes: t.Integer({ minimum: 0, maximum: 1440 }),
        clipboardTimeoutSeconds: t.Integer({ minimum: 0, maximum: 600 }),
        maskStyle: maskStyleSchema,
        fixedMaskLength: t.Integer({ minimum: 0, maximum: 32 }),
      }),
      detail: { summary: "Update authenticated user's Akaromi preferences", tags: ["Settings"] },
    },
    async ({ auth, body }) => {
      const user = auth.user!
      const now = new Date()
      const saved = await db.orm.user_settings.where({ userId: user.id }).upsert({
        create: {
          id: user.id,
          userId: user.id,
          autoLockMinutes: body.autoLockMinutes,
          clipboardTimeoutSeconds: body.clipboardTimeoutSeconds,
          maskStyle: body.maskStyle,
          fixedMaskLength: body.fixedMaskLength,
          updatedAt: now,
        },
        update: {
          autoLockMinutes: body.autoLockMinutes,
          clipboardTimeoutSeconds: body.clipboardTimeoutSeconds,
          maskStyle: body.maskStyle,
          fixedMaskLength: body.fixedMaskLength,
          updatedAt: now,
        },
      })

      return {
        success: true,
        settings: {
          autoLockMinutes: saved.autoLockMinutes,
          clipboardTimeoutSeconds: saved.clipboardTimeoutSeconds,
          maskStyle: saved.maskStyle,
          fixedMaskLength: saved.fixedMaskLength,
        },
      }
    }
  )
