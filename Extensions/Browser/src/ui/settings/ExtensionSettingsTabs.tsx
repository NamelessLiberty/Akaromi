import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  IconBell,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconFileImport,
  IconFolder,
  IconFolderPlus,
  IconKeyRotate,
  IconLock,
  IconPlus,
  IconPuzzle,
  IconRefresh,
  IconShieldCheck,
  IconTrash,
  IconUpload,
  IconUserPlus,
  IconUsersGroup,
  IconVault,
  Input,
  Label,
  PasswordInput,
  PasswordStrength,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  toast,
} from "@NamelessLiberty/hephaestus"
import {
  exportAkaromiEncryptedJson,
  exportAkaromiUnencryptedJson,
  exportBitwardenJson,
  exportCsv,
  exportIrisPassJson,
  formatKeyFingerprint,
  parseImportInput,
  type DecryptedVault,
  type ImportSource,
  type KdfType,
  type VaultRole,
} from "@NamelessLiberty/akaromi-lib"
import { PASSWORD_RULE_COUNT, evaluatePasswordStrength } from "@NamelessLiberty/eleuthia-lib"
import { AppNotificationsSettings, type AppSettingsTab } from "@NamelessLiberty/eleuthia-lib/react"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"

function downloadFile(fileName: string, content: string, mime = "application/json") {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}

