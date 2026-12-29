import { inAotBuild } from "elysia"
import { createBaseEnv, envUrl } from "@namelessliberty/shared/env"
import {
    parseDevPortRange,
    parseSeedsList,
    parseUdpPort,
} from "@namelessliberty/shared/discovery"
import { defaultsConfig } from "./libs/config/defaults.ts"

export const env = createBaseEnv({
    id: defaultsConfig.id,
    elysiaPort: defaultsConfig.elysia.port,
    nextPort: defaultsConfig.next.port,
    discoveryPortRangeParser: parseDevPortRange,
    seedsListParser: parseSeedsList,
    udpPortParser: parseUdpPort,
    skipValidation: inAotBuild(),
    extra: {
        XPOSEDORNOT_API_URL: envUrl({ default: "https://api.xposedornot.com" }),
    },
})

export type Env = typeof env
