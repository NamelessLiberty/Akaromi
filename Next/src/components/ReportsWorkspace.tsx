"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  Badge,
  Button,
  DualPaneLayout,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  IconAlertTriangle,
  IconCopy,
  IconPasskey,
  IconRadar,
  IconShieldCheck,
  IconShieldClock,
} from "@NamelessLiberty/hephaestus"
import {
  analyzeVaultSecurity,
  createAkaromiTreaty,
  extractTreatyErrorMessage,
  useAkaromiVault,
  type DecryptedCipher,
} from "@NamelessLiberty/akaromi-lib"
import { CipherInspector } from "./CipherInspector"

export type ReportTab = "overview" | "weak" | "reused" | "no-2fa" | "no-passkey" | "breach"

interface BreachResult {
  email: string
  checkedAt: string
  breached: boolean
  totalBreaches: number
  riskScore: number | null
  riskLabel: string | null
  breaches: Array<{
    breach: string
    domain: string | null
    breachDate: string | null
    exposedRecords: number | null
    exposedData: string[]
    industry: string | null
    risk: string | null
    description: string | null
  }>
}

export function ReportsWorkspace({ initialTab = "overview" }: { initialTab?: ReportTab }) {
  const router = useRouter()
  const { vaults, folders, ciphers } = useAkaromiVault()
  const api = React.useMemo(() => createAkaromiTreaty(), [])

  const [tab, setTab] = React.useState<ReportTab>(initialTab)
  const [vaultFilter, setVaultFilter] = React.useState<string>("")
  const [selectedCipher, setSelectedCipher] = React.useState<DecryptedCipher | null>(null)

  const [manualEmail, setManualEmail] = React.useState("")
  const [breachResults, setBreachResults] = React.useState<Record<string, BreachResult>>({})
  const [checkingEmail, setCheckingEmail] = React.useState<string | null>(null)
  const [breachError, setBreachError] = React.useState<string | null>(null)

  React.useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  React.useEffect(() => {
    if (!vaultFilter && vaults[0]) setVaultFilter(vaults[0].id)
  }, [vaultFilter, vaults])

  const activeVault = React.useMemo(
    () => vaults.find((v) => v.id === vaultFilter) ?? vaults[0] ?? null,
    [vaultFilter, vaults],
  )
  const writableVaults = React.useMemo(() => vaults.filter((v) => v.role !== "viewer"), [vaults])

  const scopedCiphers = React.useMemo(
    () => ciphers.filter((c) => !activeVault || c.vaultId === activeVault.id),
    [activeVault, ciphers],
  )

  const report = React.useMemo(() => analyzeVaultSecurity(scopedCiphers), [scopedCiphers])

  const runBreachCheck = async (email: string) => {
    const clean = email.trim().toLowerCase()
    if (!clean) return
    setCheckingEmail(clean)
    setBreachError(null)
    try {
      const res = await api.reports["breach-check"].post({ email: clean })
      if (res.error) {
        throw new Error(extractTreatyErrorMessage(res.error, "Breach check failed"))
      }
      const data = res.data as unknown as { report: BreachResult }
      setBreachResults((prev) => ({ ...prev, [clean]: data.report }))
    } catch (err) {
      setBreachError(err instanceof Error ? err.message : "Failed to check email")
    } finally {
      setCheckingEmail(null)
    }
  }

  const tabs: Array<{ id: ReportTab; label: string; count?: number; icon: React.ReactNode }> = [
    { id: "overview", label: "Overview", icon: <IconRadar className="size-3.5" /> },
    { id: "weak", label: "Weak", count: report.weakPasswords.length, icon: <IconAlertTriangle className="size-3.5" /> },
    { id: "reused", label: "Reused", count: report.reusedGroups.reduce((s, g) => s + g.count, 0), icon: <IconCopy className="size-3.5" /> },
    { id: "no-2fa", label: "No 2FA", count: report.noTwoFactor.length, icon: <IconShieldClock className="size-3.5" /> },
    { id: "no-passkey", label: "No Passkey", count: report.noPasskey.length, icon: <IconPasskey className="size-3.5" /> },
    { id: "breach", label: "Data Breach", count: report.uniqueEmails.length, icon: <IconRadar className="size-3.5" /> },
  ]

  const toolbar = (
    <div className="gap-3 px-4 py-3 flex w-full flex-col bg-background/85 backdrop-blur-xl">
      <div className="gap-3 flex flex-wrap items-center justify-between">
        <div className="gap-2 flex items-center">
          <IconRadar className="size-5 text-primary" />
          <h1 className="text-base font-semibold tracking-tight">Security Reports</h1>
          <Badge variant={report.healthScore >= 80 ? "primary" : "secondary"}>
            Health {report.healthScore}%
          </Badge>
        </div>
        <Select value={vaultFilter} onValueChange={setVaultFilter}>
          <SelectTrigger className="h-8 w-52 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {vaults.map((v) => (
              <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="gap-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        {tabs.map((item) => {
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id)
                setSelectedCipher(null)
                router.replace(item.id === "overview" ? "/tools/reports" : `/tools/reports/${item.id}`)
              }}
              className={`px-3 py-2 flex cursor-pointer items-center justify-between rounded-xl border text-xs font-medium transition-colors ${
                active
                  ? "border-primary/40 bg-primary/15 text-primary"
                  : "border-border bg-surface/40 hover:bg-surface/80"
              }`}
            >
              <span className="gap-1.5 flex items-center truncate">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              {item.count !== undefined && (
                <Badge variant={item.count > 0 ? "secondary" : "primary"}>{item.count}</Badge>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )

  const renderCipherList = (items: DecryptedCipher[], subtitleFn?: (c: DecryptedCipher) => string) => {
    if (items.length === 0) {
      return (
        <div className="py-10 text-center space-y-2">
          <IconShieldCheck className="size-8 mx-auto text-primary" />
          <p className="text-sm font-medium">All clear</p>
          <p className="text-xs text-muted-foreground">No items flagged in this category.</p>
        </div>
      )
    }
    return (
      <ul className="space-y-1">
        {items.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setSelectedCipher(c)}
              className={`px-3 py-2.5 flex w-full cursor-pointer items-center justify-between rounded-xl border text-start transition-colors ${
                selectedCipher?.id === c.id
                  ? "border-primary/40 bg-primary/12"
                  : "border-transparent hover:bg-accent/50"
              }`}
            >
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{c.title}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {subtitleFn ? subtitleFn(c) : c.data.itemType === "login" ? c.data.username : ""}
                </div>
              </div>
              <Badge variant="secondary">Fix</Badge>
            </button>
          </li>
        ))}
      </ul>
    )
  }

  const master = (
    <div className="p-3 space-y-4 w-full">
      {tab === "overview" && (
        <div className="space-y-3">
          <div className="rounded-2xl p-4 border border-border bg-card">
            <div className="text-xs text-muted-foreground">Total Logins Scanned</div>
            <div className="text-3xl font-semibold tracking-tight tabular-nums">{report.totalLogins}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Click any category above to inspect and fix credentials directly in place.
            </p>
          </div>
          {renderCipherList(report.weakPasswords.map((w) => w.cipher), (c) => {
            const f = report.weakPasswords.find((w) => w.cipher.id === c.id)
            return f ? `${f.entropyBits} bits · ${f.reasons[0] ?? "Weak"}` : ""
          })}
        </div>
      )}

      {tab === "weak" &&
        renderCipherList(report.weakPasswords.map((w) => w.cipher), (c) => {
          const f = report.weakPasswords.find((w) => w.cipher.id === c.id)
          return f ? `Score ${f.score}/4 · ${f.entropyBits} bits · ${f.reasons.join(", ")}` : ""
        })}

      {tab === "reused" && (
        report.reusedGroups.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <IconShieldCheck className="size-8 mx-auto text-primary" />
            <p className="text-sm font-medium">No reused passwords</p>
          </div>
        ) : (
          <div className="space-y-4">
            {report.reusedGroups.map((g, i) => (
              <div key={g.passwordHash} className="space-y-1.5 rounded-xl p-3 border border-border bg-surface/40">
                <div className="text-xs font-semibold flex items-center justify-between">
                  <span>Reuse Group #{i + 1}</span>
                  <Badge variant="secondary">{g.count} logins share this password</Badge>
                </div>
                {renderCipherList(g.ciphers)}
              </div>
            ))}
          </div>
        )
      )}

      {tab === "no-2fa" && renderCipherList(report.noTwoFactor)}
      {tab === "no-passkey" && renderCipherList(report.noPasskey)}

      {tab === "breach" && (
        <div className="space-y-4">
          <div className="space-y-2 rounded-xl p-3 border border-border bg-card">
            <Label htmlFor="breach-email" className="text-xs font-semibold">
              Check email via XposedOrNot (free, zero API key)
            </Label>
            <div className="gap-2 flex">
              <Input
                id="breach-email"
                type="email"
                value={manualEmail}
                placeholder="you@example.com"
                onChange={(e) => setManualEmail(e.target.value)}
              />
              <Button
                type="button"
                size="s"
                disabled={!manualEmail.trim() || checkingEmail !== null}
                onClick={() => void runBreachCheck(manualEmail)}
              >
                {checkingEmail === manualEmail.trim().toLowerCase() ? "Checking…" : "Check"}
              </Button>
            </div>
            {breachError && <p className="text-xs text-destructive">{breachError}</p>}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-muted-foreground">
              Emails found in vault ({report.uniqueEmails.length})
            </div>
            {report.uniqueEmails.map((em) => {
              const res = breachResults[em]
              return (
                <div key={em} className="rounded-xl p-3 space-y-2 border border-border bg-surface/40">
                  <div className="gap-2 flex items-center justify-between">
                    <span className="font-mono text-xs truncate">{em}</span>
                    <div className="gap-2 flex items-center shrink-0">
                      {res && (
                        <Badge variant={res.breached ? "destructive" : "primary"}>
                          {res.breached ? `${res.totalBreaches} breaches` : "Clean"}
                        </Badge>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="s"
                        disabled={checkingEmail === em}
                        onClick={() => void runBreachCheck(em)}
                      >
                        {checkingEmail === em ? "…" : res ? "Recheck" : "Scan"}
                      </Button>
                    </div>
                  </div>
                  {res?.breached && (
                    <ul className="space-y-1.5 pt-2 border-t border-border/60">
                      {res.breaches.map((b, i) => (
                        <li key={i} className="text-xs space-y-0.5">
                          <div className="font-semibold">
                            {b.breach} {b.breachDate ? `(${b.breachDate})` : ""}
                          </div>
                          {b.exposedData.length > 0 && (
                            <div className="text-[11px] text-muted-foreground">
                              Exposed: {b.exposedData.join(", ")}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )

  return (
    <div className="h-[calc(100vh)] min-h-0 w-full flex flex-1 flex-col overflow-hidden">
      <DualPaneLayout
        toolbar={toolbar}
        master={master}
        hasSelection={Boolean(selectedCipher)}
        storageKey="akaromi-reports-split"
        masterDefaultSize={42}
        masterMinSize={28}
        masterMaxSize={65}
        onBack={() => setSelectedCipher(null)}
        detail={
          <CipherInspector
            mode="edit"
            cipher={selectedCipher}
            activeVault={activeVault}
            writableVaults={writableVaults}
            folders={folders}
            onSaved={(saved) => setSelectedCipher(saved)}
            onDeleted={() => setSelectedCipher(null)}
          />
        }
        emptyState={
          <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-2">
            <IconRadar className="size-8 text-primary" />
            <h2 className="text-sm font-semibold">Select any flagged item to fix in place</h2>
            <p className="text-xs text-muted-foreground max-w-sm">
              Generate a stronger password, add a TOTP authenticator, or attach a FIDO2 passkey right here without leaving Reports.
            </p>
          </div>
        }
      />
    </div>
  )
}
