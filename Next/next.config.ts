import type { NextConfig } from "next"
import appConfig from "../akaromi.json"

const elysiaUrl = `http://localhost:${appConfig.elysia.port}`

const publicAppConfig = {
  id: appConfig.id,
  name: appConfig.name,
  shortName: appConfig.shortName,
  version: appConfig.version,
  description: appConfig.description,
  gradient: appConfig.gradient,
  next: { port: appConfig.next.port },
  elysia: { port: appConfig.elysia.port },
  ui: {
    defaultTheme: appConfig.ui.defaultTheme,
    defaultLocale: appConfig.ui.defaultLocale,
    hiddenSidebarRoutes: [...appConfig.ui.hiddenSidebarRoutes],
    manifest: {
      display: appConfig.ui.manifest.display,
      themeColor: appConfig.ui.manifest.themeColor,
      backgroundColor: appConfig.ui.manifest.backgroundColor,
    },
  },
}

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@NamelessLiberty/hephaestus", "@NamelessLiberty/akaromi-lib"],
  typescript: { ignoreBuildErrors: true },
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  env: {
    NEXT_PUBLIC_APP_CONFIG: JSON.stringify(publicAppConfig),
  },
  experimental: {
    optimizePackageImports: ["@NamelessLiberty/hephaestus", "@NamelessLiberty/eleuthia-lib"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ]
  },
  async rewrites() {
    return [
      {
        source: "/elysia",
        destination: elysiaUrl,
      },
      {
        source: "/elysia/:path*",
        destination: `${elysiaUrl}/:path*`,
      },
    ]
  },
}

export default nextConfig
