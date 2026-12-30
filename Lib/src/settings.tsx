"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogAction,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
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
  IconShieldCheck,
  IconTrash,
  IconUpload,
  IconUserPlus,
  IconUsersGroup,
  IconVault,
} from "@NamelessLiberty/hephaestus"
import { PASSWORD_RULE_COUNT, evaluatePasswordStrength } from "@NamelessLiberty/eleuthia-lib"
import { AppNotificationsSettings, type AppSettingsTab } from "@NamelessLiberty/eleuthia-lib/react"
import { appMeta } from "./config"
import { useAppI18n } from "./i18n"
import { formatKeyFingerprint, type KdfType } from "./crypto"
import { useAkaromiVault } from "./context/AkaromiVaultProvider"
import { createAkaromiTreaty, extractTreatyErrorMessage } from "./treaty"
import { parseImportInput, type ImportSource } from "./importers"
import {
  exportAkaromiEncryptedJson,
  exportAkaromiUnencryptedJson,
  exportBitwardenJson,
  exportCsv,
  exportIrisPassJson,
} from "./exporters"
import type { AkaromiSettingsData, DecryptedVault, VaultRole } from "./types"

function downloadBlob(fileName: string, content: string, mime = "application/json") {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}

function VaultDetailSettings({
  vault,
  onBack,
  onDeleted,
}: {
  vault: DecryptedVault
  onBack: () => void
  onDeleted: () => void
}) {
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
  } = useAkaromiVault()

  const canManage = vault.role === "owner" || vault.role === "admin"
  const isOwner = vault.role === "owner"
  const vaultFolders = folders.filter((f) => f.vaultId === vault.id)

  const [name, setName] = React.useState(vault.meta.name)
  const [description, setDescription] = React.useState(vault.meta.description ?? "")
  const [newFolderName, setNewFolderName] = React.useState("")
  const [newFolderParent, setNewFolderParent] = React.useState("__root__")

  const [identifier, setIdentifier] = React.useState("")
  const [inviteRole, setInviteRole] = React.useState<Exclude<VaultRole, "owner">>("editor")
  const [customMessage, setCustomMessage] = React.useState("")
  const [lookupResult, setLookupResult] = React.useState<{
    targetUser: { id: string; username: string; displayName: string | null; avatarUrl: string | null }
    akaromiPublicKey: string | null
    initialized: boolean
  } | null>(null)

  const [busy, setBusy] = React.useState(false)
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [rotateOpen, setRotateOpen] = React.useState(false)
  const [removeMemberTarget, setRemoveMemberTarget] = React.useState<{ id: string; username: string } | null>(null)

  React.useEffect(() => {
    setName(vault.meta.name)
    setDescription(vault.meta.description ?? "")
    setLookupResult(null)
    setFeedback(null)
  }, [vault.id, vault.meta.description, vault.meta.name])

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    setFeedback(null)
    try {
      await updateVaultMeta(vault.id, { ...vault.meta, name: name.trim(), description: description.trim() || undefined })
      setFeedback({ ok: true, text: "Vault updated." })
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Failed to update vault" })
    } finally {
      setBusy(false)
    }
  }

  const handleLookup = async () => {
    if (!identifier.trim()) return
    setBusy(true)
    setFeedback(null)
    setLookupResult(null)
    try {
      const res = await prepareInvite(vault.id, identifier.trim())
      setLookupResult(res)
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Lookup failed" })
    } finally {
      setBusy(false)
    }
  }

  const handleSendInvite = async () => {
    if (!lookupResult) return
    setBusy(true)
    setFeedback(null)
    try {
      await sendInvite(
        vault.id,
        lookupResult.targetUser.id,
        inviteRole,
        lookupResult.akaromiPublicKey,
        customMessage.trim() || undefined,
      )
      setIdentifier("")
      setCustomMessage("")
      setLookupResult(null)
      setFeedback({ ok: true, text: "Invitation sent." })
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Failed to send invite" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="gap-2 flex items-center justify-between">
        <Button type="button" variant="ghost" size="s" onClick={onBack}>
          <IconChevronLeft className="size-4" aria-hidden="true" />
          <span>All Vaults</span>
        </Button>
        <Badge variant="secondary" className="capitalize">
          {vault.isPersonal ? "Personal" : vault.role}
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <div className="gap-2 flex items-center">
            <IconVault className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>{vault.meta.name}</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSaveMeta(e)} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="sv-name">Vault name</Label>
              <Input
                id="sv-name"
                value={name}
                readOnly={!canManage}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sv-desc">Description</Label>
              <Textarea
                id="sv-desc"
                rows={2}
                value={description}
                readOnly={!canManage}
                placeholder="Optional description"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            {canManage && (
              <Button type="submit" size="s" disabled={busy || !name.trim()}>
                Save Vault Details
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="gap-2 flex items-center">
            <IconFolder className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>Folders</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {vaultFolders.length === 0 ? (
            <p className="text-xs text-muted-foreground">No folders yet in this vault.</p>
          ) : (
            <ul className="space-y-1.5">
              {vaultFolders.map((f) => {
                const parent = f.parentId ? vaultFolders.find((x) => x.id === f.parentId) : null
                return (
                  <li
                    key={f.id}
                    className="px-3 py-2 flex items-center justify-between rounded-xl border border-border bg-surface/50 text-xs"
                  >
                    <span className="gap-2 flex items-center">
                      <IconFolder className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span className="font-medium">{f.name}</span>
                      {parent && <span className="text-muted-foreground">inside {parent.name}</span>}
                    </span>
                    {vault.role !== "viewer" && (
                      <Tooltip>
                        <TooltipTrigger>
                          <Button
                            type="button"
                            variant="ghost"
                            size="s"
                            iconOnly
                            aria-label={`Delete folder ${f.name}`}
                            onClick={() => void deleteFolder(f.id)}
                          >
                            <IconTrash className="size-3.5 text-destructive" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Delete folder</TooltipContent>
                      </Tooltip>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {vault.role !== "viewer" && (
            <div className="gap-2 pt-2 flex flex-wrap items-end border-t border-border">
              <div className="space-y-1 flex-1 min-w-36">
                <Label className="text-[11px] text-muted-foreground">New folder</Label>
                <Input
                  value={newFolderName}
                  placeholder="Folder name"
                  onChange={(e) => setNewFolderName(e.target.value)}
                />
              </div>
              <div className="space-y-1 w-44">
                <Label className="text-[11px] text-muted-foreground">Parent</Label>
                <Select value={newFolderParent} onValueChange={setNewFolderParent}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__root__">Top level</SelectItem>
                    {vaultFolders.map((f) => (
                      <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                size="s"
                disabled={!newFolderName.trim()}
                onClick={async () => {
                  await createFolder(
                    vault.id,
                    newFolderName.trim(),
                    newFolderParent === "__root__" ? null : newFolderParent,
                  )
                  setNewFolderName("")
                  setNewFolderParent("__root__")
                }}
              >
                <IconFolderPlus className="size-4" aria-hidden="true" />
                <span>Add</span>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {!vault.isPersonal && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="gap-2 flex items-center">
                <IconUsersGroup className="size-4 text-primary" aria-hidden="true" />
                <CardTitle>Members &amp; Sharing</CardTitle>
              </div>
              <Badge variant="secondary">Key v{vault.keyVersion}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <ul className="space-y-2">
              {vault.members.map((m) => (
                <li
                  key={m.id || m.userId}
                  className="gap-2 px-3 py-2.5 flex flex-wrap items-center justify-between rounded-xl border border-border bg-surface/50 text-xs"
                >
                  <div>
                    <div className="font-semibold">
                      {m.displayName || m.username}{" "}
                      <span className="font-normal text-muted-foreground">@{m.username}</span>
                    </div>
                    <div className="gap-2 mt-0.5 flex items-center">
                      <Badge variant={m.status === "active" ? "primary" : "secondary"}>{m.status}</Badge>
                      <span className="capitalize text-muted-foreground">{m.role}</span>
                    </div>
                  </div>
                  <div className="gap-1.5 flex items-center">
                    {canManage && m.status === "accepted_awaiting_key" && m.publicKey && (
                      <Button
                        type="button"
                        size="s"
                        onClick={() => void confirmAwaitingMember(vault.id, m.id, m.publicKey!)}
                      >
                        Grant Key
                      </Button>
                    )}
                    {isOwner && m.role !== "owner" && m.status === "active" && (
                      <Select
                        value={m.role}
                        onValueChange={(r) =>
                          void updateMemberRole(vault.id, m.id, r as Exclude<VaultRole, "owner">)
                        }
                      >
                        <SelectTrigger className="w-24 h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="admin">Admin</SelectItem>
                          <SelectItem value="editor">Editor</SelectItem>
                          <SelectItem value="viewer">Viewer</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                    {canManage && m.role !== "owner" && (
                      <Tooltip>
                        <TooltipTrigger>
                          <Button
                            type="button"
                            variant="ghost"
                            size="s"
                            iconOnly
                            aria-label={`Remove ${m.username}`}
                            onClick={() => {
                              if (m.status === "active") {
                                setRemoveMemberTarget({ id: m.id, username: m.username })
                              } else {
                                void cancelOrLeaveMembership(vault.id, m.id)
                              }
                            }}
                          >
                            <IconTrash className="size-3.5 text-destructive" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Remove member</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </li>
              ))}
            </ul>

            {canManage && (
              <div className="space-y-3 pt-3 border-t border-border">
                <div className="gap-2 flex items-center text-xs font-semibold">
                  <IconUserPlus className="size-4 text-primary" aria-hidden="true" />
                  <span>Invite User</span>
                </div>
                <div className="gap-2 flex flex-wrap">
                  <Input
                    value={identifier}
                    placeholder="Exact username or email"
                    className="flex-1 min-w-44"
                    onChange={(e) => setIdentifier(e.target.value)}
                  />
                  <Button type="button" variant="outline" size="s" disabled={busy || !identifier.trim()} onClick={() => void handleLookup()}>
                    Lookup User
                  </Button>
                </div>

                {lookupResult && (
                  <div className="space-y-2.5 rounded-xl p-3 border border-primary/30 bg-primary/5">
                    <div className="text-xs">
                      Found <span className="font-semibold">@{lookupResult.targetUser.username}</span>{" "}
                      {lookupResult.initialized ? (
                        <Badge>Ready</Badge>
                      ) : (
                        <Badge variant="secondary">Pending Setup</Badge>
                      )}
                    </div>
                    <div className="gap-2 grid grid-cols-1 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-[11px]">Role</Label>
                        <Select value={inviteRole} onValueChange={(r) => setInviteRole(r as Exclude<VaultRole, "owner">)}>
                          <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {isOwner && <SelectItem value="admin">Admin</SelectItem>}
                            <SelectItem value="editor">Editor</SelectItem>
                            <SelectItem value="viewer">Viewer</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px]">Custom message</Label>
                        <Input
                          maxLength={280}
                          value={customMessage}
                          placeholder="Optional note"
                          onChange={(e) => setCustomMessage(e.target.value)}
                        />
                      </div>
                    </div>
                    <Button type="button" size="s" disabled={busy} onClick={() => void handleSendInvite()}>
                      <IconPlus className="size-4" aria-hidden="true" />
                      <span>Send Invite</span>
                    </Button>
                  </div>
                )}
              </div>
            )}

            {canManage && (
              <div className="gap-2 pt-3 border-t border-border flex flex-wrap items-center justify-between">
                <Button type="button" variant="outline" size="s" onClick={() => setRotateOpen(true)}>
                  <IconKeyRotate className="size-4" aria-hidden="true" />
                  <span>Rotate Vault Key</span>
                </Button>
                {isOwner && (
                  <Button type="button" variant="destructive" size="s" onClick={() => setDeleteOpen(true)}>
                    <IconTrash className="size-4" aria-hidden="true" />
                    <span>Delete Vault</span>
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {feedback && (
        <p className={feedback.ok ? "text-xs text-primary" : "text-xs text-destructive"}>
          {feedback.text}
        </p>
      )}

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete vault?</DialogTitle>
            <DialogDescription>
              This permanently removes the vault, all folders, and all items for every member.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                setDeleteOpen(false)
                await deleteVault(vault.id)
                onDeleted()
              }}
            >
              Delete Vault
            </DialogAction>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={rotateOpen} onOpenChange={setRotateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rotate Shared Vault Key?</DialogTitle>
            <DialogDescription>
              Generates a new vault key and re-seals access for active members.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                setRotateOpen(false)
                await rotateSharedVaultKey(vault.id)
                setFeedback({ ok: true, text: "Vault key rotated." })
              }}
            >
              Rotate Key
            </DialogAction>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(removeMemberTarget)} onOpenChange={(o) => !o && setRemoveMemberTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove @{removeMemberTarget?.username}?</DialogTitle>
            <DialogDescription>
              Removing this member rotates the vault key automatically.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                const target = removeMemberTarget
                setRemoveMemberTarget(null)
                if (target) {
                  await rotateSharedVaultKey(vault.id, target.id)
                  setFeedback({ ok: true, text: `Removed @${target.username} and rotated vault key.` })
                }
              }}
            >
              Remove &amp; Rotate
            </DialogAction>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function VaultsSettings() {
  let vaultCtx: ReturnType<typeof useAkaromiVault> | null = null
  try {
    vaultCtx = useAkaromiVault()
  } catch {
    vaultCtx = null
  }

  const [selectedVaultId, setSelectedVaultId] = React.useState<string | null>(null)
  const [name, setName] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [msg, setMsg] = React.useState<string | null>(null)

  if (!vaultCtx || vaultCtx.lifecycle !== "unlocked") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Vaults</CardTitle>
          <CardDescription>Unlock Akaromi to create and manage vaults and folders.</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const selectedVault = selectedVaultId
    ? vaultCtx.vaults.find((v) => v.id === selectedVaultId) ?? null
    : null

  if (selectedVault) {
    return (
      <VaultDetailSettings
        vault={selectedVault}
        onBack={() => setSelectedVaultId(null)}
        onDeleted={() => setSelectedVaultId(null)}
      />
    )
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    setMsg(null)
    try {
      const created = await vaultCtx!.createVault({
        name: name.trim(),
        description: description.trim() || undefined,
      })
      setName("")
      setDescription("")
      setSelectedVaultId(created.id)
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to create vault")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="gap-2 flex items-center">
            <IconPlus className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>Create Vault</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
            <div className="gap-3 grid grid-cols-1 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cv-name">Vault name</Label>
                <Input
                  id="cv-name"
                  value={name}
                  placeholder="e.g. Homelab, Family, Work"
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cv-desc">Description</Label>
                <Input
                  id="cv-desc"
                  value={description}
                  placeholder="Optional description"
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" size="s" disabled={busy || !name.trim()}>
              <IconPlus className="size-4" aria-hidden="true" />
              <span>{busy ? "Creating…" : "Create Vault"}</span>
            </Button>
            {msg && <p className="text-xs text-destructive">{msg}</p>}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Available Vaults</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {vaultCtx.vaults.map((v) => {
            const folderCount = vaultCtx!.folders.filter((f) => f.vaultId === v.id).length
            const itemCount = vaultCtx!.ciphers.filter((c) => c.vaultId === v.id && !c.deletedAt).length
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedVaultId(v.id)}
                className="gap-3 p-3 flex w-full cursor-pointer items-center justify-between rounded-xl border border-border bg-surface/50 text-start transition-colors hover:bg-accent/50"
              >
                <div className="gap-3 min-w-0 flex items-center">
                  <div className="size-9 rounded-xl flex shrink-0 items-center justify-center border border-border bg-background/70">
                    {v.isPersonal ? (
                      <IconVault className="size-4 text-primary" aria-hidden="true" />
                    ) : v.members.length > 1 ? (
                      <IconUsersGroup className="size-4 text-primary" aria-hidden="true" />
                    ) : (
                      <IconVault className="size-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{v.meta.name}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {itemCount} items · {folderCount} folders
                      {v.meta.description ? ` · ${v.meta.description}` : ""}
                    </div>
                  </div>
                </div>
                <div className="gap-2 flex shrink-0 items-center">
                  <Badge variant="secondary" className="capitalize">
                    {v.isPersonal ? "Personal" : v.role}
                  </Badge>
                  <IconChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
              </button>
            )
          })}
        </CardContent>
      </Card>
    </div>
  )
}

function LockingAndPinSettings() {
  const { t } = useAppI18n()
  const api = React.useMemo(() => createAkaromiTreaty(), [])
  const [settings, setSettings] = React.useState<AkaromiSettingsData>({
    autoLockMinutes: 15,
    lockOnHidden: false,
    defaultVaultId: null,
  })
  const [saving, setSaving] = React.useState(false)
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null)

  React.useEffect(() => {
    void api.settings.get().then((res) => {
      if (res.data && "settings" in res.data) {
        const s = res.data.settings as Partial<AkaromiSettingsData>
        setSettings({
          autoLockMinutes: s.autoLockMinutes ?? 15,
          lockOnHidden: Boolean(s.lockOnHidden),
          defaultVaultId: s.defaultVaultId ?? null,
        })
      }
    })
  }, [api])

  const save = async (patch: Partial<AkaromiSettingsData>) => {
    setSaving(true)
    setStatusMsg(null)
    try {
      const res = await api.settings.put(patch)
      if (res.error) throw new Error(extractTreatyErrorMessage(res.error, "Failed to save settings"))
      const s = (res.data as { settings: Partial<AkaromiSettingsData> }).settings
      setSettings({
        autoLockMinutes: s.autoLockMinutes ?? settings.autoLockMinutes,
        lockOnHidden: Boolean(s.lockOnHidden),
        defaultVaultId: s.defaultVaultId ?? null,
      })
      setStatusMsg(t("settings.saved"))
      setTimeout(() => setStatusMsg(null), 1500)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Error saving settings")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Vault Locking</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5 max-w-xs">
            <Label>{t("settings.autoLockLabel")}</Label>
            <Select
              value={String(settings.autoLockMinutes)}
              onValueChange={(v) => void save({ autoLockMinutes: Number(v) })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 minute</SelectItem>
                <SelectItem value="5">5 minutes</SelectItem>
                <SelectItem value="15">15 minutes</SelectItem>
                <SelectItem value="30">30 minutes</SelectItem>
                <SelectItem value="60">1 hour</SelectItem>
                <SelectItem value="240">4 hours</SelectItem>
                <SelectItem value="0">On browser reload only</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <label className="gap-3 px-3 py-2.5 flex cursor-pointer items-center justify-between rounded-xl border border-border bg-surface/50">
            <span className="text-sm font-medium">Lock when tab is hidden</span>
            <Switch
              checked={settings.lockOnHidden}
              disabled={saving}
              onCheckedChange={(c) => void save({ lockOnHidden: Boolean(c) })}
            />
          </label>

          {statusMsg && <p className="text-xs text-primary">{statusMsg}</p>}
        </CardContent>
      </Card>

      <PinSettingsCard />
    </div>
  )
}

function PinSettingsCard() {
  const { t } = useAppI18n()
  let vault: ReturnType<typeof useAkaromiVault> | null = null
  try {
    vault = useAkaromiVault()
  } catch {
    vault = null
  }
  const [pin, setPin] = React.useState("")
  const [persist, setPersist] = React.useState(false)
  const [msg, setMsg] = React.useState<string | null>(null)

  if (!vault || vault.lifecycle !== "unlocked") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.pinTitle")}</CardTitle>
          <CardDescription>{t("settings.pinDescription")}</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>{t("settings.pinTitle")}</CardTitle>
          <Badge variant={vault.pinEnabled ? "primary" : "secondary"}>
            {vault.pinEnabled ? "Enabled" : "Off"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="gap-2 flex flex-wrap items-end">
          <div className="space-y-1.5 flex-1 min-w-44">
            <Label htmlFor="pin-input">PIN (min 4 chars)</Label>
            <PasswordInput
              id="pin-input"
              value={pin}
              placeholder="Enter PIN"
              onChange={(e) => setPin(e.target.value)}
            />
          </div>
          <Button
            type="button"
            disabled={pin.trim().length < 4}
            onClick={async () => {
              await vault!.enablePin(pin, persist)
              setPin("")
              setMsg("PIN enabled.")
            }}
          >
            {vault.pinEnabled ? "Update PIN" : "Enable PIN"}
          </Button>
          {vault.pinEnabled && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                vault!.disablePin()
                setMsg("PIN disabled.")
              }}
            >
              Disable
            </Button>
          )}
        </div>
        <label className="gap-2 text-xs flex cursor-pointer items-center justify-between rounded-xl p-3 border border-border bg-surface/50">
          <span>Keep PIN after page reload</span>
          <Switch checked={persist} onCheckedChange={(c) => setPersist(Boolean(c))} />
        </label>
        {msg && <p className="text-xs text-primary">{msg}</p>}
      </CardContent>
    </Card>
  )
}

function EncryptionAndRotationSettings() {
  let vault: ReturnType<typeof useAkaromiVault> | null = null
  try {
    vault = useAkaromiVault()
  } catch {
    vault = null
  }
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  const [currentPw, setCurrentPw] = React.useState("")
  const [newPw, setNewPw] = React.useState("")
  const [kdfType, setKdfType] = React.useState<KdfType>("argon2id")
  const [busy, setBusy] = React.useState(false)
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null)
  const newPwEval = React.useMemo(() => evaluatePasswordStrength(newPw), [newPw])

  const api = React.useMemo(() => createAkaromiTreaty(), [])
  const [statusSnapshot, setStatusSnapshot] = React.useState<{
    initialized: boolean
    keyVersion: number | null
    publicKey: string | null
    rotatedAt: string | null
    kdfType?: string
  } | null>(null)

  React.useEffect(() => {
    void api.account.status.get().then((res) => {
      if (res.data && "initialized" in res.data) {
        const d = res.data as {
          initialized: boolean
          keyVersion: number | null
          publicKey: string | null
          rotatedAt: string | null
          kdfParams: { kdfType: string } | null
        }
        setStatusSnapshot({
          initialized: d.initialized,
          keyVersion: d.keyVersion,
          publicKey: d.publicKey,
          rotatedAt: d.rotatedAt,
          kdfType: d.kdfParams?.kdfType,
        })
      }
    })
  }, [api])

  const keyVersion = vault?.account?.keyVersion ?? statusSnapshot?.keyVersion ?? null
  const publicKey = vault?.account?.publicKey ?? statusSnapshot?.publicKey ?? null
  const rotatedAt = vault?.account?.rotatedAt ?? statusSnapshot?.rotatedAt ?? null

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Encryption Key</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="gap-3 grid grid-cols-1 sm:grid-cols-3">
            <div className="rounded-xl p-3 border border-border bg-surface/50">
              <div className="text-xs text-muted-foreground">Key Version</div>
              <div className="font-mono text-lg font-semibold">v{keyVersion ?? "—"}</div>
            </div>
            <div className="rounded-xl p-3 border border-border bg-surface/50">
              <div className="text-xs text-muted-foreground">KDF</div>
              <div className="font-mono text-sm font-semibold">
                {vault?.account?.kdfParams?.kdfType ?? statusSnapshot?.kdfType ?? "—"}
              </div>
            </div>
            <div className="rounded-xl p-3 border border-border bg-surface/50">
              <div className="text-xs text-muted-foreground">Last Rotated</div>
              <div className="text-xs font-medium">
                {rotatedAt ? new Date(rotatedAt).toLocaleString() : "Never"}
              </div>
            </div>
          </div>
          {publicKey && (
            <div className="rounded-xl p-3 border border-border bg-surface/50">
              <div className="text-xs text-muted-foreground">Fingerprint</div>
              <code className="font-mono text-xs break-all">{formatKeyFingerprint(publicKey)}</code>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="gap-2 flex items-center">
            <IconKeyRotate className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>Key Rotation</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {!vault || vault.lifecycle !== "unlocked" ? (
            <p className="text-xs text-muted-foreground">Unlock Akaromi to rotate keys or update your master password.</p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="rot-pw">Current Master Password</Label>
                <PasswordInput
                  id="rot-pw"
                  value={currentPw}
                  placeholder="Enter current master password"
                  onChange={(e) => setCurrentPw(e.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={!currentPw || busy}
                onClick={() => setConfirmOpen(true)}
              >
                <IconKeyRotate className="size-4" aria-hidden="true" />
                <span>Rotate Encryption Key</span>
              </Button>

              <div className="pt-4 mt-2 space-y-3 border-t border-border">
                <div className="text-sm font-semibold">Master Password</div>
                <div className="gap-3 grid grid-cols-1 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="new-mp">New Master Password</Label>
                    <PasswordInput
                      id="new-mp"
                      value={newPw}
                      placeholder="New password"
                      onChange={(e) => setNewPw(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>KDF</Label>
                    <Select value={kdfType} onValueChange={(v) => setKdfType(v as KdfType)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="argon2id">Argon2id</SelectItem>
                        <SelectItem value="pbkdf2-sha256">PBKDF2-SHA256</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {newPw.length > 0 && (
                  <PasswordStrength
                    score={newPwEval.score}
                    maxScore={PASSWORD_RULE_COUNT}
                    strengthLabel={newPwEval.strengthLabel}
                    rules={newPwEval.rules}
                  />
                )}
                <Button
                  type="button"
                  disabled={!currentPw || newPw.length < 8 || busy}
                  onClick={async () => {
                    setBusy(true)
                    setFeedback(null)
                    try {
                      await vault!.changeMasterPassword(currentPw, newPw, kdfType)
                      setCurrentPw("")
                      setNewPw("")
                      setFeedback({ ok: true, text: "Master password updated." })
                    } catch (err) {
                      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Failed" })
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  Update Master Password
                </Button>
              </div>
            </>
          )}
          {feedback && (
            <p className={feedback.ok ? "text-xs text-primary" : "text-xs text-destructive"}>
              {feedback.text}
            </p>
          )}
        </CardContent>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rotate Encryption Key?</DialogTitle>
            <DialogDescription>Keep this tab open until rotation completes.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                setConfirmOpen(false)
                setBusy(true)
                setFeedback(null)
                try {
                  await vault!.rotatePersonalKey(currentPw)
                  setCurrentPw("")
                  setFeedback({ ok: true, text: "Encryption key rotated." })
                } catch (err) {
                  setFeedback({ ok: false, text: err instanceof Error ? err.message : "Rotation failed" })
                } finally {
                  setBusy(false)
                }
              }}
            >
              Rotate Key
            </DialogAction>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ImportExportSettings() {
  let vault: ReturnType<typeof useAkaromiVault> | null = null
  try {
    vault = useAkaromiVault()
  } catch {
    vault = null
  }

  const [source, setSource] = React.useState<ImportSource>("auto")
  const [targetVaultId, setTargetVaultId] = React.useState<string>("")
  const [importPassphrase, setImportPassphrase] = React.useState("")
  const [exportFormat, setExportFormat] = React.useState<"akaromi-enc" | "iris" | "bitwarden" | "akaromi-json" | "csv">("akaromi-enc")
  const [exportPassphrase, setExportPassphrase] = React.useState("")
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  const writableVaults = React.useMemo(
    () => (vault?.vaults ?? []).filter((v) => v.role !== "viewer"),
    [vault?.vaults],
  )

  React.useEffect(() => {
    if (!targetVaultId && writableVaults[0]) setTargetVaultId(writableVaults[0].id)
  }, [targetVaultId, writableVaults])

  if (!vault || vault.lifecycle !== "unlocked") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Import / Export</CardTitle>
          <CardDescription>Unlock Akaromi to import or export items.</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const handleFileImport = async (file: File) => {
    setBusy(true)
    setStatusMsg(null)
    try {
      const destId = targetVaultId || writableVaults[0]?.id
      if (!destId) throw new Error("No writable vault selected")
      const isBinary = file.name.toLowerCase().endsWith(".1pux")
      const parsed = await parseImportInput({
        fileName: file.name,
        ...(isBinary
          ? { binaryContent: new Uint8Array(await file.arrayBuffer()) }
          : { textContent: await file.text() }),
        source,
        passphrase: importPassphrase || undefined,
      })
      const count = await vault!.importIntoVault(destId, parsed.folders, parsed.items)
      setStatusMsg(`Imported ${count} items (${parsed.detectedSource}) and ${parsed.folders.length} folders.`)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Import failed")
    } finally {
      setBusy(false)
    }
  }

  const handleExport = async () => {
    setBusy(true)
    setStatusMsg(null)
    try {
      const destId = targetVaultId || writableVaults[0]?.id
      const vFolders = vault!.folders.filter((f) => !destId || f.vaultId === destId)
      const vCiphers = vault!.ciphers.filter((c) => !destId || c.vaultId === destId)
      const stamp = new Date().toISOString().slice(0, 10)
      if (exportFormat === "akaromi-enc") {
        if (!exportPassphrase || exportPassphrase.length < 8) {
          throw new Error("Enter an export passphrase (min 8 characters).")
        }
        downloadBlob(
          `akaromi-export-${stamp}.encrypted.json`,
          await exportAkaromiEncryptedJson(vFolders, vCiphers, exportPassphrase),
        )
      } else if (exportFormat === "iris") {
        downloadBlob(`iris-export-${stamp}.json`, exportIrisPassJson(vFolders, vCiphers))
      } else if (exportFormat === "bitwarden") {
        downloadBlob(`bitwarden-export-${stamp}.json`, exportBitwardenJson(vFolders, vCiphers))
      } else if (exportFormat === "csv") {
        downloadBlob(`akaromi-export-${stamp}.csv`, exportCsv(vFolders, vCiphers), "text/csv")
      } else {
        downloadBlob(`akaromi-export-${stamp}.json`, exportAkaromiUnencryptedJson(vFolders, vCiphers))
      }
      setStatusMsg(`Exported ${vCiphers.length} items.`)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Export failed")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="gap-2 flex items-center">
            <IconUpload className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>Import</CardTitle>
          </div>
          <CardDescription>
            Iris Pass, Bitwarden, 1Password, Proton Pass, Apple, Google, LastPass, NordPass, and Akaromi.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="gap-3 grid grid-cols-1 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Source format</Label>
              <Select value={source} onValueChange={(v) => setSource(v as ImportSource)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto-detect</SelectItem>
                  <SelectItem value="iris">Iris Pass (JSON)</SelectItem>
                  <SelectItem value="bitwarden">Bitwarden (JSON / CSV)</SelectItem>
                  <SelectItem value="1password">1Password (.1pux / CSV)</SelectItem>
                  <SelectItem value="proton">Proton Pass (JSON / CSV)</SelectItem>
                  <SelectItem value="apple">Apple Passwords (CSV)</SelectItem>
                  <SelectItem value="google">Google Passwords (CSV)</SelectItem>
                  <SelectItem value="lastpass">LastPass (CSV)</SelectItem>
                  <SelectItem value="nordpass">NordPass (CSV)</SelectItem>
                  <SelectItem value="akaromi">Akaromi (JSON)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Target vault</Label>
              <Select value={targetVaultId} onValueChange={setTargetVaultId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {writableVaults.map((v) => (
                    <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="imp-pass">Passphrase (encrypted Akaromi exports only)</Label>
            <PasswordInput
              id="imp-pass"
              value={importPassphrase}
              onChange={(e) => setImportPassphrase(e.target.value)}
            />
          </div>
          <div>
            <Label className="gap-2 rounded-xl px-4 py-3 inline-flex cursor-pointer items-center border border-dashed border-border bg-surface/40 hover:bg-surface/80 text-sm font-medium">
              <IconFileImport className="size-4 text-primary" aria-hidden="true" />
              <span>{busy ? "Importing…" : "Choose file (.json, .csv, .1pux)"}</span>
              <input
                type="file"
                accept=".json,.csv,.1pux"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void handleFileImport(file)
                  e.target.value = ""
                }}
              />
            </Label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="gap-2 flex items-center">
            <IconDownload className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>Export</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="gap-3 grid grid-cols-1 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Format</Label>
              <Select value={exportFormat} onValueChange={(v) => setExportFormat(v as typeof exportFormat)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="akaromi-enc">Akaromi Encrypted (JSON)</SelectItem>
                  <SelectItem value="iris">Iris Pass (JSON)</SelectItem>
                  <SelectItem value="bitwarden">Bitwarden (JSON)</SelectItem>
                  <SelectItem value="akaromi-json">Akaromi Unencrypted (JSON)</SelectItem>
                  <SelectItem value="csv">CSV</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {exportFormat === "akaromi-enc" && (
              <div className="space-y-1.5">
                <Label htmlFor="exp-pass">Backup passphrase</Label>
                <PasswordInput
                  id="exp-pass"
                  value={exportPassphrase}
                  placeholder="Min 8 characters"
                  onChange={(e) => setExportPassphrase(e.target.value)}
                />
              </div>
            )}
          </div>
          <Button type="button" disabled={busy} onClick={() => void handleExport()}>
            <IconDownload className="size-4" aria-hidden="true" />
            <span>Export Vault</span>
          </Button>
          {statusMsg && <p className="text-xs text-primary">{statusMsg}</p>}
        </CardContent>
      </Card>
    </div>
  )
}

function NotificationsSettings() {
  return <AppNotificationsSettings appId={appMeta.id} appName={appMeta.name} />
}

export const settingsTabs: AppSettingsTab[] = [
  {
    id: "vaults",
    label: "Vaults",
    icon: <IconVault className="size-4" />,
    component: VaultsSettings,
  },
  {
    id: "locking",
    label: "Vault Locking",
    icon: <IconLock className="size-4" />,
    component: LockingAndPinSettings,
  },
  {
    id: "encryption",
    label: "Key Rotation",
    icon: <IconShieldCheck className="size-4" />,
    component: EncryptionAndRotationSettings,
  },
  {
    id: "import-export",
    label: "Import / Export",
    icon: <IconFileImport className="size-4" />,
    component: ImportExportSettings,
  },
  {
    id: "notifications",
    label: "Notifications",
    icon: <IconBell className="size-4" />,
    component: NotificationsSettings,
  },
]

export default settingsTabs
