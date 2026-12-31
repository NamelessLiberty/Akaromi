import { browser } from "wxt/browser"
import type { InlineMatchItem, SpecificFillTarget, TotpPreviewPayload } from "../lib/storage-types"
import type { QualifiedFieldKind } from "./qualifier"

export interface InlineOverlayCallbacks {
  onQueryMatches: (fieldKind: QualifiedFieldKind, query: string) => Promise<{
    locked: boolean
    enabled: boolean
    matches: InlineMatchItem[]
  }>
  onSelectItem: (cipherId: string) => Promise<void>
  onSelectSpecificField: (cipherId: string, target: SpecificFillTarget) => Promise<void>
  onGetTotpPreview: (cipherId: string) => Promise<TotpPreviewPayload>
  onGeneratePassword: (passphrase?: boolean) => Promise<string>
  onOpenUnlockWindow: () => Promise<void>
}

/**
 * Adaptive inline icon positioning math combining Bitwarden's padding logic
 * with trailing/leading obstacle collision avoidance (e.g. show-password eye toggles,
 * clear buttons, or icon overlays positioned inside the input box).
 */
export function computeInlineIconRect(
  rect: { top: number; left: number; width: number; height: number },
  paddingRight: number,
  paddingLeft: number,
  trailingObstacleWidth = 0,
  isRtl = false,
): { top: number; left: number; size: number } {
  const sizingHeight = Math.min(Math.max(rect.height, 20), 40)
  const size = Math.max(16, Math.min(22, Math.round(sizingHeight * 0.6)))
  const top = Math.round(rect.top + (rect.height - size) / 2)
  const edgeGap = 6
  const rightPadding = Math.max(paddingRight, 0)
  const leftPadding = Math.max(paddingLeft, 0)

  if (isRtl) {
    const innerPad = leftPadding > rightPadding + 8 ? leftPadding : edgeGap
    const obstacle = Math.max(0, trailingObstacleWidth)
    const offset = obstacle > 0 ? obstacle + edgeGap : innerPad
    const rawLeft = rect.left + offset
    const maxLeft = rect.left + rect.width - size - 4
    return { top, left: Math.round(Math.min(rawLeft, maxLeft)), size }
  }

  const innerPad = rightPadding > leftPadding + 8 ? rightPadding : edgeGap
  const obstacle = Math.max(0, trailingObstacleWidth)
  const offset = obstacle > 0 ? obstacle + edgeGap : innerPad
  const rawLeft = rect.left + rect.width - size - offset
  const minLeft = rect.left + 4
  return { top, left: Math.round(Math.max(minLeft, rawLeft)), size }
}

const OBSTACLE_SELECTOR =
  'button, [role="button"], a, [class*="eye" i], [class*="show" i], [class*="toggle" i], [class*="reveal" i], [class*="clear" i], [class*="adornment" i], [class*="suffix" i], [class*="prefix" i], svg'

function measureTrailingObstacle(
  input: HTMLElement,
  rect: DOMRect,
  ownedHost: HTMLElement | null,
  isRtl: boolean,
): number {
  let maxFromEdge = 0
  const maxScanDist = Math.min(56, rect.width * 0.32)
  const containers: HTMLElement[] = []
  if (input.parentElement) {
    containers.push(input.parentElement)
    const gp = input.parentElement.parentElement
    if (gp && gp !== document.body && gp !== document.documentElement) {
      const gpRect = gp.getBoundingClientRect()
      if (Math.abs(gpRect.width - rect.width) <= 64 && Math.abs(gpRect.height - rect.height) <= 24) {
        containers.push(gp)
      }
    }
  }

  const seen = new Set<Element>()
  for (const container of containers) {
    let candidates: NodeListOf<Element>
    try {
      candidates = container.querySelectorAll(OBSTACLE_SELECTOR)
    } catch {
      continue
    }
    for (const el of candidates) {
      try {
        if (seen.has(el)) continue
        seen.add(el)
        if (el === input || input.contains(el)) continue
        if (ownedHost && (el === ownedHost || ownedHost.contains(el))) continue
        // Skip SVG <use> elements (Firefox XrayWrapper denies `correspondingUseElement`)
        const tag = el.tagName?.toLowerCase()
        if (!tag || tag === "use") continue

        const elRect = el.getBoundingClientRect()
        if (elRect.width <= 0 || elRect.height <= 0) continue
        // Must vertically overlap the input
        if (elRect.bottom <= rect.top + 1 || elRect.top >= rect.bottom - 1) continue

        const cs = window.getComputedStyle(el)
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") < 0.05) {
          continue
        }

        // Ignore decorative/mask SVGs (e.g. Hephaestus PasswordInput shape glyphs) unless
        // they are compact standalone icons positioned at the trailing edge itself.
        if (tag === "svg") {
          if (cs.pointerEvents === "none") continue
          if (elRect.width > 34 || elRect.height > 34) continue
          const distFromEdge = isRtl ? elRect.right - rect.left : rect.right - elRect.left
          if (distFromEdge > 48) continue
        } else if (cs.pointerEvents === "none" && !/(eye|show|toggle|reveal|clear|adornment|suffix|prefix)/i.test(el.className?.toString?.() ?? "")) {
          continue
        }

        if (isRtl) {
          if (elRect.left >= rect.left - 8 && elRect.right <= rect.left + maxScanDist) {
            const fromLeft = elRect.right - rect.left
            if (fromLeft > maxFromEdge) maxFromEdge = fromLeft
          }
        } else {
          if (elRect.right <= rect.right + 8 && elRect.left >= rect.right - maxScanDist) {
            const fromRight = rect.right - elRect.left
            if (fromRight > maxFromEdge) maxFromEdge = fromRight
          }
        }
      } catch {
        // Ignore restricted/cross-realm elements
      }
    }
  }

  return maxFromEdge
}

