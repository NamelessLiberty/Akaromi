import { createOriginValidator } from "@namelessliberty/shared/cors"
import { env } from "../env.ts"

const baseValidator = createOriginValidator(env.BASE_DOMAIN)
const elysiaValidator = createOriginValidator(env.ELYSIA_URL)
const nextValidator = createOriginValidator(env.NEXT_URL)

export function isAllowedOrigin(request: Request): boolean {
    return baseValidator(request) || elysiaValidator(request) || nextValidator(request)
}
