"use client"

import * as React from "react"
import {
  Button,
  CopyButton,
  IconDownload,
  IconShieldCheck,
  IconTerminal2,
  Input,
  Label,
  PasswordInput,
  Textarea,
  toast,
} from "@NamelessLiberty/hephaestus"
import { generateSshKeypair } from "../../crypto/keys"
import type { GeneratedSshKeypair, SshAlgorithm } from "../../crypto/keys"

function downloadFile(name: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export interface SshKeyGenToolProps {
  onSaveToVault?: (key: GeneratedSshKeypair) => Promise<void>
}

export function SshKeyGenTool({ onSaveToVault }: SshKeyGenToolProps) {
  const [algorithm, setAlgorithm] = React.useState<SshAlgorithm>("ED25519")
  const [comment, setComment] = React.useState("user@akaromi")
  const [passphrase, setPassphrase] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [result, setResult] = React.useState<GeneratedSshKeypair | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  const handleGenerate = async () => {
    setLoading(true)
    setError(null)
    try {
      setResult(await generateSshKeypair(algorithm, comment, passphrase || undefined))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate SSH keypair.")
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async () => {
    if (!result || !onSaveToVault) return
    setSaving(true)
    try {
      await onSaveToVault(result)
      toast.success("SSH key saved to vault")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save SSH key")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="space-y-1.5">
          <Label>Algorithm</Label>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ED25519", "Ed25519"],
                ["RSA_2048", "RSA-2048"],
                ["RSA_4096", "RSA-4096"],
              ] as const
            ).map(([val, label]) => (
              <Button key={val} type="button" size="s" variant={algorithm === val ? "primary" : "outline"} onClick={() => setAlgorithm(val)}>
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ssh-comment">Comment</Label>
            <Input id="ssh-comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="user@host" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ssh-pass">Optional passphrase</Label>
            <PasswordInput id="ssh-pass" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="Encrypt private key" />
          </div>
        </div>

        <Button type="button" onClick={handleGenerate} disabled={loading}>
          {loading ? "Generating..." : "Generate SSH keypair"}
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
            <span className="font-mono break-all">SHA-256: {result.fingerprintSha256}</span>
            <div className="flex gap-1.5">
              <CopyButton value={result.fingerprintSha256} size="s" />
              {onSaveToVault && (
                <Button type="button" size="s" onClick={handleSave} disabled={saving}>
                  <IconShieldCheck className="size-4" aria-hidden="true" />
                  {saving ? "Saving..." : "Save to SSH Vault"}
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="ssh-pub">Public key (OpenSSH)</Label>
              <div className="flex gap-1.5">
                <CopyButton value={result.publicKeyOpenSsh} size="s" label="Copy" copiedLabel="Copied" />
                <Button type="button" variant="outline" size="s" onClick={() => downloadFile(`id_${result.algorithm.toLowerCase()}.pub`, result.publicKeyOpenSsh)}>
                  <IconDownload className="size-4" aria-hidden="true" />
                  Download
                </Button>
              </div>
            </div>
            <Textarea id="ssh-pub" rows={4} readOnly value={result.publicKeyOpenSsh} className="font-mono text-xs" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="ssh-priv">Private key</Label>
              <div className="flex gap-1.5">
                <CopyButton value={result.privateKeyPem} size="s" label="Copy" copiedLabel="Copied" />
                <Button type="button" variant="outline" size="s" onClick={() => downloadFile(`id_${result.algorithm.toLowerCase()}`, result.privateKeyPem)}>
                  <IconDownload className="size-4" aria-hidden="true" />
                  Download
                </Button>
              </div>
            </div>
            <Textarea id="ssh-priv" rows={8} readOnly value={result.privateKeyPem} className="font-mono text-xs" />
          </div>
        </div>
      )}
    </div>
  )
}