interface ShadowThemePalette {
  bg: string
  surface: string
  fg: string
  muted: string
  border: string
  hoverBg: string
  inputBg: string
  primary: string
  primaryFg: string
  primarySoft: string
  primaryBorder: string
}

const SHADOW_THEME_PALETTES: Record<string, ShadowThemePalette> = {
  amoled: {
    bg: "rgba(10, 10, 12, 0.9)",
    surface: "rgba(17, 17, 19, 0.92)",
    fg: "#fafafa",
    muted: "#a1a1aa",
    border: "rgba(255, 255, 255, 0.09)",
    hoverBg: "rgba(130, 118, 255, 0.16)",
    inputBg: "rgba(255, 255, 255, 0.05)",
    primary: "#8276ff",
    primaryFg: "#000000",
    primarySoft: "rgba(130, 118, 255, 0.18)",
    primaryBorder: "rgba(130, 118, 255, 0.4)",
  },
  dark: {
    bg: "rgba(20, 20, 22, 0.9)",
    surface: "rgba(32, 32, 36, 0.92)",
    fg: "#f4f4f5",
    muted: "#a1a1aa",
    border: "rgba(255, 255, 255, 0.09)",
    hoverBg: "rgba(138, 128, 255, 0.16)",
    inputBg: "rgba(255, 255, 255, 0.06)",
    primary: "#8a80ff",
    primaryFg: "#111111",
    primarySoft: "rgba(138, 128, 255, 0.18)",
    primaryBorder: "rgba(138, 128, 255, 0.4)",
  },
  light: {
    bg: "rgba(255, 255, 255, 0.92)",
    surface: "rgba(246, 246, 248, 0.95)",
    fg: "#111111",
    muted: "#5f5f68",
    border: "rgba(0, 0, 0, 0.1)",
    hoverBg: "rgba(96, 80, 220, 0.1)",
    inputBg: "rgba(0, 0, 0, 0.04)",
    primary: "#6050dc",
    primaryFg: "#ffffff",
    primarySoft: "rgba(96, 80, 220, 0.14)",
    primaryBorder: "rgba(96, 80, 220, 0.38)",
  },
  "catppuccin-mocha": {
    bg: "rgba(30, 30, 46, 0.92)",
    surface: "rgba(37, 37, 56, 0.95)",
    fg: "#cdd6f4",
    muted: "#a6adc8",
    border: "rgba(205, 214, 244, 0.1)",
    hoverBg: "rgba(203, 166, 247, 0.16)",
    inputBg: "rgba(49, 50, 68, 0.7)",
    primary: "#cba6f7",
    primaryFg: "#11111b",
    primarySoft: "rgba(203, 166, 247, 0.18)",
    primaryBorder: "rgba(203, 166, 247, 0.4)",
  },
  "catppuccin-latte": {
    bg: "rgba(239, 241, 245, 0.94)",
    surface: "rgba(230, 233, 239, 0.96)",
    fg: "#32354a",
    muted: "#50546e",
    border: "rgba(76, 79, 105, 0.12)",
    hoverBg: "rgba(112, 46, 194, 0.1)",
    inputBg: "rgba(220, 224, 232, 0.7)",
    primary: "#702ec2",
    primaryFg: "#ffffff",
    primarySoft: "rgba(112, 46, 194, 0.14)",
    primaryBorder: "rgba(112, 46, 194, 0.36)",
  },
  "tokyo-night": {
    bg: "rgba(26, 27, 38, 0.92)",
    surface: "rgba(36, 40, 59, 0.95)",
    fg: "#c0caf5",
    muted: "#9aa5ce",
    border: "rgba(192, 202, 245, 0.1)",
    hoverBg: "rgba(122, 162, 247, 0.16)",
    inputBg: "rgba(47, 51, 77, 0.65)",
    primary: "#7aa2f7",
    primaryFg: "#15161e",
    primarySoft: "rgba(122, 162, 247, 0.18)",
    primaryBorder: "rgba(122, 162, 247, 0.4)",
  },
  nord: {
    bg: "rgba(46, 52, 64, 0.92)",
    surface: "rgba(59, 66, 82, 0.95)",
    fg: "#eceff4",
    muted: "#b8c2d1",
    border: "rgba(236, 239, 244, 0.1)",
    hoverBg: "rgba(136, 192, 208, 0.16)",
    inputBg: "rgba(67, 76, 94, 0.65)",
    primary: "#88c0d0",
    primaryFg: "#1e222a",
    primarySoft: "rgba(136, 192, 208, 0.18)",
    primaryBorder: "rgba(136, 192, 208, 0.4)",
  },
  dracula: {
    bg: "rgba(40, 42, 54, 0.92)",
    surface: "rgba(48, 51, 65, 0.95)",
    fg: "#f8f8f2",
    muted: "#b1b9d4",
    border: "rgba(248, 248, 242, 0.1)",
    hoverBg: "rgba(189, 147, 249, 0.16)",
    inputBg: "rgba(68, 71, 90, 0.65)",
    primary: "#bd93f9",
    primaryFg: "#1e1f29",
    primarySoft: "rgba(189, 147, 249, 0.18)",
    primaryBorder: "rgba(189, 147, 249, 0.4)",
  },
  sepia: {
    bg: "rgba(244, 239, 230, 0.94)",
    surface: "rgba(235, 227, 213, 0.96)",
    fg: "#2b2118",
    muted: "#544639",
    border: "rgba(43, 33, 24, 0.12)",
    hoverBg: "rgba(110, 63, 28, 0.1)",
    inputBg: "rgba(224, 214, 196, 0.7)",
    primary: "#6e3f1c",
    primaryFg: "#faf6ee",
    primarySoft: "rgba(110, 63, 28, 0.14)",
    primaryBorder: "rgba(110, 63, 28, 0.36)",
  },
  "snow-storm": {
    bg: "rgba(236, 239, 244, 0.94)",
    surface: "rgba(229, 233, 240, 0.96)",
    fg: "#2e3440",
    muted: "#4c566a",
    border: "rgba(46, 52, 64, 0.12)",
    hoverBg: "rgba(46, 93, 143, 0.1)",
    inputBg: "rgba(216, 222, 233, 0.7)",
    primary: "#2e5d8f",
    primaryFg: "#f8fafc",
    primarySoft: "rgba(46, 93, 143, 0.14)",
    primaryBorder: "rgba(46, 93, 143, 0.36)",
  },
}

