import { createLogger, formatHttpLog, shouldSkipHttpLog } from "@namelessliberty/shared/logger"
import { defaultsConfig } from "./config/defaults.ts"

export const logger = await createLogger(defaultsConfig.name)
export { formatHttpLog, shouldSkipHttpLog }
