import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "../../ui/styles.css"
import { installExtensionFetchInterceptor } from "../../lib/server-url"
import { ExtensionApp } from "../../ui/ExtensionApp"

// Synchronously switch to full viewport mode for full-tab popouts & separate windows
const params = new URLSearchParams(window.location.search)
if (params.get("view") === "tab" || params.get("window")) {
  document.documentElement.classList.remove("akr-popup-mode")
  document.documentElement.classList.add("akr-full-mode")
  document.body.classList.remove("akr-popup-mode")
  document.body.classList.add("akr-full-mode")
}

installExtensionFetchInterceptor()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ExtensionApp defaultSurface="popup" />
  </StrictMode>,
)
