"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Label,
  Switch,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  IconArrowsExchange,
  IconBinary,
  IconCheck,
  IconCopy,
} from "@NamelessLiberty/hephaestus"
import { decodeBase64, encodeBase64 } from "../../crypto/generators"
import { useAppI18n } from "../../i18n"

export interface Base64GeneratorProps {
  onCopy?: (value: string) => void
}

export function Base64Generator({ onCopy }: Base64GeneratorProps) {
  const { t } = useAppI18n()
  const [plain, setPlain] = React.useState("")
  const [encoded, setEncoded] = React.useState("")
  const [urlSafe, setUrlSafe] = React.useState(false)
  const [padding, setPadding] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [copiedSide, setCopiedSide] = React.useState<"plain" | "encoded" | null>(null)

  const handlePlainChange = (value: string) => {
    setPlain(value)
    setError(null)
    try {
      setEncoded(value ? encodeBase64(value, urlSafe, padding) : "")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Encoding failed")
    }
  }

  const handleEncodedChange = (value: string) => {
    setEncoded(value)
    setError(null)
    try {
      setPlain(value.trim() ? decodeBase64(value, urlSafe).text : "")
    } catch {
      setError("Invalid Base64 input.")
    }
  }

  const toggleUrlSafe = (next: boolean) => {
    setUrlSafe(next)
    if (plain) setEncoded(encodeBase64(plain, next, padding))
  }

  const togglePadding = (next: boolean) => {
    setPadding(next)
    if (plain) setEncoded(encodeBase64(plain, urlSafe, next))
  }

  const copyText = async (side: "plain" | "encoded", value: string) => {
    if (onCopy) onCopy(value)
    else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(value)
    }
    setCopiedSide(side)
    setTimeout(() => setCopiedSide(null), 1300)
  }

  const byteCount = new TextEncoder().encode(plain).byteLength

  return (
    <div className="space-y-4 w-full">
      <div className="gap-4 rounded-2xl p-4 flex flex-wrap items-center justify-between border border-border bg-card">
        <div className="gap-2.5 flex items-center">
          <IconBinary className="size-5 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold tracking-tight">{t("nav.base64")}</h2>
        </div>
        <div className="gap-4 flex flex-wrap items-center">
          <label className="gap-2 text-xs font-medium flex cursor-pointer items-center">
            <Switch checked={urlSafe} onCheckedChange={(c) => toggleUrlSafe(Boolean(c))} />
            <span>URL-safe</span>
          </label>
          <label className="gap-2 text-xs font-medium flex cursor-pointer items-center">
            <Switch checked={padding} onCheckedChange={(c) => togglePadding(Boolean(c))} />
            <span>Padding (=)</span>
          </label>
          <Tooltip>
            <TooltipTrigger>
              <Button
                type="button"
                variant="outline"
                size="s"
                onClick={() => {
                  const p = plain
                  const e = encoded
                  setPlain(e)
                  setEncoded(p)
                  setError(null)
                }}
              >
                <IconArrowsExchange className="size-4" aria-hidden="true" />
                <span>Swap</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Swap plaintext and Base64</TooltipContent>
          </Tooltip>
          <Button
            type="button"
            variant="ghost"
            size="s"
            onClick={() => {
              setPlain("")
              setEncoded("")
              setError(null)
            }}
          >
            Clear
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl p-3 text-xs border border-destructive/40 bg-destructive/10 text-destructive">
          {error}
        </div>
      )}

      <div className="gap-4 grid w-full grid-cols-1 lg:grid-cols-2">
        <div className="space-y-2 rounded-2xl p-4 border border-border bg-card">
          <div className="flex items-center justify-between">
            <Label htmlFor="b64-plain">Plaintext (UTF-8)</Label>
            <div className="gap-2 flex items-center">
              <Badge variant="secondary">{byteCount} bytes</Badge>
              <Tooltip>
                <TooltipTrigger>
                  <Button type="button" variant="ghost" size="s" iconOnly aria-label="Copy plaintext" onClick={() => void copyText("plain", plain)}>
                    {copiedSide === "plain" ? <IconCheck className="size-4 text-primary" aria-hidden="true" /> : <IconCopy className="size-4" aria-hidden="true" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{copiedSide === "plain" ? "Copied" : "Copy plaintext"}</TooltipContent>
              </Tooltip>
            </div>
          </div>
          <Textarea
            id="b64-plain"
            rows={12}
            value={plain}
            placeholder="Type or paste UTF-8 text to encode…"
            onChange={(e) => handlePlainChange(e.target.value)}
            className="font-mono text-sm min-h-64"
          />
        </div>

        <div className="space-y-2 rounded-2xl p-4 border border-border bg-card">
          <div className="flex items-center justify-between">
            <Label htmlFor="b64-encoded">Base64 {urlSafe ? "(URL-safe)" : "(Standard)"}</Label>
            <div className="gap-2 flex items-center">
              <Badge variant="secondary">{encoded.length} chars</Badge>
              <Tooltip>
                <TooltipTrigger>
                  <Button type="button" variant="ghost" size="s" iconOnly aria-label="Copy Base64" onClick={() => void copyText("encoded", encoded)}>
                    {copiedSide === "encoded" ? <IconCheck className="size-4 text-primary" aria-hidden="true" /> : <IconCopy className="size-4" aria-hidden="true" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{copiedSide === "encoded" ? "Copied" : "Copy Base64"}</TooltipContent>
              </Tooltip>
            </div>
          </div>
          <Textarea
            id="b64-encoded"
            rows={12}
            value={encoded}
            placeholder="Paste Base64 string to decode…"
            onChange={(e) => handleEncodedChange(e.target.value)}
            className="font-mono text-sm min-h-64"
          />
        </div>
      </div>
    </div>
  )
}
