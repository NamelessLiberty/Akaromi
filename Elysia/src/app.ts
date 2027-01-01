import { Elysia, inAotBuild } from "elysia"
import { cors } from "@elysia/cors"
import { compress } from "@elysia/compress"
import { fromTypes, openapi } from "@elysia/openapi"
import { opentelemetry } from "@elysia/opentelemetry"
import { serverTiming } from "@elysia/server-timing"
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace-node"
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto"
import { elysiaLogger } from "@logtape/elysia"
import { formatHttpLog, logger, shouldSkipHttpLog } from "./libs/logger.ts"
import { isAllowedOrigin } from "./libs/allowedOrigins.ts"
import { defaultsConfig } from "./libs/config/defaults.ts"
import { rateLimit } from "elysia-nazli"
import { redisStore } from "elysia-nazli/redis"
import { csrfPlugin } from "@namelessliberty/shared/csrf"
import { HEADER_TARGET_APP } from "@namelessliberty/shared/discovery"
import { healthcheckPlugin } from "@namelessliberty/shared/healthcheck"
import { securityHeadersPlugin } from "@namelessliberty/shared/security"
import { setGlobalAuthOverrides } from "@namelessliberty/shared/session"
import { assets } from "./libs/assets.ts"
import { discovery } from "./libs/discovery.ts"
import { sessionPlugin } from "./libs/session.ts"
import { appRbacModels, syncAppRoles } from "./libs/rbac.ts"
import { mongoDb } from "./libs/prisma/db.ts"
import { redis } from "./libs/redis/index.ts"
import { accountRoutes } from "./routes/account/index.ts"
import { vaultRoutes } from "./routes/vaults/index.ts"
import { notificationCallbackRoutes } from "./routes/notifications/index.ts"
import { folderRoutes } from "./routes/folders/index.ts"
import { cipherRoutes, purgeExpiredTrash } from "./routes/ciphers/index.ts"
import { passkeyRoutes } from "./routes/passkeys/index.ts"
import { reportRoutes } from "./routes/reports/index.ts"
import { settingsRoutes } from "./routes/settings/index.ts"

const serverLogger = logger.getChild("Elysia")

setGlobalAuthOverrides({})

let trashSweepTimer: ReturnType<typeof setInterval> | null = null

export const app = new Elysia({
    name: defaultsConfig.name,
    abortSignal: true,
    strictPath: false,
})
    .onStart(() => {
        serverLogger.info("Starting")
        void syncAppRoles()
        if (!inAotBuild()) {
            void purgeExpiredTrash().catch(() => undefined)
            trashSweepTimer = setInterval(() => {
                void purgeExpiredTrash().catch(() => undefined)
            }, 60 * 60 * 1000)
        }
    })
    .onStop(() => {
        if (trashSweepTimer) {
            clearInterval(trashSweepTimer)
            trashSweepTimer = null
        }
        serverLogger.info("Stopped")
    })
    .use(
        opentelemetry({
            serviceName: defaultsConfig.name,
            spanProcessors: inAotBuild()
                ? []
                : [new BatchSpanProcessor(new OTLPTraceExporter())],
        }),
    )
    .use(
        elysiaLogger({
            category: [defaultsConfig.name, "http"],
            context: true,
            completionLevel: (_ctx, { status }) =>
                status >= 500 ? "error" : status >= 400 ? "warning" : "info",
            skip: shouldSkipHttpLog,
            format: formatHttpLog,
        }),
    )
    .use(
        cors({
            methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allowedHeaders: [
                "Content-Type",
                "Authorization",
                "x-api-key",
                "apikey",
                HEADER_TARGET_APP,
            ],
            exposeHeaders: [
                "x-ratelimit-limit",
                "x-ratelimit-remaining",
                "x-ratelimit-reset",
                "retry-after",
            ],
            origin: isAllowedOrigin,
            credentials: true,
        }),
    )
    .use(securityHeadersPlugin())
    .use(
        csrfPlugin({
            isAllowedOrigin,
            isTrustedRequest: discovery.isTrustedPeerRequest,
        }),
    )
    .use(
        compress({
            encodings: ["deflate", "gzip"],
            options: {
                gzip: { level: 6 },
                deflate: { level: 6 },
            },
        }),
    )
    .use(discovery.plugin)
    .use(
        rateLimit({
            window: defaultsConfig.rateLimit.window,
            limit: defaultsConfig.rateLimit.limit,
            namespace: defaultsConfig.name,
            algorithm: "gcra",
            ban: "1m",
            store: inAotBuild() ? undefined : redisStore(redis),
            storeTimeout: "200ms",
            fallbackStore: true,
            skip: discovery.shouldSkipRateLimit,
            keyGenerator: discovery.rateLimitKeyGenerator,
        }),
    )
    .use(
        openapi({
            provider: "scalar",
            documentation: {
                servers: [{ url: "/elysia" }],
            },
            scalar: {
                darkMode: true,
            },
            references: fromTypes("src/index.ts"),
        }),
    )
    .use(serverTiming())
    .use(
        healthcheckPlugin({
            service: defaultsConfig.name,
            checks: inAotBuild()
                ? {}
                : {
                      redis: async () => (await redis.ping()) === "PONG",
                      db: async () => {
                          if (!mongoDb) return false
                          await mongoDb.command({ ping: 1 })
                          return true
                      },
                  },
        }),
    )
    .use(sessionPlugin)
    .use(assets.plugin)
    .model(appRbacModels)
    .use(accountRoutes)
    .use(vaultRoutes)
    .use(notificationCallbackRoutes)
    .use(folderRoutes)
    .use(cipherRoutes)
    .use(passkeyRoutes)
    .use(reportRoutes)
    .use(settingsRoutes)

export type App = typeof app