function buildShadowCss(themeName: string): string {
  const p = SHADOW_THEME_PALETTES[themeName] ?? SHADOW_THEME_PALETTES.amoled!
  const { bg, fg, muted, border, hoverBg, inputBg, primary, primaryFg, primarySoft, primaryBorder } = p

  return `
:host, :host::backdrop, :host::before, :host::after {
  all: initial;
}
:host::backdrop, :host::before, :host::after {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
  content: "" !important;
}
* {
  box-sizing: border-box;
  font-family: "Raleway", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
.akr-icon-btn {
  position: fixed;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  transition: transform 120ms ease, opacity 120ms ease, background 120ms ease;
  opacity: 0.9;
  pointer-events: auto;
}
.akr-icon-btn:hover {
  opacity: 1;
  transform: scale(1.08);
  background: ${hoverBg};
}
.akr-icon-btn img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  pointer-events: none;
}
.akr-popover {
  position: fixed;
  width: 288px;
  max-height: 360px;
  background: ${bg};
  color: ${fg};
  border: 1px solid ${border};
  border-radius: 14px;
  box-shadow: 0 18px 42px -6px rgba(0,0,0,0.45), 0 4px 12px rgba(0,0,0,0.2);
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  pointer-events: auto;
  animation: akrIn 160ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@keyframes akrIn {
  from { opacity: 0; transform: translateY(-4px) scale(0.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.akr-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid ${border};
}
.akr-logo {
  width: 18px;
  height: 18px;
  object-fit: contain;
  flex-shrink: 0;
}
.akr-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.akr-search {
  flex: 1;
  height: 26px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid ${border};
  background: ${inputBg};
  color: ${fg};
  font-size: 12px;
  outline: none;
  min-width: 0;
}
.akr-search:focus {
  border-color: ${primary};
}
.akr-list {
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 300px;
}
.akr-item-wrap {
  display: flex;
  flex-direction: column;
  border-radius: 10px;
}
.akr-item-row {
  display: flex;
  align-items: center;
  gap: 2px;
  border-radius: 10px;
  transition: background 100ms ease;
}
.akr-item-row:hover {
  background: ${hoverBg};
}
.akr-item {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: ${fg};
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 6px 8px 9px;
  border-radius: 10px;
  cursor: pointer;
  text-align: start;
}
.akr-expand-btn {
  width: 28px;
  height: 28px;
  margin-inline-end: 6px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: ${muted};
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 120ms ease, color 120ms ease, transform 160ms ease;
}
.akr-expand-btn:hover {
  background: ${inputBg};
  color: ${fg};
}
.akr-expand-btn.open {
  color: ${primary};
  transform: rotate(180deg);
}
.akr-sublist {
  margin: 2px 8px 6px 26px;
  padding: 2px 0 2px 10px;
  border-inline-start: 1px solid ${border};
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.akr-subitem {
  width: 100%;
  border: 0;
  background: transparent;
  color: ${fg};
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 7px;
  cursor: pointer;
  text-align: start;
  font-size: 12px;
  font-weight: 500;
  transition: background 100ms ease;
}
.akr-subitem:hover {
  background: ${hoverBg};
}
.akr-subitem-left {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}
.akr-subitem-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.akr-main-badge {
  font-size: 8.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  padding: 1px 5px;
  border-radius: 999px;
  background: ${primarySoft};
  color: ${primary};
  flex-shrink: 0;
}
.akr-timer-pill {
  font-family: "Inconsolata", ui-monospace, monospace;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 1px 5px;
  border-radius: 999px;
  background: ${primarySoft};
  color: ${primary};
  flex-shrink: 0;
}
.akr-timer-pill.urgent {
  background: rgba(239,68,68,0.2);
  color: #f87171;
}
.akr-item-badge {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: ${primarySoft};
  color: ${primary};
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}
.akr-item-body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.akr-item-title {
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.akr-item-sub {
  font-size: 11px;
  color: ${muted};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.akr-pills {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}
.akr-pill {
  font-size: 9px;
  font-weight: 700;
  padding: 2px 5px;
  border-radius: 999px;
  background: ${primarySoft};
  color: ${primary};
}
.akr-empty {
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: ${muted};
}
.akr-locked {
  padding: 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}
.akr-btn-primary {
  width: 100%;
  border: 0;
  background: ${primary};
  color: ${primaryFg};
  font-size: 12px;
  font-weight: 600;
  padding: 8px 12px;
  border-radius: 9px;
  cursor: pointer;
}
.akr-btn-primary:hover {
  filter: brightness(1.08);
}
.akr-footer {
  border-top: 1px solid ${border};
  padding: 6px;
  display: flex;
  gap: 4px;
}
.akr-action {
  flex: 1;
  border: 1px solid ${border};
  background: ${inputBg};
  color: ${fg};
  font-size: 11px;
  font-weight: 600;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
}
.akr-action:hover {
  background: ${hoverBg};
  border-color: ${primaryBorder};
}
.akr-gen-box {
  margin: 6px;
  padding: 9px;
  border-radius: 10px;
  border: 1px solid ${primaryBorder};
  background: ${primarySoft};
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.akr-gen-preview {
  font-family: "Inconsolata", ui-monospace, monospace;
  font-size: 12px;
  word-break: break-all;
  padding: 5px 7px;
  border-radius: 6px;
  background: ${inputBg};
}
`
}

