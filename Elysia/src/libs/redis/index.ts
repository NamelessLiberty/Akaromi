import { createRedis } from "@namelessliberty/shared/redis"
import { env } from "../../env.ts"
import { logger } from "../logger.ts"

export const redis = createRedis({
    url: env.REDIS_URL,
    logger,
})
