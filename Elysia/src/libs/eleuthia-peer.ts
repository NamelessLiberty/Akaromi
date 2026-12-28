import { discovery } from "./discovery.ts"
import { logger } from "./logger.ts"
import { defaultsConfig } from "./config/defaults.ts"

const peerLogger = logger.getChild("eleuthia-peer")

export interface PeerUserProfile {
    id: string
    username: string
    displayName: string | null
    avatarUrl: string | null
}

/**
 * Exact username/email lookup against Eleuthia's internal peer endpoint.
 * Never lists or enumerates users.
 */
export async function lookupEleuthiaUser(identifier: string): Promise<PeerUserProfile | null> {
    const trimmed = identifier.trim()
    if (!trimmed) return null
    try {
        const res = await discovery.appClient.fetch<{ user: PeerUserProfile | null }>(
            "eleuthia",
            "/internal/users/lookup",
            {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ identifier: trimmed }),
                waitForDiscovery: true,
                waitTimeoutMs: 1500,
            },
        )
        if (!res.ok) {
            peerLogger.warning("Eleuthia user lookup returned {status}", { status: res.status })
            return null
        }
        return res.data?.user ?? null
    } catch (err) {
        peerLogger.warning("Eleuthia user lookup failed: {error}", { error: err })
        return null
    }
}

/**
 * Batch-resolves Eleuthia user display profiles by user ID.
 */
export async function fetchEleuthiaUsersByIds(
    userIds: readonly string[],
): Promise<Map<string, PeerUserProfile>> {
    const map = new Map<string, PeerUserProfile>()
    const unique = Array.from(new Set(userIds.filter(Boolean)))
    if (unique.length === 0) return map

    const chunks: string[][] = []
    for (let i = 0; i < unique.length; i += 100) {
        chunks.push(unique.slice(i, i + 100))
    }

    for (const chunk of chunks) {
        try {
            const res = await discovery.appClient.fetch<{ users: PeerUserProfile[] }>(
                "eleuthia",
                "/internal/users/batch",
                {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ userIds: chunk }),
                    waitForDiscovery: true,
                    waitTimeoutMs: 1500,
                },
            )
            if (res.ok && res.data?.users) {
                for (const u of res.data.users) {
                    map.set(u.id, u)
                }
            }
        } catch (err) {
            peerLogger.warning("Eleuthia batch user fetch failed: {error}", { error: err })
        }
    }

    return map
}

export interface SendVaultNotificationOptions {
    userId: string
    tag?: string
    title: string
    body?: string
    link?: string
    priority?: "none" | "low" | "medium" | "high" | "ultra"
    blocks?: unknown[]
    callbackAction?: string
    callbackPath?: string
}

/**
 * Sends or tag-upserts a notification to a user through Eleuthia.
 * Fails softly so core vault operations are never blocked if notifications are offline.
 */
export async function sendEleuthiaNotification(
    payload: SendVaultNotificationOptions,
): Promise<boolean> {
    try {
        const res = await discovery.appClient.fetch("eleuthia", "/notifications/send", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                ...payload,
                appId: defaultsConfig.id,
            }),
        })
        if (!res.ok) {
            peerLogger.warning("Notification dispatch failed ({status})", { status: res.status })
            return false
        }
        return true
    } catch (err) {
        peerLogger.warning("Notification dispatch threw: {error}", { error: err })
        return false
    }
}
