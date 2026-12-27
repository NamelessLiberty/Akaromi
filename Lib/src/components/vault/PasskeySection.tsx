"use client"

import * as React from "react"
import { Button, IconFingerprint, IconTrash } from "@NamelessLiberty/hephaestus"
import type { PasskeyRecord } from "../../vault/types"

export interface PasskeySectionProps {
  cipherId?: string
  passkeys: readonly PasskeyRecord[]
  editable?: boolean
  onChange?: (next: PasskeyRecord[]) => void
}

export function PasskeySection({ passkeys, editable = false, onChange }: PasskeySectionProps) {
  const handleRemove = (credId: string) => {
    onChange?.(passkeys.filter((p) => p.credentialId !== credId))
  }

  return (
    <div className="space-y-3">
      <div className="gap-2 flex flex-wrap items-center justify-between">
        <div className="gap-2 text-sm font-medium flex items-center">
          <IconFingerprint className="size-4 text-primary" aria-hidden="true" />
          <span>Passkeys</span>
        </div>
      </div>

      {passkeys.length === 0 ? (
        <p className="text-xs text-muted-foreground">No passkeys attached to this item.</p>
      ) : (
        <ul className="space-y-2">
          {passkeys.map((pk) => {
            const displayName = pk.rpName || pk.rpId
            return (
              <li key={pk.credentialId} className="gap-2 bg-card px-3 py-2 text-sm flex items-center justify-between rounded-lg border border-border">
                <span className="font-medium truncate">{displayName}</span>
                {editable && (
                  <Button type="button" variant="ghost" size="s" iconOnly aria-label={`Remove ${displayName} passkey`} onClick={() => handleRemove(pk.credentialId)}>
                    <IconTrash className="size-4 text-destructive" aria-hidden="true" />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