/**
 * Manages strictly a SINGLE closed Shadow DOM host (`popover="manual"` Top Layer)
 * for the inline autofill icon and its click popover. Zero other HTML is ever injected.
 */
export class SingleShadowOverlayHost {
  private host: HTMLElement | null = null
  private shadow: ShadowRoot | null = null
  private iconBtn: HTMLButtonElement | null = null
  private popoverEl: HTMLDivElement | null = null
  private styleEl: HTMLStyleElement | null = null
  private targetInput: HTMLElement | null = null
  private targetKind: QualifiedFieldKind = "login"
  private popoverOpen = false
  private hideTimer: ReturnType<typeof setTimeout> | null = null
  private themeName = "amoled"
  private isRtl = false
  private searchQuery = ""
  private generatedPreview = ""
  private readonly callbacks: InlineOverlayCallbacks
  private readonly logoUrl: string
  private eventShieldAttached = false
  private rafId: number | null = null
  private lastPosKey = ""
  private expandedCipherId: string | null = null
  private totpIntervalId: ReturnType<typeof setInterval> | null = null

  constructor(callbacks: InlineOverlayCallbacks) {
    this.callbacks = callbacks
    this.logoUrl = browser.runtime?.getURL?.("/icons/icon-48.png") ?? ""
    void this.syncThemeAndDir()
    try {
      browser.storage?.onChanged?.addListener((changes, area) => {
        if (area !== "local") return
        if ("akaromi.pref.hephaestus_theme" in changes || "akaromi.pref.hephaestus_locale" in changes) {
          void this.syncThemeAndDir()
        }
      })
    } catch {
      // ignore outside extension context
    }
  }

  private async syncThemeAndDir(): Promise<void> {
    try {
      const data = await browser.storage.local.get(["akaromi.pref.hephaestus_theme", "akaromi.pref.hephaestus_locale"])
      const theme = String(data["akaromi.pref.hephaestus_theme"] ?? "amoled")
      const locale = String(data["akaromi.pref.hephaestus_locale"] ?? "en")
      this.themeName = theme in SHADOW_THEME_PALETTES ? theme : "amoled"
      this.isRtl = /^(ar|fa|he|ur|apc)\b/i.test(locale)
      if (this.styleEl) {
        this.styleEl.textContent = buildShadowCss(this.themeName)
      }
      if (this.popoverEl) {
        this.popoverEl.dir = this.isRtl ? "rtl" : "ltr"
      }
    } catch {
      // ignore
    }
  }

  public getHostElement(): HTMLElement | null {
    return this.host
  }

  public isOwnedElement(el: unknown): boolean {
    if (!this.host || !el) return false
    try {
      return el === this.host || (el instanceof Node && this.host.contains(el))
    } catch {
      return false
    }
  }

  public getTargetInput(): HTMLElement | null {
    return this.targetInput
  }

