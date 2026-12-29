import {
    fetchEleuthiaUsersByIds as fetchPeerUsersByIds,
    lookupEleuthiaUser as lookupPeerUser,
    sendEleuthiaNotification as sendPeerNotification,
    type PeerUserProfile,
    type SendEleuthiaNotificationOptions,
} from "@namelessliberty/shared/eleuthia"
import { defaultsConfig } from "./config/defaults.ts"
import { discovery } from "./discovery.ts"
import { logger } from "./logger.ts"

const peerLogger = logger.getChild("eleuthia-peer")

export type { PeerUserProfile }
export type SendVaultNotificationOptions = SendEleuthiaNotificationOptions

export function lookupEleuthiaUser(identifier: string): Promise<PeerUserProfile | null> {
    return lookupPeerUser(discovery.appClient, identifier, peerLogger)
}

export function fetchEleuthiaUsersByIds(
    userIds: readonly string[],
): Promise<Map<string, PeerUserProfile>> {
    return fetchPeerUsersByIds(discovery.appClient, userIds, peerLogger)
}

export function sendEleuthiaNotification(
    payload: SendVaultNotificationOptions,
): Promise<boolean> {
    return sendPeerNotification(discovery.appClient, defaultsConfig.id, payload, peerLogger)
}
