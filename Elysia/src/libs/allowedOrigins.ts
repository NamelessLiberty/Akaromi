import { createOriginValidators } from "@namelessliberty/shared/cors"
import { env } from "../env.ts"

export const isAllowedOrigin = createOriginValidators([
    env.BASE_DOMAIN,
    env.ELYSIA_URL,
    env.NEXT_URL,
])