  private ensurePositionLoop(): void {
    if (this.rafId !== null) return
    const tick = () => {
      this.rafId = null
      if (!this.host || !this.targetInput) return
      if (!this.targetInput.isConnected) {
        this.hide()
        return
      }
      this.reposition()
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  private stopPositionLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  public showForInput(input: HTMLElement, kind: QualifiedFieldKind): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
    this.targetInput = input
    this.targetKind = kind
    this.ensureMounted(input)
    this.reposition()
    this.ensurePositionLoop()
    if (this.popoverOpen) {
      void this.renderPopoverContent()
    }
  }

  public scheduleHide(delayMs = 140): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.hideTimer = setTimeout(() => {
      if (this.popoverOpen) return
      if (this.targetInput && this.targetInput.isConnected) {
        try {
          if (document.activeElement === this.targetInput) return
        } catch {
          // ignore
        }
      }
      this.hide()
    }, delayMs)
  }

  private stopTotpPolling(): void {
    if (this.totpIntervalId !== null) {
      clearInterval(this.totpIntervalId)
      this.totpIntervalId = null
    }
  }

  public hide(): void {
    this.stopPositionLoop()
    this.stopTotpPolling()
    this.expandedCipherId = null
    if (this.hideTimer) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
    this.popoverOpen = false
    this.searchQuery = ""
    this.lastPosKey = ""
    if (this.host) {
      try {
        ;(this.host as HTMLElement & { hidePopover?: () => void }).hidePopover?.()
      } catch {
        // ignore
      }
      this.host.remove()
    }
    this.host = null
    this.shadow = null
    this.iconBtn = null
    this.popoverEl = null
    this.styleEl = null
    this.targetInput = null
  }

  public isOpen(): boolean {
    return this.popoverOpen
  }

  public refreshIfVisible(): void {
    if (this.host && this.targetInput) {
      this.reposition()
      if (this.popoverOpen) void this.renderPopoverContent()
    }
  }

  public reposition(): void {
    if (!this.host || !this.targetInput || !this.iconBtn) return
    if (!this.targetInput.isConnected) {
      this.hide()
      return
    }
    const rect = this.targetInput.getBoundingClientRect()
    if (rect.width < 36 || rect.height < 14 || rect.bottom < 0 || rect.top > window.innerHeight) {
      this.iconBtn.style.display = "none"
      if (this.popoverEl) this.popoverEl.style.display = "none"
      return
    }
    const hostRect = this.host.getBoundingClientRect()
    const originX = Number.isFinite(hostRect.left) ? hostRect.left : 0
    const originY = Number.isFinite(hostRect.top) ? hostRect.top : 0

    const cs = window.getComputedStyle(this.targetInput)
    const padRight = parseFloat(cs.paddingRight || "0") || 0
    const padLeft = parseFloat(cs.paddingLeft || "0") || 0
    const fieldRtl = cs.direction === "rtl"
    const isSegmentedOtp = Boolean(this.targetInput.closest('[data-slot="input-code"]'))
    const obstacleWidth = isSegmentedOtp ? 0 : measureTrailingObstacle(this.targetInput, rect, this.host, fieldRtl)
    const baseIconPos = computeInlineIconRect(rect, padRight, padLeft, obstacleWidth, fieldRtl)
    // Place the icon just outside segmented OTP slot groups so it never covers the final digit box
    const iconPos = isSegmentedOtp
      ? {
          ...baseIconPos,
          left: fieldRtl
            ? Math.round(Math.max(4, rect.left - baseIconPos.size - 8))
            : Math.round(Math.min(window.innerWidth - baseIconPos.size - 4, rect.right + 8)),
        }
      : baseIconPos

    const finalTop = Math.round(iconPos.top - originY)
    const finalLeft = Math.round(iconPos.left - originX)

    const posKey = `${finalTop},${finalLeft},${iconPos.size},${Math.round(rect.top)},${Math.round(rect.left)},${Math.round(rect.bottom)},${Math.round(originX)},${Math.round(originY)},${this.popoverOpen ? 1 : 0}`
    if (posKey === this.lastPosKey) return
    this.lastPosKey = posKey

    this.iconBtn.style.position = "fixed"
    this.iconBtn.style.boxSizing = "border-box"
    this.iconBtn.style.display = "flex"
    this.iconBtn.style.margin = "0"
    this.iconBtn.style.padding = "0"
    this.iconBtn.style.right = "auto"
    this.iconBtn.style.bottom = "auto"
    this.iconBtn.style.top = `${finalTop}px`
    this.iconBtn.style.left = `${finalLeft}px`
    this.iconBtn.style.width = `${iconPos.size}px`
    this.iconBtn.style.height = `${iconPos.size}px`

    if (this.popoverEl) {
      const popWidth = 288
      const viewLeft = Math.max(8, Math.min(rect.left, window.innerWidth - popWidth - 8))
      const spaceBelow = window.innerHeight - rect.bottom
      const viewTop = spaceBelow >= 220 ? rect.bottom + 6 : Math.max(8, rect.top - 260)
      this.popoverEl.style.display = "flex"
      this.popoverEl.style.top = `${Math.round(viewTop - originY)}px`
      this.popoverEl.style.left = `${Math.round(viewLeft - originX)}px`
    }
  }

