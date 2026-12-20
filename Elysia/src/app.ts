import { Elysia } from "elysia"
import { compress } from "@elysia/compress"
import { fromTypes, openapi } from "@elysia/openapi"
import { serverTiming } from "@elysia/server-timing"
import { appDiscoveryPlugin, resolveElysiaUrl, corsPlugin, DEFAULT_RATE_LIMIT_CONFIG, dynamicRateLimitPlugin, healthcheckPlugin, httpLogger, infoPlugin } from "@NamelessLiberty/elysia"
import appConfig from "../../akaromi.json"
import { env } from "./env/env"
import { configManager, configRoutes } from "./routes/config"

export const app = new Elysia({ name: "akaromi-api" })
  .use(corsPlugin())
  .use(httpLogger(["akaromi", "http"]))
  .use(
    openapi({
      provider: "scalar",
      scalar: {
        darkMode: true,
      },
      documentation: {
        info: {
          title: "Akaromi Elysia Api",
          version: appConfig.version,
          description: "Self hosted end-to-end encrypted password manager",
        },
      },
      references: fromTypes("src/index.ts"),
    })
  )
  .use(serverTiming())
  .use(compress())
  .use(
    dynamicRateLimitPlugin({
      secret: env.RATE_LIMIT_SECRET,
      getConfig: () => configManager.getCached()?.settings.rateLimit ?? DEFAULT_RATE_LIMIT_CONFIG,
    })
  )
  .use(configRoutes)
  .use(healthcheckPlugin("akaromi"))
  .use(
    infoPlugin({
      name: appConfig.name,
      description: appConfig.description,
      gradient: appConfig.gradient,
      logo: `${env.APP_URL}/logo.png`,
    })
  )
  .use(
    appDiscoveryPlugin({
      app: {
        id: "akaromi",
        name: appConfig.name,
        description: appConfig.description,
        version: appConfig.version,
        gradient: appConfig.gradient,
        logo: `${env.APP_URL}/logo.png`,
        url: env.APP_URL,
        elysiaUrl: resolveElysiaUrl(env.APP_URL, appConfig.elysia.port),
      },
      eleuthiaUrl: env.ELEUTHIA_URL,
      serviceSecret: env.INTERNAL_SERVICE_SECRET,
    })
  )

export type App = typeof app
