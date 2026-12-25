import { MongoFieldFilter } from "@prisma/orm-mongo/query-ast/execution"
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server"
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server"
import { Elysia, t } from "elysia"
import {
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_TOO_MANY_REQUESTS,
  MAX_PASSKEY_CHALLENGES_PER_USER,
  PASSKEY_CHALLENGE_TTL_MS,
} from "../../constants"
import { akaromiAuthPlugin } from "../../plugins/auth"
import { db } from "../../prisma/db"
import { generateUuid, getAllowedOrigins, problemResponse } from "../../utils/security"

type RpResolution =
  | { ok: true; rpID: string; expectedOrigin: string }
  | { ok: false; status: number; body: ReturnType<typeof problemResponse> }

function resolveRpInfo(request: Request): RpResolution {
  const originHeader = request.headers.get("origin")
  if (!originHeader) {
    return {
      ok: false,
      status: HTTP_BAD_REQUEST,
      body: problemResponse(HTTP_BAD_REQUEST, "missing-origin", "Bad Request", "Origin header is required for WebAuthn requests."),
    }
  }

  let parsed: URL
  try {
    parsed = new URL(originHeader)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Unsupported protocol")
    }
  } catch {
    return {
      ok: false,
      status: HTTP_BAD_REQUEST,
      body: problemResponse(HTTP_BAD_REQUEST, "invalid-origin", "Bad Request", "Origin header is malformed."),
    }
  }

  const allowedOrigins = getAllowedOrigins()
  if (!allowedOrigins.includes(parsed.origin)) {
    return {
      ok: false,
      status: HTTP_FORBIDDEN,
      body: problemResponse(HTTP_FORBIDDEN, "disallowed-origin", "Forbidden", "Origin is not allowed for WebAuthn operations."),
    }
  }

  return { ok: true, rpID: parsed.hostname, expectedOrigin: parsed.origin }
}

/**
 * NOTE: `passkey_challenges` uses `additionalProperties: false` in the MongoDB validator.
 * Until a dedicated Prisma migration adds `allowedCredentialIds` (and a TTL index on `expiresAt`
 * with `expireAfterSeconds: 0`), we track challenge-bound `allowCredentials` in memory so
 * authentication verification rejects credentials outside the challenge's allowlist.
 * Full server-side cryptographic binding requires a `passkey_credentials` table migration
 * because zero-knowledge vault passkeys are stored encrypted inside `vault_ciphers`.
 */
const challengeAllowLists = new Map<string, { expiresAt: number; ids: Set<string> }>()

function pruneExpiredAllowLists(nowMs: number) {
  for (const [id, entry] of challengeAllowLists) {
    if (entry.expiresAt < nowMs) {
      challengeAllowLists.delete(id)
    }
  }
}

async function enforceChallengeQuota(userId: string, now: Date) {
  await db.orm.passkey_challenges
    .where({ userId })
    .where(MongoFieldFilter.lt("expiresAt", now))
    .deleteAndCount()

  const active = await db.orm.passkey_challenges
    .where({ userId })
    .where(MongoFieldFilter.gte("expiresAt", now))
    .select("id")
    .limit(MAX_PASSKEY_CHALLENGES_PER_USER)
    .all()

  return active.length < MAX_PASSKEY_CHALLENGES_PER_USER
}

async function consumeChallenge(
  challengeId: string,
  userId: string,
  expectedType: "registration" | "authentication"
) {
  // Single atomic findOneAndDelete prevents concurrent replay races (TOCTOU).
  return db.orm.passkey_challenges
    .where({ id: challengeId, userId, type: expectedType })
    .deleteFirst()
}