  private getContainerForInput(input: HTMLElement): HTMLElement {
    const dialog = input.closest("dialog")
    if (dialog && dialog.open) return dialog
    // Mount directly on <html> rather than <body> or [role="dialog"] so ancestor
    // CSS transform/filter/backdrop-filter cannot shift `position: fixed`.
    return document.documentElement || document.body
  }

  private ensureMounted(input: HTMLElement): void {
    const container = this.getContainerForInput(input)
    if (this.host) {
      if (this.host.parentElement !== container) {
        container.appendChild(this.host)
        try {
          ;(this.host as HTMLElement & { showPopover?: () => void }).showPopover?.()
        } catch {
          // ignore
        }
      }
      return
    }

    const host = document.createElement("div")
    host.style.setProperty("position", "fixed", "important")
    host.style.setProperty("top", "0", "important")
    host.style.setProperty("left", "0", "important")
    host.style.setProperty("width", "0", "important")
    host.style.setProperty("height", "0", "important")
    host.style.setProperty("margin", "0", "important")
    host.style.setProperty("padding", "0", "important")
    host.style.setProperty("border", "0", "important")
    host.style.setProperty("background", "transparent", "important")
    host.style.setProperty("overflow", "visible", "important")
    host.style.setProperty("display", "block", "important")
    host.style.setProperty("z-index", "2147483647", "important")
    host.style.setProperty("pointer-events", "none", "important")

    const shadow = host.attachShadow({ mode: "closed" })
    const styleEl = document.createElement("style")
    styleEl.textContent = buildShadowCss(this.themeName)
    shadow.appendChild(styleEl)

    // Keep closed Shadow DOM events isolated from page scripts (avoids Firefox XrayWrapper errors)
    const stopShadowEvent = (e: Event) => {
      e.stopPropagation()
    }
    for (const evtName of ["keydown", "keyup", "keypress", "beforeinput", "input", "paste", "pointerdown", "mousedown", "mouseup", "click", "touchstart", "touchend", "focusin"]) {
      shadow.addEventListener(evtName, stopShadowEvent)
    }

    const btn = document.createElement("button")
    btn.type = "button"
    btn.tabIndex = -1
    btn.className = "akr-icon-btn"
    btn.setAttribute("aria-label", "Akaromi Autofill")
    const img = document.createElement("img")
    img.src = this.logoUrl
    img.alt = ""
    btn.appendChild(img)

    btn.addEventListener("pointerdown", (e) => {
      // Prevent host input blur & modal focus-trap dismissal
      e.preventDefault()
      e.stopPropagation()
      if (this.hideTimer) {
        clearTimeout(this.hideTimer)
        this.hideTimer = null
      }
    })
    btn.addEventListener("click", (e) => {
      e.preventDefault()
      e.stopPropagation()
      void this.togglePopover()
    })

    shadow.appendChild(btn)
    container.appendChild(host)

    this.host = host
    this.shadow = shadow
    this.iconBtn = btn
    this.styleEl = styleEl

    this.attachEventShield()
  }

  private attachEventShield(): void {
    if (this.eventShieldAttached) return
    this.eventShieldAttached = true
    const block = (e: Event) => {
      try {
        if (this.host && document.activeElement === this.host) {
          e.stopPropagation()
        }
      } catch {
        // Ignore restricted access
      }
    }
    for (const evt of ["keydown", "keyup", "keypress", "beforeinput", "input", "paste"]) {
      window.addEventListener(evt, block, true)
    }
  }

  private async togglePopover(): Promise<void> {
    if (this.popoverOpen) {
      this.closePopover()
      return
    }
    await this.syncThemeAndDir()
    this.popoverOpen = true
    if (!this.popoverEl && this.shadow) {
      const pop = document.createElement("div")
      pop.className = "akr-popover"
      pop.dir = this.isRtl ? "rtl" : "ltr"
      pop.addEventListener("pointerdown", (e) => {
        e.stopPropagation()
        if (this.hideTimer) {
          clearTimeout(this.hideTimer)
          this.hideTimer = null
        }
      })
      pop.addEventListener("mousedown", (e) => e.stopPropagation())
      this.shadow.appendChild(pop)
      this.popoverEl = pop
    }
    this.reposition()
    await this.renderPopoverContent()
  }

  public closePopover(): void {
    this.stopTotpPolling()
    this.expandedCipherId = null
    this.popoverOpen = false
    this.lastPosKey = ""
    if (this.popoverEl) {
      this.popoverEl.remove()
      this.popoverEl = null
    }
    this.reposition()
  }

