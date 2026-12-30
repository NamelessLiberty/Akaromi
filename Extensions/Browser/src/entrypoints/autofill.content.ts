import { browser } from "wxt/browser"
import { collectPageDetails, isSandboxedIframe, type CollectedPageDetails, type FormFieldElement } from "../autofill/collector"
import { AUTOFILL_ATTRIBUTES } from "../autofill/constants"
import { fillGeneratedPassword, fillPageWithPayload, setNativeValueAndDispatch } from "../autofill/filler"
import { installFormSubmitCapture } from "../autofill/form-submit-capture"
import { SingleShadowOverlayHost } from "../autofill/overlay-host"
import { qualifyFieldForInlineIcon, type QualifiedFieldKind } from "../autofill/qualifier"
import type { FillPayloadResponse, InlineMatchesResponse, SpecificFillValueResponse, TotpPreviewPayload } from "../lib/messages"
import type { FillPayload } from "../lib/storage-types"

async function copyTextToClipboard(text: string): Promise<void> {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // Fallback using temporary offscreen selection only when Clipboard API denied
    const ta = document.createElement("textarea")
    ta.value = text
    ta.style.position = "fixed"
    ta.style.opacity = "0"
    ta.style.pointerEvents = "none"
    document.body.appendChild(ta)
    ta.select()
    document.execCommand("copy")
    ta.remove()
  }
}

