import { createHash } from "node:crypto"
import { sendNotification } from "@NamelessLiberty/elysia"
import { MongoFieldFilter } from "@prisma/orm-mongo/query-ast/execution"
import { Elysia, t } from "elysia"
import { HTTP_FORBIDDEN, HTTP_TOO_MANY_REQUESTS, MAX_PIN_FAILED_ATTEMPTS } from "../../constants"
import { env } from "../../env/env"
import { akaromiAuthPlugin, isValidInternalService } from "../../plugins/auth"
import { db } from "../../prisma/db"
import { eleuthiaServer } from "../../utils/eleuthia-eden"
import { problemResponse } from "../../utils/security"

export interface PinAttemptResult {
  failedAttempts: number
  remainingAttempts: number
  maxAttempts: number
  locked: boolean
  shouldLogout: boolean
  sessionRevoked: boolean
  notificationSent: boolean
}

export interface PinLockoutState {
  failedAttempts: number
  lockedAt: Date | null
}

export interface PinLockoutStore {
  get(userId: string): Promise<PinLockoutState | null>
  save(userId: string, failedAttempts: number, lockedAt: Date | null, lastFailedAt: Date | null): Promise<void>
  atomicIncrementFailure?(userId: string, now: Date): Promise<{ state: PinLockoutState; newlyLocked: boolean }>
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const e = err as { code?: number; message?: string }
  return e.code === 11000 || (typeof e.message === "string" && e.message.includes("E11000"))
}

const defaultStore: PinLockoutStore = {
  async get(userId) {
    const row = await db.orm.pin_lockouts.where({ userId }).first()
    if (!row) return null
    return { failedAttempts: row.failedAttempts, lockedAt: row.lockedAt }
  },
  async save(userId, failedAttempts, lockedAt, lastFailedAt) {
    const now = new Date()
    await db.orm.pin_lockouts.where({ userId }).upsert({
      create: {
        id: userId,
        userId,
        failedAttempts,
        lockedAt,
        lastFailedAt,
        updatedAt: now,
      },
      update: {
        failedAttempts,
        lockedAt,
        lastFailedAt,
        updatedAt: now,
      },
    })
  },
  async atomicIncrementFailure(userId, now) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const incremented = await db.orm.pin_lockouts
        .where({ userId })
        .where(MongoFieldFilter.isNull("lockedAt"))
        .where(MongoFieldFilter.lt("failedAttempts", MAX_PIN_FAILED_ATTEMPTS))
        .updateFirst((u) => [
          u.failedAttempts.inc(1),
          u.lastFailedAt.set(now),
          u.updatedAt.set(now),
        ])

      if (incremented) {
        if (incremented.failedAttempts >= MAX_PIN_FAILED_ATTEMPTS) {
          const lockedRow = await db.orm.pin_lockouts
            .where({ userId })
            .where(MongoFieldFilter.isNull("lockedAt"))
            .updateFirst({ lockedAt: now, updatedAt: now })
          return {
            state: {
              failedAttempts: MAX_PIN_FAILED_ATTEMPTS,
              lockedAt: lockedRow?.lockedAt ?? now,
            },
            newlyLocked: lockedRow !== null,
          }
        }
        return {
          state: { failedAttempts: incremented.failedAttempts, lockedAt: null },
          newlyLocked: false,
        }
      }

      const existing = await defaultStore.get(userId)
      if (existing) {
        return {
          state: {
            failedAttempts: Math.min(MAX_PIN_FAILED_ATTEMPTS, existing.failedAttempts),
            lockedAt: existing.lockedAt,
          },
          newlyLocked: false,
        }
      }

      try {
        await db.orm.pin_lockouts.create({
          id: userId,
          userId,
          failedAttempts: 1,
          lockedAt: null,
          lastFailedAt: now,
          updatedAt: now,
        })
        return { state: { failedAttempts: 1, lockedAt: null }, newlyLocked: false }
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err
      }
    }

    const fallback = await defaultStore.get(userId)
    return {
      state: fallback ?? { failedAttempts: MAX_PIN_FAILED_ATTEMPTS, lockedAt: now },
      newlyLocked: false,
    }
  },
}

/**
 * Per-user async mutex ensures concurrent requests in a burst cannot race past
 * the 5-attempt lockout threshold when using in-memory/custom stores without
 * distributed atomic increments.
 */
const userQueues = new Map<string, Promise<unknown>>()

export function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = userQueues.get(userId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  userQueues.set(userId, next)
  return next.finally(() => {
    if (userQueues.get(userId) === next) {
      userQueues.delete(userId)
    }
  })
}

const MAX_REVOKED_TOKEN_CACHE = 10_000

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export interface PinLockoutHooks {
  logoutUserSession: (token: string) => Promise<boolean>
  verifyMasterPassword: (username: string, password: string) => Promise<boolean>
  notifyLockout: (params: { userId: string; userAgent: string; timestampIso: string }) => Promise<boolean>
}

