"use client"

import * as React from "react"
import {
  Button,
  Card,
  CardContent,
  CopyButton,
  IconRefresh,
  IconTypography,
  Input,
  Label,
  PasswordStrength,
  Slider,
  Switch,
} from "@NamelessLiberty/hephaestus"
import {
  BATCH_SIZES,
  DEFAULT_PASSPHRASE_OPTIONS,
  generatePassphrases,
  PASSPHRASE_SEPARATOR_PRESETS,
} from "../../crypto/generators"
import type { BatchSize, GeneratedSecretResult, PassphraseCasing, PassphraseGeneratorOptions } from "../../crypto/generators"

const EMPTY_RESULT: GeneratedSecretResult = {
  values: [],
  entropyBits: 0,
  strengthScore: 0,
  strengthLabel: "None",
}

export interface PassphraseGeneratorToolProps {
  onApply?: (passphrase: string) => void
  compact?: boolean
}

export function PassphraseGeneratorTool({ onApply, compact = false }: PassphraseGeneratorToolProps) {
  const [options, setOptions] = React.useState<PassphraseGeneratorOptions>({ ...DEFAULT_PASSPHRASE_OPTIONS })
  const [batchSize, setBatchSize] = React.useState<BatchSize>(1)
  const [seed, setSeed] = React.useState(0)
  const [result, setResult] = React.useState<GeneratedSecretResult>(EMPTY_RESULT)

  React.useEffect(() => {
    setResult(generatePassphrases(options, batchSize))
  }, [options, batchSize, seed])

  const update = <K extends keyof PassphraseGeneratorOptions>(key: K, val: PassphraseGeneratorOptions[K]) => {
    setOptions((prev) => ({ ...prev, [key]: val }))
  }

  return (
    <div className={compact ? "flex flex-col gap-4" : "mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6"}>
      <Card>
        <CardContent className="flex flex-col gap-3">
        <ul className="space-y-2" aria-label="Generated passphrases">
          {result.values.map((val, idx) => (
            <li key={`${idx}-${seed}`} className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <code className="min-w-0 flex-1 break-all font-mono text-sm select-all">{val}</code>
              <CopyButton value={val} aria-label={`Copy passphrase ${idx + 1}`} />
              {onApply && (
                <Button type="button" size="s" onClick={() => onApply(val)}>
                  Apply
                </Button>
              )}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5" role="group" aria-label="Batch size">
            {BATCH_SIZES.map((size) => (
              <Button
                key={size}
                type="button"
                size="s"
                variant={batchSize === size ? "primary" : "outline"}
                aria-pressed={batchSize === size}
                onClick={() => setBatchSize(size)}
              >
                {size}x
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {result.values.length > 1 && (
              <CopyButton value={result.values.join("\n")} label="Copy all" copiedLabel="Copied" variant="outline" size="s" />
            )}
            <Button type="button" variant="outline" size="s" onClick={() => setSeed((s) => s + 1)}>
              <IconRefresh className="size-4" aria-hidden="true" />
              Regenerate
            </Button>
          </div>
        </div>
        </CardContent>
      </Card>

      <PasswordStrength
        strengthLabel={result.strengthLabel}
        score={result.strengthScore}
        showRules={false}
      />

      <Card>
        <CardContent className="flex flex-col gap-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="pp-word-count">Word count</Label>
            <Input
              id="pp-word-count-num"
              type="number"
              min={3}
              max={32}
              value={options.wordCount}
              aria-label="Passphrase word count number"
              onChange={(e) => update("wordCount", Math.max(3, Math.min(32, Number(e.target.value) || 3)))}
              className="w-20"
            />
          </div>
          <Slider
            id="pp-word-count"
            min={3}
            max={32}
            step={1}
            value={[options.wordCount]}
            onValueChange={(vals) => update("wordCount", Array.isArray(vals) ? (vals[0] ?? 6) : Number(vals))}
          />
        </div>

        <div className="space-y-2">
          <Label>Separator</Label>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Separator presets">
            {PASSPHRASE_SEPARATOR_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                type="button"
                size="s"
                variant={options.separator === preset.value ? "primary" : "outline"}
                aria-pressed={options.separator === preset.value}
                onClick={() => update("separator", preset.value)}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <Input
            id="pp-custom-sep"
            value={options.separator}
            placeholder="Custom separator"
            aria-label="Custom separator"
            onChange={(e) => update("separator", e.target.value.slice(0, 8))}
          />
        </div>

        <div className="space-y-2">
          <Label>Casing</Label>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Word casing">
            {(
              [
                ["titlecase", "Titlecase"],
                ["lowercase", "lowercase"],
                ["uppercase", "UPPERCASE"],
              ] as const
            ).map(([val, label]) => (
              <Button
                key={val}
                type="button"
                size="s"
                variant={options.casing === val ? "primary" : "outline"}
                aria-pressed={options.casing === val}
                onClick={() => update("casing", val as PassphraseCasing)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
          <span>Include random number</span>
          <Switch checked={options.includeNumber} onCheckedChange={(c) => update("includeNumber", Boolean(c))} />
        </label>
        </CardContent>
      </Card>
    </div>
  )
}
