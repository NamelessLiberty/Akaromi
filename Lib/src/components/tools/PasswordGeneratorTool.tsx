"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CopyButton,
  IconDice,
  IconRefresh,
  Input,
  Label,
  PasswordStrength,
  Slider,
  Switch,
} from "@NamelessLiberty/hephaestus"
import {
  BATCH_SIZES,
  DEFAULT_PASSWORD_OPTIONS,
  generatePasswords,
} from "../../crypto/generators"
import type { BatchSize, GeneratedSecretResult, PasswordGeneratorOptions } from "../../crypto/generators"

const EMPTY_RESULT: GeneratedSecretResult = {
  values: [],
  entropyBits: 0,
  strengthScore: 0,
  strengthLabel: "None",
}

export interface PasswordGeneratorToolProps {
  /** Called when the user clicks "Use" / "Apply" on a generated password (used inside Item modal). */
  onApply?: (password: string) => void
  /** Compact layout when rendered inside a dialog modal. */
  compact?: boolean
}

export function PasswordGeneratorTool({ onApply, compact = false }: PasswordGeneratorToolProps) {
  const [options, setOptions] = React.useState<PasswordGeneratorOptions>({ ...DEFAULT_PASSWORD_OPTIONS })
  const [batchSize, setBatchSize] = React.useState<BatchSize>(1)
  const [seed, setSeed] = React.useState(0)
  const [result, setResult] = React.useState<GeneratedSecretResult>(EMPTY_RESULT)

  React.useEffect(() => {
    setResult(generatePasswords(options, batchSize))
  }, [options, batchSize, seed])

  const update = <K extends keyof PasswordGeneratorOptions>(key: K, val: PasswordGeneratorOptions[K]) => {
    setOptions((prev) => ({ ...prev, [key]: val }))
  }

  const regenerate = () => setSeed((s) => s + 1)
  const hasCustomPool = options.includeChars.length > 0

  return (
    <div className={compact ? "flex flex-col gap-4" : "mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6"}>
      <Card>
        <CardContent className="flex flex-col gap-3">
        {result.error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {result.error}
          </p>
        ) : (
          <ul className="space-y-2" aria-label="Generated passwords">
            {result.values.map((val, idx) => (
              <li key={`${idx}-${seed}`} className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
                <code className="min-w-0 flex-1 break-all font-mono text-sm select-all">{val}</code>
                <CopyButton value={val} aria-label={`Copy password ${idx + 1}`} />
                {onApply && (
                  <Button type="button" size="s" onClick={() => onApply(val)}>
                    Apply
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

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
            <Button type="button" variant="outline" size="s" onClick={regenerate}>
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

      {result.clampedNotice && (
        <p role="status" className="text-xs text-warning">
          {result.clampedNotice}
        </p>
      )}

      <Card>
        <CardContent className="flex flex-col gap-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="pwd-gen-length">Length</Label>
            <Input
              id="pwd-gen-length-num"
              type="number"
              min={8}
              max={256}
              value={options.length}
              aria-label="Password length number"
              onChange={(e) => update("length", Math.max(8, Math.min(256, Number(e.target.value) || 8)))}
              className="w-20"
            />
          </div>
          <Slider
            id="pwd-gen-length"
            min={8}
            max={256}
            step={1}
            value={[options.length]}
            onValueChange={(vals) => update("length", Array.isArray(vals) ? (vals[0] ?? 20) : Number(vals))}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pwd-gen-min-num">Min numbers</Label>
            <Input
              id="pwd-gen-min-num"
              type="number"
              min={0}
              max={options.length}
              value={options.minNumbers}
              onChange={(e) => update("minNumbers", Math.max(0, Math.min(options.length, Number(e.target.value) || 0)))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pwd-gen-min-sym">Min symbols</Label>
            <Input
              id="pwd-gen-min-sym"
              type="number"
              min={0}
              max={options.length}
              value={options.minSymbols}
              onChange={(e) => update("minSymbols", Math.max(0, Math.min(options.length, Number(e.target.value) || 0)))}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(
            [
              ["uppercase", "Uppercase (A-Z)"],
              ["lowercase", "Lowercase (a-z)"],
              ["numbers", "Numbers (0-9)"],
              ["symbols", "Symbols (!@#$...)"],
              ["avoidAmbiguous", "Avoid ambiguous (0 O o 1 l I |)"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
              <span className={hasCustomPool && key !== "avoidAmbiguous" ? "text-muted-foreground" : ""}>{label}</span>
              <Switch
                checked={options[key]}
                disabled={hasCustomPool && key !== "avoidAmbiguous"}
                onCheckedChange={(checked) => update(key, Boolean(checked))}
              />
            </label>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pwd-gen-exclude">Exclude characters</Label>
            <Input
              id="pwd-gen-exclude"
              value={options.excludeChars}
              placeholder="e.g. {}[]\"
              onChange={(e) => update("excludeChars", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Label htmlFor="pwd-gen-include">Include characters</Label>
              {hasCustomPool && <Badge variant="info">Exclusive pool</Badge>}
            </div>
            <Input
              id="pwd-gen-include"
              value={options.includeChars}
              placeholder="Empty = use default sets"
              onChange={(e) => update("includeChars", e.target.value)}
            />
          </div>
        </div>
        </CardContent>
      </Card>
    </div>
  )
}
