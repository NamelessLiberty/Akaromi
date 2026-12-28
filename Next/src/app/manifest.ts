import type { MetadataRoute } from "next"
import { publicAppConfig } from "../config/app"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: publicAppConfig.name,
    short_name: publicAppConfig.shortName,
    description: publicAppConfig.description,
    display: publicAppConfig.ui.manifest.display,
    theme_color: publicAppConfig.ui.manifest.themeColor,
    background_color: publicAppConfig.ui.manifest.backgroundColor,
    icons: [
      {
        src: "/android-chrome-192x192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/logo.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  }
}