const defaultHooks: PinLockoutHooks = {
  async logoutUserSession(token: string) {
    try {
      const { error } = await eleuthiaServer.eleuthia.auth.logout.post(undefined, {
        headers: { authorization: `Bearer ${token}` },
      })
      return !error
    } catch {
      return false
    }
  },
  async verifyMasterPassword(username: string, password: string) {
    try {
      const { data, error } = await eleuthiaServer.eleuthia.auth.login.post({
        username,
        password,
      })
      if (error || !data) return false
      const parsed = data as { accessToken?: string }
      if (typeof parsed.accessToken === "string" && parsed.accessToken) {
        // Revoke the temporary verification session so we don't leak orphan sessions.
        await defaultHooks.logoutUserSession(parsed.accessToken)
        return true
      }
      return false
    } catch {
      return false
    }
  },
  async notifyLockout({ userId, userAgent, timestampIso }) {
    try {
      const res = await sendNotification(env.ELEUTHIA_URL, env.INTERNAL_SERVICE_SECRET, {
        userId,
        appId: "akaromi",
        tag: `pin-lockout-${userId}`,
        title: "Akaromi PIN Lockout (5/5 Failed Attempts)",
        body: `Your Akaromi vault PIN failed 5/5 times at ${timestampIso}. Local PIN data was wiped and your session was revoked. Device: ${userAgent.slice(0, 180)}`,
        priority: "ultra",
        link: "/vault",
      })
      return res.ok
    } catch {
      return false
    }
  },
}

export function createPinService(
  store: PinLockoutStore = defaultStore,
  hooks: Partial<PinLockoutHooks> & Pick<PinLockoutHooks, "logoutUserSession" | "notifyLockout"> = defaultHooks
) {
  const verifyMasterPassword = hooks.verifyMasterPassword ?? defaultHooks.verifyMasterPassword
  const revokedTokenKeys = new Map<string, string>()

  function makeRevocationKey(userId: string, tokenHash: string, lockedAt: Date | null): string {
    return `${userId}:${lockedAt ? lockedAt.getTime() : 0}:${tokenHash}`
  }

  function rememberRevoked(userId: string, key: string) {
    if (revokedTokenKeys.size >= MAX_REVOKED_TOKEN_CACHE) {
      revokedTokenKeys.clear()
    }
    revokedTokenKeys.set(key, userId)
  }

  function clearRevokedForUser(userId: string) {
    for (const [key, uid] of revokedTokenKeys) {
      if (uid === userId) {
        revokedTokenKeys.delete(key)
      }
    }
  }

  return {
    async getStatus(userId: string) {
      const current = await store.get(userId)
      const failedAttempts = Math.min(MAX_PIN_FAILED_ATTEMPTS, current?.failedAttempts ?? 0)
      const locked = Boolean(current?.lockedAt) || failedAttempts >= MAX_PIN_FAILED_ATTEMPTS
      return {
        failedAttempts,
        remainingAttempts: Math.max(0, MAX_PIN_FAILED_ATTEMPTS - failedAttempts),
        maxAttempts: MAX_PIN_FAILED_ATTEMPTS,
        locked,
      }
    },

    async recordFailure(userId: string, token: string, userAgent: string): Promise<PinAttemptResult> {
      const now = new Date()
      const tokenHash = hashToken(token)

      const { state, newlyLocked } = store.atomicIncrementFailure
        ? await store.atomicIncrementFailure(userId, now)
        : await withUserLock(userId, async () => {
            const current = await store.get(userId)
            const alreadyLocked = Boolean(current?.lockedAt) || (current?.failedAttempts ?? 0) >= MAX_PIN_FAILED_ATTEMPTS
            if (alreadyLocked) {
              return {
                state: {
                  failedAttempts: MAX_PIN_FAILED_ATTEMPTS,
                  lockedAt: current?.lockedAt ?? now,
                },
                newlyLocked: false,
              }
            }
            const nextCount = Math.min(MAX_PIN_FAILED_ATTEMPTS, (current?.failedAttempts ?? 0) + 1)
            const locked = nextCount >= MAX_PIN_FAILED_ATTEMPTS
            await store.save(userId, nextCount, locked ? now : null, now)
            return {
              state: { failedAttempts: nextCount, lockedAt: locked ? now : null },
              newlyLocked: locked,
            }
          })

      const locked = Boolean(state.lockedAt) || state.failedAttempts >= MAX_PIN_FAILED_ATTEMPTS
      if (!locked) {
        return {
          failedAttempts: state.failedAttempts,
          remainingAttempts: Math.max(0, MAX_PIN_FAILED_ATTEMPTS - state.failedAttempts),
          maxAttempts: MAX_PIN_FAILED_ATTEMPTS,
          locked: false,
          shouldLogout: false,
          sessionRevoked: false,
          notificationSent: false,
        }
      }

      const revocationKey = makeRevocationKey(userId, tokenHash, state.lockedAt)

      if (newlyLocked) {
        const [sessionRevoked, notificationSent] = await Promise.all([
          hooks.logoutUserSession(token),
          hooks.notifyLockout({
            userId,
            userAgent,
            timestampIso: now.toISOString(),
          }),
        ])
        if (sessionRevoked) {
          rememberRevoked(userId, revocationKey)
        }
        return {
          failedAttempts: MAX_PIN_FAILED_ATTEMPTS,
          remainingAttempts: 0,
          maxAttempts: MAX_PIN_FAILED_ATTEMPTS,
          locked: true,
          shouldLogout: true,
          sessionRevoked,
          notificationSent,
        }
      }

      // Already locked: retry session revocation if this session has not been revoked yet.
      let sessionRevoked = revokedTokenKeys.has(revocationKey)
      if (!sessionRevoked) {
        sessionRevoked = await hooks.logoutUserSession(token)
        if (sessionRevoked) {
          rememberRevoked(userId, revocationKey)
        }
      }

      return {
        failedAttempts: MAX_PIN_FAILED_ATTEMPTS,
        remainingAttempts: 0,
        maxAttempts: MAX_PIN_FAILED_ATTEMPTS,
        locked: true,
        shouldLogout: true,
        sessionRevoked,
        notificationSent: false,
      }
    },

    async reset(
      userId: string,
      options?: {
        username?: string
        reason?: "pin_success" | "master_password"
        password?: string
        isInternalService?: boolean
      }
    ): Promise<
      | { ok: true; failedAttempts: number; remainingAttempts: number; maxAttempts: number; locked: false }
      | { ok: false; code: string; detail: string }
    > {
      const current = await store.get(userId)
      const hasFailures = (current?.failedAttempts ?? 0) > 0 || Boolean(current?.lockedAt)
      if (!hasFailures) {
        return {
          ok: true,
          failedAttempts: 0,
          remainingAttempts: MAX_PIN_FAILED_ATTEMPTS,
          maxAttempts: MAX_PIN_FAILED_ATTEMPTS,
          locked: false,
        }
      }

      let verified = options?.isInternalService === true
      if (!verified && options?.reason === "master_password" && options.password && options.username) {
        verified = await verifyMasterPassword(options.username, options.password)
      }

      if (!verified) {
        return {
          ok: false,
          code: "reauth-required",
          detail: "Server-verified master password re-authentication is required to reset PIN failures or lockout.",
        }
      }

      return withUserLock(userId, async () => {
        await store.save(userId, 0, null, null)
        clearRevokedForUser(userId)
        return {
          ok: true,
          failedAttempts: 0,
          remainingAttempts: MAX_PIN_FAILED_ATTEMPTS,
          maxAttempts: MAX_PIN_FAILED_ATTEMPTS,
          locked: false,
        }
      })
    },
  }
}

