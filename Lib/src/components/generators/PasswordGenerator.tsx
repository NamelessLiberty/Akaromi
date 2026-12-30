"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Input,
  Label,
  Slider,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  IconCheck,
  IconCopy,
  IconDice,
  IconRefresh,
} from "@NamelessLiberty/hephaestus"
import {
  clampPasswordOptions,
  DEFAULT_PASSWORD_OPTIONS,
  generatePasswords,
  type PasswordGeneratorOptions,
} from "../../crypto/generators"
import { useAppI18n } from "../../i18n"

export interface PasswordGeneratorProps {
  compact?: boolean
  onUsePassword?: (password: string) => void
  onCopy?: (value: string) => void
}

export function PasswordGenerator({ compact = false, onUsePassword, onCopy }: PasswordGeneratorProps) {
  const { t } = useAppI18n()
  const [opts, setOpts] = React.useState<PasswordGeneratorOptions>(() => clampPasswordOptions(DEFAULT_PASSWORD_OPTIONS))
  const [result, setResult] = React.useState(() => generatePasswords(DEFAULT_PASSWORD_OPTIONS))
  const [copiedIdx, setCopiedIdx] = React.useState<number | null>(null)

  const updateOpts = React.useCallback((patch: Partial<PasswordGeneratorOptions>) => {
    setOpts((prev) => {
      const candidate: PasswordGeneratorOptions = { ...prev, ...patch }

      if (patch.length !== undefined && patch.length !== prev.length) {
        const nextLen = Math.max(8, Math.min(256, Math.floor(patch.length || 24)))
        const lettersOn = candidate.uppercase || candidate.lowercase

        if (nextLen > prev.length) {
          if (lettersOn && prev.maxLetters === prev.length && patch.maxLetters === undefined) {
            candidate.maxLetters = nextLen
          }
          if (candidate.numbers && prev.maxNumbers === prev.length && patch.maxNumbers === undefined) {
            candidate.maxNumbers = nextLen
          }
          if (candidate.symbols && prev.maxSymbols === prev.length && patch.maxSymbols === undefined) {
            candidate.maxSymbols = nextLen
          }

          const maxSum =
            (lettersOn ? candidate.maxLetters : 0) +
            (candidate.numbers ? candidate.maxNumbers : 0) +
            (candidate.symbols ? candidate.maxSymbols : 0) +
            (candidate.includeChars.length > 0 ? nextLen : 0)

          if (maxSum < nextLen) {
            if (lettersOn && patch.maxLetters === undefined) candidate.maxLetters = nextLen
            if (candidate.numbers && patch.maxNumbers === undefined) candidate.maxNumbers = nextLen
            if (candidate.symbols && patch.maxSymbols === undefined) candidate.maxSymbols = nextLen
          }
        }
      }

      const merged = clampPasswordOptions(candidate)
      setResult(generatePasswords(merged))
      return merged
    })
  }, [])

  const regenerate = React.useCallback(() => {
    setResult(generatePasswords(opts))
  }, [opts])

  const copyItem = async (pw: string, idx: number) => {
    if (onCopy) onCopy(pw)
    else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(pw)
    }
    setCopiedIdx(idx)
    setTimeout(() => setCopiedIdx(null), 1300)
  }

  const strengthLabel =
    result.entropyBits >= 100
      ? "Very strong"
      : result.entropyBits >= 72
        ? "Strong"
        : result.entropyBits >= 50
          ? "Moderate"
          : "Weak"

  return (
    <div className={compact ? "space-y-4 w-full" : "gap-6 grid w-full grid-cols-1 xl:grid-cols-12"}>
      {/* Controls */}
      <div className={compact ? "space-y-4" : "space-y-5 rounded-2xl p-5 border border-border bg-card xl:col-span-7"}>
        <div className="gap-3 flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-tight">{t("nav.passwordGenerator")}</h2>
          <Tooltip>
            <TooltipTrigger>
              <Button type="button" variant="outline" size="s" onClick={regenerate} className="active:scale-[0.97]">
                <IconRefresh className="size-4" aria-hidden="true" />
                <span>{t("generator.regenerate")}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("generator.regenerate")}</TooltipContent>
          </Tooltip>
        </div>

        {/* Length 8-256 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="pw-len">Length</Label>
            <div className="gap-2 flex items-center">
              <Input
                id="pw-len"
                type="number"
                min={8}
                max={256}
                value={opts.length}
                onChange={(e) => updateOpts({ length: Number(e.target.value) })}
                className="w-20 h-8 text-center font-mono tabular-nums"
              />
            </div>
          </div>
          <Slider
            min={8}
            max={256}
            step={1}
            value={[opts.length]}
            onValueChange={(v) => updateOpts({ length: Array.isArray(v) ? v[0]! : (v as number) })}
          />
          <div className="text-[11px] text-muted-foreground flex justify-between font-mono">
            <span>8</span>
            <span>64</span>
            <span>128</span>
            <span>256</span>
          </div>
        </div>

        {/* Batch 1-10 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="pw-batch">Batch count (1–10)</Label>
            <span className="font-mono text-xs font-semibold tabular-nums">{opts.batch}</span>
          </div>
          <Slider
            id="pw-batch"
            min={1}
            max={10}
            step={1}
            value={[opts.batch]}
            onValueChange={(v) => updateOpts({ batch: Array.isArray(v) ? v[0]! : (v as number) })}
          />
        </div>

        {/* Character toggles */}
        <div className="gap-3 grid grid-cols-2 sm:grid-cols-3">
          {(
            [
              ["uppercase", "Uppercase (A–Z)"],
              ["lowercase", "Lowercase (a–z)"],
              ["numbers", "Numbers (0–9)"],
              ["symbols", "Symbols (!@#…)"],
              ["avoidAmbiguous", "Avoid ambiguous"],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="gap-2 px-3 py-2.5 flex cursor-pointer items-center justify-between rounded-xl border border-border bg-surface/50 text-xs font-medium"
            >
              <span>{label}</span>
              <Switch
                checked={opts[key]}
                onCheckedChange={(checked) => updateOpts({ [key]: Boolean(checked) })}
              />
            </label>
          ))}
        </div>

        {/* Min / Max constraints */}
        <div className="gap-3 grid grid-cols-1 sm:grid-cols-3">
          {(
            [
              ["Letters", "minLetters", "maxLetters", opts.uppercase || opts.lowercase],
              ["Numbers", "minNumbers", "maxNumbers", opts.numbers],
              ["Symbols", "minSymbols", "maxSymbols", opts.symbols],
            ] as const
          ).map(([label, minKey, maxKey, enabled]) => (
            <div key={label} className="space-y-2 rounded-xl p-3 border border-border bg-surface/40">
              <div className="text-xs font-semibold">{label} bounds</div>
              <div className="gap-2 grid grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">Min</Label>
                  <Input
                    type="number"
                    min={0}
                    max={opts[maxKey]}
                    disabled={!enabled}
                    value={opts[minKey]}
                    onChange={(e) => updateOpts({ [minKey]: Number(e.target.value) })}
                    className="h-8 font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">Max</Label>
                  <Input
                    type="number"
                    min={opts[minKey]}
                    max={opts.length}
                    disabled={!enabled}
                    value={opts[maxKey]}
                    onChange={(e) => updateOpts({ [maxKey]: Number(e.target.value) })}
                    className="h-8 font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Include / Exclude characters */}
        <div className="gap-3 grid grid-cols-1 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pw-include">Include characters</Label>
            <Input
              id="pw-include"
              placeholder="e.g. _-@"
              value={opts.includeChars}
              onChange={(e) => updateOpts({ includeChars: e.target.value })}
              className="font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw-exclude">Exclude characters</Label>
            <Input
              id="pw-exclude"
              placeholder="e.g. 0O1lI"
              value={opts.excludeChars}
              onChange={(e) => updateOpts({ excludeChars: e.target.value })}
              className="font-mono"
            />
          </div>
        </div>
      </div>

      {/* Output */}
      <div className={compact ? "space-y-3" : "space-y-4 rounded-2xl p-5 flex flex-col border border-border bg-card xl:col-span-5"}>
        <div className="gap-2 flex items-center justify-between">
          <div className="gap-2 flex items-center">
            <IconDice className="size-4 text-primary" aria-hidden="true" />
            <span className="text-sm font-semibold">Generated Output</span>
          </div>
          <Badge variant={result.entropyBits >= 72 ? "primary" : "secondary"}>
            {strengthLabel} · ~{result.entropyBits} bits
          </Badge>
        </div>

        {result.error ? (
          <div role="alert" className="rounded-xl p-3 text-xs border border-destructive/40 bg-destructive/10 text-destructive">
            {result.error}
          </div>
        ) : (
          <ul className="space-y-2">
            {result.passwords.map((pw, idx) => (
              <li
                key={`${idx}-${pw.slice(0, 8)}`}
                className="gap-2 rounded-xl px-3 py-2.5 flex items-center justify-between border border-border bg-surface/60"
              >
                <code className="min-w-0 font-mono text-sm break-all select-all flex-1">{pw}</code>
                <div className="gap-1 flex shrink-0 items-center">
                  {onUsePassword && idx === 0 && (
                    <Tooltip>
                      <TooltipTrigger>
                        <Button type="button" size="s" onClick={() => onUsePassword(pw)}>
                          Use
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Use this password</TooltipContent>
                    </Tooltip>
                  )}
                  <Tooltip>
                    <TooltipTrigger>
                      <Button
                        type="button"
                        variant="ghost"
                        size="s"
                        iconOnly
                        aria-label={copiedIdx === idx ? "Copied password" : "Copy generated password"}
                        onClick={() => void copyItem(pw, idx)}
                      >
                        {copiedIdx === idx ? (
                          <IconCheck className="size-4 text-primary" aria-hidden="true" />
                        ) : (
                          <IconCopy className="size-4" aria-hidden="true" />
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{copiedIdx === idx ? "Copied" : "Copy password"}</TooltipContent>
                  </Tooltip>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
