"use client"

import * as React from "react"
import { Button, CopyButton, IconAlertTriangle, IconAtom, IconDownload, Label, Textarea } from "@NamelessLiberty/hephaestus"
import { generatePqeBundle } from "../../crypto/keys"
import type { GeneratedPqeBundle, PqeDsaAlgorithm, PqeKemAlgorithm } from "../../crypto/keys"

function downloadFile(name: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export function PqeKeyGenTool() {
  const [kemAlgo, setKemAlgo] = React.useState<PqeKemAlgorithm>("ML-KEM-768")
  const [dsaAlgo, setDsaAlgo] = React.useState<PqeDsaAlgorithm>("none")
  const [format, setFormat] = React.useState<"pem" | "base64" | "json">("pem")
  const [bundle, setBundle] = React.useState<GeneratedPqeBundle | null>(null)

  const handleGenerate = () => {
    setBundle(generatePqeBundle(kemAlgo, dsaAlgo))
  }

  const pubOutput = bundle ? (format === "json" ? bundle.jsonExport : format === "pem" ? bundle.kemPublicKeyPem : bundle.kemPublicKeyBase64) : ""

  const secOutput = bundle ? (format === "pem" ? bundle.kemSecretKeyPem : bundle.kemSecretKeyBase64) : ""

  return (
    <div className="max-w-3xl gap-6 p-4 md:p-6 mx-auto flex w-full flex-col">
      <div className="gap-4 bg-card p-4 flex flex-col rounded-lg border border-border">
        <div className="gap-4 flex flex-wrap items-center">
          <div className="space-y-1.5">
            <Label>KEM algorithm</Label>
            <div className="gap-1.5 flex">
              {(["ML-KEM-768", "ML-KEM-1024"] as const).map((a) => (
                <Button key={a} type="button" size="s" variant={kemAlgo === a ? "primary" : "outline"} onClick={() => setKemAlgo(a)}>
                  {a}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Optional signature (ML-DSA)</Label>
            <div className="gap-1.5 flex">
              {(["none", "ML-DSA-65", "ML-DSA-87"] as const).map((a) => (
                <Button key={a} type="button" size="s" variant={dsaAlgo === a ? "primary" : "outline"} onClick={() => setDsaAlgo(a)}>
                  {a === "none" ? "None" : a}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Export format</Label>
            <div className="gap-1.5 flex">
              {(["pem", "base64", "json"] as const).map((f) => (
                <Button key={f} type="button" size="s" variant={format === f ? "primary" : "outline"} onClick={() => setFormat(f)}>
                  {f.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
        </div>

        <Button type="button" onClick={handleGenerate}>
          Generate post-quantum keypair
        </Button>
      </div>

      {bundle && (
        <div className="space-y-4">
          <div className="gap-2 px-3 py-2 text-xs flex flex-wrap items-center justify-between rounded-lg border border-border bg-muted/40">
            <span className="font-mono break-all">KEM fingerprint: {bundle.kemFingerprintSha256}</span>
            <CopyButton value={bundle.kemFingerprintSha256} size="s" />
          </div>
          {bundle.dsaFingerprintSha256 && (
            <div className="gap-2 px-3 py-2 text-xs flex flex-wrap items-center justify-between rounded-lg border border-border bg-muted/40">
              <span className="font-mono break-all">
                {bundle.dsaAlgorithm} fingerprint: {bundle.dsaFingerprintSha256}
              </span>
              <CopyButton value={bundle.dsaFingerprintSha256} size="s" />
            </div>
          )}

          {format === "json" ? (
            <div className="space-y-2 p-3 rounded-lg border border-destructive/40 bg-destructive/5">
              <div className="gap-2 text-xs flex items-start text-destructive" role="alert">
                <IconAlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p>
                  <strong>Warning:</strong> This JSON bundle contains <strong>unencrypted secret keys</strong> ({bundle.dsaAlgorithm ? `${bundle.kemAlgorithm} and ${bundle.dsaAlgorithm}` : bundle.kemAlgorithm}). Store it securely and do not
                  share it publicly.
                </p>
              </div>
              <div className="gap-2 flex flex-wrap items-center justify-between">
                <Label htmlFor="pqe-secret-bundle" className="text-destructive">
                  Unencrypted keypair bundle (contains secret keys)
                </Label>
                <div className="gap-1.5 flex">
                  <CopyButton value={bundle.jsonExport} size="s" label="Copy" copiedLabel="Copied" />
                  <Button type="button" variant="destructive" size="s" onClick={() => downloadFile(`${bundle.kemAlgorithm.toLowerCase()}.secret-keypair.json`, bundle.jsonExport)}>
                    <IconDownload className="size-4" aria-hidden="true" />
                    Download
                  </Button>
                </div>
              </div>
              <Textarea id="pqe-secret-bundle" rows={7} readOnly value={bundle.jsonExport} className="text-xs font-mono" />
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="gap-2 flex items-center justify-between">
                  <Label htmlFor="pqe-pub">KEM Public key</Label>
                  <div className="gap-1.5 flex">
                    <CopyButton value={pubOutput} size="s" label="Copy" copiedLabel="Copied" />
                    <Button type="button" variant="outline" size="s" onClick={() => downloadFile(`${bundle.kemAlgorithm.toLowerCase()}.pub.${format}`, pubOutput)}>
                      <IconDownload className="size-4" aria-hidden="true" />
                      Download
                    </Button>
                  </div>
                </div>
                <Textarea id="pqe-pub" rows={7} readOnly value={pubOutput} className="text-xs font-mono" />
              </div>

              <div className="space-y-2">
                <div className="gap-2 flex items-center justify-between">
                  <Label htmlFor="pqe-sec">KEM Secret key</Label>
                  <div className="gap-1.5 flex">
                    <CopyButton value={secOutput} size="s" label="Copy" copiedLabel="Copied" />
                    <Button type="button" variant="outline" size="s" onClick={() => downloadFile(`${bundle.kemAlgorithm.toLowerCase()}.sec.${format}`, secOutput)}>
                      <IconDownload className="size-4" aria-hidden="true" />
                      Download
                    </Button>
                  </div>
                </div>
                <Textarea id="pqe-sec" rows={7} readOnly value={secOutput} className="text-xs font-mono" />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
