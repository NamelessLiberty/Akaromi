"use client"

import * as React from "react"
import { Button, IconCheck, IconCopy, IconShieldClock, ProgressRing, Tooltip, TooltipContent, TooltipTrigger } from "@NamelessLiberty/hephaestus"
import { generateTotpCode, type TotpConfig } from "../../crypto/totp"

export interface TotpCodeDisplayProps {
  config: TotpConfig
  compact?: boolean
  onCopy?: (code: string) => void
}

export function TotpCodeDisplay({ config, compact = false, onCopy }: TotpCodeDisplayProps) {
  const [code, setCode] = React.useState("------")
  const [remaining, setRemaining] = React.useState(config.period || 30)
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    let active = true
    const tick = async () => {
      try {
        const res = await generateTotpCode(config)
        if (!active) return
        setCode(res.code)
        setRemaining(res.remainingSeconds)
      } catch {
        if (!active) return
        setCode("ERR")
      }
    }
    void tick()
    const id = setInterval(() => void tick(), 500)
    return () => {
      active = false
      clearInterval(id)
    }
  }, [config])

  const formatted = code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code
  const pct = Math.max(0, Math.min(100, (remaining / (config.period || 30)) * 100))
  const urgent = remaining <= 5

  const handleCopy = async () => {
    if (onCopy) onCopy(code)
    else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(code)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  return (
    <div
      className={
        compact
          ? "gap-2 px-2.5 py-1.5 flex items-center rounded-lg border border-border bg-surface/60"
          : "gap-3 p-3 flex items-center justify-between rounded-xl border border-border bg-surface/60"
      }
    >
      <div className="gap-3 flex items-center">
        <ProgressRing value={pct} size={compact ? "s" : "m"} variant={urgent ? "negative" : "primary"} />
        <div className="min-w-0 flex flex-col">
          {!compact && (
            <span className="gap-1.5 text-xs text-muted-foreground flex items-center">
              <IconShieldClock className="size-3.5" aria-hidden="true" />
              <span>One-time code ({config.algorithm})</span>
            </span>
          )}
          <span
            className={
              compact
                ? "font-mono text-sm font-semibold tracking-wider tabular-nums"
                : "font-mono text-xl font-semibold tracking-widest tabular-nums"
            }
          >
            {formatted}
          </span>
        </div>
      </div>

      <div className="gap-2 flex items-center">
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{remaining}s</span>
        <Tooltip>
          <TooltipTrigger>
            <Button
              type="button"
              variant="ghost"
              size="s"
              iconOnly
              aria-label={copied ? "Copied 2FA code" : "Copy 2FA code"}
              className="active:scale-[0.95] transition-transform"
              onClick={() => void handleCopy()}
            >
              {copied ? <IconCheck className="size-4 text-primary" aria-hidden="true" /> : <IconCopy className="size-4" aria-hidden="true" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{copied ? "Copied" : "Copy 2FA code"}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}
