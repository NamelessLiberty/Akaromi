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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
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
              <li key={pk.credentialId} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm">
                <span className="truncate font-medium">{displayName}</span>
                {editable && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="s"
                    iconOnly
                    aria-label={`Remove ${displayName} passkey`}
                    onClick={() => handleRemove(pk.credentialId)}
                  >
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
