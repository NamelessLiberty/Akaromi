import { definePrismaConfig } from "prisma/config"
import { defineConfig } from "@prisma/orm-mongo/config"

export default definePrismaConfig({
    orm: defineConfig({
        contract: "./src/libs/prisma/contract.prisma",
        db: {
            connection: process.env.DATABASE_URL,
        },
    }),
})
