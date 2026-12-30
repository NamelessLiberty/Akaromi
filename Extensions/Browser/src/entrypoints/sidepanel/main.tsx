import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "../../ui/styles.css"
import { installExtensionFetchInterceptor } from "../../lib/server-url"
import { ExtensionApp } from "../../ui/ExtensionApp"

installExtensionFetchInterceptor()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ExtensionApp defaultSurface="sidepanel" />
  </StrictMode>,
)
