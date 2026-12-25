import { ansiColorFormatter, configure, getConsoleSink, getLogger } from "@logtape/logtape"
import appConfig from "../../akaromi.json"
import { app } from "./app"
import { MAX_REQUEST_BODY_BYTES } from "./constants"
import { configManager } from "./routes/config"

export { app }

await configure({
  sinks: {
    console: getConsoleSink({ formatter: ansiColorFormatter }),
  },
  loggers: [
    {
      category: ["logtape", "meta"],
      sinks: ["console"],
      lowestLevel: "warning",
    },
    {
      category: ["akaromi"],
      sinks: ["console"],
      lowestLevel: "info",
    },
  ],
})

const logger = getLogger(["akaromi"])
const port = appConfig.elysia.port

if (Bun.env.ELYSIA_BUILD !== "1") {
  await configManager.initSync(Bun.env.REDIS_URL)
}

app.listen({
  port,
  maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
})

const baseUrl = app.server?.url?.toString().replace(/\/$/, "") ?? "http://localhost:" + port
logger.info("Elysia started on " + baseUrl)
logger.info("Loaded " + app.routes.length + " routes")
logger.info("OpenAPI available at " + baseUrl + "/openapi")
