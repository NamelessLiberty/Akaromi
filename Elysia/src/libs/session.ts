import { inAotBuild } from "elysia"
import { eleuthiaSession } from "@namelessliberty/shared/session"
import { env } from "../env.ts"
import { defaultsConfig } from "./config/defaults.ts"
import { discovery } from "./discovery.ts"
import { redis } from "./redis/index.ts"

const aot = inAotBuild()

export const sessionPlugin = eleuthiaSession({
    appId: defaultsConfig.id,
    namespace: "eleuthia",
    issuer: env.OIDC_ISSUER ?? "http://localhost:11000",
    discovery,
    redis: aot ? null : redis,
    defaultAuth: true,
})