export default defineContentScript({
  matches: ["<all_urls>"],
  excludeMatches: ["*://*/*.xml*"],
  allFrames: true,
  runAt: "document_idle",
  main() {
    if (isSandboxedIframe()) return
    const globalFlag = "__akaromiAutofillInitialized"
    if ((window as unknown as Record<string, boolean>)[globalFlag]) return
    ;(window as unknown as Record<string, boolean>)[globalFlag] = true

    let details: CollectedPageDetails = collectPageDetails()
    let lastFocusedInput: FormFieldElement | null = null
    let lastFocusedKind: QualifiedFieldKind = "login"
    let currentHref = window.location.href
    let recollectTimer: ReturnType<typeof setTimeout> | null = null

    const overlay = new SingleShadowOverlayHost({
      onQueryMatches: async (fieldKind, query) => {
        try {
          return (await browser.runtime.sendMessage({
            action: "GET_INLINE_MATCHES",
            url: window.location.href,
            fieldKind,
            query,
          })) as InlineMatchesResponse
        } catch {
          return { locked: true, enabled: false, matches: [], matchCount: 0 }
        }
      },
      onSelectItem: async (cipherId) => {
        try {
          const res = (await browser.runtime.sendMessage({
            action: "GET_FILL_PAYLOAD",
            cipherId,
            url: window.location.href,
          })) as FillPayloadResponse
          if (!res?.ok || !res.payload) return
          if (
            res.httpDowngrade &&
            !window.confirm("This site is using an unencrypted HTTP connection while your saved login uses HTTPS. Autofill anyway?")
          ) {
            return
          }
          details = collectPageDetails((el) => overlay.isOwnedElement(el), overlay.getHostElement())
          fillPageWithPayload(res.payload, details, lastFocusedInput)
          void browser.runtime.sendMessage({ action: "PING_ACTIVITY" }).catch(() => {})
        } catch {
          // Ignore messaging errors on closed/reloading tabs
        }
      },
      onSelectSpecificField: async (cipherId, target) => {
        try {
          if (!lastFocusedInput || !lastFocusedInput.isConnected) return
          const res = (await browser.runtime.sendMessage({
            action: "GET_SPECIFIC_FILL_VALUE",
            cipherId,
            url: window.location.href,
            target,
          })) as SpecificFillValueResponse
          if (!res?.ok || !res.value) return
          if (
            res.httpDowngrade &&
            !window.confirm("This site is using an unencrypted HTTP connection while your saved login uses HTTPS. Autofill anyway?")
          ) {
            return
          }
          setNativeValueAndDispatch(lastFocusedInput, res.value)
          void browser.runtime.sendMessage({ action: "PING_ACTIVITY" }).catch(() => {})
        } catch {
          // Ignore messaging errors
        }
      },
      onGetTotpPreview: async (cipherId) => {
        try {
          return (await browser.runtime.sendMessage({
            action: "GET_TOTP_PREVIEW",
            cipherId,
          })) as TotpPreviewPayload
        } catch {
          return { ok: false }
        }
      },
      onGeneratePassword: async (passphrase) => {
        const res = (await browser.runtime.sendMessage({
          action: "GENERATE_QUICK_PASSWORD",
          options: { length: 20, passphrase },
        })) as { value?: string }
        return res.value ?? ""
      },
      onOpenUnlockWindow: async () => {
        await browser.runtime.sendMessage({ action: "OPEN_UNLOCK_WINDOW" }).catch(() => {})
      },
    })

    overlay.setOnFillGenerated((pw) => {
      if (!lastFocusedInput || !pw) return
      details = collectPageDetails((el) => overlay.isOwnedElement(el), overlay.getHostElement())
      const field = details.fieldByElement.get(lastFocusedInput)
      if (field) {
        fillGeneratedPassword(pw, field, details)
        void copyTextToClipboard(pw)
        void browser.runtime.sendMessage({ action: "COPY_TO_CLIPBOARD", text: pw }).catch(() => {})
      }
    })

    const refreshDetails = () => {
      details = collectPageDetails((el) => overlay.isOwnedElement(el), overlay.getHostElement())
      if (lastFocusedInput && overlay.isOpen()) {
        overlay.refreshIfVisible()
      }
    }

    const scheduleRefresh = () => {
      if (recollectTimer) clearTimeout(recollectTimer)
      recollectTimer = setTimeout(() => {
        if (currentHref !== window.location.href) {
          currentHref = window.location.href
          overlay.hide()
        }
        refreshDetails()
      }, 180)
    }

    const handleFieldFocus = (target: EventTarget | null) => {
      try {
        if (!target || !(target instanceof HTMLElement)) return
        if (overlay.isOwnedElement(target)) return
        const tag = target.tagName
        if (tag !== "INPUT" && tag !== "TEXTAREA") return

        const input = target as FormFieldElement
        refreshDetails()
        const field = details.fieldByElement.get(input)
        if (!field) return
        const kind = qualifyFieldForInlineIcon(field, details)
        if (!kind) {
          overlay.hide()
          return
        }
        lastFocusedInput = input
        lastFocusedKind = kind
        overlay.showForInput(input, kind)
      } catch {
        // Guard against restricted/cross-origin DOM nodes in Firefox
      }
    }

    const extractEventTarget = (e: Event): EventTarget | null => {
      try {
        if (typeof e.composedPath === "function") {
          const path = e.composedPath()
          if (path && path.length > 0) return path[0] ?? null
        }
      } catch {
        // Firefox XrayWrapper can reject composedPath on SVG <use> targets
      }
      try {
        return e.target
      } catch {
        return null
      }
    }

    window.addEventListener("focusin", (e) => {
      handleFieldFocus(extractEventTarget(e))
    }, true)

    window.addEventListener("pointerdown", (e) => {
      const hit = extractEventTarget(e)
      if (!overlay.isOpen()) return
      if (hit && overlay.isOwnedElement(hit)) return
      if (hit && hit === overlay.getTargetInput()) return
      overlay.closePopover()
    }, true)

    window.addEventListener("click", (e) => {
      const hit = extractEventTarget(e)
      if (hit && overlay.isOwnedElement(hit)) return
      handleFieldFocus(hit)
    }, true)

    window.addEventListener("focusout", (e) => {
      try {
        const related = (e as FocusEvent).relatedTarget
        if (related && overlay.isOwnedElement(related)) return
      } catch {
        // Ignore restricted relatedTarget
      }
      overlay.scheduleHide(180)
    }, true)

    // Show immediately if an input was already auto-focused on page load
    const getDeepActiveElement = (): Element | null => {
      let active = document.activeElement
      while (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement
      }
      return active
    }
    const initialActive = getDeepActiveElement()
    if (initialActive) {
      handleFieldFocus(initialActive)
    }

    window.addEventListener("scroll", () => overlay.reposition(), { capture: true, passive: true })
    window.addEventListener("resize", () => overlay.reposition(), { passive: true })

    // Observe dynamic SPA DOM updates without observing `class` attribute storms
    const observer = new MutationObserver(() => scheduleRefresh())
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [...AUTOFILL_ATTRIBUTES],
      childList: true,
      subtree: true,
    })

    // Detect form submits for separate Save / Update Login window (zero page HTML banner!)
    installFormSubmitCapture(
      () => collectPageDetails((el) => overlay.isOwnedElement(el), overlay.getHostElement()),
      (draft) => {
        void browser.runtime.sendMessage({ action: "SUBMIT_CREDENTIAL_DETECTED", draft }).catch(() => {})
      },
    )

    browser.runtime.onMessage.addListener((rawMsg, _sender, sendResponse) => {
      const msg = rawMsg as { action?: string; payload?: FillPayload; httpDowngrade?: boolean; text?: string }
      if (!msg?.action) return false

      if (msg.action === "FILL_PAYLOAD" && msg.payload) {
        if (
          msg.httpDowngrade &&
          !window.confirm("This site is using an unencrypted HTTP connection while your saved login uses HTTPS. Autofill anyway?")
        ) {
          sendResponse({ ok: false, cancelled: true })
          return false
        }
        refreshDetails()
        const filled = fillPageWithPayload(msg.payload, details, lastFocusedInput)
        sendResponse({ ok: true, filled })
        return false
      }

      if (msg.action === "REFRESH_INLINE_OVERLAY") {
        if (lastFocusedInput && lastFocusedInput.isConnected) {
          overlay.showForInput(lastFocusedInput, lastFocusedKind)
        }
        sendResponse({ ok: true })
        return false
      }

      if (msg.action === "COPY_TEXT" && typeof msg.text === "string") {
        void copyTextToClipboard(msg.text)
        sendResponse({ ok: true })
        return false
      }

      return false
    })
  },
})
