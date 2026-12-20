import mongo from "@prisma/orm-mongo/runtime"
import { contractFromJson } from "@prisma/orm-mongo/static"
import { env } from "../env/env"
import type { Contract } from "./contract.d"
import contractJson from "./contract.json"

export const contract = contractFromJson<Contract>(contractJson)

export const db = mongo({
  contract,
  ...(Bun.env.ELYSIA_BUILD === "1" ? {} : { url: env.DATABASE_URL }),
})
