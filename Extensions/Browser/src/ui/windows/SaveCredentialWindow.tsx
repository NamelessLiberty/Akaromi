import * as React from "react"
import {
  Button,
  Card,
  CardContent,
  IconKey,
  Input,
  Label,
  PasswordInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@NamelessLiberty/hephaestus"
import { sendBgMessage } from "../../lib/messages"
import type { PendingCredentialDraft } from "../../lib/storage-types"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"
import { ExtensionVaultGate } from "../workspace/ExtensionVaultGate"

export function SaveCredentialWindow({
  draftId,
  inline = false,
  onClose,
}: {
  draftId: string
  inline?: boolean
  onClose?: () => void
}) {
  const { lifecycle, vaults, folders, ciphers } = useExtensionVault()
  const closeSelf = () => {
    if (onClose) onClose()
    else window.close()
  }
  const [draft, setDraft] = React.useState<PendingCredentialDraft | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [title, setTitle] = React.useState("")
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [uri, setUri] = React.useState("")
  const [vaultId, setVaultId] = React.useState("")
  const [folderId, setFolderId] = React.useState("__none__")
  const [updateCipherId, setUpdateCipherId] = React.useState("__new__")
  const [busy, setBusy] = React.useState(false)

  const writableVaults = React.useMemo(() => vaults.filter((v) => v.role !== "viewer"), [vaults])

  React.useEffect(() => {
    void sendBgMessage<PendingCredentialDraft | null>({ action: "GET_PENDING_DRAFT", draftId })
      .then((d) => {
        if (d) {
          setDraft(d)
          setTitle(d.hostname)
          setUsername(d.username)
          setPassword(d.password)
          setUri(d.url)
          if (d.existingCipherId) setUpdateCipherId(d.existingCipherId)
        }
      })
      .finally(() => setLoading(false))
  }, [draftId])

  React.useEffect(() => {
    if (!vaultId && writableVaults[0]) setVaultId(writableVaults[0].id)
  }, [vaultId, writableVaults])

  if (lifecycle !== "unlocked") {
    return <ExtensionVaultGate showLogout={false} />
  }

  if (loading || !draft) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Spinner size="l" />
      </div>
    )
  }

  const availableFolders = folders.filter((f) => f.vaultId === vaultId)
  const loginItems = ciphers.filter((c) => !c.deletedAt && c.type === "LOGIN")

  return (
    <div className={inline ? "flex w-full flex-col p-3 pb-6" : "flex h-full flex-col overflow-y-auto bg-background p-4"}>
      <div className={inline ? "mx-auto flex w-full max-w-sm flex-col gap-3" : "mx-auto my-auto flex w-full max-w-sm flex-col gap-4"}>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl border border-primary/35 bg-primary/15 text-primary">
            <IconKey className="size-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold">
              {draft.isPasswordChange ? "Update Login Password?" : "Save New Login?"}
            </h1>
            <p className="text-xs text-muted-foreground">{draft.hostname}</p>
          </div>
        </div>

        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="space-y-1">
              <Label className="text-xs">Action</Label>
              <Select value={updateCipherId} onValueChange={setUpdateCipherId}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__new__">+ Save as new Login</SelectItem>
                  {loginItems.slice(0, 30).map((item) => (
                    <SelectItem key={item.id} value={item.id}>Update: {item.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Title</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} className="h-9 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Username</Label>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} className="h-9 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Password</Label>
              <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} className="h-9 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Website URL</Label>
              <Input value={uri} onChange={(e) => setUri(e.target.value)} className="h-9 text-xs" />
            </div>

            {updateCipherId === "__new__" && (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Vault</Label>
                  <Select value={vaultId} onValueChange={(v) => { setVaultId(v); setFolderId("__none__") }}>
                    <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>{writableVaults.map((v) => <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Folder</Label>
                  <Select value={folderId} onValueChange={setFolderId}>
                    <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">No folder</SelectItem>
                      {availableFolders.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <Button
              className="w-full"
              disabled={busy || !password}
              onClick={async () => {
                setBusy(true)
                await sendBgMessage({
                  action: "SAVE_PENDING_DRAFT",
                  draftId,
                  vaultId,
                  folderId: folderId === "__none__" ? null : folderId,
                  title,
                  username,
                  password,
                  uri,
                  updateCipherId: updateCipherId === "__new__" ? undefined : updateCipherId,
                })
                closeSelf()
              }}
            >
              {busy ? "Saving…" : updateCipherId === "__new__" ? "Save Login" : "Update Login"}
            </Button>
          </CardContent>
        </Card>

        <div className="flex gap-2">
          <Button
            variant="outline"
            size="s"
            className="flex-1"
            onClick={async () => {
              await sendBgMessage({ action: "NEVER_SAVE_DOMAIN", domain: draft.hostname })
              await sendBgMessage({ action: "DISMISS_PENDING_DRAFT", draftId })
              closeSelf()
            }}
          >
            Never for this site
          </Button>
          <Button
            variant="ghost"
            size="s"
            className="flex-1"
            onClick={async () => {
              await sendBgMessage({ action: "DISMISS_PENDING_DRAFT", draftId })
              closeSelf()
            }}
          >
            Not Now
          </Button>
        </div>
      </div>
    </div>
  )
}
