"use client"

import * as React from "react"
import { Suspense } from "react"
import { useParams } from "next/navigation"
import {
  Badge,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@NamelessLiberty/hephaestus"
import {
  Base64Generator,
  PassphraseGenerator,
  PasswordGenerator,
  RsaKeyGenerator,
  SshKeyGenerator,
  useAkaromiVault,
  type DecryptedKeyData,
} from "@NamelessLiberty/akaromi-lib"

function GeneratorToolInner() {
  const params = useParams<{ tool: string }>()
  const activeTool = (params?.tool ?? "password").toLowerCase()

  const { lifecycle, vaults, createCipher, copySecret } = useAkaromiVault()
  const writableVaults = React.useMemo(() => vaults.filter((v) => v.role !== "viewer"), [vaults])
  const [saveVaultId, setSaveVaultId] = React.useState("")
  const [toastMsg, setToastMsg] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!saveVaultId && writableVaults[0]) setSaveVaultId(writableVaults[0].id)
  }, [saveVaultId, writableVaults])

  const handleSaveKey = async (title: string, data: DecryptedKeyData) => {
    const destId = saveVaultId || writableVaults[0]?.id
    if (!destId) return
    await createCipher({
      vaultId: destId,
      type: "KEY",
      title,
      data,
    })
    setToastMsg(`Saved "${title}" to vault.`)
    setTimeout(() => setToastMsg(null), 2500)
  }

  return (
    <div className="min-h-full w-full p-5 flex flex-col gap-4">
      {(toastMsg || ((activeTool === "rsa" || activeTool === "ssh") && lifecycle === "unlocked" && writableVaults.length > 0)) && (
        <div className="gap-3 flex flex-wrap items-center justify-between">
          <div>{toastMsg && <Badge className="px-3 py-1">{toastMsg}</Badge>}</div>
          {(activeTool === "rsa" || activeTool === "ssh") && lifecycle === "unlocked" && writableVaults.length > 0 && (
            <div className="gap-2 flex items-center">
              <span className="text-xs text-muted-foreground">Save keys to:</span>
              <Select value={saveVaultId} onValueChange={setSaveVaultId}>
                <SelectTrigger className="h-8 w-44 text-xs" aria-label="Destination vault for generated keys">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {writableVaults.map((v) => (
                    <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      )}

      {activeTool === "passphrase" ? (
        <PassphraseGenerator onCopy={(v) => void copySecret(v)} />
      ) : activeTool === "base64" ? (
        <Base64Generator onCopy={(v) => void copySecret(v)} />
      ) : activeTool === "rsa" ? (
        <RsaKeyGenerator
          onCopy={(v) => void copySecret(v)}
          onSaveToVault={lifecycle === "unlocked" && writableVaults.length > 0 ? handleSaveKey : undefined}
        />
      ) : activeTool === "ssh" ? (
        <SshKeyGenerator
          onCopy={(v) => void copySecret(v)}
          onSaveToVault={lifecycle === "unlocked" && writableVaults.length > 0 ? handleSaveKey : undefined}
        />
      ) : (
        <PasswordGenerator onCopy={(v) => void copySecret(v)} />
      )}
    </div>
  )
}

export default function GeneratorToolPage() {
  return (
    <Suspense>
      <GeneratorToolInner />
    </Suspense>
  )
}
