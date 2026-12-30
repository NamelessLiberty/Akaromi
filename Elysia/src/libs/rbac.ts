import {
    buildRbacModelSchemas,
    syncAppRoles as syncRolesToEleuthia,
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
        id: `${defaultsConfig.name}-user`,
        appId: defaultsConfig.id,
        description: "Standard user access",
        permissions: [`${defaultsConfig.id}.items.read`],
    },
    {
        id: `${defaultsConfig.name}-admin`,
        appId: defaultsConfig.id,
        description: "App administrator",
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
 */
export async function syncAppRoles(delaysMs?: readonly number[]): Promise<void> {
    await syncRolesToEleuthia({
        appId: defaultsConfig.id,
        roles: APP_ROLES,
        appClient: discovery.appClient,
        logger: rbacLogger,
        delaysMs,
    })
}
