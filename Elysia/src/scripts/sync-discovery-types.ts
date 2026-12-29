import { fileURLToPath } from "node:url"
import { runDiscoveryTypesSyncCli } from "@namelessliberty/shared/discovery/codegen"
import { defaultsConfig } from "../libs/config/defaults.ts"

await runDiscoveryTypesSyncCli({
    appId: defaultsConfig.id,
    defaultPort: defaultsConfig.elysia.port,
    outputPath: fileURLToPath(new URL("../libs/discovery.gen.d.ts", import.meta.url)),
})
