import { BASE_CONFIG_DEFAULTS, baseConfigProperties, createConfigPlugin } from "@NamelessLiberty/elysia"
import { t } from "elysia"
import { db } from "../prisma/db"

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export const configSchema = t.Object({
  ...baseConfigProperties,
})

export const configManager = createConfigPlugin({
  appId: "akaromi",
  schema: configSchema,
  defaults: {
    ...BASE_CONFIG_DEFAULTS,
  },
  store: {
    findById: (id) => db.orm.config.where({ id }).first(),
    upsert: (id, settings) => {
      const jsonSettings = settings as unknown as JsonValue
      return db.orm.config.where({ id }).upsert({
        create: { id, settings: jsonSettings },
        update: { settings: jsonSettings, updatedAt: new Date() },
      })
    },
  },
})

export const configRoutes = configManager.plugin
