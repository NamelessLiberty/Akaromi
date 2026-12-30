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
  IconCertificate,
  IconCheck,
  IconCopy,
  IconDownload,
  IconVault,
} from "@NamelessLiberty/hephaestus"
import {
  generateRsaKeyPairPem,
  type GeneratedKeyPairResult,
  type RsaKeySize,
} from "../../crypto/generators"
import type { DecryptedKeyData } from "../../types"
import { useAppI18n } from "../../i18n"

export interface RsaKeyGeneratorProps {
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

export function RsaKeyGenerator({ onSaveToVault, onCopy }: RsaKeyGeneratorProps) {
  const { t } = useAppI18n()
  const [keySize, setKeySize] = React.useState<RsaKeySize>(2048)
  const [comment, setComment] = React.useState("")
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
      const next = await generateRsaKeyPairPem({
        keySize,
        comment: comment.trim() || undefined,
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
      await onSaveToVault(comment.trim() || `RSA-${keySize} Key`, {
        itemType: "key",
        keySubtype: "RSA",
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
          <IconCertificate className="size-5 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold tracking-tight">{t("nav.rsa")}</h2>
        </div>

        <div className="space-y-1.5">
          <Label>Modulus size</Label>
          <Select value={String(keySize)} onValueChange={(v) => setKeySize(Number(v) as RsaKeySize)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2048">2048-bit (Fast, standard)</SelectItem>
              <SelectItem value="3072">3072-bit (Enhanced)</SelectItem>
              <SelectItem value="4096">4096-bit (Maximum security)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="rsa-comment">Label / Comment</Label>
          <Input id="rsa-comment" value={comment} placeholder="e.g. prod-api-signing" onChange={(e) => setComment(e.target.value)} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="rsa-pass">Optional passphrase encryption</Label>
          <Input
            id="rsa-pass"
            type="password"
            value={passphrase}
            placeholder="Leave empty for unencrypted PKCS#8 PEM"
            onChange={(e) => setPassphrase(e.target.value)}
          />
        </div>

        <Button type="button" onClick={() => void handleGenerate()} disabled={generating} className="w-full">
          {generating ? "Generating RSA keypair…" : `Generate RSA-${keySize} Keypair`}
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
            Choose a key size and click generate to create a local RSA keypair.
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
                <Label>Public Key (SPKI PEM)</Label>
                <div className="gap-1 flex">
                  <Button type="button" variant="ghost" size="s" onClick={() => void copyField("pub", result.publicKey)}>
                    {copiedKey === "pub" ? <IconCheck className="size-3.5 text-primary" /> : <IconCopy className="size-3.5" />}
                    <span>Copy</span>
                  </Button>
                  <Button type="button" variant="ghost" size="s" onClick={() => downloadText(`rsa-${keySize}-public.pem`, result.publicKey)}>
                    <IconDownload className="size-3.5" />
                    <span>Download</span>
                  </Button>
                </div>
              </div>
              <Textarea readOnly rows={6} value={result.publicKey} className="font-mono text-xs" />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Private Key ({result.encrypted ? "Encrypted PKCS#8" : "PKCS#8 PEM"})</Label>
                <div className="gap-1 flex">
                  <Button type="button" variant="ghost" size="s" onClick={() => void copyField("priv", result.privateKeyPem)}>
                    {copiedKey === "priv" ? <IconCheck className="size-3.5 text-primary" /> : <IconCopy className="size-3.5" />}
                    <span>Copy</span>
                  </Button>
                  <Button type="button" variant="ghost" size="s" onClick={() => downloadText(`rsa-${keySize}-private.pem`, result.privateKeyPem)}>
                    <IconDownload className="size-3.5" />
                    <span>Download</span>
                  </Button>
                </div>
              </div>
              <Textarea readOnly rows={10} value={result.privateKeyPem} className="font-mono text-xs" />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
