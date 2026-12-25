"use client"

import * as React from "react"
import {
  Button,
  CopyButton,
  Input,
  Label,
  PasswordInput,
  ProgressRing,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@NamelessLiberty/hephaestus"
import type { PasswordMaskStyle } from "@NamelessLiberty/hephaestus"
import { getSyncedNowMs } from "../../crypto/clock-sync"
import { generateTotpCodePair, parseOtpAuthUri } from "../../crypto/totp"
import type { TotpAlgorithm } from "../../crypto/totp"
import type { TotpEntry } from "../../vault/types"

const MAX_QR_FILE_BYTES = 10 * 1024 * 1024 // 10 MiB
const ALLOWED_QR_MIME_RE = /^image\/(png|jpeg|webp|gif|bmp)$/i

export function TotpLiveViewer({
  totp,
  onCopy,
}: {
  totp: TotpEntry
  onCopy?: (code: string, label: string, durationMs?: number) => void
}) {
  const [nowMs, setNowMs] = React.useState(() => getSyncedNowMs())

  React.useEffect(() => {
    setNowMs(getSyncedNowMs())
    const id = window.setInterval(() => setNowMs(getSyncedNowMs()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const pair = React.useMemo(() => generateTotpCodePair(totp, nowMs), [totp, nowMs])
  const percent = (pair.remainingSeconds / pair.period) * 100
  const formatCode = (code: string) => (code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code)

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ProgressRing
            value={percent}
            size="s"
            aria-label={`${pair.remainingSeconds} seconds remaining`}
            label={<span className="text-[11px] font-mono font-semibold">{pair.remainingSeconds}</span>}
          />
          <div>
            <p className="text-xs font-medium text-muted-foreground">Current code</p>
            <p className="font-mono text-2xl font-semibold tracking-wider text-foreground">
              {formatCode(pair.current)}
            </p>
          </div>
        </div>
        <CopyButton
          value={pair.current}
          label="Copy current"
          copiedLabel="Copied"
          size="s"
          onCopy={(v) => onCopy?.(v, "TOTP code", Math.max(1000, pair.remainingSeconds * 1000))}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium text-muted-foreground">Next code:</span>
          <code className="font-mono text-sm font-semibold text-foreground/85">{formatCode(pair.next)}</code>
        </div>
        <CopyButton
          value={pair.next}
          label="Copy next"
          copiedLabel="Copied"
          size="s"
          variant="outline"
          onCopy={(v) => onCopy?.(v, "Next TOTP code")}
        />
      </div>
    </div>
  )
}

export function TotpEditor({
  value,
  onChange,
  maskStyle,
  fixedMaskLength = 0,
}: {
  value: TotpEntry | undefined
  onChange: (next: TotpEntry | undefined) => void
  maskStyle?: PasswordMaskStyle
  fixedMaskLength?: number
}) {
  const [rawInput, setRawInput] = React.useState(value?.secret ?? "")
  const [error, setError] = React.useState<string | null>(null)
  const fileRef = React.useRef<HTMLInputElement>(null)

  const applyRaw = (raw: string) => {
    setRawInput(raw)
    if (!raw.trim()) {
      setError(null)
      onChange(undefined)
      return
    }
    const parsed = parseOtpAuthUri(raw)
    if (!parsed) {
      setError("Enter a valid Base32 secret or otpauth://totp/... URI.")
      return
    }
    setError(null)
    onChange({
      secret: parsed.secret,
      algorithm: parsed.algorithm ?? value?.algorithm ?? "SHA-1",
      digits: parsed.digits ?? value?.digits ?? 6,
      period: parsed.period ?? value?.period ?? 30,
      issuer: parsed.issuer ?? value?.issuer,
      label: parsed.label ?? value?.label,
    })
  }

  const handleQrFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ""
    if (file.size > MAX_QR_FILE_BYTES) {
      setError("QR image must be 10 MiB or smaller.")
      return
    }
    if (!ALLOWED_QR_MIME_RE.test(file.type)) {
      setError("Unsupported image format. Use PNG, JPEG, WebP, GIF, or BMP.")
      return
    }
    if (typeof window === "undefined" || !("BarcodeDetector" in window)) {
      setError("QR scanning requires a browser with BarcodeDetector support. Paste the otpauth:// URI instead.")
      return
    }
    let bitmap: ImageBitmap | null = null
    try {
      bitmap = await createImageBitmap(file)
      const Detector = (window as unknown as { BarcodeDetector: new (opts: { formats: string[] }) => { detect: (src: ImageBitmap) => Promise<Array<{ rawValue?: string }>> } }).BarcodeDetector
      const detector = new Detector({ formats: ["qr_code"] })
      const results = await detector.detect(bitmap)
      const qrVal = results[0]?.rawValue
      if (qrVal) applyRaw(qrVal)
      else setError("No QR code found in the selected image.")
    } catch {
      setError("Could not read QR code from image.")
    } finally {
      bitmap?.close()
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor="totp-secret-input">TOTP secret or otpauth:// URI</Label>
        <div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" className="hidden" onChange={handleQrFile} />
          <Button type="button" variant="outline" size="s" onClick={() => fileRef.current?.click()}>
            Scan QR image
          </Button>
        </div>
      </div>

      <PasswordInput
        id="totp-secret-input"
        value={rawInput}
        maskStyle={maskStyle}
        fixedMaskLength={fixedMaskLength}
        autoComplete="off"
        spellCheck={false}
        placeholder="JBSWY3DPEHPK3PXP or otpauth://totp/..."
        onChange={(e) => applyRaw(e.target.value)}
      />

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      {value && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="totp-algo">Algorithm</Label>
            <Select
              value={value.algorithm}
              onValueChange={(alg) => onChange({ ...value, algorithm: alg as TotpAlgorithm })}
            >
              <SelectTrigger id="totp-algo"><SelectValue>{value.algorithm}</SelectValue></SelectTrigger>
              <SelectContent>
                <SelectItem value="SHA-1">SHA-1</SelectItem>
                <SelectItem value="SHA-256">SHA-256</SelectItem>
                <SelectItem value="SHA-512">SHA-512</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="totp-digits">Digits</Label>
            <Select
              value={String(value.digits)}
              onValueChange={(d) => onChange({ ...value, digits: Number(d) as 6 | 7 | 8 })}
            >
              <SelectTrigger id="totp-digits"><SelectValue>{String(value.digits)}</SelectValue></SelectTrigger>
              <SelectContent>
                <SelectItem value="6">6</SelectItem>
                <SelectItem value="7">7</SelectItem>
                <SelectItem value="8">8</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="totp-period">Period (s)</Label>
            <Input
              id="totp-period"
              type="number"
              min={10}
              max={120}
              value={value.period}
              onChange={(e) => onChange({ ...value, period: Math.max(10, Math.min(120, Number(e.target.value) || 30)) })}
            />
          </div>
        </div>
      )}
    </div>
  )
}
