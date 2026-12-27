"use client"

import * as React from "react"
import { hmac } from "@noble/hashes/hmac.js"
import { sha1 } from "@noble/hashes/legacy.js"
import { sha256, sha512 } from "@noble/hashes/sha2.js"
import { CopyButton, IconHash, Label, PasswordInput, Textarea } from "@NamelessLiberty/hephaestus"
import { bytesToHex } from "../../crypto/csprng"

export function HashTool() {
  const [input, setInput] = React.useState("")
  const [secretKey, setSecretKey] = React.useState("")

  const hashes = React.useMemo(() => {
    if (!input) return []
    const data = new TextEncoder().encode(input)
    const key = secretKey ? new TextEncoder().encode(secretKey) : null
    return [
      { label: key ? "HMAC-SHA-1" : "SHA-1 (legacy)", value: bytesToHex(key ? hmac(sha1, key, data) : sha1(data)) },
      { label: key ? "HMAC-SHA-256" : "SHA-256", value: bytesToHex(key ? hmac(sha256, key, data) : sha256(data)) },
      { label: key ? "HMAC-SHA-512" : "SHA-512", value: bytesToHex(key ? hmac(sha512, key, data) : sha512(data)) },
    ]
  }, [input, secretKey])

  return (
    <div className="max-w-3xl gap-6 p-4 md:p-6 mx-auto flex w-full flex-col">
      <div className="gap-4 bg-card p-4 flex flex-col rounded-lg border border-border">
        <div className="space-y-1.5">
          <Label htmlFor="hash-input">Input text</Label>
          <Textarea id="hash-input" rows={4} value={input} placeholder="Enter text to hash..." onChange={(e) => setInput(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="hash-hmac-key">Optional HMAC secret key</Label>
          <PasswordInput id="hash-hmac-key" value={secretKey} placeholder="Leave empty for plain digest" onChange={(e) => setSecretKey(e.target.value)} />
        </div>
      </div>

      {hashes.length > 0 && (
        <ul className="space-y-2">
          {hashes.map((h) => (
            <li key={h.label} className="space-y-1 bg-card p-3 rounded-lg border border-border">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-muted-foreground">{h.label}</span>
                <CopyButton value={h.value} size="s" />
              </div>
              <code className="text-xs block font-mono break-all select-all">{h.value}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