export const pinService = createPinService()

export const pinRoutes = new Elysia({ name: "akaromi-pin-routes", prefix: "/akaromi/pin" })
  .use(akaromiAuthPlugin)
  .get(
    "/status",
    {
      requireAuth: true,
      detail: { summary: "Get durable PIN failed-attempt lockout status", tags: ["PIN"] },
    },
    async ({ auth }) => {
      return { success: true, ...(await pinService.getStatus(auth.user!.id)) }
    }
  )
  .post(
    "/attempt",
    {
      requireAuth: true,
      detail: { summary: "Atomically record a failed PIN unlock attempt", tags: ["PIN"] },
    },
    async ({ auth, request, status }) => {
      const user = auth.user!
      const token = auth.token!
      const userAgent = request.headers.get("user-agent") ?? "Unknown device"
      const result = await pinService.recordFailure(user.id, token, userAgent)

      if (result.locked) {
        return status(HTTP_TOO_MANY_REQUESTS, {
          success: false,
          error: result.sessionRevoked
            ? "Maximum PIN attempts exceeded (5/5). Session revoked."
            : "Maximum PIN attempts exceeded (5/5). Session revocation failed; please sign out immediately.",
          ...result,
        })
      }

      return { success: true, ...result }
    }
  )
  .post(
    "/reset",
    {
      requireAuth: true,
      body: t.Optional(
        t.Object({
          reason: t.Optional(t.Union([t.Literal("pin_success"), t.Literal("master_password")])),
          password: t.Optional(t.String({ minLength: 1, maxLength: 1024 })),
        })
      ),
      detail: { summary: "Reset PIN failed-attempt counter after verified re-authentication", tags: ["PIN"] },
    },
    async ({ auth, body, request, status }) => {
      const user = auth.user!
      const res = await pinService.reset(user.id, {
        username: user.username,
        reason: body?.reason,
        password: body?.password,
        isInternalService: isValidInternalService(request.headers),
      })
      if (!res.ok) {
        return status(HTTP_FORBIDDEN, problemResponse(HTTP_FORBIDDEN, res.code, "Forbidden", res.detail))
      }
      return {
        success: true,
        failedAttempts: res.failedAttempts,
        remainingAttempts: res.remainingAttempts,
        maxAttempts: res.maxAttempts,
        locked: res.locked,
      }
    }
  )
