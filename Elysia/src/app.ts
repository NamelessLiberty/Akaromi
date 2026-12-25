import { Elysia } from "elysia"
import { compress } from "@elysia/compress"
import { fromTypes, openapi } from "@elysia/openapi"
import { serverTiming } from "@elysia/server-timing"
import { appDiscoveryPlugin, resolveElysiaUrl, corsPlugin, DEFAULT_RATE_LIMIT_CONFIG, dynamicRateLimitPlugin, healthcheckPlugin, httpLogger, infoPlugin } from "@NamelessLiberty/elysia"
import appConfig from "../../akaromi.json"
import { env } from "./env/env"
import { cipherRoutes } from "./routes/ciphers"
import { configManager, configRoutes } from "./routes/config"
import { encryptionRoutes } from "./routes/encryption"
import { passkeyRoutes } from "./routes/passkeys"
import { pinRoutes } from "./routes/pin"
import { userSettingsRoutes } from "./routes/settings"
import { vaultRoutes } from "./routes/vault"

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
          description: "Self hosted end-to-end post-quantum encrypted password manager",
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
  .use(encryptionRoutes)
  .use(cipherRoutes)
  .use(vaultRoutes)
  .use(pinRoutes)
  .use(passkeyRoutes)
  .use(userSettingsRoutes)
  .use(healthcheckPlugin("akaromi"))
  .get(
    "/akaromi/time",
    { detail: { summary: "UTC server time for clock-drift-resistant TOTP", tags: ["Vault"] } },
    () => ({ serverTimeMs: Date.now(), iso: new Date().toISOString() })
  )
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
