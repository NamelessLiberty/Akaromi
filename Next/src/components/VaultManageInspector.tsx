"use client"

import * as React from "react"
import {
  Badge,
  Button,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  IconFolder,
  IconFolderPlus,
  IconKeyRotate,
  IconPlus,
  IconTrash,
  IconUserPlus,
  IconUsersGroup,
  IconVault,
  IconX,
} from "@NamelessLiberty/hephaestus"
import { useAkaromiVault, type DecryptedVault, type VaultRole } from "@NamelessLiberty/akaromi-lib"

export interface VaultManageInspectorProps {
  mode: "create" | "manage"
  vault: DecryptedVault | null
  onCreated?: (vault: DecryptedVault) => void
  onDeleted?: () => void
  onClose?: () => void
}

export function VaultManageInspector({
  mode,
  vault,
  onCreated,
  onDeleted,
  onClose,
}: VaultManageInspectorProps) {
  const {
    folders,
    createVault,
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

  const isCreate = mode === "create"
  const canManage = isCreate || vault?.role === "owner" || vault?.role === "admin"
  const isOwner = vault?.role === "owner"

  const [name, setName] = React.useState(isCreate ? "" : (vault?.meta.name ?? ""))
  const [description, setDescription] = React.useState(isCreate ? "" : (vault?.meta.description ?? ""))
  const [newFolderName, setNewFolderName] = React.useState("")
  const [newFolderParent, setNewFolderParent] = React.useState("__root__")

  // Invite form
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
    setName(isCreate ? "" : (vault?.meta.name ?? ""))
    setDescription(isCreate ? "" : (vault?.meta.description ?? ""))
    setLookupResult(null)
    setFeedback(null)
  }, [isCreate, vault?.id, vault?.meta.description, vault?.meta.name])

  const vaultFolders = vault ? folders.filter((f) => f.vaultId === vault.id) : []

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    setFeedback(null)
    try {
      if (isCreate) {
        const created = await createVault({ name: name.trim(), description: description.trim() || undefined })
        onCreated?.(created)
      } else if (vault) {
        await updateVaultMeta(vault.id, { ...vault.meta, name: name.trim(), description: description.trim() || undefined })
        setFeedback({ ok: true, text: "Vault updated." })
      }
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Failed" })
    } finally {
      setBusy(false)
    }
  }

  const handleLookup = async () => {
    if (!vault || !identifier.trim()) return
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
    if (!vault || !lookupResult) return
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
      setFeedback({ ok: true, text: "Invitation sent with Eleuthia notification." })
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Failed to send invite" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-full w-full flex flex-col">
      <div className="sticky top-0 z-10 px-5 py-3.5 flex items-center justify-between border-b border-border bg-background/80 backdrop-blur-xl">
        <div className="gap-2.5 flex items-center">
          <IconVault className="size-5 text-primary" />
          <h2 className="text-base font-semibold tracking-tight">
            {isCreate ? "Create New Vault" : `Manage: ${vault?.meta.name ?? ""}`}
          </h2>
          {vault?.isPersonal && <Badge variant="secondary">Personal</Badge>}
        </div>
        {onClose && (
          <Tooltip>
            <TooltipTrigger>
              <Button type="button" variant="ghost" size="s" iconOnly aria-label="Close inspector" onClick={onClose}>
                <IconX className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className="p-5 space-y-6 flex-1">
        {/* Metadata */}
        <form onSubmit={(e) => void handleSaveMeta(e)} className="space-y-3 rounded-2xl p-4 border border-border bg-card">
          <div className="text-sm font-semibold">Vault Details (Encrypted)</div>
          <div className="space-y-1.5">
            <Label htmlFor="v-name">Vault name</Label>
            <Input
              id="v-name"
              value={name}
              readOnly={!canManage}
              placeholder="e.g. Homelab, Family, Work"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="v-desc">Description</Label>
            <Textarea
              id="v-desc"
              rows={2}
              value={description}
              readOnly={!canManage}
              placeholder="Optional description (stored encrypted)"
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {canManage && (
            <Button type="submit" size="s" disabled={busy || !name.trim()}>
              {isCreate ? "Create Vault" : "Save Vault Details"}
            </Button>
          )}
        </form>

        {/* Nested Custom Folders */}
        {!isCreate && vault && (
          <div className="space-y-3 rounded-2xl p-4 border border-border bg-card">
            <div className="gap-2 flex items-center">
              <IconFolder className="size-4 text-primary" />
              <span className="text-sm font-semibold">Custom Folders</span>
            </div>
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
                        <IconFolder className="size-3.5 text-muted-foreground" />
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
                  <Label className="text-[11px] text-muted-foreground">Parent (optional)</Label>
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
                  <IconFolderPlus className="size-4" />
                  <span>Add</span>
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Sharing & Members (non-personal only) */}
        {!isCreate && vault && !vault.isPersonal && (
          <div className="space-y-4 rounded-2xl p-4 border border-border bg-card">
            <div className="flex items-center justify-between">
              <div className="gap-2 flex items-center">
                <IconUsersGroup className="size-4 text-primary" />
                <span className="text-sm font-semibold">Members & Sharing</span>
              </div>
              <Badge variant="secondary">Key v{vault.keyVersion}</Badge>
            </div>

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
                  <IconUserPlus className="size-4 text-primary" />
                  <span>Invite Eleuthia User (exact username or email)</span>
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
                        <Badge>Akaromi Ready</Badge>
                      ) : (
                        <Badge variant="secondary">Pending Akaromi Setup</Badge>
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
                        <Label className="text-[11px]">Custom message (optional)</Label>
                        <Input
                          maxLength={280}
                          value={customMessage}
                          placeholder="Add a note for the invite…"
                          onChange={(e) => setCustomMessage(e.target.value)}
                        />
                      </div>
                    </div>
                    <Button type="button" size="s" disabled={busy} onClick={() => void handleSendInvite()}>
                      <IconPlus className="size-4" />
                      <span>Send Vault Invite</span>
                    </Button>
                  </div>
                )}
              </div>
            )}

            {canManage && (
              <div className="gap-2 pt-3 border-t border-border flex flex-wrap items-center justify-between">
                <Button type="button" variant="outline" size="s" onClick={() => setRotateOpen(true)}>
                  <IconKeyRotate className="size-4" />
                  <span>Rotate Shared Vault Key</span>
                </Button>
                {isOwner && (
                  <Button type="button" variant="destructive" size="s" onClick={() => setDeleteOpen(true)}>
                    <IconTrash className="size-4" />
                    <span>Delete Vault</span>
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {feedback && (
          <p className={feedback.ok ? "text-xs text-primary" : "text-xs text-destructive"}>
            {feedback.text}
          </p>
        )}
      </div>

      {/* Confirmations */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete shared vault?</DialogTitle>
            <DialogDescription>
              This permanently removes the vault, all folders, and all items for every member.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                setDeleteOpen(false)
                if (vault) {
                  await deleteVault(vault.id)
                  onDeleted?.()
                }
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
              Generates a new 512-bit vault key, re-wraps every folder and cipher key, and re-seals access for active members.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                setRotateOpen(false)
                if (vault) {
                  await rotateSharedVaultKey(vault.id)
                  setFeedback({ ok: true, text: "Shared vault key rotated." })
                }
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
              Removing this member automatically rotates the Shared Vault Key so they cannot decrypt future updates and sends them a removal notification.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                const target = removeMemberTarget
                setRemoveMemberTarget(null)
                if (vault && target) {
                  await rotateSharedVaultKey(vault.id, target.id)
                  setFeedback({ ok: true, text: `Removed @${target.username} and rotated vault key.` })
                }
              }}
            >
              Remove & Rotate Key
            </DialogAction>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
