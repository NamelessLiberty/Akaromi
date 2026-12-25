"use client"

import * as React from "react"
import {
  Button,
  CopyButton,
  IconCertificate,
  IconDownload,
  Label,
  PasswordInput,
  Textarea,
} from "@NamelessLiberty/hephaestus"
import { generateRsaKeypair } from "../../crypto/keys"
import type { GeneratedRsaKeypair, RsaBitLength } from "../../crypto/keys"

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function RsaKeyGenTool() {
  const [bits, setBits] = React.useState<RsaBitLength>(2048)
  const [format, setFormat] = React.useState<"pem" | "jwk">("pem")
  const [passphrase, setPassphrase] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [result, setResult] = React.useState<GeneratedRsaKeypair | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  const handleGenerate = async () => {
    setLoading(true)
    setError(null)
    try {
      const generated = await generateRsaKeypair(bits, format === "pem" ? passphrase || undefined : undefined)
      setResult(generated)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate RSA keypair.")
    } finally {
      setLoading(false)
    }
  }

  const privateJwkUnavailable = Boolean(result && format === "jwk" && (result.encrypted || !result.privateKeyJwk))
  const publicText = result
    ? format === "pem"
      ? result.publicKeyPem
      : JSON.stringify(result.publicKeyJwk, null, 2)
    : ""
  const privateText = result
    ? format === "pem"
      ? result.privateKeyPem
      : result.privateKeyJwk
        ? JSON.stringify(result.privateKeyJwk, null, 2)
        : ""
    : ""

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="space-y-1.5">
            <Label>Key size</Label>
            <div className="flex gap-1.5">
              {([2048, 3072, 4096] as const).map((b) => (
                <Button key={b} type="button" size="s" variant={bits === b ? "primary" : "outline"} onClick={() => setBits(b)}>
                  {b}-bit
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Export format</Label>
            <div className="flex gap-1.5">
              {(["pem", "jwk"] as const).map((f) => (
                <Button
                  key={f}
                  type="button"
                  size="s"
                  variant={format === f ? "primary" : "outline"}
                  onClick={() => {
                    setFormat(f)
                    if (f === "jwk") setPassphrase("")
                  }}
                >
                  {f.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="rsa-passphrase">
            Optional private key passphrase (AES-256-GCM PEM envelope)
          </Label>
          <PasswordInput
            id="rsa-passphrase"
            value={format === "jwk" ? "" : passphrase}
            disabled={format === "jwk"}
            placeholder={format === "jwk" ? "Unavailable for JWK export (switch to PEM)" : "Leave empty for unencrypted PEM"}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          {format === "jwk" && (
            <p className="text-xs text-muted-foreground">
              Passphrase encryption applies to PEM export only. Switch to PEM to encrypt the private key.
            </p>
          )}
        </div>

        <Button type="button" onClick={handleGenerate} disabled={loading}>
          {loading ? "Generating..." : `Generate RSA-${bits} keypair`}
        </Button>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        )}
      </div>

      {result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
            <span className="font-mono break-all">Fingerprint: {result.fingerprintSha256}</span>
            <CopyButton value={result.fingerprintSha256} size="s" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="rsa-pub">Public key</Label>
              <div className="flex gap-1.5">
                <CopyButton value={publicText} size="s" label="Copy" copiedLabel="Copied" />
                <Button type="button" variant="outline" size="s" onClick={() => downloadText(`rsa-${result.bits}.pub.${format}`, publicText)}>
                  <IconDownload className="size-4" aria-hidden="true" />
                  Download
                </Button>
              </div>
            </div>
            <Textarea id="rsa-pub" rows={6} readOnly value={publicText} className="font-mono text-xs" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="rsa-priv">Private key</Label>
              <div className="flex gap-1.5">
                {privateJwkUnavailable ? (
                  <Button type="button" variant="outline" size="s" disabled>
                    Copy
                  </Button>
                ) : (
                  <CopyButton value={privateText} size="s" label="Copy" copiedLabel="Copied" />
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="s"
                  disabled={privateJwkUnavailable}
                  onClick={() => downloadText(`rsa-${result.bits}.priv.${format}`, privateText)}
                >
                  <IconDownload className="size-4" aria-hidden="true" />
                  Download
                </Button>
              </div>
            </div>
            {privateJwkUnavailable ? (
              <div
                role="alert"
                className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground"
              >
                JWK export is disabled for passphrase-encrypted keys. Switch to PEM to export the encrypted private key,
                or regenerate without a passphrase to export a plaintext JWK.
              </div>
            ) : (
              <Textarea id="rsa-priv" rows={8} readOnly value={privateText} className="font-mono text-xs" />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