export const passkeyRoutes = new Elysia({ name: "akaromi-passkey-routes", prefix: "/akaromi/passkeys" })
  .use(akaromiAuthPlugin)
  .post(
    "/register/options",
    {
      requireAuth: true,
      body: t.Object({
        cipherId: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
        rpName: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
        userName: t.Optional(t.String({ minLength: 1, maxLength: 256 })),
      }),
      detail: { summary: "Generate FIDO2/WebAuthn registration options via SimpleWebAuthn", tags: ["Passkeys"] },
    },
    async ({ auth, body, request, status }) => {
      const user = auth.user!
      const rp = resolveRpInfo(request)
      if (!rp.ok) return status(rp.status, rp.body)

      if (body.cipherId) {
        const cipher = await db.orm.vault_ciphers.where({ id: body.cipherId, userId: user.id }).first()
        if (!cipher) {
          return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
        }
      }

      const now = new Date()
      if (!(await enforceChallengeQuota(user.id, now))) {
        return status(
          HTTP_TOO_MANY_REQUESTS,
          problemResponse(
            HTTP_TOO_MANY_REQUESTS,
            "too-many-challenges",
            "Too Many Requests",
            `Maximum of ${MAX_PASSKEY_CHALLENGES_PER_USER} active passkey challenges exceeded.`
          )
        )
      }

      const userIdBytes = new TextEncoder().encode(user.id)
      const options = await generateRegistrationOptions({
        rpName: body.rpName ?? "Akaromi",
        rpID: rp.rpID,
        userID: userIdBytes,
        userName: body.userName ?? user.username,
        userDisplayName: user.username,
        attestationType: "none",
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "required",
        },
      })

      const challengeId = generateUuid()
      await db.orm.passkey_challenges.create({
        id: challengeId,
        userId: user.id,
        cipherId: body.cipherId ?? null,
        challenge: options.challenge,
        type: "registration",
        expiresAt: new Date(now.getTime() + PASSKEY_CHALLENGE_TTL_MS),
        createdAt: now,
      })

      return { success: true, challengeId, options }
    }
  )
  .post(
    "/register/verify",
    {
      requireAuth: true,
      body: t.Object({
        challengeId: t.String({ minLength: 1, maxLength: 128 }),
        response: t.Unknown(),
      }),
      detail: { summary: "Verify a FIDO2/WebAuthn passkey registration via SimpleWebAuthn", tags: ["Passkeys"] },
    },
    async ({ auth, body, request, status }) => {
      const user = auth.user!
      const rp = resolveRpInfo(request)
      if (!rp.ok) return status(rp.status, rp.body)

      const row = await consumeChallenge(body.challengeId, user.id, "registration")
      if (!row) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "invalid-challenge", "Bad Request", "Passkey registration challenge not found."))
      }

      if (row.expiresAt.getTime() < Date.now()) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "expired-challenge", "Bad Request", "Passkey registration challenge has expired."))
      }

      try {
        const verification = await verifyRegistrationResponse({
          response: body.response as RegistrationResponseJSON,
          expectedChallenge: row.challenge,
          expectedOrigin: rp.expectedOrigin,
          expectedRPID: rp.rpID,
          requireUserVerification: true,
        })

        if (!verification.verified || !verification.registrationInfo) {
          return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "verification-failed", "Bad Request", "Passkey verification failed."))
        }

        const info = verification.registrationInfo
        return {
          success: true,
          verified: true,
          credential: {
            credentialId: info.credential.id,
            rpId: rp.rpID,
            publicKey: Buffer.from(info.credential.publicKey).toString("base64url"),
            counter: info.credential.counter,
            transports: info.credential.transports ?? [],
            deviceType: info.credentialDeviceType,
            backedUp: info.credentialBackedUp,
            createdAt: new Date().toISOString(),
          },
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Invalid passkey registration response"
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "verification-error", "Bad Request", message))
      }
    }
  )
  .post(
    "/authenticate/options",
    {
      requireAuth: true,
      body: t.Object({
        credentialIds: t.Optional(t.Array(t.String({ minLength: 1, maxLength: 512 }), { maxItems: 50 })),
        cipherId: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
      }),
      detail: { summary: "Generate FIDO2/WebAuthn authentication options via SimpleWebAuthn", tags: ["Passkeys"] },
    },
    async ({ auth, body, request, status }) => {
      const user = auth.user!
      const rp = resolveRpInfo(request)
      if (!rp.ok) return status(rp.status, rp.body)

      if (body.cipherId) {
        const cipher = await db.orm.vault_ciphers.where({ id: body.cipherId, userId: user.id }).first()
        if (!cipher) {
          return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
        }
      }

      const now = new Date()
      if (!(await enforceChallengeQuota(user.id, now))) {
        return status(
          HTTP_TOO_MANY_REQUESTS,
          problemResponse(
            HTTP_TOO_MANY_REQUESTS,
            "too-many-challenges",
            "Too Many Requests",
            `Maximum of ${MAX_PASSKEY_CHALLENGES_PER_USER} active passkey challenges exceeded.`
          )
        )
      }

      const credentialIds = body.credentialIds ?? []
      const options = await generateAuthenticationOptions({
        rpID: rp.rpID,
        userVerification: "required",
        allowCredentials: credentialIds.map((id) => ({ id })),
      })

      const challengeId = generateUuid()
      const expiresAt = new Date(now.getTime() + PASSKEY_CHALLENGE_TTL_MS)
      await db.orm.passkey_challenges.create({
        id: challengeId,
        userId: user.id,
        cipherId: body.cipherId ?? null,
        challenge: options.challenge,
        type: "authentication",
        expiresAt,
        createdAt: now,
      })

      pruneExpiredAllowLists(now.getTime())
      if (credentialIds.length > 0) {
        challengeAllowLists.set(challengeId, {
          expiresAt: expiresAt.getTime(),
          ids: new Set(credentialIds),
        })
      }

      return { success: true, challengeId, options }
    }
  )
  .post(
    "/authenticate/verify",
    {
      requireAuth: true,
      body: t.Object({
        challengeId: t.String({ minLength: 1, maxLength: 128 }),
        publicKey: t.String({ minLength: 1, maxLength: 8192 }),
        credentialId: t.String({ minLength: 1, maxLength: 512 }),
        counter: t.Integer({ minimum: 0 }),
        cipherId: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
        response: t.Unknown(),
      }),
      detail: {
        summary: "Advisory verification of a FIDO2/WebAuthn passkey assertion via SimpleWebAuthn",
        description:
          "Because zero-knowledge vault passkey public keys are encrypted client-side inside vault_ciphers, this endpoint verifies the assertion against the caller-provided publicKey and binds challenge/cipher/allowCredentials checks. Returns advisoryOnly: true.",
        tags: ["Passkeys"],
      },
    },
    async ({ auth, body, request, status }) => {
      const user = auth.user!
      const rp = resolveRpInfo(request)
      if (!rp.ok) return status(rp.status, rp.body)

      const row = await consumeChallenge(body.challengeId, user.id, "authentication")
      const allowedEntry = challengeAllowLists.get(body.challengeId)
      challengeAllowLists.delete(body.challengeId)

      if (!row) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "invalid-challenge", "Bad Request", "Passkey authentication challenge not found."))
      }

      if (row.expiresAt.getTime() < Date.now()) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "expired-challenge", "Bad Request", "Passkey authentication challenge has expired."))
      }

      if (row.cipherId !== null) {
        if (body.cipherId && body.cipherId !== row.cipherId) {
          return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "cipher-mismatch", "Bad Request", "Challenge is not bound to the specified vault item."))
        }
        const cipher = await db.orm.vault_ciphers.where({ id: row.cipherId, userId: user.id }).first()
        if (!cipher) {
          return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Bound vault item no longer exists."))
        }
      }

      if (allowedEntry && !allowedEntry.ids.has(body.credentialId)) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "credential-not-allowed", "Bad Request", "Credential ID is not in the challenge allowlist."))
      }

      const authResponse = body.response as Partial<AuthenticationResponseJSON> | null
      if (authResponse && typeof authResponse === "object" && typeof authResponse.id === "string" && authResponse.id !== body.credentialId) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "credential-mismatch", "Bad Request", "Assertion credential ID does not match requested credentialId."))
      }

      try {
        const verification = await verifyAuthenticationResponse({
          response: body.response as AuthenticationResponseJSON,
          expectedChallenge: row.challenge,
          expectedOrigin: rp.expectedOrigin,
          expectedRPID: rp.rpID,
          credential: {
            id: body.credentialId,
            publicKey: new Uint8Array(Buffer.from(body.publicKey, "base64url")),
            counter: body.counter,
          },
          requireUserVerification: true,
        })

        if (!verification.verified) {
          return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "verification-failed", "Bad Request", "Passkey assertion verification failed."))
        }

        return {
          success: true,
          verified: true,
          advisoryOnly: true,
          newCounter: verification.authenticationInfo.newCounter,
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Invalid passkey assertion"
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "verification-error", "Bad Request", message))
      }
    }
  )
