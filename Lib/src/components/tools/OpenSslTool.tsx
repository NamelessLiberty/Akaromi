"use client"

import * as React from "react"
import {
  Badge,
  Button,
  CopyButton,
  IconLock,
  Input,
  Label,
  Textarea,
} from "@NamelessLiberty/hephaestus"
import { OPENSSL_PRESETS } from "../../vault/openssl"
import type { OpenSslPresetId } from "../../vault/openssl"

export function OpenSslTool() {
  const [selectedId, setSelectedId] = React.useState<OpenSslPresetId>(OPENSSL_PRESETS[0]!.id)
  const [values, setValues] = React.useState<Record<string, string>>({})

  const preset = OPENSSL_PRESETS.find((p) => p.id === selectedId) ?? OPENSSL_PRESETS[0]!

  const command = React.useMemo(() => {
    const merged: Record<string, string> = {}
    for (const f of preset.fields) {
      merged[f.key] = values[f.key] ?? f.defaultValue
    }
    return preset.build(merged)
  }, [preset, values])

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="OpenSSL presets">
        {OPENSSL_PRESETS.map((p) => (
          <Button
            key={p.id}
            type="button"
            variant={selectedId === p.id ? "primary" : "outline"}
            onClick={() => {
              setSelectedId(p.id)
              setValues({})
            }}
            className="h-auto flex-col items-start gap-1 p-3 text-start"
          >
            <Badge variant={selectedId === p.id ? "secondary" : "outline"}>{p.category}</Badge>
            <span className="text-sm font-medium">{p.label}</span>
          </Button>
        ))}
      </div>

      <div className="space-y-4 rounded-lg border border-border bg-card p-4">
        <p className="text-sm text-muted-foreground">{preset.description}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {preset.fields.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <Label htmlFor={`openssl-${f.key}`}>{f.label}</Label>
              <Input
                id={`openssl-${f.key}`}
                value={values[f.key] ?? f.defaultValue}
                placeholder={f.placeholder ?? f.defaultValue}
                onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="openssl-cmd">Generated command</Label>
          <CopyButton value={command} label="Copy command" copiedLabel="Copied" size="s" />
        </div>
        <Textarea id="openssl-cmd" rows={4} readOnly value={command} className="font-mono text-xs" />
      </div>
    </div>
  )
}
