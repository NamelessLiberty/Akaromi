"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconAlertTriangle,
  IconDownload,
  IconFileExport,
  IconFileImport,
  IconUpload,
  Label,
  PasswordInput,
  PasswordStrength,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@NamelessLiberty/hephaestus"
import { buildEncryptedExport, buildLoginCsvExport, buildUnencryptedJsonExport, MIN_EXPORT_PASSPHRASE_LENGTH } from "../../crypto/export-envelope"
import { scorePasswordStrength } from "../../crypto/generators"
import { unwrapPqePrivateKey } from "../../crypto/pqe"
import { elysia } from "../../elysia"
import { parseImportInput } from "../../vault/importers"
import type { ImportedItemDraft, ImportSource, ParseImportResult } from "../../vault/importers"
import { MAX_IMPORT_FILE_BYTES } from "../../vault/importers/safe-parse"
import { useVault } from "./VaultContext"
import { VaultUnlockView } from "./VaultUnlockView"

type ExplicitImportSource = Exclude<ImportSource, "auto">

const SOURCE_LABELS: Record<ExplicitImportSource, string> = {
  iris: "IRIS Pass (JSON)",
  bitwarden: "Bitwarden (JSON / CSV)",
  proton: "Proton Pass (JSON / CSV)",
  google: "Google Passwords (Chrome CSV)",
  apple: "Apple Passwords (CSV)",
  nordpass: "NordPass (CSV)",
  "1password": "1Password (.1pux / CSV)",
  lastpass: "LastPass (CSV)",
  akaromi: "Akaromi (JSON / Encrypted)",
}

