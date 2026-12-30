import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "wxt"

const akaromiConfig = JSON.parse(
  readFileSync(resolve(__dirname, "../../akaromi.json"), "utf-8"),
) as {
  version?: string
  description?: string
  name?: string
}

const hephaestusSharedCookie = resolve(__dirname, "../../../Hephaestus/src/lib/shared-cookie.ts")

export default defineConfig({
  srcDir: "src",
  modules: ["@wxt-dev/module-react"],
  hooks: {
    "build:manifestGenerated": (wxt, manifest) => {
      if (wxt.config.browser === "safari") {
        delete (manifest as Record<string, unknown>).side_panel
        if (Array.isArray(manifest.permissions)) {
          manifest.permissions = manifest.permissions.filter((p) => p !== "sidePanel")
        }
      }
    },
  },
  manifest: ({ browser, manifestVersion }) => {
    const permissions = [
      "activeTab",
      "alarms",
      "clipboardWrite",
      "contextMenus",
      "scripting",
      "storage",
      "tabs",
      "unlimitedStorage",
      "webNavigation",
    ]
    if (browser === "chrome" || browser === "edge") {
      permissions.push("sidePanel")
    }

    const baseManifest: Record<string, unknown> = {
      name: akaromiConfig.name ? `${akaromiConfig.name} Password Manager` : "Akaromi Password Manager",
      short_name: "Akaromi",
      version: akaromiConfig.version ?? "0.1.0",
      description:
        akaromiConfig.description ??
        "Self hosted zero-knowledge end-to-end encrypted password manager.",
      permissions,
      host_permissions: ["<all_urls>"],
      web_accessible_resources:
        manifestVersion === 3
          ? [
            {
              resources: ["icons/*.png"],
              matches: ["<all_urls>"],
            },
          ]
          : ["icons/*.png"],
      icons: {
        16: "icons/icon-16.png",
        32: "icons/icon-32.png",
        48: "icons/icon-48.png",
        96: "icons/icon-96.png",
        128: "icons/icon-128.png",
        256: "icons/icon-256.png",
        512: "icons/icon-512.png",
      },
      action: {
        default_title: "Akaromi",
        default_popup: "popup.html",
        default_icon: {
          16: "icons/icon-16.png",
          32: "icons/icon-32.png",
          48: "icons/icon-48.png",
          128: "icons/icon-128.png",
        },
      },
    }

    if (browser === "chrome" || browser === "edge") {
      baseManifest.side_panel = {
        default_path: "sidepanel.html",
      }
      baseManifest.minimum_chrome_version = "120"
    }

    if (browser === "firefox") {
      baseManifest.browser_specific_settings = {
        gecko: {
          id: "akaromi@namelessliberty-dev",
          strict_min_version: "128.0",
          data_collection_permissions: {
            required: ["none"],
          },
        },
        gecko_android: {
          strict_min_version: "128.0",
        },
      }
      baseManifest.sidebar_action = {
        default_title: "Akaromi",
        default_panel: "sidepanel.html",
        default_icon: {
          16: "icons/icon-16.png",
          32: "icons/icon-32.png",
        },
      }
      baseManifest.incognito = "spanning"
    }

    if (browser === "safari") {
      baseManifest.browser_specific_settings = {
        safari: {
          strict_min_version: "17.0",
        },
      }
    }

    return baseManifest
  },
  vite: () => ({
    plugins: [tailwindcss()],
    define: {
      "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production"),
    },
    resolve: {
      alias: [
        { find: /^next\/link$/, replacement: resolve(__dirname, "src/shims/next-link.tsx") },
        { find: /^next\/image$/, replacement: resolve(__dirname, "src/shims/next-image.tsx") },
        { find: /^next\/navigation$/, replacement: resolve(__dirname, "src/shims/next-navigation.ts") },
        { find: hephaestusSharedCookie, replacement: resolve(__dirname, "src/shims/shared-cookie.ts") },
        { find: /Hephaestus[\\/]src[\\/]lib[\\/]shared-cookie(\.ts)?$/, replacement: resolve(__dirname, "src/shims/shared-cookie.ts") },
        { find: /^\.\.\/lib\/shared-cookie$/, replacement: resolve(__dirname, "src/shims/shared-cookie.ts") },
        { find: /^@NamelessLiberty\/akaromi-lib\/treaty$/, replacement: resolve(__dirname, "src/shims/akaromi-treaty.ts") },
        { find: /^@NamelessLiberty\/eleuthia-lib\/treaty$/, replacement: resolve(__dirname, "src/shims/eleuthia-treaty.ts") },
      ],
    },
    build: {
      target: "es2022",
      chunkSizeWarningLimit: 2500,
    },
    optimizeDeps: {
      exclude: ["@NamelessLiberty/akaromi-lib", "@NamelessLiberty/eleuthia-lib", "@NamelessLiberty/hephaestus"],
    },
  }),
})
