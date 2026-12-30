import { browser } from "wxt/browser"

const CHANNEL_PAGE = "AKAROMI_FIDO2_PAGE"

function allowsFeature(feature: string): boolean {
  const doc = document as unknown as {
    permissionsPolicy?: { allowsFeature?: (name: string) => boolean }
    featurePolicy?: { allowsFeature?: (name: string) => boolean }
  }
  const policy = doc.permissionsPolicy ?? doc.featurePolicy
  if (!policy || typeof policy.allowsFeature !== "function") return true
  try {
    return policy.allowsFeature(feature)
  } catch {
    return true
  }
}

export default defineContentScript({
  matches: ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"],
  excludeMatches: ["https://*/*.xml*"],
  allFrames: true,
  runAt: "document_start",
  main() {
    window.addEventListener("message", (event) => {
      if (event.source !== window) return
      const data = event.data as {
        source?: string
        kind?: "create" | "get"
        requestId?: string
        params?: Record<string, unknown>
        fallbackSupported?: boolean
      } | null
      if (!data || data.source !== CHANNEL_PAGE || !data.kind || !data.requestId) return
      const port = event.ports?.[0]
      if (!port) return

      const feature =
        data.kind === "create" ? "publickey-credentials-create" : "publickey-credentials-get"
      if (!allowsFeature(feature)) {
        port.postMessage({
          ok: false,
          errorName: "NotAllowedError",
          errorMessage: `Permissions-Policy denies "${feature}" in this frame.`,
        })
        return
      }

      // Listen for abort signal from page script
      port.onmessage = (portEvent) => {
        const msg = portEvent.data as { type?: string; requestId?: string } | null
        if (msg?.type === "abort" && msg.requestId) {
          void browser.runtime.sendMessage({
            action: "FIDO2_ABORT_REQUEST",
            requestId: msg.requestId,
          }).catch(() => {})
        }
      }

      // Stamp trusted isolated-world origin & frame ancestry flags
      const attestedParams = {
        ...(data.params ?? {}),
        origin: window.location.origin,
        sameOriginWithAncestors: window.self === window.top,
      }

      const action = data.kind === "create" ? "FIDO2_CREATE_REQUEST" : "FIDO2_GET_REQUEST"
      browser.runtime
        .sendMessage({
          action,
          requestId: data.requestId,
          params: attestedParams,
          fallbackSupported: Boolean(data.fallbackSupported),
        })
        .then((res) => {
          port.postMessage(res ?? { ok: false, fallback: true })
        })
        .catch(() => {
          port.postMessage({ ok: false, fallback: true })
        })
    })
  },
})
