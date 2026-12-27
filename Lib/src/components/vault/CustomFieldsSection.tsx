"use client"

import * as React from "react"
import { Button, CopyButton, IconPlus, IconTrash, Input, Label, RedactedBlock, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea } from "@NamelessLiberty/hephaestus"
import type { PasswordMaskStyle } from "@NamelessLiberty/hephaestus"
import { generateId } from "../../crypto/csprng"
import { CUSTOM_FIELD_TYPES } from "../../vault/types"
import type { CustomField, CustomFieldType } from "../../vault/types"

export function CustomFieldsEditor({ fields, onChange }: { fields: readonly CustomField[]; onChange: (next: CustomField[]) => void }) {
  const addField = () => {
    onChange([...fields, { id: generateId("cf"), name: "", type: "text", value: "" }])
  }

  const updateField = (id: string, patch: Partial<CustomField>) => {
    onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)))
  }

  const removeField = (id: string) => {
    onChange(fields.filter((f) => f.id !== id))
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label>Custom fields</Label>
        <Button type="button" variant="outline" size="s" onClick={addField}>
          <IconPlus className="size-4" aria-hidden="true" />
          Add field
        </Button>
      </div>

      {fields.map((field) => (
        <div key={field.id} className="space-y-2 p-3 rounded-lg border border-border bg-muted/20">
          <div className="gap-2 flex flex-wrap items-center">
            <Input className="min-w-36 flex-1" placeholder="Field name" aria-label="Custom field name" value={field.name} onChange={(e) => updateField(field.id, { name: e.target.value })} />
            <Select value={field.type} onValueChange={(t) => updateField(field.id, { type: t as CustomFieldType, value: t === "boolean" ? "false" : field.value })}>
              <SelectTrigger className="w-40" aria-label="Custom field type">
                <SelectValue>{CUSTOM_FIELD_TYPES.find((opt) => opt.value === field.type)?.label ?? field.type}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {CUSTOM_FIELD_TYPES.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="ghost" size="s" iconOnly aria-label={`Remove field ${field.name || "custom field"}`} onClick={() => removeField(field.id)}>
              <IconTrash className="size-4 text-destructive" aria-hidden="true" />
            </Button>
          </div>

          {field.type === "multiline" || field.type === "json" ? (
            <Textarea
              rows={3}
              className={field.type === "json" ? "text-xs font-mono" : ""}
              placeholder={field.type === "json" ? '{"key": "value"}' : "Value..."}
              value={field.value}
              onChange={(e) => updateField(field.id, { value: e.target.value })}
            />
          ) : field.type === "boolean" ? (
            <label className="gap-2 text-sm flex items-center">
              <Switch checked={field.value === "true"} onCheckedChange={(c) => updateField(field.id, { value: c ? "true" : "false" })} />
              <span>{field.value === "true" ? "True" : "False"}</span>
            </label>
          ) : (
            <Input
              type={field.type === "hidden" ? "password" : field.type === "number" ? "number" : field.type === "date" ? "date" : field.type === "email" ? "email" : field.type === "url" ? "url" : "text"}
              placeholder="Value..."
              value={field.value}
              onChange={(e) => updateField(field.id, { value: e.target.value })}
            />
          )}
        </div>
      ))}
    </div>
  )
}

export function CustomFieldsViewer({ fields, maskStyle, fixedMaskLength, onCopy }: { fields: readonly CustomField[]; maskStyle: PasswordMaskStyle; fixedMaskLength: number; onCopy?: (val: string, label: string) => void }) {
  if (fields.length === 0) return null
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Custom fields</h3>
      <ul className="space-y-2">
        {fields.map((field) => (
          <li key={field.id} className="space-y-1">
            <div className="gap-2 flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">{field.name || "Untitled field"}</span>
              {field.value && <CopyButton value={field.value} size="s" aria-label={`Copy ${field.name || "field"}`} onCopy={(v) => onCopy?.(v, field.name || "Field")} />}
            </div>
            {field.type === "hidden" ? (
              <RedactedBlock maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} rehideOnBlur label={field.name || "Hidden field"}>
                <code className="text-sm font-mono break-all select-all">{field.value}</code>
              </RedactedBlock>
            ) : field.type === "json" ? (
              <pre className="p-2.5 text-xs overflow-x-auto rounded-lg border border-border bg-muted/40 font-mono select-all">{field.value}</pre>
            ) : field.type === "boolean" ? (
              <p className="bg-card px-3 py-2 text-sm rounded-lg border border-border">{field.value === "true" ? "True" : "False"}</p>
            ) : (
              <p className="bg-card px-3 py-2 text-sm rounded-lg border border-border break-all whitespace-pre-wrap select-all">{field.value || "—"}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
