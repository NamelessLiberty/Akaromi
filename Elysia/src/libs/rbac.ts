import { inAotBuild } from "elysia"
import {
    buildRbacModelSchemas,
    type PermissionDefinition,
    type RoleDefinition,
} from "@namelessliberty/shared/session"
import { defaultsConfig } from "./config/defaults.ts"
import { discovery } from "./discovery.ts"
import { logger } from "./logger.ts"

const rbacLogger = logger.getChild("rbac")

export const APP_PERMISSIONS: PermissionDefinition[] = [
    {
        id: `${defaultsConfig.id}.items.read`,
        description: `View items in ${defaultsConfig.name}`,
    },
    {
        id: `${defaultsConfig.id}.items.write`,
        description: `Create and edit items in ${defaultsConfig.name}`,
    },
]

export const APP_ROLES: RoleDefinition[] = [
    {
        id: "viewer",
        appId: defaultsConfig.id,
        description: "Read-only access",
        permissions: [`${defaultsConfig.id}.items.read`],
    },
    {
        id: "editor",
        appId: defaultsConfig.id,
        description: "Can manage items",
        permissions: [`${defaultsConfig.id}.items.*`],
    },
]

export const appRbacModels = buildRbacModelSchemas({
    prefix: defaultsConfig.name,
    permissions: APP_PERMISSIONS,
    roles: APP_ROLES,
})

/**
 * Syncs this app's role definitions to Eleuthia on startup via HMAC-signed peer RPC.
 * Retries briefly while discovery initializes or Eleuthia comes online; fails softly.
 */
export async function syncAppRoles(
    delaysMs: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000],
): Promise<void> {
    if (inAotBuild() || APP_ROLES.length === 0) return
    const payload = JSON.stringify({
        roles: APP_ROLES.map((r) => ({
            name: r.id,
            description: r.description,
            permissions: r.permissions,
        })),
    })

    for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
        if (attempt > 0) {
            await Bun.sleep(delaysMs[attempt - 1]!)
        } else {
            await Bun.sleep(500)
        }
        let res: Awaited<ReturnType<typeof discovery.appClient.fetch>> | null = null
        try {
            res = await discovery.appClient.fetch("eleuthia", `/roles/apps/${defaultsConfig.id}`, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: payload,
                timeoutMs: 10_000,
                waitForDiscovery: true,
                waitTimeoutMs: 5_000,
            })
        } catch (err) {
            if (attempt === delaysMs.length) {
                rbacLogger.warning("Could not sync roles to Eleuthia: {error}", { error: err })
                return
            }
            continue
        }
        if (res.ok) {
            rbacLogger.info("Synced {count} roles to Eleuthia", { count: APP_ROLES.length })
            return
        }
        const retryable = res.status === 502 || res.status === 503 || res.status === 504
        if (!retryable || attempt === delaysMs.length) {
            rbacLogger.warning("Could not sync roles to Eleuthia ({status})", {
                status: res.status,
            })
            return
        }
    }
}
