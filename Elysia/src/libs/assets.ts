import { createAssets } from "@namelessliberty/shared/assets"
import { env } from "../env.ts"
import { defaultsConfig } from "./config/defaults.ts"
import { logger } from "./logger.ts"

export const assets = createAssets({
    appId: defaultsConfig.id,
    s3: {
        url: env.S3_URL,
        region: env.S3_REGION,
        accessKey: env.S3_ACCESS_KEY,
        secretKey: env.S3_SECRET_KEY,
        bucket: env.S3_BUCKET,
    },
    logger: logger.getChild("assets"),
})