  private async renderPopoverContent(): Promise<void> {
    if (!this.popoverEl) return
    const pop = this.popoverEl
    pop.textContent = ""

    const data = await this.callbacks.onQueryMatches(this.targetKind, this.searchQuery)
    if (!this.popoverOpen || this.popoverEl !== pop) return

    if (!data.enabled) {
      this.hide()
      return
    }

    // Header
    const header = document.createElement("div")
    header.className = "akr-header"
    const logo = document.createElement("img")
    logo.className = "akr-logo"
    logo.src = this.logoUrl
    logo.alt = ""
    header.appendChild(logo)

    if (data.locked) {
      const title = document.createElement("span")
      title.className = "akr-title"
      title.textContent = "Akaromi"
      header.appendChild(title)
      pop.appendChild(header)

      const lockedBox = document.createElement("div")
      lockedBox.className = "akr-locked"
      const msg = document.createElement("div")
      msg.style.fontSize = "12px"
      msg.textContent = "Your vault is locked."
      const unlockBtn = document.createElement("button")
      unlockBtn.type = "button"
      unlockBtn.className = "akr-btn-primary"
      unlockBtn.textContent = "Unlock Akaromi"
      unlockBtn.addEventListener("click", (e) => {
        e.preventDefault()
        e.stopPropagation()
        this.hide()
        void this.callbacks.onOpenUnlockWindow()
      })
      lockedBox.appendChild(msg)
      lockedBox.appendChild(unlockBtn)
      pop.appendChild(lockedBox)
      return
    }

    const search = document.createElement("input")
    search.type = "text"
    search.className = "akr-search"
    search.placeholder = "Search vault…"
    search.value = this.searchQuery
    let searchSeq = 0
    search.addEventListener("input", () => {
      this.searchQuery = search.value
      const seq = ++searchSeq
      void this.callbacks.onQueryMatches(this.targetKind, this.searchQuery).then((next) => {
        if (seq !== searchSeq) return
        if (this.popoverOpen && list.isConnected) {
          this.renderPopoverMatchesOnly(list, next.matches)
        }
      })
    })
    search.addEventListener("keydown", (e) => {
      e.stopPropagation()
      if (e.key === "Escape") {
        this.closePopover()
        this.targetInput?.focus()
      }
    })
    header.appendChild(search)
    pop.appendChild(header)

    // Inline Quick Password Generator for registration / new-password fields
    if (this.targetKind === "new-password") {
      if (!this.generatedPreview) {
        this.generatedPreview = await this.callbacks.onGeneratePassword(false)
      }
      const genBox = document.createElement("div")
      genBox.className = "akr-gen-box"

      const preview = document.createElement("div")
      preview.className = "akr-gen-preview"
      preview.textContent = this.generatedPreview

      const btnRow = document.createElement("div")
      btnRow.style.display = "flex"
      btnRow.style.gap = "5px"

      const regenBtn = document.createElement("button")
      regenBtn.type = "button"
      regenBtn.className = "akr-action"
      regenBtn.textContent = "Regenerate"
      regenBtn.addEventListener("click", (e) => {
        e.stopPropagation()
        void this.callbacks.onGeneratePassword(false).then((pw) => {
          this.generatedPreview = pw
          preview.textContent = pw
        })
      })

      const useBtn = document.createElement("button")
      useBtn.type = "button"
      useBtn.className = "akr-btn-primary"
      useBtn.style.flex = "1"
      useBtn.textContent = "Fill Generated"
      useBtn.addEventListener("click", (e) => {
        e.stopPropagation()
        const pw = this.generatedPreview
        this.generatedPreview = ""
        this.hide()
        this.onFillGeneratedCallback?.(pw)
      })

      btnRow.appendChild(regenBtn)
      btnRow.appendChild(useBtn)
      genBox.appendChild(preview)
      genBox.appendChild(btnRow)
      pop.appendChild(genBox)
    }

    const list = document.createElement("div")
    list.className = "akr-list"
    this.renderPopoverMatchesOnly(list, data.matches)
    pop.appendChild(list)
  }

  private onFillGeneratedCallback: ((pw: string) => void) | null = null
  public setOnFillGenerated(cb: (pw: string) => void): void {
    this.onFillGeneratedCallback = cb
  }

