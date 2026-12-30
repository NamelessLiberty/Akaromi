import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  IconAlertTriangle,
  IconKey,
  IconPasskey,
  IconPlus,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@NamelessLiberty/hephaestus"
import type { PasskeyUiSessionPayload } from "../../background/fido2-service"
import { sendBgMessage } from "../../lib/messages"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"
import { ExtensionVaultGate } from "../workspace/ExtensionVaultGate"

export function PasskeyWindow({ sessionId }: { sessionId: string }) {
  const { lifecycle, vaults, folders, ciphers, refreshSnapshot } = useExtensionVault()
  const [session, setSession] = React.useState<PasskeyUiSessionPayload | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [justUnlocked, setJustUnlocked] = React.useState(false)
  const [targetVaultId, setTargetVaultId] = React.useState("")
  const [targetFolderId, setTargetFolderId] = React.useState("__none__")
  const [selectedExistingId, setSelectedExistingId] = React.useState("__new__")
  const [title, setTitle] = React.useState("")

  const writableVaults = React.useMemo(() => vaults.filter((v) => v.role !== "viewer"), [vaults])

  const loadSession = React.useCallback(async () => {
    try {
      const data = await sendBgMessage<PasskeyUiSessionPayload | null>({
        action: "FIDO2_SESSION_CONNECT",
        sessionId,
      })
      setSession(data)
      if (data?.mode === "create") {
        setTitle(data.rpName || data.rpId)
        if (data.matchingLoginIds[0]) setSelectedExistingId(data.matchingLoginIds[0])
      }
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  React.useEffect(() => {
    void loadSession()
  }, [loadSession, lifecycle])

  React.useEffect(() => {
    if (!targetVaultId && writableVaults[0]) {
      setTargetVaultId(writableVaults[0].id)
    }
  }, [targetVaultId, writableVaults])

  const handleFallback = async () => {
    await sendBgMessage({ action: "FIDO2_SESSION_FALLBACK", sessionId })
    window.close()
  }

  const handleCancel = async () => {
    await sendBgMessage({ action: "FIDO2_SESSION_CANCEL", sessionId })
    window.close()
  }

  if (lifecycle !== "unlocked") {
    return (
      <ExtensionVaultGate
        showLogout={false}
        onUnlocked={() => {
          setJustUnlocked(true)
          void refreshSnapshot().then(() => void loadSession())
        }}
      />
    )
  }

  if (loading || !session) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
        <Spinner size="l" />
        <p className="text-xs text-muted-foreground">Loading passkey request…</p>
      </div>
    )
  }

  const matchingLogins = ciphers.filter((c) => session.matchingLoginIds.includes(c.id))
  const availableFolders = folders.filter((f) => f.vaultId === targetVaultId)

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-background p-4">
      <div className="mx-auto my-auto flex w-full max-w-sm flex-col gap-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl border border-primary/35 bg-primary/15 text-primary">
            <IconPasskey className="size-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold leading-tight">
              {session.mode === "create" ? "Save Passkey" : "Sign in with Passkey"}
            </h1>
            <p className="truncate text-xs text-muted-foreground">{session.rpId}</p>
          </div>
        </div>

        <Card>
          <CardContent className="space-y-3 p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Relying Party</span>
              <Badge variant="secondary">{session.rpName || session.rpId}</Badge>
            </div>
            {(session.userDisplayName || session.userName) && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Account</span>
                <span className="truncate font-medium">{session.userDisplayName || session.userName}</span>
              </div>
            )}

            {session.excludedCredentialFound && (
              <div className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 p-2.5 text-warning">
                <IconAlertTriangle className="size-4 shrink-0" />
                <span>A passkey for this account already exists in your vault.</span>
              </div>
            )}

            {session.mode === "create" ? (
              <div className="space-y-3 border-t border-border pt-3">
                <div className="space-y-1">
                  <Label className="text-xs">Save to Login</Label>
                  <Select value={selectedExistingId} onValueChange={setSelectedExistingId}>
                    <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__new__">+ Create new Login item</SelectItem>
                      {matchingLogins.map((l) => (
                        <SelectItem key={l.id} value={l.id}>{l.title} ({l.data.itemType === "login" ? l.data.username || "No username" : ""})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {selectedExistingId === "__new__" && (
                  <>
                    <div className="space-y-1">
                      <Label className="text-xs">Item Title</Label>
                      <Input value={title} onChange={(e) => setTitle(e.target.value)} className="h-9 text-xs" />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-xs">Vault</Label>
                        <Select value={targetVaultId} onValueChange={(v) => { setTargetVaultId(v); setTargetFolderId("__none__") }}>
                          <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>{writableVaults.map((v) => <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Folder</Label>
                        <Select value={targetFolderId} onValueChange={setTargetFolderId}>
                          <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">No folder</SelectItem>
                            {availableFolders.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </>
                )}

                <Button
                  className="w-full"
                  disabled={busy || (selectedExistingId === "__new__" && !targetVaultId)}
                  onClick={async () => {
                    setBusy(true)
                    await sendBgMessage({
                      action: "FIDO2_SESSION_CONFIRM_CREATE",
                      sessionId,
                      vaultId: targetVaultId,
                      folderId: targetFolderId === "__none__" ? null : targetFolderId,
                      existingCipherId: selectedExistingId === "__new__" ? undefined : selectedExistingId,
                      title: title.trim() || session.rpId,
                      userVerified: justUnlocked || true,
                    })
                    window.close()
                  }}
                >
                  <IconPlus className="size-4" />
                  <span>{busy ? "Creating passkey…" : "Save Passkey in Akaromi"}</span>
                </Button>
              </div>
            ) : (
              <div className="space-y-2 border-t border-border pt-3">
                {session.candidates.length === 0 ? (
                  <p className="py-2 text-center text-muted-foreground">No matching passkeys found in your vault.</p>
                ) : (
                  session.candidates.map((cand) => (
                    <button
                      key={cand.credentialId}
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true)
                        await sendBgMessage({
                          action: "FIDO2_SESSION_CONFIRM_GET",
                          sessionId,
                          cipherId: cand.cipherId,
                          credentialId: cand.credentialId,
                          userVerified: justUnlocked || true,
                        })
                        window.close()
                      }}
                      className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface/50 p-3 text-start hover:border-primary/40 hover:bg-primary/10"
                    >
                      <IconKey className="size-4 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{cand.title}</div>
                        <div className="truncate text-[11px] text-muted-foreground">{cand.userDisplayName || cand.userName || cand.rpId}</div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-2">
          {session.fallbackSupported && (
            <Button variant="outline" size="s" onClick={() => void handleFallback()} className="w-full">
              Use browser or hardware key
            </Button>
          )}
          <Button variant="ghost" size="s" onClick={() => void handleCancel()} className="w-full text-muted-foreground">
            Cancel
          </Button>
        </div>
      </div>
    </div>
  )
}
