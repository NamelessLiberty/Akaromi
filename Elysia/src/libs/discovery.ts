import { fileURLToPath } from "node:url"
import { createDiscovery } from "@namelessliberty/shared/discovery"
import { env } from "../env.ts"
import { isAllowedOrigin } from "./allowedOrigins.ts"
import { defaultsConfig } from "./config/defaults.ts"
import { logger } from "./logger.ts"
import { redis } from "./redis/index.ts"

const openApiOutputPath = fileURLToPath(new URL("./discovery.gen.d.ts", import.meta.url))

export const discovery = createDiscovery({
    app: {
        id: defaultsConfig.id,
        name: defaultsConfig.name,
        version: defaultsConfig.version,
        description: defaultsConfig.description,
        gradient: defaultsConfig.gradient,
        logo: `${env.NEXT_URL}/logo.png`,
        url: env.NEXT_URL,
    },
    port: env.PORT,
    secret: env.INTERNAL_SERVICE_SECRET,
    redis,
    internalUrl: env.DISCOVERY_URL,
    dnsService: env.DISCOVERY_DNS,
    seeds: env.DISCOVERY_SEEDS,
    devPortRange: env.DISCOVERY_DEV_PORTS,
    udpPort: env.DISCOVERY_UDP_PORT,
    mode: env.MODE,
    isAllowedOrigin,
    logger: logger.getChild("discovery"),
    autoSyncTypes: env.DISCOVERY_AUTO_SYNC_TYPES,
    openApiOutputPath,
})

export const appClient = discovery.appClient

const hot = (import.meta as { hot?: { dispose: (cb: () => void | Promise<void>) => void } }).hot
hot?.dispose(() => {
    void discovery.stop()
})
