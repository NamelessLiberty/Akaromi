import { Elysia, t } from "elysia"
import {
    generateAuthenticationOptions,
    generateRegistrationOptions,
    verifyAuthenticationResponse,
    verifyRegistrationResponse,
    type AuthenticationResponseJSON,
    type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import { env } from "../../env.ts"
import { isAllowedOrigin } from "../../libs/allowedOrigins.ts"
import { db } from "../../libs/prisma/db.ts"
import { sessionPlugin } from "../../libs/session.ts"
import {
    generateId,
    MAX_PASSKEY_CHALLENGES_PER_USER,
    PASSKEY_CHALLENGE_TTL_MS,
} from "../../libs/security.ts"

function resolveOriginAndRp(request: Request): { ok: true; origin: string; rpID: string } | { ok: false; code: number; error: string } {
    const origin = request.headers.get("origin")?.trim()
    if (!origin) {
        return { ok: false, code: 400, error: "Missing Origin header" }
    }
    let parsed: URL
    try {
        parsed = new URL(origin)
    } catch {
        return { ok: false, code: 400, error: "Invalid Origin header" }
    }
    if (!isAllowedOrigin(request) && !origin.startsWith(env.NEXT_URL)) {
        return { ok: false, code: 403, error: "Disallowed Origin" }
    }
    return { ok: true, origin: parsed.origin, rpID: parsed.hostname }
}

async function purgeAndCheckCap(userId: string): Promise<boolean> {
    const existing = await db.orm.passkey_challenges.where({ userId }).all()
    const now = Date.now()
    let active = 0
    for (const row of existing) {
        if (row.expiresAt.getTime() <= now) {
            await db.orm.passkey_challenges.where({ id: row.id }).deleteFirst()
        } else {
            active++
        }
    }
    return active < MAX_PASSKEY_CHALLENGES_PER_USER
}

export const passkeyRoutes = new Elysia({
    name: "akaromi-passkey-routes",
    prefix: "/passkeys",
})
    .use(sessionPlugin)
    .post(
        "/register/options",
        {
            body: t.Object({
                rpName: t.Optional(t.String({ minLength: 1, maxLength: 120 })),
                userName: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
                cipherId: t.Optional(t.String()),
            }),
            detail: { summary: "Generate WebAuthn registration options for a vault Login item", tags: ["Passkeys"] },
        },
        async ({ user, body, request, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const ctx = resolveOriginAndRp(request)
            if (!ctx.ok) return status(ctx.code as 400 | 403, { error: ctx.error })

            if (!(await purgeAndCheckCap(user.id))) {
                return status(429, { error: "Too many active passkey challenges" })
            }

            const options = await generateRegistrationOptions({
                rpName: body.rpName ?? "Akaromi",
                rpID: ctx.rpID,
                userName: body.userName ?? user.username,
                userDisplayName: user.displayName ?? user.username,
                attestationType: "none",
                authenticatorSelection: {
                    residentKey: "preferred",
                    userVerification: "required",
                },
            })

            const challengeId = generateId()
            await db.orm.passkey_challenges.create({
                id: challengeId,
                userId: user.id,
                cipherId: body.cipherId ?? null,
                challenge: options.challenge,
                type: "registration",
                allowCredentials: [],
                expiresAt: new Date(Date.now() + PASSKEY_CHALLENGE_TTL_MS),
            })

            return { challengeId, options }
        },
    )
    .post(
        "/register/verify",
        {
            body: t.Object({
                challengeId: t.String({ minLength: 1 }),
                response: t.Any(),
            }),
            detail: { summary: "Verify WebAuthn registration response (single-use challenge)", tags: ["Passkeys"] },
        },
        async ({ user, body, request, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const ctx = resolveOriginAndRp(request)
            if (!ctx.ok) return status(ctx.code as 400 | 403, { error: ctx.error })

            const row = await db.orm.passkey_challenges.where({ id: body.challengeId }).first()
            if (!row || row.userId !== user.id || row.type !== "registration") {
                return status(400, { error: "Invalid challenge" })
            }
            // Single-use consumption
            await db.orm.passkey_challenges.where({ id: row.id }).deleteFirst()

            if (row.expiresAt.getTime() <= Date.now()) {
                return status(400, { error: "Challenge expired" })
            }

            try {
                const verification = await verifyRegistrationResponse({
                    response: body.response as RegistrationResponseJSON,
                    expectedChallenge: row.challenge,
                    expectedOrigin: ctx.origin,
                    expectedRPID: ctx.rpID,
                    requireUserVerification: true,
                })
                if (!verification.verified || !verification.registrationInfo) {
                    return status(400, { error: "Passkey registration verification failed" })
                }

                const { credential, credentialDeviceType, credentialBackedUp } =
                    verification.registrationInfo
                return {
                    verified: true,
                    credential: {
                        credentialId: credential.id,
                        rpId: ctx.rpID,
                        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
                        counter: credential.counter,
                        transports: credential.transports ?? [],
                        deviceType: credentialDeviceType,
                        backedUp: credentialBackedUp,
                        createdAt: new Date().toISOString(),
                    },
                }
            } catch {
                return status(400, { error: "Invalid WebAuthn registration payload" })
            }
        },
    )
    .post(
        "/authenticate/options",
        {
            body: t.Object({
                credentialIds: t.Optional(t.Array(t.String(), { maxItems: 50 })),
                cipherId: t.Optional(t.String()),
            }),
            detail: { summary: "Generate WebAuthn authentication options for testing a stored passkey", tags: ["Passkeys"] },
        },
        async ({ user, body, request, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const ctx = resolveOriginAndRp(request)
            if (!ctx.ok) return status(ctx.code as 400 | 403, { error: ctx.error })

            if (!(await purgeAndCheckCap(user.id))) {
                return status(429, { error: "Too many active passkey challenges" })
            }

            const allowedIds = body.credentialIds ?? []
            const options = await generateAuthenticationOptions({
                rpID: ctx.rpID,
                userVerification: "required",
                ...(allowedIds.length > 0
                    ? {
                          allowCredentials: allowedIds.map((id) => ({ id })),
                      }
                    : {}),
            })

            const challengeId = generateId()
            await db.orm.passkey_challenges.create({
                id: challengeId,
                userId: user.id,
                cipherId: body.cipherId ?? null,
                challenge: options.challenge,
                type: "authentication",
                allowCredentials: allowedIds,
                expiresAt: new Date(Date.now() + PASSKEY_CHALLENGE_TTL_MS),
            })

            return { challengeId, options }
        },
    )
    .post(
        "/authenticate/verify",
        {
            body: t.Object({
                challengeId: t.String({ minLength: 1 }),
                credentialId: t.String({ minLength: 1 }),
                publicKey: t.String({ minLength: 1 }),
                counter: t.Integer({ minimum: 0 }),
                response: t.Any(),
            }),
            detail: { summary: "Verify WebAuthn authentication assertion", tags: ["Passkeys"] },
        },
        async ({ user, body, request, status }) => {
            if (!user) return status(401, { error: "Unauthorized" })
            const ctx = resolveOriginAndRp(request)
            if (!ctx.ok) return status(ctx.code as 400 | 403, { error: ctx.error })

            const row = await db.orm.passkey_challenges.where({ id: body.challengeId }).first()
            if (!row || row.userId !== user.id || row.type !== "authentication") {
                return status(400, { error: "Invalid challenge" })
            }
            await db.orm.passkey_challenges.where({ id: row.id }).deleteFirst()

            if (row.expiresAt.getTime() <= Date.now()) {
                return status(400, { error: "Challenge expired" })
            }
            if (
                row.allowCredentials.length > 0 &&
                !row.allowCredentials.includes(body.credentialId)
            ) {
                return status(400, { error: "Credential not allowed for this challenge" })
            }

            try {
                const verification = await verifyAuthenticationResponse({
                    response: body.response as AuthenticationResponseJSON,
                    expectedChallenge: row.challenge,
                    expectedOrigin: ctx.origin,
                    expectedRPID: ctx.rpID,
                    requireUserVerification: true,
                    credential: {
                        id: body.credentialId,
                        publicKey: new Uint8Array(Buffer.from(body.publicKey, "base64url")),
                        counter: body.counter,
                    },
                })
                if (!verification.verified) {
                    return status(400, { error: "Assertion verification failed" })
                }
                return {
                    verified: true,
                    newCounter: verification.authenticationInfo.newCounter,
                }
            } catch {
                return status(400, { error: "Invalid WebAuthn assertion payload" })
            }
        },
    )
