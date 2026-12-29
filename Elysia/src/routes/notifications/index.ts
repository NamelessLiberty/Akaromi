import { createNotificationActionRoutes } from "@namelessliberty/shared/eleuthia"
import { fetchEleuthiaUsersByIds } from "../../libs/eleuthia-peer.ts"
import { respondToVaultInvite } from "../vaults/index.ts"

/**
 * Receives interactive notification callbacks from Eleuthia (protected via HMAC peer signature).
 */
export const notificationCallbackRoutes = createNotificationActionRoutes({
    name: "akaromi-notification-callbacks",
    prefix: "/notifications",
    async onAction(body) {
        const [action, vaultId] = body.actionId.split(":")
        if (!vaultId || (action !== "accept_vault_invite" && action !== "decline_vault_invite")) {
            return { ok: false, httpStatus: 404, error: `Unknown notification action: ${body.actionId}` }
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
            return {
                ok: false,
                httpStatus: result.httpStatus,
                error: result.error,
                code: result.code,
            }
        }

        return { ok: true, status: result.status }
    },
})
