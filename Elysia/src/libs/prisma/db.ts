import { inAotBuild } from "elysia"
import { MongoClient } from "mongodb"
import mongo from "@prisma/orm-mongo/runtime"
import { contractFromJson } from "@prisma/orm-mongo/static"
import { env } from "../../env.ts"
import { logger } from "../logger.ts"
import type { Contract } from "./contract.d.ts"
import contractJson from "./contract.json"

const dbLogger = logger.getChild("db")

export const contract = contractFromJson<Contract>(contractJson)

export const mongoClient =
    !inAotBuild() && env.DATABASE_URL ? new MongoClient(env.DATABASE_URL) : undefined

export const mongoDbName =
    !inAotBuild() && env.DATABASE_URL ? new URL(env.DATABASE_URL).pathname.slice(1) : undefined

export const mongoDb = mongoClient && mongoDbName ? mongoClient.db(mongoDbName) : undefined

function createDb() {
    return mongo({
        contract,
        ...(mongoClient && mongoDbName ? { mongoClient, dbName: mongoDbName } : {}),
        log: {
            info: (event) => dbLogger.info("{event}", { event }),
            warn: (event) => dbLogger.warn("{event}", { event }),
            error: (event) => dbLogger.error("{event}", { event }),
            debug: (event) => dbLogger.debug("{event}", { event }),
        },
    })
}

export const db = inAotBuild() ? (null as unknown as ReturnType<typeof createDb>) : createDb()
