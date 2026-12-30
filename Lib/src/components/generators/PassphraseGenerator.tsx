"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  IconCheck,
  IconCopy,
  IconRefresh,
  IconTypography,
} from "@NamelessLiberty/hephaestus"
import {
  DEFAULT_PASSPHRASE_OPTIONS,
  generatePassphrases,
  type PassphraseCaseStyle,
  type PassphraseGeneratorOptions,
} from "../../crypto/generators"
import { useAppI18n } from "../../i18n"

export interface PassphraseGeneratorProps {
  compact?: boolean
  onUsePassphrase?: (phrase: string) => void
  onCopy?: (value: string) => void
}

const SEPARATORS = [
  { label: "Hyphen (-)", value: "-" },
  { label: "Space ( )", value: " " },
  { label: "Dot (.)", value: "." },
  { label: "Underscore (_)", value: "_" },
  { label: "Comma (,)", value: "," },
  { label: "Custom…", value: "__custom__" },
]

export function PassphraseGenerator({ compact = false, onUsePassphrase, onCopy }: PassphraseGeneratorProps) {
  const { t } = useAppI18n()
  const [opts, setOpts] = React.useState<PassphraseGeneratorOptions>(DEFAULT_PASSPHRASE_OPTIONS)
  const [result, setResult] = React.useState(() => generatePassphrases(DEFAULT_PASSPHRASE_OPTIONS))
  const [copiedIdx, setCopiedIdx] = React.useState<number | null>(null)

  const updateOpts = (patch: Partial<PassphraseGeneratorOptions>) => {
    setOpts((prev) => {
      const next = { ...prev, ...patch }
      setResult(generatePassphrases(next))
      return next
    })
  }

  const regenerate = () => setResult(generatePassphrases(opts))

  const handleCopy = async (phrase: string, idx: number) => {
    if (onCopy) onCopy(phrase)
    else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(phrase)
    }
    setCopiedIdx(idx)
    setTimeout(() => setCopiedIdx(null), 1400)
  }

  return (
    <div className={compact ? "space-y-4 w-full" : "gap-6 grid w-full grid-cols-1 xl:grid-cols-12"}>
      <div className={compact ? "space-y-4" : "space-y-5 rounded-2xl p-5 border border-border bg-card xl:col-span-7"}>
        <div className="gap-3 flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-tight">{t("nav.passphraseGenerator")}</h2>
          <Tooltip>
            <TooltipTrigger>
              <Button type="button" variant="outline" size="s" onClick={regenerate}>
                <IconRefresh className="size-4" aria-hidden="true" />
                <span>{t("generator.regenerate")}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("generator.regenerate")}</TooltipContent>
          </Tooltip>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="pp-words">Word count (3–32)</Label>
            <Input
              id="pp-words"
              type="number"
              min={3}
              max={32}
              value={opts.words}
              onChange={(e) =>
                updateOpts({ words: Math.max(3, Math.min(32, Number(e.target.value) || 3)) })
              }
              className="w-20 h-8 text-center font-mono tabular-nums"
            />
          </div>
          <Slider
            min={3}
            max={32}
            step={1}
            value={[opts.words]}
            onValueChange={(v) => updateOpts({ words: Array.isArray(v) ? v[0]! : (v as number) })}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="pp-batch">Batch count (1–10)</Label>
            <span className="font-mono text-xs font-semibold tabular-nums">{opts.batch}</span>
          </div>
          <Slider
            id="pp-batch"
            min={1}
            max={10}
            step={1}
            value={[opts.batch]}
            onValueChange={(v) => updateOpts({ batch: Array.isArray(v) ? v[0]! : (v as number) })}
          />
        </div>

        <div className="gap-4 grid grid-cols-1 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Separator</Label>
            <Select value={opts.separator} onValueChange={(v) => updateOpts({ separator: v })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SEPARATORS.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Case style</Label>
            <Select
              value={opts.caseStyle}
              onValueChange={(v) => updateOpts({ caseStyle: v as PassphraseCaseStyle })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="lower">lowercase</SelectItem>
                <SelectItem value="upper">UPPERCASE</SelectItem>
                <SelectItem value="title">Title Case</SelectItem>
                <SelectItem value="camel">camelCase</SelectItem>
                <SelectItem value="random">Random Case</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {opts.separator === "__custom__" && (
          <div className="space-y-1.5">
            <Label htmlFor="pp-custom-sep">Custom separator</Label>
            <Input
              id="pp-custom-sep"
              value={opts.customSeparator}
              placeholder="e.g. :: or /"
              onChange={(e) => updateOpts({ customSeparator: e.target.value })}
              className="font-mono"
            />
          </div>
        )}

        <label className="gap-2 px-3 py-2.5 flex cursor-pointer items-center justify-between rounded-xl border border-border bg-surface/50 text-sm">
          <span>Include random number</span>
          <Switch
            checked={opts.includeNumbers}
            onCheckedChange={(checked) => updateOpts({ includeNumbers: Boolean(checked) })}
          />
        </label>
      </div>

      <div className={compact ? "space-y-3" : "space-y-4 rounded-2xl p-5 flex flex-col border border-border bg-card xl:col-span-5"}>
        <div className="flex items-center justify-between">
          <div className="gap-2 flex items-center">
            <IconTypography className="size-4 text-primary" aria-hidden="true" />
            <span className="text-sm font-semibold">Passphrase Output</span>
          </div>
          <Badge variant={result.entropyBits >= 60 ? "primary" : "secondary"}>
            ~{result.entropyBits} bits
          </Badge>
        </div>

        <ul className="space-y-2">
          {result.passphrases.map((phrase, idx) => (
            <li
              key={`${idx}-${phrase.slice(0, 8)}`}
              className="gap-2 rounded-xl px-3.5 py-3 flex items-center justify-between border border-border bg-surface/60"
            >
              <code className="min-w-0 flex-1 font-mono text-sm leading-relaxed break-words select-all">
                {phrase}
              </code>
              <div className="gap-1 flex shrink-0 items-center">
                {onUsePassphrase && idx === 0 && (
                  <Tooltip>
                    <TooltipTrigger>
                      <Button type="button" size="s" onClick={() => onUsePassphrase(phrase)}>
                        Use
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Use this passphrase</TooltipContent>
                  </Tooltip>
                )}
                <Tooltip>
                  <TooltipTrigger>
                    <Button
                      type="button"
                      variant="ghost"
                      size="s"
                      iconOnly
                      aria-label={copiedIdx === idx ? "Copied passphrase" : "Copy generated passphrase"}
                      onClick={() => void handleCopy(phrase, idx)}
                    >
                      {copiedIdx === idx ? (
                        <IconCheck className="size-4 text-primary" aria-hidden="true" />
                      ) : (
                        <IconCopy className="size-4" aria-hidden="true" />
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{copiedIdx === idx ? "Copied" : "Copy passphrase"}</TooltipContent>
                </Tooltip>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