const DUPLICATE_LABELS: Record<"skip" | "keep" | "update", string> = {
  skip: "Skip duplicates",
  keep: "Keep both",
  update: "Update existing",
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function draftSubtitle(item: ImportedItemDraft): string {
  const d = item.data
  if (d.itemType === "login") return d.username || d.email || d.uris[0]?.uri || ""
  if (d.itemType === "card") return d.cardHolder
  if (d.itemType === "identity") return d.email || d.fullName
  if (d.itemType === "ssh") return d.fingerprint
  return ""
}

export interface ImportExportViewProps {
  onVerifyPassword?: (password: string) => Promise<boolean>
}

export function ImportExportView({ onVerifyPassword }: ImportExportViewProps = {}) {
  const vault = useVault()
  const [source, setSource] = React.useState<ExplicitImportSource>("bitwarden")
  const [importPassphrase, setImportPassphrase] = React.useState("")
  const [duplicateMode, setDuplicateMode] = React.useState<"skip" | "keep" | "update">("skip")
  const [parsed, setParsed] = React.useState<ParseImportResult | null>(null)
  const [selectedImportIdx, setSelectedImportIdx] = React.useState<Set<number>>(new Set())
  const [importError, setImportError] = React.useState<string | null>(null)
  const [progress, setProgress] = React.useState(0)
  const [importing, setImporting] = React.useState(false)
  const fileRef = React.useRef<HTMLInputElement>(null)

  // Export state
  const [includeTrash, setIncludeTrash] = React.useState(false)
  const [selectedExportIds, setSelectedExportIds] = React.useState<Set<string>>(new Set())
  const [exportPassphrase, setExportPassphrase] = React.useState("")
  const [exportConfirm, setExportConfirm] = React.useState("")
  const [dangerDialog, setDangerDialog] = React.useState<"json" | "csv" | null>(null)
  const [reauthPassword, setReauthPassword] = React.useState("")
  const [reauthError, setReauthError] = React.useState<string | null>(null)
  const [verifyingReauth, setVerifyingReauth] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)

  const exportableItems = React.useMemo(() => (includeTrash ? vault.ciphers : vault.ciphers.filter((c) => c.deletedAt === null)), [vault.ciphers, includeTrash])

  // Select all exportable items by default whenever list or includeTrash changes
  React.useEffect(() => {
    setSelectedExportIds(new Set(exportableItems.map((i) => i.id)))
  }, [exportableItems])

  if (!vault.isUnlocked) return <VaultUnlockView />

  const handleFile = async (file: File) => {
    setImportError(null)
    setParsed(null)
    setSelectedImportIdx(new Set())
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      const maxMiB = Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))
      setImportError(`Import file exceeds maximum allowed size (${maxMiB} MiB).`)
      return
    }
    try {
      const is1Pux = file.name.toLowerCase().endsWith(".1pux")
      const result = is1Pux
        ? await parseImportInput({ fileName: file.name, binaryContent: new Uint8Array(await file.arrayBuffer()), source })
        : await parseImportInput({ fileName: file.name, textContent: await file.text(), source, passphrase: importPassphrase })
      setParsed(result)
      setSelectedImportIdx(new Set(result.items.map((_, idx) => idx)))
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Failed to parse import file.")
    }
  }

  const toggleImportIndex = (idx: number) => {
    setSelectedImportIdx((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  const toggleAllImports = () => {
    if (!parsed) return
    if (selectedImportIdx.size === parsed.items.length) {
      setSelectedImportIdx(new Set())
    } else {
      setSelectedImportIdx(new Set(parsed.items.map((_, idx) => idx)))
    }
  }

  const runImport = async () => {
    if (!parsed) return
    const chosen = parsed.items.filter((_, idx) => selectedImportIdx.has(idx))
    if (chosen.length === 0) return
    setImporting(true)
    setProgress(0)
    try {
      const res = await vault.importDrafts(chosen, duplicateMode, (done, total) => {
        setProgress(Math.round((done / Math.max(1, total)) * 100))
      })
      toast.success(`Import complete: ${res.imported} imported, ${res.updated} updated, ${res.skipped} skipped`)
      setParsed(null)
      setSelectedImportIdx(new Set())
      setImportPassphrase("")
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Import failed.")
    } finally {
      setImporting(false)
    }
  }

  const toggleExportId = (id: string) => {
    setSelectedExportIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAllExports = () => {
    if (selectedExportIds.size === exportableItems.length) {
      setSelectedExportIds(new Set())
    } else {
      setSelectedExportIds(new Set(exportableItems.map((i) => i.id)))
    }
  }

  const chosenExportItems = exportableItems.filter((i) => selectedExportIds.has(i.id))
  const expStrength = scorePasswordStrength(exportPassphrase)

  const handleEncryptedExport = async () => {
    if (chosenExportItems.length === 0) {
      toast.error("Select at least one item to export.")
      return
    }
    if (exportPassphrase.length < MIN_EXPORT_PASSPHRASE_LENGTH) {
      toast.error(`Passphrase must be at least ${MIN_EXPORT_PASSPHRASE_LENGTH} characters.`)
      return
    }
    if (expStrength.score < 3) {
      toast.error(`Passphrase is too weak. Use at least ${MIN_EXPORT_PASSPHRASE_LENGTH} characters with a strong mix of characters.`)
      return
    }
    if (exportPassphrase !== exportConfirm) {
      toast.error("Passphrases do not match.")
      return
    }
    setExporting(true)
    try {
      const envelope = await buildEncryptedExport(chosenExportItems, exportPassphrase, includeTrash)
      triggerDownload(`akaromi-export-${new Date().toISOString().slice(0, 10)}.akaromi.json`, envelope, "application/json")
      setExportPassphrase("")
      setExportConfirm("")
      toast.success(`Exported ${chosenExportItems.length} item(s)`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export")
    } finally {
      setExporting(false)
    }
  }

  const openDangerDialog = (kind: "json" | "csv") => {
    setReauthPassword("")
    setReauthError(null)
    setDangerDialog(kind)
  }

  const closeDangerDialog = () => {
    setDangerDialog(null)
    setReauthPassword("")
    setReauthError(null)
    setVerifyingReauth(false)
  }

  const verifyMasterPassword = async (password: string): Promise<boolean> => {
    if (onVerifyPassword) {
      return onVerifyPassword(password)
    }
    const vaultWithVerify = vault as typeof vault & {
      verifyMasterPassword?: (pw: string) => Promise<boolean>
      encryptedPrivateKey?: string | null
    }
    if (typeof vaultWithVerify.verifyMasterPassword === "function") {
      return vaultWithVerify.verifyMasterPassword(password)
    }
    let wrappedKey = vaultWithVerify.encryptedPrivateKey ?? null
    if (!wrappedKey) {
      const { data, error } = await elysia.akaromi.encryption.keys.get()
      if (!error && data && "pqeEncryptedPrivateKey" in data && data.pqeEncryptedPrivateKey) {
        wrappedKey = data.pqeEncryptedPrivateKey
      }
    }
    if (!wrappedKey) return false
    let unwrapped: Uint8Array | null = null
    try {
      unwrapped = await unwrapPqePrivateKey(wrappedKey, password)
      return unwrapped.byteLength > 0
    } catch {
      return false
    } finally {
      if (unwrapped) unwrapped.fill(0)
    }
  }

  const confirmPlainExport = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!dangerDialog) return
    if (!reauthPassword) {
      setReauthError("Enter your master password to confirm.")
      return
    }
    setVerifyingReauth(true)
    setReauthError(null)
    try {
      const ok = await verifyMasterPassword(reauthPassword)
      if (!ok) {
        setReauthError("Incorrect master password.")
        return
      }
      if (dangerDialog === "json") {
        triggerDownload(`akaromi-plain-${new Date().toISOString().slice(0, 10)}.json`, buildUnencryptedJsonExport(chosenExportItems, includeTrash), "application/json")
      } else if (dangerDialog === "csv") {
        triggerDownload(`akaromi-logins-${new Date().toISOString().slice(0, 10)}.csv`, buildLoginCsvExport(chosenExportItems, includeTrash), "text/csv")
      }
      toast.warning(`Downloaded unencrypted export (${chosenExportItems.length} items).`)
      closeDangerDialog()
    } catch {
      setReauthError("Unable to verify master password.")
    } finally {
      setVerifyingReauth(false)
    }
  }

  return (
    <div className="gap-6 flex w-full flex-col">
      <Tabs defaultValue="import" className="gap-4 flex flex-col">
        <TabsList className="w-full">
          <TabsTrigger value="import" className="flex-1">
            <IconFileImport className="size-4" aria-hidden="true" /> Import
          </TabsTrigger>
          <TabsTrigger value="export" className="flex-1">
            <IconFileExport className="size-4" aria-hidden="true" /> Export
          </TabsTrigger>
        </TabsList>

        <TabsContent value="import" className="gap-4 flex flex-col">
          <div className="gap-3 sm:grid-cols-2 grid grid-cols-1">
            <div className="gap-1.5 flex flex-col">
              <Label htmlFor="import-source">Source manager</Label>
              <Select value={source} onValueChange={(v) => setSource(v as ExplicitImportSource)}>
                <SelectTrigger id="import-source">
                  <SelectValue>{SOURCE_LABELS[source]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SOURCE_LABELS) as ExplicitImportSource[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {SOURCE_LABELS[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="gap-1.5 flex flex-col">
              <Label htmlFor="import-dup">Duplicate handling</Label>
              <Select value={duplicateMode} onValueChange={(v) => setDuplicateMode(v as "skip" | "keep" | "update")}>
                <SelectTrigger id="import-dup">
                  <SelectValue>{DUPLICATE_LABELS[duplicateMode]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(DUPLICATE_LABELS) as ("skip" | "keep" | "update")[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {DUPLICATE_LABELS[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {source === "akaromi" && (
            <div className="gap-1.5 flex flex-col">
              <Label htmlFor="import-pw">Passphrase (only for encrypted .akaromi.json)</Label>
              <PasswordInput id="import-pw" value={importPassphrase} fixedMaskLength={0} onChange={(e) => setImportPassphrase(e.target.value)} />
            </div>
          )}

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = e.dataTransfer.files[0]
              if (f) void handleFile(f)
            }}
            className="gap-3 p-6 flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 text-center"
          >
            <IconUpload className="size-7 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium">Drop a {SOURCE_LABELS[source]} file here</p>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.csv,.1pux"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleFile(f)
              }}
            />
            <Button type="button" variant="outline" size="s" onClick={() => fileRef.current?.click()}>
              Choose file
            </Button>
          </div>

          {importError && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {importError}
            </p>
          )}

          {parsed && (
            <Card variant="outline" size="s">
              <CardContent className="gap-3 flex flex-col">
                <div className="gap-2 flex flex-wrap items-center justify-between">
                  <span className="text-sm font-medium">
                    Selected {selectedImportIdx.size} / {parsed.items.length}
                  </span>
                  <div className="gap-1.5 flex flex-wrap items-center">
                    {Object.entries(parsed.countsByType).map(([type, count]) => (
                      <Badge key={type} variant="outline">
                        {type}: {count}
                      </Badge>
                    ))}
                    <Button type="button" variant="ghost" size="xs" onClick={toggleAllImports}>
                      {selectedImportIdx.size === parsed.items.length ? "Deselect all" : "Select all"}
                    </Button>
                  </div>
                </div>

                <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                  {parsed.items.map((item, idx) => {
                    const checked = selectedImportIdx.has(idx)
                    const sub = draftSubtitle(item)
                    return (
                      <li key={`${idx}-${item.title}`}>
                        <label className="gap-3 px-3 py-2 text-sm flex cursor-pointer items-center hover:bg-accent/40">
                          <Checkbox checked={checked} onCheckedChange={() => toggleImportIndex(idx)} />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium truncate">{item.title}</p>
                            {sub && <p className="text-xs truncate text-muted-foreground">{sub}</p>}
                          </div>
                          <Badge variant="outline" className="shrink-0">
                            {item.data.itemType}
                          </Badge>
                        </label>
                      </li>
                    )
                  })}
                </ul>

                {importing && <Progress value={progress} aria-label="Import progress" />}
                <div>
                  <Button type="button" onClick={runImport} disabled={importing || selectedImportIdx.size === 0}>
                    {importing ? `Importing (${progress}%)...` : `Import ${selectedImportIdx.size} item(s)`}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="export" className="gap-5 flex flex-col">
          <label className="bg-card px-4 py-3 text-sm flex items-center justify-between rounded-lg border border-border">
            <span>Include Trash items</span>
            <Switch checked={includeTrash} onCheckedChange={(c) => setIncludeTrash(Boolean(c))} />
          </label>

          <Card variant="outline" size="s">
            <CardContent className="gap-3 flex flex-col">
              <div className="gap-2 flex items-center justify-between">
                <span className="text-sm font-medium">
                  Selected {selectedExportIds.size} / {exportableItems.length}
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={toggleAllExports} disabled={exportableItems.length === 0}>
                  {selectedExportIds.size === exportableItems.length ? "Deselect all" : "Select all"}
                </Button>
              </div>
              {exportableItems.length === 0 ? (
                <p className="text-xs text-muted-foreground">No items available to export.</p>
              ) : (
                <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                  {exportableItems.map((item) => (
                    <li key={item.id}>
                      <label className="gap-3 px-3 py-2 text-sm flex cursor-pointer items-center hover:bg-accent/40">
                        <Checkbox checked={selectedExportIds.has(item.id)} onCheckedChange={() => toggleExportId(item.id)} />
                        <span className="min-w-0 font-medium flex-1 truncate">{item.title}</span>
                        <Badge variant="outline" className="shrink-0">
                          {item.data.itemType}
                        </Badge>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card variant="outline" size="s">
            <CardContent className="gap-3 flex flex-col">
              <h2 className="text-base font-semibold">Encrypted export</h2>
              <div className="gap-1.5 flex flex-col">
                <Label htmlFor="exp-pw">Export passphrase</Label>
                <PasswordInput id="exp-pw" value={exportPassphrase} fixedMaskLength={0} onChange={(e) => setExportPassphrase(e.target.value)} />
              </div>
              <PasswordStrength strengthLabel={expStrength.label} score={expStrength.score} showRules={false} />
              <p className="text-xs text-muted-foreground">Requires at least {MIN_EXPORT_PASSPHRASE_LENGTH} characters and a strong passphrase (score 3+).</p>
              <div className="gap-1.5 flex flex-col">
                <Label htmlFor="exp-confirm">Confirm passphrase</Label>
                <PasswordInput id="exp-confirm" value={exportConfirm} fixedMaskLength={0} onChange={(e) => setExportConfirm(e.target.value)} />
              </div>
              <div>
                <Button type="button" onClick={handleEncryptedExport} disabled={exporting || exportPassphrase.length < MIN_EXPORT_PASSPHRASE_LENGTH || expStrength.score < 3 || chosenExportItems.length === 0}>
                  <IconDownload className="size-4" aria-hidden="true" />
                  {exporting ? "Encrypting..." : `Download ${chosenExportItems.length} item(s)`}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card variant="outline" size="s" className="border-destructive/40 bg-destructive/5">
            <CardContent className="gap-3 flex flex-col">
              <div className="gap-2 flex items-center text-destructive">
                <IconAlertTriangle className="size-4" aria-hidden="true" />
                <h2 className="text-base font-semibold">Unencrypted export</h2>
              </div>
              <div className="gap-2 flex flex-wrap">
                <Button type="button" variant="destructive" size="s" disabled={chosenExportItems.length === 0} onClick={() => openDangerDialog("json")}>
                  Export plain JSON ({chosenExportItems.length})
                </Button>
                <Button type="button" variant="outline" size="s" disabled={chosenExportItems.length === 0} onClick={() => openDangerDialog("csv")}>
                  Export logins CSV ({chosenExportItems.length})
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog
        open={dangerDialog !== null}
        onOpenChange={(o) => {
          if (!o) closeDangerDialog()
        }}
      >
        <DialogContent>
          <form
            onSubmit={(e) => {
              void confirmPlainExport(e)
            }}
            className="gap-4 flex flex-col"
          >
            <DialogHeader>
              <DialogTitle>Confirm unencrypted export</DialogTitle>
              <DialogDescription>
                This will download {chosenExportItems.length} item(s) in plaintext ({dangerDialog?.toUpperCase()}). Re-enter your master password to confirm.
              </DialogDescription>
            </DialogHeader>
            <div className="gap-1.5 flex flex-col">
              <Label htmlFor="plain-export-reauth">Master password</Label>
              <PasswordInput
                id="plain-export-reauth"
                value={reauthPassword}
                fixedMaskLength={0}
                autoComplete="off"
                placeholder="Enter your master password"
                onChange={(e) => {
                  setReauthPassword(e.target.value)
                  if (reauthError) setReauthError(null)
                }}
              />
              {reauthError && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {reauthError}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDangerDialog} disabled={verifyingReauth}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={verifyingReauth || !reauthPassword}>
                {verifyingReauth ? "Verifying..." : "Download plaintext"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
