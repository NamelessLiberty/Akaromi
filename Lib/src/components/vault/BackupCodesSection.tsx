"use client"

import * as React from "react"
import {
  Button,
  CopyButton,
  IconCheck,
  IconPlus,
  IconTrash,
  RedactedBlock,
  Textarea,
} from "@NamelessLiberty/hephaestus"
import type { PasswordMaskStyle } from "@NamelessLiberty/hephaestus"
import { generateId } from "../../crypto/csprng"
import type { BackupCodeEntry } from "../../vault/types"

export interface BackupCodesSectionProps {
  codes: readonly BackupCodeEntry[]
  maskStyle: PasswordMaskStyle
  fixedMaskLength: number
  editable?: boolean
  onChange?: (next: BackupCodeEntry[]) => void
  onCopy?: (code: string, label: string) => void
}

export function BackupCodesSection({
  codes,
  maskStyle,
  fixedMaskLength,
  editable = false,
  onChange,
  onCopy,
}: BackupCodesSectionProps) {
  const [bulkInput, setBulkInput] = React.useState("")

  const handleBulkAdd = () => {
    if (!onChange || !bulkInput.trim()) return
    const parsed = bulkInput
      .split(/[\r\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 100)
      .map((code) => ({ id: generateId("bc"), code, used: false }))
    onChange([...codes, ...parsed])
    setBulkInput("")
  }

  const toggleUsed = (id: string) => {
    onChange?.(codes.map((c) => (c.id === id ? { ...c, used: !c.used } : c)))
  }

  const removeCode = (id: string) => {
    onChange?.(codes.filter((c) => c.id !== id))
  }

  return (
    <div className="flex flex-col gap-3">
      <span className="text-sm font-medium">Backup codes</span>

      {editable && (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3">
          <Textarea
            rows={3}
            value={bulkInput}
            placeholder="Paste one or more backup codes (one per line or comma-separated)..."
            aria-label="Add backup codes"
            onChange={(e) => setBulkInput(e.target.value)}
          />
          <div>
            <Button type="button" variant="outline" size="s" onClick={handleBulkAdd}>
              <IconPlus className="size-4" aria-hidden="true" />
              Add code(s)
            </Button>
          </div>
        </div>
      )}

      {codes.length === 0 ? (
        <p className="text-xs text-muted-foreground">No backup codes saved.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {codes.map((entry, idx) => (
            <li key={entry.id} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <RedactedBlock
                  maskStyle={maskStyle}
                  fixedMaskLength={fixedMaskLength}
                  rehideOnBlur
                  label={`Backup code ${idx + 1}`}
                  className={entry.used ? "opacity-55" : ""}
                >
                  <code className={`font-mono text-sm select-all ${entry.used ? "line-through text-muted-foreground" : ""}`}>
                    {entry.code}
                  </code>
                </RedactedBlock>
              </div>
              <CopyButton value={entry.code} size="s" aria-label={`Copy backup code ${idx + 1}`} onCopy={(v) => onCopy?.(v, "Backup code")} />
              {onChange && (
                <Button
                  type="button"
                  variant={entry.used ? "primary" : "outline"}
                  size="s"
                  onClick={() => toggleUsed(entry.id)}
                  aria-pressed={entry.used}
                >
                  <IconCheck className="size-3.5" aria-hidden="true" />
                  {entry.used ? "Used" : "Mark used"}
                </Button>
              )}
              {editable && (
                <Button
                  type="button"
                  variant="ghost"
                  size="s"
                  iconOnly
                  aria-label={`Delete backup code ${idx + 1}`}
                  onClick={() => removeCode(entry.id)}
                >
                  <IconTrash className="size-4 text-destructive" aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
