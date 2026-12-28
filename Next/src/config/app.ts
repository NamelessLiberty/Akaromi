export interface PublicAppConfig {
  id: string
  name: string
  shortName: string
  version: string
  description: string
  gradient: string
  next: { port: number }
  elysia: { port: number }
  ui: {
    defaultTheme: string
    defaultLocale: string
    hiddenSidebarRoutes: string[]
    manifest: {
      display: "standalone" | "fullscreen" | "minimal-ui" | "browser"
      themeColor: string
      backgroundColor: string
    }
  }
}

function readPublicAppConfig(): PublicAppConfig {
  const raw = process.env.NEXT_PUBLIC_APP_CONFIG
  if (!raw) {
    throw new Error("Missing NEXT_PUBLIC_APP_CONFIG (expected to be injected by next.config.ts)")
  }
  return JSON.parse(raw) as PublicAppConfig
}

/**
 * Client-safe configuration allow-listed from root `app.json` and inlined at build time.
 */
export const publicAppConfig: PublicAppConfig = readPublicAppConfig()
