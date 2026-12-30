import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DualPaneLayout,
  IconAlertTriangle,
  IconCopy,
  IconPasskey,
  IconRadar,
  IconShieldCheck,
  IconShieldClock,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@NamelessLiberty/hephaestus"
import {
  analyzeVaultSecurity,
  Base64Generator,
  createAkaromiTreaty,
  extractTreatyErrorMessage,
  PassphraseGenerator,
  PasswordGenerator,
  RsaKeyGenerator,
  SshKeyGenerator,
  type DecryptedCipher,
  type DecryptedKeyData,
} from "@NamelessLiberty/akaromi-lib"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"
import { ExtensionCipherInspector } from "./ExtensionCipherInspector"

export type GeneratorTool = "password" | "passphrase" | "base64" | "rsa" | "ssh"
export type ReportTab = "overview" | "weak" | "reused" | "no-2fa" | "no-passkey" | "breach"

export function ExtensionGeneratorWorkspace({ tool }: { tool: GeneratorTool }) {
  const { vaults, createCipher } = useExtensionVault()
  const writableVaults = vaults.filter((v) => v.role !== "viewer")
  const [targetVaultId, setTargetVaultId] = React.useState(writableVaults[0]?.id ?? "")

  const saveKeyToVault = async (title: string, data: DecryptedKeyData) => {
    const vid = targetVaultId || writableVaults[0]?.id
    if (!vid) {
      toast.error("No writable vault available")
      return
    }
    await createCipher({
      vaultId: vid,
      type: "KEY",
      title,
      data,
    })
    toast.success(`${data.keySubtype} key saved to vault`)
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 space-y-4">
      {(tool === "rsa" || tool === "ssh") && writableVaults.length > 0 && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Save generated keys to:</span>
          <Select value={targetVaultId || writableVaults[0]!.id} onValueChange={setTargetVaultId}>
            <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {writableVaults.map((v) => <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      {tool === "password" && <PasswordGenerator />}
      {tool === "passphrase" && <PassphraseGenerator />}
      {tool === "base64" && <Base64Generator />}
      {tool === "rsa" && <RsaKeyGenerator onSaveToVault={saveKeyToVault} />}
      {tool === "ssh" && <SshKeyGenerator onSaveToVault={saveKeyToVault} />}
    </div>
  )
}

interface BreachResult {
  email: string
  breached: boolean
  totalBreaches: number
  riskLabel: string | null
  breaches: Array<{ breach: string; domain: string | null; breachDate: string | null; exposedData: string[] }>
}

export function ExtensionReportsWorkspace({ initialTab = "overview" }: { initialTab?: ReportTab }) {
  const { vaults, folders, ciphers, serverConfig } = useExtensionVault()
  const api = React.useMemo(() => createAkaromiTreaty(serverConfig.apiBaseUrl), [serverConfig.apiBaseUrl])

  const [tab, setTab] = React.useState<ReportTab>(initialTab)
  const [vaultFilter, setVaultFilter] = React.useState(vaults[0]?.id ?? "")
  const [selectedCipher, setSelectedCipher] = React.useState<DecryptedCipher | null>(null)
  const [manualEmail, setManualEmail] = React.useState("")
  const [breachResults, setBreachResults] = React.useState<Record<string, BreachResult>>({})
  const [checkingEmail, setCheckingEmail] = React.useState<string | null>(null)

  React.useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  const activeVault = vaults.find((v) => v.id === vaultFilter) ?? vaults[0] ?? null
  const writableVaults = vaults.filter((v) => v.role !== "viewer")
  const scoped = ciphers.filter((c) => !activeVault || c.vaultId === activeVault.id)
  const report = React.useMemo(() => analyzeVaultSecurity(scoped), [scoped])

  const runBreachCheck = async (email: string) => {
    const clean = email.trim().toLowerCase()
    if (!clean) return
    setCheckingEmail(clean)
    try {
      const res = await api.reports["breach-check"].post({ email: clean })
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Breach check failed"))
      const data = res.data as unknown as { report: BreachResult }
      setBreachResults((prev) => ({ ...prev, [clean]: data.report }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Breach check failed")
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
    { id: "breach", label: "Breaches", count: report.uniqueEmails.length, icon: <IconRadar className="size-3.5" /> },
  ]

  const header = (
    <div className="flex flex-col gap-2.5 px-3 py-2.5 bg-background/85 backdrop-blur-xl">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IconRadar className="size-4 text-primary" />
          <h1 className="text-sm font-semibold">Security Reports</h1>
          <Badge variant={report.healthScore >= 80 ? "primary" : "secondary"}>{report.healthScore}%</Badge>
        </div>
        <Select value={activeVault?.id ?? ""} onValueChange={setVaultFilter}>
          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{vaults.map((v) => <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="no-scrollbar flex gap-1 overflow-x-auto pb-0.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => { setTab(t.id); setSelectedCipher(null) }}
            className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
              tab === t.id ? "border-primary/40 bg-primary/15 text-primary" : "border-border bg-surface/40"
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
            {t.count !== undefined && <Badge variant="secondary" size="s">{t.count}</Badge>}
          </button>
        ))}
      </div>
    </div>
  )

  const renderCipherBtn = (cipher: DecryptedCipher, note?: string) => (
    <button
      key={cipher.id}
      type="button"
      onClick={() => setSelectedCipher(cipher)}
      className={`flex w-full cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-start text-xs ${
        selectedCipher?.id === cipher.id ? "border-primary/40 bg-primary/12" : "border-border bg-surface/40 hover:bg-accent/50"
      }`}
    >
      <div className="min-w-0">
        <div className="truncate font-semibold">{cipher.title}</div>
        {note && <div className="truncate text-muted-foreground">{note}</div>}
      </div>
    </button>
  )

  const master = (
    <div className="h-full space-y-2.5 overflow-y-auto p-3">
      {tab === "overview" && (
        <div className="grid grid-cols-2 gap-2">
          <Card><CardHeader className="p-3"><CardTitle className="text-xs text-muted-foreground">Health Score</CardTitle></CardHeader><CardContent className="p-3 pt-0 text-2xl font-bold text-primary">{report.healthScore}%</CardContent></Card>
          <Card><CardHeader className="p-3"><CardTitle className="text-xs text-muted-foreground">Weak</CardTitle></CardHeader><CardContent className="p-3 pt-0 text-2xl font-bold">{report.weakPasswords.length}</CardContent></Card>
          <Card><CardHeader className="p-3"><CardTitle className="text-xs text-muted-foreground">Reused Groups</CardTitle></CardHeader><CardContent className="p-3 pt-0 text-2xl font-bold">{report.reusedGroups.length}</CardContent></Card>
          <Card><CardHeader className="p-3"><CardTitle className="text-xs text-muted-foreground">No 2FA</CardTitle></CardHeader><CardContent className="p-3 pt-0 text-2xl font-bold">{report.noTwoFactor.length}</CardContent></Card>
        </div>
      )}
      {tab === "weak" && (report.weakPasswords.length === 0 ? <p className="text-xs text-muted-foreground">No weak passwords found.</p> : report.weakPasswords.map((w) => renderCipherBtn(w.cipher, `${w.entropyBits} bits`))) }
      {tab === "reused" && (report.reusedGroups.length === 0 ? <p className="text-xs text-muted-foreground">No reused passwords found.</p> : report.reusedGroups.map((g, idx) => (
        <div key={idx} className="space-y-1.5 rounded-xl border border-border p-2.5">
          <div className="text-xs font-semibold">{g.count} items share this password</div>
          {g.ciphers.map((c) => renderCipherBtn(c))}
        </div>
      )))}
      {tab === "no-2fa" && report.noTwoFactor.map((c) => renderCipherBtn(c, "No TOTP configured"))}
      {tab === "no-passkey" && report.noPasskey.map((c) => renderCipherBtn(c, "No passkey saved"))}
      {tab === "breach" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <Input value={manualEmail} onChange={(e) => setManualEmail(e.target.value)} placeholder="Check email address…" className="h-8 text-xs" />
            <Button size="s" disabled={!manualEmail.trim() || checkingEmail !== null} onClick={() => void runBreachCheck(manualEmail)}>Check</Button>
          </div>
          {report.uniqueEmails.map((email) => {
            const res = breachResults[email]
            return (
              <div key={email} className="space-y-1 rounded-xl border border-border bg-surface/40 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{email}</span>
                  <Button size="s" variant="outline" disabled={checkingEmail === email} onClick={() => void runBreachCheck(email)}>
                    {checkingEmail === email ? "Checking…" : "Scan"}
                  </Button>
                </div>
                {res && (
                  <div className={res.breached ? "text-destructive" : "text-primary"}>
                    {res.breached ? `${res.totalBreaches} breach(es) found` : "No breaches found"}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )

  const detail = selectedCipher ? (
    <ExtensionCipherInspector
      mode="edit"
      cipher={selectedCipher}
      activeVault={activeVault}
      writableVaults={writableVaults}
      folders={folders}
      onSaved={(s) => setSelectedCipher(s)}
      onDeleted={() => setSelectedCipher(null)}
    />
  ) : (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
      <IconShieldCheck className="size-8 opacity-40" />
      <span>Select a flagged item to fix it right here.</span>
    </div>
  )

  return <DualPaneLayout className="h-full min-h-0 flex-1" toolbar={header} master={master} detail={detail} hasSelection={Boolean(selectedCipher)} onBack={() => setSelectedCipher(null)} />
}