function VaultDetailPanel({ vault, onBack }: { vault: DecryptedVault; onBack: () => void }) {
  const {
    folders,
    updateVaultMeta,
    deleteVault,
    createFolder,
    deleteFolder,
    prepareInvite,
    sendInvite,
    confirmAwaitingMember,
    updateMemberRole,
    rotateSharedVaultKey,
    cancelOrLeaveMembership,
  } = useExtensionVault()

  const canManage = vault.role === "owner" || vault.role === "admin"
  const isOwner = vault.role === "owner"
  const vaultFolders = folders.filter((f) => f.vaultId === vault.id)

  const [name, setName] = React.useState(vault.meta.name)
  const [description, setDescription] = React.useState(vault.meta.description ?? "")
  const [folderName, setFolderName] = React.useState("")
  const [folderParent, setFolderParent] = React.useState("__root__")
  const [identifier, setIdentifier] = React.useState("")
  const [inviteRole, setInviteRole] = React.useState<Exclude<VaultRole, "owner">>("editor")
  const [lookup, setLookup] = React.useState<Awaited<ReturnType<typeof prepareInvite>> | null>(null)
  const [busy, setBusy] = React.useState(false)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Button type="button" variant="ghost" size="s" onClick={onBack}>
          <IconChevronLeft className="size-4" />
          <span>All Vaults</span>
        </Button>
        <Badge variant="secondary" className="capitalize">{vault.isPersonal ? "Personal" : vault.role}</Badge>
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><IconVault className="size-4 text-primary" />{vault.meta.name}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label>Name</Label>
            <Input value={name} readOnly={!canManage} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Description</Label>
            <Textarea rows={2} value={description} readOnly={!canManage} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {canManage && (
            <Button
              size="s"
              disabled={busy || !name.trim()}
              onClick={async () => {
                setBusy(true)
                try {
                  await updateVaultMeta(vault.id, { ...vault.meta, name: name.trim(), description: description.trim() || undefined })
                  toast.success("Vault updated")
                } finally {
                  setBusy(false)
                }
              }}
            >
              Save Details
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><IconFolder className="size-4 text-primary" />Folders</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {vaultFolders.length === 0 ? (
            <p className="text-xs text-muted-foreground">No folders yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {vaultFolders.map((f) => (
                <li key={f.id} className="flex items-center justify-between rounded-xl border border-border bg-surface/50 px-3 py-2 text-xs">
                  <span className="flex items-center gap-2"><IconFolder className="size-3.5 text-muted-foreground" />{f.name}</span>
                  {vault.role !== "viewer" && (
                    <Button variant="ghost" size="s" iconOnly aria-label={`Delete ${f.name}`} onClick={() => void deleteFolder(f.id)}>
                      <IconTrash className="size-3.5 text-destructive" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {vault.role !== "viewer" && (
            <div className="flex flex-wrap items-end gap-2 border-t border-border pt-2">
              <div className="min-w-36 flex-1 space-y-1">
                <Label className="text-[11px]">New folder</Label>
                <Input value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder="Folder name" />
              </div>
              <div className="w-36 space-y-1">
                <Label className="text-[11px]">Parent</Label>
                <Select value={folderParent} onValueChange={setFolderParent}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__root__">Top level</SelectItem>
                    {vaultFolders.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <Button
                size="s"
                disabled={!folderName.trim()}
                onClick={async () => {
                  await createFolder(vault.id, folderName.trim(), folderParent === "__root__" ? null : folderParent)
                  setFolderName("")
                  setFolderParent("__root__")
                }}
              >
                <IconFolderPlus className="size-4" />
                <span>Add</span>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {!vault.isPersonal && (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><IconUsersGroup className="size-4 text-primary" />Members &amp; Sharing</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <ul className="space-y-2">
              {vault.members.map((m) => (
                <li key={m.id || m.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface/50 px-3 py-2 text-xs">
                  <div>
                    <div className="font-semibold">{m.displayName || m.username} <span className="font-normal text-muted-foreground">@{m.username}</span></div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <Badge variant={m.status === "active" ? "primary" : "secondary"}>{m.status}</Badge>
                      <span className="capitalize text-muted-foreground">{m.role}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canManage && m.status === "accepted_awaiting_key" && m.publicKey && (
                      <Button size="s" onClick={() => void confirmAwaitingMember(vault.id, m.id, m.publicKey!)}>Grant Key</Button>
                    )}
                    {isOwner && m.role !== "owner" && m.status === "active" && (
                      <Select value={m.role} onValueChange={(r) => void updateMemberRole(vault.id, m.id, r as Exclude<VaultRole, "owner">)}>
                        <SelectTrigger className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="admin">Admin</SelectItem>
                          <SelectItem value="editor">Editor</SelectItem>
                          <SelectItem value="viewer">Viewer</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                    {canManage && m.role !== "owner" && (
                      <Button
                        variant="ghost"
                        size="s"
                        iconOnly
                        aria-label={`Remove ${m.username}`}
                        onClick={() => void (m.status === "active" ? rotateSharedVaultKey(vault.id, m.id) : cancelOrLeaveMembership(vault.id, m.id))}
                      >
                        <IconTrash className="size-3.5 text-destructive" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>

            {canManage && (
              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center gap-2 text-xs font-semibold"><IconUserPlus className="size-4 text-primary" />Invite User</div>
                <div className="flex gap-2">
                  <Input value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="Username or email" />
                  <Button variant="outline" size="s" disabled={!identifier.trim()} onClick={async () => setLookup(await prepareInvite(vault.id, identifier.trim()))}>
                    Lookup
                  </Button>
                </div>
                {lookup && (
                  <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs">
                    <div>Found <strong>@{lookup.targetUser.username}</strong> {lookup.initialized ? <Badge>Ready</Badge> : <Badge variant="secondary">Pending Setup</Badge>}</div>
                    <Select value={inviteRole} onValueChange={(r) => setInviteRole(r as Exclude<VaultRole, "owner">)}>
                      <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {isOwner && <SelectItem value="admin">Admin</SelectItem>}
                        <SelectItem value="editor">Editor</SelectItem>
                        <SelectItem value="viewer">Viewer</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button size="s" onClick={async () => {
                      await sendInvite(vault.id, lookup.targetUser.id, inviteRole, lookup.akaromiPublicKey)
                      setLookup(null)
                      setIdentifier("")
                      toast.success("Invite sent")
                    }}>
                      Send Invite
                    </Button>
                  </div>
                )}
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button variant="outline" size="s" onClick={() => void rotateSharedVaultKey(vault.id)}>
                    <IconKeyRotate className="size-4" />
                    <span>Rotate Key</span>
                  </Button>
                  {isOwner && (
                    <Button variant="destructive" size="s" onClick={async () => {
                      if (window.confirm("Delete this vault permanently?")) {
                        await deleteVault(vault.id)
                        onBack()
                      }
                    }}>
                      <IconTrash className="size-4" />
                      <span>Delete Vault</span>
                    </Button>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function VaultsTab() {
  const { lifecycle, vaults, folders, ciphers, createVault } = useExtensionVault()
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [name, setName] = React.useState("")
  const [desc, setDesc] = React.useState("")

  if (lifecycle !== "unlocked") {
    return <Card><CardHeader><CardTitle>Vaults</CardTitle><CardDescription>Unlock Akaromi to manage vaults and folders.</CardDescription></CardHeader></Card>
  }

  const selected = vaults.find((v) => v.id === selectedId)
  if (selected) return <VaultDetailPanel vault={selected} onBack={() => setSelectedId(null)} />

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><IconPlus className="size-4 text-primary" />Create Vault</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Vault name" />
            <Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Description (optional)" />
          </div>
          <Button size="s" disabled={!name.trim()} onClick={async () => {
            const v = await createVault({ name: name.trim(), description: desc.trim() || undefined })
            setName("")
            setDesc("")
            setSelectedId(v.id)
          }}>
            <IconPlus className="size-4" />
            <span>Create Vault</span>
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Available Vaults</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {vaults.map((v) => {
            const fCount = folders.filter((f) => f.vaultId === v.id).length
            const iCount = ciphers.filter((c) => c.vaultId === v.id && !c.deletedAt).length
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedId(v.id)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface/50 p-3 text-start hover:bg-accent/50"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{v.meta.name}</div>
                  <div className="text-xs text-muted-foreground">{iCount} items · {fCount} folders</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="capitalize">{v.isPersonal ? "Personal" : v.role}</Badge>
                  <IconChevronRight className="size-4 text-muted-foreground" />
                </div>
              </button>
            )
          })}
        </CardContent>
      </Card>
    </div>
  )
}

function LockingTab() {
  const { settings, updateSettings, pinEnabled, enablePin, disablePin, lifecycle } = useExtensionVault()
  const [pin, setPin] = React.useState("")
  const [persist, setPersist] = React.useState(true)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Vault Locking</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-xs space-y-1.5">
            <Label>Auto-lock after inactivity</Label>
            <Select value={String(settings.autoLockMinutes)} onValueChange={(v) => void updateSettings({ autoLockMinutes: Number(v) })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 minute</SelectItem>
                <SelectItem value="5">5 minutes</SelectItem>
                <SelectItem value="15">15 minutes</SelectItem>
                <SelectItem value="30">30 minutes</SelectItem>
                <SelectItem value="60">1 hour</SelectItem>
                <SelectItem value="240">4 hours</SelectItem>
                <SelectItem value="0">Never</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface/50 px-3 py-2.5">
            <span className="text-sm font-medium">Lock when hidden</span>
            <Switch checked={settings.lockOnHidden} onCheckedChange={(c) => void updateSettings({ lockOnHidden: Boolean(c) })} />
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Local PIN Unlock</CardTitle>
          <CardDescription>Wiped automatically after 5 incorrect attempts.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {pinEnabled ? (
            <Button variant="outline" size="s" onClick={() => void disablePin()}>Disable PIN</Button>
          ) : lifecycle === "unlocked" ? (
            <div className="space-y-2">
              <PasswordInput value={pin} onChange={(e) => setPin(e.target.value)} placeholder="New PIN (4+ characters)" />
              <label className="flex items-center justify-between text-xs">
                <span>Persist across browser restarts</span>
                <Switch checked={persist} onCheckedChange={(c) => setPersist(Boolean(c))} />
              </label>
              <Button size="s" disabled={pin.length < 4} onClick={async () => { await enablePin(pin, persist); setPin("") }}>
                Enable PIN
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Unlock vault first to configure a PIN.</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function EncryptionTab() {
  const { account, changeMasterPassword, lifecycle } = useExtensionVault()
  const [curPw, setCurPw] = React.useState("")
  const [newPw, setNewPw] = React.useState("")
  const [kdf, setKdf] = React.useState<KdfType>(account?.kdfParams?.kdfType ?? "argon2id")
  const pwEval = React.useMemo(() => evaluatePasswordStrength(newPw), [newPw])

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Key Metadata</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          <div className="flex justify-between"><span className="text-muted-foreground">Key Version</span><span className="font-mono">v{account?.keyVersion ?? "—"}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">KDF</span><span className="font-mono">{account?.kdfParams?.kdfType ?? "—"}</span></div>
          <div className="flex justify-between gap-2"><span className="text-muted-foreground">Fingerprint</span><span className="font-mono text-end">{account?.publicKey ? formatKeyFingerprint(account.publicKey) : "—"}</span></div>
        </CardContent>
      </Card>

      {lifecycle === "unlocked" && (
        <Card>
          <CardHeader><CardTitle>Change Master Password</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <PasswordInput value={curPw} onChange={(e) => setCurPw(e.target.value)} placeholder="Current Master Password" />
            <PasswordInput value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="New Master Password (12+ chars)" />
            {newPw && <PasswordStrength score={pwEval.score} maxScore={PASSWORD_RULE_COUNT} strengthLabel={pwEval.strengthLabel} rules={pwEval.rules} />}
            <Select value={kdf} onValueChange={(v) => setKdf(v as KdfType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="argon2id">Argon2id</SelectItem>
                <SelectItem value="pbkdf2-sha256">PBKDF2-SHA256</SelectItem>
              </SelectContent>
            </Select>
            <Button size="s" disabled={!curPw || newPw.length < 12} onClick={async () => {
              await changeMasterPassword(curPw, newPw, kdf)
              setCurPw("")
              setNewPw("")
              toast.success("Master Password updated")
            }}>
              Update Master Password
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function ImportExportTab() {
  const { vaults, ciphers, folders, importIntoVault, lifecycle } = useExtensionVault()
  const writableVaults = vaults.filter((v) => v.role !== "viewer")
  const [targetVaultId, setTargetVaultId] = React.useState(writableVaults[0]?.id ?? "")
  const [source, setSource] = React.useState<ImportSource>("auto")
  const [exportPass, setExportPass] = React.useState("")
  const [rawText, setRawText] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  if (lifecycle !== "unlocked") {
    return <Card><CardHeader><CardTitle>Import / Export</CardTitle><CardDescription>Unlock Akaromi to import or export vault data.</CardDescription></CardHeader></Card>
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><IconUpload className="size-4 text-primary" />Import</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Select value={source} onValueChange={(v) => setSource(v as ImportSource)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto-detect</SelectItem>
                <SelectItem value="bitwarden">Bitwarden JSON</SelectItem>
                <SelectItem value="iris">IRIS Pass JSON</SelectItem>
                <SelectItem value="1password">1Password</SelectItem>
                <SelectItem value="proton">Proton Pass</SelectItem>
                <SelectItem value="google">Google CSV</SelectItem>
                <SelectItem value="apple">Apple CSV</SelectItem>
                <SelectItem value="lastpass">LastPass CSV</SelectItem>
                <SelectItem value="nordpass">NordPass CSV</SelectItem>
              </SelectContent>
            </Select>
            <Select value={targetVaultId || writableVaults[0]?.id || ""} onValueChange={setTargetVaultId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {writableVaults.map((v) => <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Textarea rows={4} value={rawText} onChange={(e) => setRawText(e.target.value)} placeholder="Paste JSON or CSV export content…" />
          <Button size="s" disabled={busy || !rawText.trim()} onClick={async () => {
            setBusy(true)
            try {
              const parsed = await parseImportInput({
                fileName: source === "bitwarden" ? "export.json" : source === "iris" ? "iris.json" : source === "akaromi" ? "akaromi.json" : "export.csv",
                textContent: rawText,
                source,
              })
              const count = await importIntoVault(targetVaultId || writableVaults[0]!.id, parsed.folders, parsed.items)
              setRawText("")
              toast.success(`Imported ${count} items`)
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Import failed")
            } finally {
              setBusy(false)
            }
          }}>
            <IconFileImport className="size-4" />
            <span>Import Items</span>
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><IconDownload className="size-4 text-primary" />Export</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <PasswordInput value={exportPass} onChange={(e) => setExportPass(e.target.value)} placeholder="Passphrase (for encrypted JSON export)" />
          <div className="flex flex-wrap gap-2">
            <Button size="s" variant="outline" onClick={async () => {
              if (!exportPass) { toast.error("Enter a passphrase for encrypted export"); return }
              const json = await exportAkaromiEncryptedJson(folders, ciphers, exportPass)
              downloadFile("akaromi-encrypted.json", json)
            }}>Encrypted JSON</Button>
            <Button size="s" variant="outline" onClick={() => downloadFile("akaromi-export.json", exportAkaromiUnencryptedJson(folders, ciphers))}>Akaromi JSON</Button>
            <Button size="s" variant="outline" onClick={() => downloadFile("bitwarden-export.json", exportBitwardenJson(folders, ciphers))}>Bitwarden JSON</Button>
            <Button size="s" variant="outline" onClick={() => downloadFile("iris-pass-export.json", exportIrisPassJson(folders, ciphers))}>IRIS JSON</Button>
            <Button size="s" variant="outline" onClick={() => downloadFile("akaromi-export.csv", exportCsv(folders, ciphers), "text/csv")}>CSV</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function ExtensionSettingsTab() {
  const {
    preferences,
    updatePreferences,
    serverConfig,
    setServerUrl,
    offlineMode,
    lastSyncedAt,
    syncNow,
    clearOfflineCache,
  } = useExtensionVault()

  const [serverDraft, setServerDraft] = React.useState(serverConfig.serverUrl)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><IconPuzzle className="size-4 text-primary" />Autofill &amp; Passkeys</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {([
            ["enableInlineAutofill", "Inline autofill icon & popover"],
            ["enableCardIdentityAutofill", "Autofill Cards & Identities"],
            ["autoCopyTotpOnAutofill", "Auto-copy TOTP code on autofill"],
            ["promptToSaveLogins", "Prompt to save/update logins in separate window"],
            ["enablePasskeys", "FIDO2 / WebAuthn Passkey interception"],
            ["showBadgeCount", "Toolbar badge showing matching logins count"],
          ] as const).map(([key, label]) => (
            <label key={key} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface/50 px-3 py-2 text-xs font-medium">
              <span>{label}</span>
              <Switch checked={preferences[key]} onCheckedChange={(c) => void updatePreferences({ [key]: Boolean(c) })} />
            </label>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Server &amp; Offline Encrypted Cache</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input value={serverDraft} onChange={(e) => setServerDraft(e.target.value)} className="h-8 font-mono text-xs" />
            <Button size="s" variant="outline" onClick={async () => {
              const res = await setServerUrl(serverDraft)
              if (res.ok) toast.success(`Connected to ${res.config.serverUrl}`)
              else toast.error(res.error ?? "Server unreachable")
            }}>Save</Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Status: {offlineMode ? "Offline (Cached)" : "Online"}</span>
            <span>Last sync: {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : "Never"}</span>
          </div>
          <div className="flex gap-2">
            <Button size="s" variant="outline" onClick={() => void syncNow()}>
              <IconRefresh className="size-3.5" />
              <span>Sync Now</span>
            </Button>
            <Button size="s" variant="destructive" onClick={() => void clearOfflineCache()}>
              <IconTrash className="size-3.5" />
              <span>Clear Offline Cache</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export const extensionAkaromiSettingsTabs: AppSettingsTab[] = [
  { id: "vaults", label: "Vaults", icon: <IconVault className="size-4" />, component: VaultsTab },
  { id: "locking", label: "Locking & PIN", icon: <IconLock className="size-4" />, component: LockingTab },
  { id: "encryption", label: "Encryption & Rotation", icon: <IconShieldCheck className="size-4" />, component: EncryptionTab },
  { id: "import-export", label: "Import / Export", icon: <IconUpload className="size-4" />, component: ImportExportTab },
  { id: "extension", label: "Extension", icon: <IconPuzzle className="size-4" />, component: ExtensionSettingsTab },
  {
    id: "notifications",
    label: "Notifications",
    icon: <IconBell className="size-4" />,
    component: () => <AppNotificationsSettings appId="akaromi" appName="Akaromi" />,
  },
]
