"use client"

import * as React from "react"
import {
  Button,
  CopyButton,
  IconCode,
  IconUpload,
  Label,
  Switch,
  Textarea,
} from "@NamelessLiberty/hephaestus"
import { decodeBase64Utf8, encodeBase64Bytes, encodeBase64Utf8 } from "../../crypto/base64"

export function Base64Tool() {
  const [mode, setMode] = React.useState<"encode" | "decode">("encode")
  const [urlSafe, setUrlSafe] = React.useState(false)
  const [input, setInput] = React.useState("")
  const [fileName, setFileName] = React.useState<string | null>(null)
  const fileRef = React.useRef<HTMLInputElement>(null)

  const { output, error } = React.useMemo(() => {
    if (!input) return { output: "", error: null as string | null }
    try {
      return {
        output: mode === "encode" ? encodeBase64Utf8(input, urlSafe) : decodeBase64Utf8(input, urlSafe),
        error: null,
      }
    } catch {
      return { output: "", error: "Invalid Base64 input for the selected alphabet." }
    }
  }, [input, mode, urlSafe])

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      setFileName("File exceeds 10 MB limit")
      return
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    setMode("encode")
    setFileName(file.name)
    setInput("")
    const encoded = encodeBase64Bytes(bytes, urlSafe)
    setFileOutput(encoded)
  }

  const [fileOutput, setFileOutput] = React.useState<string | null>(null)
  const displayOutput = fileOutput ?? output

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center gap-1.5" role="group" aria-label="Base64 mode">
          <Button
            type="button"
            size="s"
            variant={mode === "encode" ? "primary" : "outline"}
            onClick={() => {
              setMode("encode")
              setFileOutput(null)
            }}
          >
            Encode
          </Button>
          <Button
            type="button"
            size="s"
            variant={mode === "decode" ? "primary" : "outline"}
            onClick={() => {
              setMode("decode")
              setFileOutput(null)
            }}
          >
            Decode
          </Button>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <Switch checked={urlSafe} onCheckedChange={(c) => setUrlSafe(Boolean(c))} />
          <span>URL-safe alphabet</span>
        </label>

        <div>
          <input ref={fileRef} type="file" className="hidden" onChange={handleFile} />
          <Button type="button" variant="outline" size="s" onClick={() => fileRef.current?.click()}>
            <IconUpload className="size-4" aria-hidden="true" />
            Encode file
          </Button>
        </div>
      </div>

      {fileName && <p className="text-xs text-muted-foreground">Loaded file: {fileName}</p>}

      <div className="space-y-2">
        <Label htmlFor="b64-input">{mode === "encode" ? "Plaintext input" : "Base64 input"}</Label>
        <Textarea
          id="b64-input"
          rows={5}
          value={input}
          placeholder={mode === "encode" ? "Enter UTF-8 text..." : "Paste Base64 string..."}
          onChange={(e) => {
            setFileOutput(null)
            setFileName(null)
            setInput(e.target.value)
          }}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="b64-output">Output</Label>
          {displayOutput && <CopyButton value={displayOutput} label="Copy" copiedLabel="Copied" size="s" />}
        </div>
        <Textarea id="b64-output" rows={6} readOnly value={displayOutput} className="font-mono text-xs" />
      </div>
    </div>
  )
}
