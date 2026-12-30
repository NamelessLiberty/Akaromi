"use client"

import * as React from "react"
import { Button, IconCheck, IconCopy, ProgressRing, Tooltip, TooltipContent, TooltipTrigger } from "@NamelessLiberty/hephaestus"
import { generateTotpCode, type TotpConfig } from "../../crypto/totp"
import { useAppI18n } from "../../i18n"

export interface TotpCodeDisplayProps {
  config: TotpConfig
  compact?: boolean
  onCopy?: (code: string) => void
}

function formatCode(code: string): string {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`
  return code
}

export function TotpCodeDisplay({ config, compact = false, onCopy }: TotpCodeDisplayProps) {
  const { t } = useAppI18n()
  const period = config.period || 30
  const [code, setCode] = React.useState("------")
  const [nextCode, setNextCode] = React.useState("------")
  const [remaining, setRemaining] = React.useState(period)
  const [copiedTarget, setCopiedTarget] = React.useState<"current" | "next" | null>(null)

  React.useEffect(() => {
    let active = true
    const tick = async () => {
      try {
        const now = Date.now()
        const [cur, nxt] = await Promise.all([
          generateTotpCode(config, now),
          generateTotpCode(config, now + period * 1000),
        ])
        if (!active) return
        setCode(cur.code)
        setNextCode(nxt.code)
        setRemaining(cur.remainingSeconds)
      } catch {
        if (!active) return
        setCode("ERR")
        setNextCode("ERR")
      }
    }
    void tick()
    const id = setInterval(() => void tick(), 500)
    return () => {
      active = false
      clearInterval(id)
    }
  }, [config, period])

  const formatted = formatCode(code)
  const formattedNext = formatCode(nextCode)
  const pct = Math.max(0, Math.min(100, (remaining / period) * 100))
  const urgent = remaining <= 5

  const handleCopy = async (value: string, target: "current" | "next") => {
    if (!value || value === "ERR" || value.startsWith("---")) return
    if (onCopy) onCopy(value)
    else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(value)
    }
    setCopiedTarget(target)
    setTimeout(() => setCopiedTarget((prev) => (prev === target ? null : prev)), 1400)
  }

  return (
    <div
      className={
        compact
          ? "gap-2 px-2.5 py-1.5 flex items-center justify-between rounded-lg border border-border bg-surface/60"
          : "gap-3 p-3 flex items-center justify-between rounded-xl border border-border bg-surface/60"
      }
    >
      <div className="gap-3 flex min-w-0 items-center">
        <ProgressRing
          value={pct}
          size={compact ? "s" : "m"}
          variant={urgent ? "negative" : "primary"}
          label={String(remaining)}
        />
        <div className="min-w-0 flex flex-col gap-0.5">
          <button
            type="button"
            onClick={() => void handleCopy(code, "current")}
            title={t("fields.totpCurrent")}
            aria-label={t("fields.totpCurrent")}
            className={`group flex w-fit cursor-pointer items-center gap-1.5 rounded-md px-1 -mx-1 py-0.5 text-start transition-colors hover:bg-accent/60 active:scale-[0.98] ${
              compact
                ? "font-mono text-sm font-semibold tracking-wider tabular-nums"
                : "font-mono text-xl font-semibold tracking-widest tabular-nums"
            }`}
          >
            <span>{formatted}</span>
            {copiedTarget === "current" && <IconCheck className="size-3.5 text-primary" aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={() => void handleCopy(nextCode, "next")}
            title="Click to copy next code"
            className="flex w-fit cursor-pointer items-center gap-1.5 rounded-md px-1 -mx-1 py-0.5 text-start text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground active:scale-[0.98]"
          >
            <span className="text-[10px] font-medium uppercase tracking-wide">{t("fields.totpNext")}</span>
            <span className="font-mono font-medium tracking-wider tabular-nums">{formattedNext}</span>
            {copiedTarget === "next" && <IconCheck className="size-3 text-primary" aria-hidden="true" />}
          </button>
        </div>
      </div>

      <Tooltip>
        <TooltipTrigger>
          <Button
            type="button"
            variant="ghost"
            size="s"
            iconOnly
            aria-label={copiedTarget === "current" ? "Copied 2FA code" : "Copy 2FA code"}
            className="shrink-0 active:scale-[0.95] transition-transform"
            onClick={() => void handleCopy(code, "current")}
          >
            {copiedTarget === "current" ? (
              <IconCheck className="size-4 text-primary" aria-hidden="true" />
            ) : (
              <IconCopy className="size-4" aria-hidden="true" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{copiedTarget === "current" ? "Copied" : "Copy 2FA code"}</TooltipContent>
      </Tooltip>
    </div>
  )
}
