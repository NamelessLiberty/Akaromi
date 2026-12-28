import { inAotBuild } from "elysia"
import { app } from "./app.ts"
import { env } from "./env.ts"
import { defaultsConfig } from "./libs/config/defaults.ts"
import { logger } from "./libs/logger.ts"

const elysiaLogger = logger.getChild("Elysia")

if (!inAotBuild()) {
    const serverKey = Symbol.for(`${defaultsConfig.id}.elysia.app`)
    const globals = globalThis as Record<
        PropertyKey,
        { stop?: (closeActive?: boolean) => Promise<unknown> | void } | undefined
    >
    const previousApp = globals[serverKey]
    if (previousApp?.stop) {
        try {
            await previousApp.stop(true)
        } catch {
            // Ignore shutdown errors from previous hot-reloaded instance
        }
    }
    globals[serverKey] = app

    app.listen(env.PORT, (server) => {
        const url = server?.url?.toString() ?? `http://localhost:${env.PORT}`
        elysiaLogger.info("Listening on {url}", { url })
        elysiaLogger.info("OpenAPI available at {url}", { url: `${url}openapi` })
    })
}

export { app }