  private renderPopoverMatchesOnly(list: HTMLDivElement, matches: InlineMatchItem[]): void {
    this.stopTotpPolling()
    list.textContent = ""
    if (matches.length === 0) {
      const empty = document.createElement("div")
      empty.className = "akr-empty"
      empty.textContent = this.searchQuery.trim()
        ? "No vault entries match your search."
        : this.targetKind === "card"
          ? "No saved cards in vault."
          : this.targetKind === "identity"
            ? "No saved identities in vault."
            : "No matching logins for this site."
      list.appendChild(empty)
      return
    }

    for (const item of matches.slice(0, 12)) {
      const wrap = document.createElement("div")
      wrap.className = "akr-item-wrap"

      const row = document.createElement("div")
      row.className = "akr-item-row"

      const btn = document.createElement("button")
      btn.type = "button"
      btn.className = "akr-item"

      const badge = document.createElement("div")
      badge.className = "akr-item-badge"
      badge.textContent = (item.title.trim()[0] ?? "?").toUpperCase()

      const body = document.createElement("div")
      body.className = "akr-item-body"
      const title = document.createElement("div")
      title.className = "akr-item-title"
      title.textContent = item.title
      const sub = document.createElement("div")
      sub.className = "akr-item-sub"
      sub.textContent = item.subtitle
      body.appendChild(title)
      body.appendChild(sub)

      btn.appendChild(badge)
      btn.appendChild(body)

      if (item.hasTotp || item.hasPasskey) {
        const pills = document.createElement("div")
        pills.className = "akr-pills"
        if (item.hasTotp) {
          const p = document.createElement("span")
          p.className = "akr-pill"
          p.textContent = "2FA"
          pills.appendChild(p)
        }
        if (item.hasPasskey) {
          const p = document.createElement("span")
          p.className = "akr-pill"
          p.textContent = "PK"
          pills.appendChild(p)
        }
        btn.appendChild(pills)
      }

      btn.addEventListener("click", (e) => {
        e.preventDefault()
        e.stopPropagation()
        this.closePopover()
        void this.callbacks.onSelectItem(item.id)
      })

      row.appendChild(btn)

      const hasExpandableDetails =
        item.type === "LOGIN" &&
        (Boolean(item.hasUsername || item.username) ||
          Boolean(item.hasEmail || item.email) ||
          item.hasPassword ||
          (item.additionalPasswords?.length ?? 0) > 0 ||
          (item.passwordCustomFields?.length ?? 0) > 0 ||
          item.hasTotp)

      if (hasExpandableDetails) {
        const isExpanded = this.expandedCipherId === item.id
        const expandBtn = document.createElement("button")
        expandBtn.type = "button"
        expandBtn.className = `akr-expand-btn${isExpanded ? " open" : ""}`
        expandBtn.setAttribute("aria-label", isExpanded ? "Hide fill options" : "More fill options")
        expandBtn.setAttribute("aria-expanded", String(isExpanded))
        const svgNS = "http://www.w3.org/2000/svg"
        const chevron = document.createElementNS(svgNS, "svg")
        chevron.setAttribute("width", "14")
        chevron.setAttribute("height", "14")
        chevron.setAttribute("viewBox", "0 0 24 24")
        chevron.setAttribute("fill", "none")
        chevron.setAttribute("stroke", "currentColor")
        chevron.setAttribute("stroke-width", "2")
        chevron.setAttribute("stroke-linecap", "round")
        chevron.setAttribute("stroke-linejoin", "round")
        const path = document.createElementNS(svgNS, "path")
        path.setAttribute("d", "m6 9 6 6 6-6")
        chevron.appendChild(path)
        expandBtn.appendChild(chevron)
        expandBtn.addEventListener("click", (e) => {
          e.preventDefault()
          e.stopPropagation()
          this.expandedCipherId = this.expandedCipherId === item.id ? null : item.id
          this.renderPopoverMatchesOnly(list, matches)
        })
        row.appendChild(expandBtn)
      }

      wrap.appendChild(row)

      if (hasExpandableDetails && this.expandedCipherId === item.id) {
        const subList = document.createElement("div")
        subList.className = "akr-sublist"

        const addSubItem = (
          label: string,
          target: SpecificFillTarget,
          opts?: { isMain?: boolean; muted?: boolean; rightEl?: HTMLElement },
        ) => {
          const sBtn = document.createElement("button")
          sBtn.type = "button"
          sBtn.className = "akr-subitem"

          const left = document.createElement("div")
          left.className = "akr-subitem-left"
          const txt = document.createElement("span")
          txt.className = "akr-subitem-label"
          txt.textContent = label
          if (opts?.muted) txt.style.opacity = "0.72"
          left.appendChild(txt)
          if (opts?.isMain) {
            const mBadge = document.createElement("span")
            mBadge.className = "akr-main-badge"
            mBadge.textContent = "Main"
            left.appendChild(mBadge)
          }
          sBtn.appendChild(left)
          if (opts?.rightEl) sBtn.appendChild(opts.rightEl)

          sBtn.addEventListener("click", (e) => {
            e.preventDefault()
            e.stopPropagation()
            this.closePopover()
            void this.callbacks.onSelectSpecificField(item.id, target)
          })
          subList.appendChild(sBtn)
        }

        if (item.hasUsername || item.username) {
          addSubItem("Username", { kind: "username" })
        }
        if (item.hasEmail || item.email) {
          addSubItem("Email", { kind: "email" })
        }
        if (item.hasPassword) {
          addSubItem("Password", { kind: "password" }, { isMain: true })
        }
        for (const ap of item.additionalPasswords ?? []) {
          addSubItem(ap.name || "Additional password", { kind: "additional-password", id: ap.id })
        }
        for (const cf of item.passwordCustomFields ?? []) {
          addSubItem(cf.name || "Hidden", { kind: "custom-field", id: cf.id })
        }

        if (item.hasTotp) {
          const timerEl = document.createElement("span")
          timerEl.className = "akr-timer-pill"
          timerEl.textContent = "--s"
          addSubItem("Fill TOTP Code", { kind: "totp-current" }, { rightEl: timerEl })
          addSubItem("Fill Next TOTP Code", { kind: "totp-next" }, { muted: true })

          const updateTotp = () => {
            void this.callbacks.onGetTotpPreview(item.id).then((res) => {
              if (!this.popoverOpen || this.expandedCipherId !== item.id || !timerEl.isConnected) return
              if (!res?.ok || res.remainingSeconds === undefined) return
              const rem = res.remainingSeconds
              timerEl.textContent = `${rem}s`
              timerEl.classList.toggle("urgent", rem <= 5)
            })
          }
          updateTotp()
          this.totpIntervalId = setInterval(updateTotp, 1000)
        }

        wrap.appendChild(subList)
      }

      list.appendChild(wrap)
    }
  }
}
