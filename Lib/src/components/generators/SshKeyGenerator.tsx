"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  IconCheck,
  IconCopy,
  IconDownload,
  IconTerminal2,
  IconVault,
} from "@NamelessLiberty/hephaestus"
import {
  generateSshKeyPair,
  type GeneratedKeyPairResult,
  type SshAlgorithm,
} from "../../crypto/generators"
import type { DecryptedKeyData } from "../../types"
import { useAppI18n } from "../../i18n"

export interface SshKeyGeneratorProps {
  onSaveToVault?: (title: string, data: DecryptedKeyData) => Promise<void>
  onCopy?: (value: string) => void
}

function downloadText(fileName: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}

export function SshKeyGenerator({ onSaveToVault, onCopy }: SshKeyGeneratorProps) {
  const { t } = useAppI18n()
  const [algorithm, setAlgorithm] = React.useState<SshAlgorithm>("ED25519")
  const [comment, setComment] = React.useState("akaromi@homelab")
  const [passphrase, setPassphrase] = React.useState("")
  const [generating, setGenerating] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [saved, setSaved] = React.useState(false)
  const [result, setResult] = React.useState<GeneratedKeyPairResult | null>(null)
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null)

  const handleGenerate = async () => {
    setGenerating(true)
    setSaved(false)
    try {
      const next = await generateSshKeyPair({
        algorithm,
        comment: comment.trim() || "akaromi@homelab",
        passphrase: passphrase || undefined,
      })
      setResult(next)
    } finally {
      setGenerating(false)
    }
  }

  const copyField = async (label: string, val: string) => {
    if (onCopy) onCopy(val)
    else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(val)
    }
    setCopiedKey(label)
    setTimeout(() => setCopiedKey(null), 1400)
  }

  const handleSave = async () => {
    if (!result || !onSaveToVault) return
    setSaving(true)
    try {
      await onSaveToVault(comment.trim() || `SSH ${algorithm} Key`, {
        itemType: "key",
        keySubtype: "SSH",
        algorithm: result.algorithm,
        publicKey: result.publicKey,
        privateKey: result.privateKeyPem,
        passphrase: passphrase || undefined,
        fingerprint: result.fingerprint,
        comment: result.comment,
      })
      setSaved(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="gap-6 grid w-full grid-cols-1 xl:grid-cols-12">
      <div className="space-y-5 rounded-2xl p-5 border border-border bg-card xl:col-span-4">
        <div className="gap-2.5 flex items-center">
          <IconTerminal2 className="size-5 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold tracking-tight">{t("nav.ssh")}</h2>
        </div>

        <div className="space-y-1.5">
          <Label>Algorithm</Label>
          <Select value={algorithm} onValueChange={(v) => setAlgorithm(v as SshAlgorithm)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ED25519">Ed25519 (Recommended)</SelectItem>
              <SelectItem value="RSA_2048">RSA 2048-bit</SelectItem>
              <SelectItem value="RSA_4096">RSA 4096-bit</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ssh-comment">Comment (user@host)</Label>
          <Input id="ssh-comment" value={comment} placeholder="user@host" onChange={(e) => setComment(e.target.value)} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ssh-pass">Optional passphrase encryption</Label>
          <Input
            id="ssh-pass"
            type="password"
            value={passphrase}
            placeholder="Protect private key with PBKDF2-AES-256-GCM"
            onChange={(e) => setPassphrase(e.target.value)}
          />
        </div>

        <Button type="button" onClick={() => void handleGenerate()} disabled={generating} className="w-full">
          {generating ? "Generating SSH keypair…" : `Generate ${algorithm} SSH Key`}
        </Button>

        {result && onSaveToVault && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleSave()}
            disabled={saving || saved}
            className="w-full"
          >
            <IconVault className="size-4" />
            <span>{saved ? "Saved to Vault" : saving ? "Saving…" : "Save to Vault as Key"}</span>
          </Button>
        )}
      </div>

      <div className="space-y-4 rounded-2xl p-5 border border-border bg-card xl:col-span-8">
        {!result ? (
          <div className="py-16 text-center text-sm text-muted-foreground">
            Pick an SSH algorithm and generate a fresh keypair locally in your browser.
          </div>
        ) : (
          <>
            <div className="gap-2 flex flex-wrap items-center justify-between">
              <div className="gap-2 flex items-center">
                <Badge>{result.algorithm}</Badge>
                {result.encrypted && <Badge variant="secondary">Passphrase Encrypted</Badge>}
              </div>
              <div className="gap-2 flex items-center">
                <code className="font-mono text-xs text-muted-foreground">{result.fingerprint}</code>
                <Tooltip>
                  <TooltipTrigger>
                    <Button type="button" variant="ghost" size="s" iconOnly aria-label="Copy fingerprint" onClick={() => void copyField("fp", result.fingerprint)}>
                      {copiedKey === "fp" ? <IconCheck className="size-4 text-primary" aria-hidden="true" /> : <IconCopy className="size-4" aria-hidden="true" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{copiedKey === "fp" ? "Copied" : "Copy fingerprint"}</TooltipContent>
                </Tooltip>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>OpenSSH Public Key (authorized_keys)</Label>
                <div className="gap-1 flex">
                  <Button type="button" variant="ghost" size="s" onClick={() => void copyField("pub", result.publicKey)}>
                    {copiedKey === "pub" ? <IconCheck className="size-3.5 text-primary" /> : <IconCopy className="size-3.5" />}
                    <span>Copy</span>
                  </Button>
                  <Button type="button" variant="ghost" size="s" onClick={() => downloadText(`id_${algorithm.toLowerCase()}.pub`, result.publicKey)}>
                    <IconDownload className="size-3.5" />
                    <span>Download</span>
                  </Button>
                </div>
              </div>
              <Textarea readOnly rows={4} value={result.publicKey} className="font-mono text-xs" />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Private Key ({result.encrypted ? "Encrypted PKCS#8" : "PKCS#8 PEM"})</Label>
                <div className="gap-1 flex">
                  <Button type="button" variant="ghost" size="s" onClick={() => void copyField("priv", result.privateKeyPem)}>
                    {copiedKey === "priv" ? <IconCheck className="size-3.5 text-primary" /> : <IconCopy className="size-3.5" />}
                    <span>Copy</span>
                  </Button>
                  <Button type="button" variant="ghost" size="s" onClick={() => downloadText(`id_${algorithm.toLowerCase()}`, result.privateKeyPem)}>
                    <IconDownload className="size-3.5" />
                    <span>Download</span>
                  </Button>
                </div>
              </div>
              <Textarea readOnly rows={9} value={result.privateKeyPem} className="font-mono text-xs" />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
