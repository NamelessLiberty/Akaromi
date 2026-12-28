import { Elysia, t } from "elysia"
import { authGuardPlugin } from "@namelessliberty/shared/auth"
import { fetchEleuthiaUsersByIds } from "../../libs/eleuthia-peer.ts"
import { respondToVaultInvite } from "../vaults/index.ts"

/**
 * Receives interactive notification callbacks from Eleuthia (protected via HMAC peer signature).
 */
export const notificationCallbackRoutes = new Elysia({
    name: "akaromi-notification-callbacks",
    prefix: "/notifications",
})
    .use(authGuardPlugin)
    .post(
    "/action",
    {
        public: true,
        internalOnly: true,
        body: t.Object({
            notificationId: t.String({ minLength: 1 }),
            userId: t.String({ minLength: 1 }),
            actionId: t.String({ minLength: 1 }),
            tag: t.Optional(t.Union([t.String(), t.Null()])),
            payload: t.Optional(t.Record(t.String(), t.Unknown())),
        }),
        detail: { hide: true },
    },
    async ({ body, status }) => {
        const [action, vaultId] = body.actionId.split(":")
        if (!vaultId || (action !== "accept_vault_invite" && action !== "decline_vault_invite")) {
            return status(404, { error: `Unknown notification action: ${body.actionId}` })
        }

        const users = await fetchEleuthiaUsersByIds([body.userId])
        const username = users.get(body.userId)?.username ?? body.userId
        const result = await respondToVaultInvite(
            body.userId,
            username,
            vaultId,
            action === "accept_vault_invite",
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
