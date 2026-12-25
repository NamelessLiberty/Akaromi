import { treaty } from "@elysia/eden"
import type { App as EleuthiaApp } from "../../../Eleuthia/Elysia/src/app"
import { env } from "../env/env"

export function createEleuthiaServerClient() {
  return treaty<EleuthiaApp>(env.ELEUTHIA_URL.replace(/\/$/, ""))
}

export const eleuthiaServer = createEleuthiaServerClient()
