import * as React from "react"
import {
  Badge,
  Button,
  IconArrowLeft,
  IconBookmark,
  IconBookmarkFilled,
  IconCheck,
  IconCopy,
  IconCreditCard,
  IconDice,
  IconExternalLink,
  IconForms,
  IconId,
  IconKey,
  IconNote,
  IconPasskey,
  IconPin,
  IconPinFilled,
  IconPlus,
  IconRestore,
  IconShieldClock,
  IconTerminal2,
  IconTrash,
  IconX,
  Input,
  Label,
  PasswordInput,
  PasswordStrength,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RedactedBlock,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@NamelessLiberty/hephaestus"
import {
  generateId,
  parseOtpAuthUri,
  PasswordGenerator,
  TotpCodeDisplay,
  URI_MATCH_LABELS,
  useAppI18n,
  type CustomField,
  type DecryptedCipher,
  type DecryptedCipherData,
  type DecryptedFolder,
  type DecryptedVault,
  type StoredPasskeyRecord,
  type UriMatchMode,
  type VaultCipherType,
} from "@NamelessLiberty/akaromi-lib"
import { PASSWORD_RULE_COUNT, evaluatePasswordStrength } from "@NamelessLiberty/eleuthia-lib"
import { extractHostnameForTitle } from "../../lib/uri-matching"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"

export interface ExtensionCipherInspectorProps {
  mode: "view" | "edit" | "create"
  cipher: DecryptedCipher | null
  draftType?: VaultCipherType
  prefillUrl?: string
  activeVault: DecryptedVault | null
  writableVaults: DecryptedVault[]
  folders: DecryptedFolder[]
  onSaved?: (saved: DecryptedCipher) => void
  onDeleted?: () => void
  onDiscardCreate?: () => void
  onBack?: () => void
}

function TypeIcon({ type }: { type: VaultCipherType }) {
  switch (type) {
    case "NOTE":
      return <IconNote className="size-4 text-primary" />
    case "CARD":
      return <IconCreditCard className="size-4 text-primary" />
    case "KEY":
      return <IconTerminal2 className="size-4 text-primary" />
    case "IDENTITY":
      return <IconId className="size-4 text-primary" />
    default:
      return <IconKey className="size-4 text-primary" />
  }
}

export function ExtensionCipherInspector({
  mode,
  cipher,
  draftType = "LOGIN",
  prefillUrl,
  activeVault,
  writableVaults,
  folders,
  onSaved,
  onDeleted,
  onDiscardCreate,
  onBack,
}: ExtensionCipherInspectorProps) {
  const { t } = useAppI18n()
  const {
    createCipher,
    updateCipher,
    toggleCipherMeta,
    trashCipher,
    restoreCipher,
    deleteCipherPermanently,
    copySecret,
    autofillCipher,
  } = useExtensionVault()

  const isCreate = mode === "create"
  const canEdit = isCreate || (mode === "edit" && activeVault?.role !== "viewer" && !cipher?.deletedAt)

  const [title, setTitle] = React.useState("")
  const [vaultId, setVaultId] = React.useState("")
  const [folderId, setFolderId] = React.useState("__none__")
  const [type, setType] = React.useState<VaultCipherType>(draftType)
  const [data, setData] = React.useState<DecryptedCipherData>({
    itemType: "login",
    username: "",
    password: "",
    uris: [],
    notes: "",
    passkeys: [],
    customFields: [],
  })
  const [totpInput, setTotpInput] = React.useState("")
  const [totpFocused, setTotpFocused] = React.useState(false)
  const [dirty, setDirty] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [feedback, setFeedback] = React.useState<string | null>(null)
  const [copiedField, setCopiedField] = React.useState<string | null>(null)

  const passwordEval = React.useMemo(
    () => (data.itemType === "login" ? evaluatePasswordStrength(data.password) : null),
    [data],
  )

  React.useEffect(() => {
    setFeedback(null)
    setDirty(false)

    if (isCreate) {
      const targetVault = activeVault?.role !== "viewer" ? activeVault : writableVaults[0]
      const validHttpUrl = prefillUrl && /^https?:\/\//i.test(prefillUrl) ? prefillUrl : ""
      setTitle(draftType === "LOGIN" && validHttpUrl ? extractHostnameForTitle(validHttpUrl) : "")
      setVaultId(targetVault?.id ?? "")
      setFolderId("__none__")
      setType(draftType)
      setTotpInput("")

      if (draftType === "NOTE") {
        setData({ itemType: "note", notes: "", customFields: [] })
      } else if (draftType === "CARD") {
        setData({ itemType: "card", cardHolder: "", cardNumber: "", cardExp: "", cardCvv: "", cardPin: "", brand: "", notes: "", customFields: [] })
      } else if (draftType === "KEY") {
        setData({ itemType: "key", keySubtype: "SSH", algorithm: "ED25519", publicKey: "", privateKey: "", passphrase: "", fingerprint: "", comment: "", notes: "", customFields: [] })
      } else if (draftType === "IDENTITY") {
        setData({ itemType: "identity", fullName: "", email: "", phone: "", address: "", company: "", idNumber: "", notes: "", customFields: [] })
      } else {
        setData({
          itemType: "login",
          username: "",
          email: "",
          password: "",
          uris: validHttpUrl ? [{ id: generateId(), uri: validHttpUrl, match: "BASE_DOMAIN" }] : [],
          notes: "",
          passkeys: [],
          customFields: [],
        })
      }
      return
    }

    if (cipher) {
      setTitle(cipher.title)
      setVaultId(cipher.vaultId)
      setFolderId(cipher.folderId ?? "__none__")
      setType(cipher.type)
      setData(structuredClone(cipher.data))
      setTotpInput(cipher.data.itemType === "login" ? (cipher.data.totp?.secret ?? "") : "")
    }
  }, [activeVault, cipher, draftType, isCreate, prefillUrl, writableVaults])

  const updateData = <T extends DecryptedCipherData>(updater: (prev: T) => T) => {
    setDirty(true)
    setData((prev) => updater(prev as T))
  }

  const doCopy = async (field: string, value: string, label?: string) => {
    if (!value) return
    await copySecret(value, label)
    setCopiedField(field)
    setTimeout(() => setCopiedField(null), 1200)
  }

  const handleSave = async () => {
    if (!title.trim()) {
      setFeedback("Title is required.")
      return
    }
    const targetVault = vaultId || writableVaults[0]?.id
    if (!targetVault) {
      setFeedback("No writable vault available.")
      return
    }

    let finalData = data
    if (data.itemType === "login") {
      const parsedTotp = totpInput.trim() ? parseOtpAuthUri(totpInput.trim()) : null
      if (totpInput.trim() && !parsedTotp) {
        setFeedback("Invalid TOTP secret or otpauth:// URI.")
        return
      }
      finalData = { ...data, totp: parsedTotp ?? undefined }
    }

    setSaving(true)
    setFeedback(null)
    try {
      const saved = isCreate
        ? await createCipher({
            vaultId: targetVault,
            folderId: folderId === "__none__" ? null : folderId,
            type,
            title: title.trim(),
            data: finalData,
          })
        : await updateCipher(cipher!.id, {
            vaultId: targetVault,
            folderId: folderId === "__none__" ? null : folderId,
            type,
            title: title.trim(),
            data: finalData,
          })
      setDirty(false)
      onSaved?.(saved)
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to save item")
    } finally {
      setSaving(false)
    }
  }

  const availableFolders = folders.filter((f) => f.vaultId === (vaultId || activeVault?.id))

  const renderCopyBtn = (field: string, value: string, label: string) => (
    <Tooltip>
      <TooltipTrigger>
        <Button type="button" variant="ghost" size="s" iconOnly aria-label={`Copy ${label}`} onClick={() => void doCopy(field, value, label)}>
          {copiedField === field ? <IconCheck className="size-3.5 text-primary" /> : <IconCopy className="size-3.5" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>Copy {label}</TooltipContent>
    </Tooltip>
  )

  return (
    <div className="flex w-full min-h-full flex-col">
      {/* Merged Header (Back + Title + Actions) */}
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-background/95 px-3 py-2.5 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2">
          {onBack && (
            <Button
              type="button"
              variant="ghost"
              size="s"
              iconOnly
              aria-label="Back to list"
              onClick={onBack}
              className="size-7 shrink-0 md:hidden"
            >
              <IconArrowLeft className="size-4" />
            </Button>
          )}
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border bg-surface/70">
            <TypeIcon type={type} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{isCreate ? `New ${type}` : title || cipher?.title}</div>
            <div className="text-[11px] text-muted-foreground capitalize">{type.toLowerCase()}{cipher?.deletedAt ? " · In Trash" : ""}</div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {!isCreate && cipher && !cipher.deletedAt && (type === "LOGIN" || type === "CARD" || type === "IDENTITY") && (
            <Button type="button" size="s" onClick={() => void autofillCipher(cipher.id)}>
              <IconForms className="size-3.5" />
              <span>Autofill</span>
            </Button>
          )}
          {!isCreate && cipher && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="s"
                iconOnly
                aria-label="Toggle Pin"
                onClick={() => void toggleCipherMeta(cipher.id, { pinned: !cipher.pinned })}
              >
                {cipher.pinned ? <IconPinFilled className="size-4 text-primary" /> : <IconPin className="size-4" />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="s"
                iconOnly
                aria-label={t("vault.favorite")}
                onClick={() => void toggleCipherMeta(cipher.id, { favorite: !cipher.favorite })}
              >
                {cipher.favorite ? <IconBookmarkFilled className="size-4 text-primary" /> : <IconBookmark className="size-4" />}
              </Button>
              {cipher.deletedAt ? (
                <>
                  <Button type="button" variant="outline" size="s" onClick={async () => { await restoreCipher(cipher.id); onDeleted?.() }}>
                    <IconRestore className="size-3.5" />
                    <span>{t("vault.restore")}</span>
                  </Button>
                  <Button type="button" variant="destructive" size="s" iconOnly aria-label={t("vault.deletePermanent")} onClick={async () => {
                    if (window.confirm("Permanently delete this item?")) {
                      await deleteCipherPermanently(cipher.id)
                      onDeleted?.()
                    }
                  }}>
                    <IconTrash className="size-3.5" />
                  </Button>
                </>
              ) : (
                activeVault?.role !== "viewer" && (
                  <Button type="button" variant="ghost" size="s" iconOnly aria-label={t("vault.delete")} onClick={async () => { await trashCipher(cipher.id); onDeleted?.() }}>
                    <IconTrash className="size-3.5 text-destructive" />
                  </Button>
                )
              )}
            </>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-3 p-3.5 pb-8">
        {canEdit && (
          <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] gap-1.5">
            <div className="min-w-0 space-y-1">
              <Label className="text-[11px]">Title</Label>
              <Input
                value={title}
                onChange={(e) => { setTitle(e.target.value); setDirty(true) }}
                placeholder="Item title"
                className="h-8 text-xs"
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="text-[11px]">Vault</Label>
              <Select value={vaultId} onValueChange={(v) => { setVaultId(v); setFolderId("__none__"); setDirty(true) }}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {writableVaults.map((v) => <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="text-[11px]">Folder</Label>
              <Select value={folderId} onValueChange={(v) => { setFolderId(v); setDirty(true) }}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">None</SelectItem>
                  {availableFolders.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {/* LOGIN */}
        {data.itemType === "login" && (
          <div className="space-y-3">
            {(canEdit || data.username) && (
              <div className="space-y-1">
                <Label>Username</Label>
                <div className="flex gap-1.5">
                  <Input
                    value={data.username}
                    readOnly={!canEdit}
                    onChange={(e) => updateData<typeof data>((p) => ({ ...p, username: e.target.value }))}
                  />
                  {!isCreate && data.username && renderCopyBtn("username", data.username, "Username")}
                </div>
              </div>
            )}

            {(canEdit || data.email) && (
              <div className="space-y-1">
                <Label>Email</Label>
                <div className="flex gap-1.5">
                  <Input
                    type="email"
                    value={data.email ?? ""}
                    readOnly={!canEdit}
                    onChange={(e) => updateData<typeof data>((p) => ({ ...p, email: e.target.value }))}
                  />
                  {!isCreate && data.email && renderCopyBtn("email", data.email, "Email")}
                </div>
              </div>
            )}

            {(canEdit || data.password) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>Password</Label>
                  {canEdit && (
                    <Popover>
                      <PopoverTrigger variant="ghost" size="s" className="h-6 gap-1 px-2 text-xs text-primary">
                        <IconDice className="size-3.5" />
                        <span>Generate</span>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="max-h-[420px] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-3">
                        <PasswordGenerator
                          compact
                          onUsePassword={(pw: string) => updateData<typeof data>((p) => ({ ...p, password: pw }))}
                        />
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <PasswordInput
                    value={data.password}
                    readOnly={!canEdit}
                    onChange={(e) => updateData<typeof data>((p) => ({ ...p, password: e.target.value }))}
                  />
                  {!isCreate && data.password && renderCopyBtn("password", data.password, "Password")}
                </div>
                {canEdit && passwordEval && data.password.length > 0 && (
                  <PasswordStrength
                    score={passwordEval.score}
                    maxScore={PASSWORD_RULE_COUNT}
                    strengthLabel={passwordEval.strengthLabel}
                    rules={passwordEval.rules}
                  />
                )}
              </div>
            )}

            {/* Additional Passwords */}
            {(canEdit || (data.additionalPasswords?.some((ap) => Boolean(ap.value)) ?? false)) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Additional Passwords</Label>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="s"
                      onClick={() =>
                        updateData<typeof data>((p) => ({
                          ...p,
                          additionalPasswords: [
                            ...(p.additionalPasswords ?? []),
                            { id: generateId(), name: "", value: "" },
                          ],
                        }))
                      }
                    >
                      <IconPlus className="size-3.5" />
                      <span>Add password</span>
                    </Button>
                  )}
                </div>
                {(data.additionalPasswords ?? []).map((ap, idx) => {
                  if (!canEdit && !ap.value) return null
                  return (
                    <div key={ap.id} className="flex items-center gap-1.5">
                      {canEdit ? (
                        <Input
                          value={ap.name}
                          placeholder="Label"
                          className="h-8 w-24 shrink-0 text-xs"
                          onChange={(e) =>
                            updateData<typeof data>((p) => ({
                              ...p,
                              additionalPasswords: (p.additionalPasswords ?? []).map((x, i) =>
                                i === idx ? { ...x, name: e.target.value } : x,
                              ),
                            }))
                          }
                        />
                      ) : (
                        <span className="max-w-24 shrink-0 truncate text-xs font-medium text-muted-foreground">
                          {ap.name || "Password"}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <PasswordInput
                          readOnly={!canEdit}
                          value={ap.value}
                          placeholder="Password"
                          className="h-8 font-mono text-xs"
                          onChange={(e) =>
                            updateData<typeof data>((p) => ({
                              ...p,
                              additionalPasswords: (p.additionalPasswords ?? []).map((x, i) =>
                                i === idx ? { ...x, value: e.target.value } : x,
                              ),
                            }))
                          }
                        />
                      </div>
                      {canEdit && (
                        <Popover>
                          <PopoverTrigger variant="ghost" size="s" iconOnly aria-label="Generate password" className="size-7 shrink-0">
                            <IconDice className="size-3.5" />
                          </PopoverTrigger>
                          <PopoverContent align="end" className="max-h-[420px] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-3">
                            <PasswordGenerator
                              compact
                              onUsePassword={(pw: string) =>
                                updateData<typeof data>((p) => ({
                                  ...p,
                                  additionalPasswords: (p.additionalPasswords ?? []).map((x, i) =>
                                    i === idx ? { ...x, value: pw } : x,
                                  ),
                                }))
                              }
                            />
                          </PopoverContent>
                        </Popover>
                      )}
                      {!isCreate && ap.value && renderCopyBtn(`ap-${ap.id}`, ap.value, ap.name || "Password")}
                      {canEdit && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="s"
                          iconOnly
                          aria-label="Remove additional password"
                          className="size-7 shrink-0"
                          onClick={() =>
                            updateData<typeof data>((p) => ({
                              ...p,
                              additionalPasswords: (p.additionalPasswords ?? []).filter((_, i) => i !== idx),
                            }))
                          }
                        >
                          <IconX className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* TOTP */}
            {(canEdit || data.totp?.secret) && (
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1.5"><IconShieldClock className="size-3.5 text-primary" />Two-Factor (TOTP)</Label>
                {canEdit ? (
                  <Input
                    type={totpFocused ? "text" : "password"}
                    autoComplete="off"
                    value={totpInput}
                    onFocus={() => setTotpFocused(true)}
                    onBlur={() => setTotpFocused(false)}
                    onChange={(e) => { setTotpInput(e.target.value); setDirty(true) }}
                    placeholder="Base32 secret or otpauth://totp/..."
                    className="font-mono text-xs"
                  />
                ) : data.totp ? (
                  <TotpCodeDisplay config={data.totp} onCopy={(code) => void copySecret(code, "TOTP code")} />
                ) : null}
              </div>
            )}

            {/* URIs */}
            {(canEdit || data.uris.length > 0) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Websites / URIs</Label>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="s"
                      onClick={() => updateData<typeof data>((p) => ({ ...p, uris: [...p.uris, { id: generateId(), uri: "", match: "BASE_DOMAIN" }] }))}
                    >
                      <IconPlus className="size-3.5" />
                      <span>Add URL</span>
                    </Button>
                  )}
                </div>
                {data.uris.map((u, idx) => (
                  <div key={u.id} className="flex items-center gap-1.5">
                    <Input
                      value={u.uri}
                      readOnly={!canEdit}
                      placeholder="https://example.com"
                      className="h-8 flex-1 text-xs"
                      onChange={(e) => updateData<typeof data>((p) => ({
                        ...p,
                        uris: p.uris.map((x, i) => (i === idx ? { ...x, uri: e.target.value } : x)),
                      }))}
                    />
                    {canEdit ? (
                      <>
                        <Select
                          value={u.match}
                          onValueChange={(m) => updateData<typeof data>((p) => ({
                            ...p,
                            uris: p.uris.map((x, i) => (i === idx ? { ...x, match: m as UriMatchMode } : x)),
                          }))}
                        >
                          <SelectTrigger className="h-8 w-28 text-[11px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {Object.entries(URI_MATCH_LABELS).map(([k, lbl]) => <SelectItem key={k} value={k}>{lbl}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="s"
                          iconOnly
                          aria-label="Remove URL"
                          onClick={() => updateData<typeof data>((p) => ({ ...p, uris: p.uris.filter((_, i) => i !== idx) }))}
                        >
                          <IconX className="size-3.5" />
                        </Button>
                      </>
                    ) : /^https?:\/\//i.test(u.uri) ? (
                      <a href={u.uri} target="_blank" rel="noopener noreferrer" className="flex size-8 items-center justify-center rounded-lg border border-border hover:bg-accent">
                        <IconExternalLink className="size-3.5" />
                      </a>
                    ) : null}
                  </div>
                ))}
              </div>
            )}

            {/* Passkeys */}
            {(data.passkeys?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <Label className="flex items-center gap-1.5"><IconPasskey className="size-3.5 text-primary" />Passkeys ({data.passkeys!.length})</Label>
                {data.passkeys!.map((pk: StoredPasskeyRecord) => (
                  <div key={pk.credentialId} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface/50 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{pk.rpName || pk.rpId}</div>
                      <div className="truncate text-muted-foreground">{pk.userDisplayName || pk.userName || pk.rpId}</div>
                    </div>
                    {canEdit && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="s"
                        iconOnly
                        aria-label="Remove passkey"
                        onClick={() => updateData<typeof data>((p) => ({
                          ...p,
                          passkeys: (p.passkeys ?? []).filter((x) => x.credentialId !== pk.credentialId),
                        }))}
                      >
                        <IconTrash className="size-3.5 text-destructive" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* CARD */}
        {data.itemType === "card" && (
          <div className="space-y-3">
            {(canEdit || data.cardHolder) && (
              <div className="space-y-1"><Label>Cardholder</Label><Input value={data.cardHolder} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, cardHolder: e.target.value }))} /></div>
            )}
            {(canEdit || data.cardNumber) && (
              <div className="space-y-1">
                <Label>Card Number</Label>
                <div className="flex gap-1.5">
                  <PasswordInput value={data.cardNumber} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, cardNumber: e.target.value }))} />
                  {!isCreate && data.cardNumber && renderCopyBtn("cardNumber", data.cardNumber, "Card Number")}
                </div>
              </div>
            )}
            {(canEdit || data.cardExp || data.cardCvv) && (
              <div className="grid grid-cols-2 gap-2">
                {(canEdit || data.cardExp) && (
                  <div className="space-y-1"><Label>Expiry (MM/YY)</Label><Input value={data.cardExp} readOnly={!canEdit} placeholder="MM/YY" onChange={(e) => updateData<typeof data>((p) => ({ ...p, cardExp: e.target.value }))} /></div>
                )}
                {(canEdit || data.cardCvv) && (
                  <div className="space-y-1">
                    <Label>CVV</Label>
                    <div className="flex gap-1">
                      <PasswordInput value={data.cardCvv} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, cardCvv: e.target.value }))} />
                      {!isCreate && data.cardCvv && renderCopyBtn("cardCvv", data.cardCvv, "CVV")}
                    </div>
                  </div>
                )}
              </div>
            )}
            {(canEdit || data.brand || data.cardPin) && (
              <div className="grid grid-cols-2 gap-2">
                {(canEdit || data.brand) && (
                  <div className="space-y-1"><Label>Brand</Label><Input value={data.brand ?? ""} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, brand: e.target.value }))} /></div>
                )}
                {(canEdit || data.cardPin) && (
                  <div className="space-y-1"><Label>PIN</Label><PasswordInput value={data.cardPin ?? ""} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, cardPin: e.target.value }))} /></div>
                )}
              </div>
            )}
          </div>
        )}

        {/* KEY */}
        {data.itemType === "key" && (
          <div className="space-y-3">
            {(canEdit || data.keySubtype || data.algorithm) && (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label>Type</Label><Input value={data.keySubtype} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, keySubtype: e.target.value === "RSA" ? "RSA" : "SSH" }))} /></div>
                <div className="space-y-1"><Label>Algorithm</Label><Input value={data.algorithm} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, algorithm: e.target.value }))} /></div>
              </div>
            )}
            {(canEdit || data.publicKey) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between"><Label>Public Key</Label>{!isCreate && data.publicKey && renderCopyBtn("pubKey", data.publicKey, "Public Key")}</div>
                <Textarea rows={3} value={data.publicKey} readOnly={!canEdit} className="font-mono text-xs" onChange={(e) => updateData<typeof data>((p) => ({ ...p, publicKey: e.target.value }))} />
              </div>
            )}
            {(canEdit || data.privateKey) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between"><Label>Private Key</Label>{!isCreate && data.privateKey && renderCopyBtn("privKey", data.privateKey, "Private Key")}</div>
                {canEdit ? (
                  <Textarea rows={4} value={data.privateKey} className="font-mono text-xs" onChange={(e) => updateData<typeof data>((p) => ({ ...p, privateKey: e.target.value }))} />
                ) : (
                  <RedactedBlock><pre className="whitespace-pre-wrap break-all font-mono text-xs">{data.privateKey}</pre></RedactedBlock>
                )}
              </div>
            )}
          </div>
        )}

        {/* IDENTITY */}
        {data.itemType === "identity" && (
          <div className="space-y-3">
            {(canEdit || data.fullName) && (
              <div className="space-y-1"><Label>Full Name</Label><Input value={data.fullName} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, fullName: e.target.value }))} /></div>
            )}
            {(canEdit || data.email) && (
              <div className="space-y-1"><Label>Email</Label><Input value={data.email} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, email: e.target.value }))} /></div>
            )}
            {(canEdit || data.phone) && (
              <div className="space-y-1"><Label>Phone</Label><Input value={data.phone} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, phone: e.target.value }))} /></div>
            )}
            {(canEdit || data.company) && (
              <div className="space-y-1"><Label>Company</Label><Input value={data.company ?? ""} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, company: e.target.value }))} /></div>
            )}
            {(canEdit || data.address) && (
              <div className="space-y-1"><Label>Address</Label><Textarea rows={2} value={data.address} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, address: e.target.value }))} /></div>
            )}
            {(canEdit || data.idNumber) && (
              <div className="space-y-1"><Label>ID Number</Label><PasswordInput value={data.idNumber ?? ""} readOnly={!canEdit} onChange={(e) => updateData<typeof data>((p) => ({ ...p, idNumber: e.target.value }))} /></div>
            )}
          </div>
        )}

        {/* Notes (all types) */}
        {(canEdit || Boolean(data.notes?.trim())) && (
          <div className="space-y-1">
            <Label>Notes</Label>
            {canEdit ? (
              <Textarea rows={data.itemType === "note" ? 8 : 3} value={data.notes ?? ""} onChange={(e) => updateData<typeof data>((p) => ({ ...p, notes: e.target.value }))} />
            ) : (
              <RedactedBlock><p className="whitespace-pre-wrap text-xs">{data.notes}</p></RedactedBlock>
            )}
          </div>
        )}

        {/* Custom Fields */}
        {(canEdit || (data.customFields?.length ?? 0) > 0) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Custom Fields</Label>
              {canEdit && (
                <Button type="button" variant="ghost" size="s" onClick={() => updateData<typeof data>((p) => ({
                  ...p,
                  customFields: [...(p.customFields ?? []), { id: generateId(), name: "", type: "text", value: "" }],
                }))}>
                  <IconPlus className="size-3.5" />
                  <span>Add Field</span>
                </Button>
              )}
            </div>
            {(data.customFields ?? []).map((cf: CustomField, idx: number) => (
              <div key={cf.id} className="flex items-center gap-1.5">
                <Input value={cf.name} readOnly={!canEdit} placeholder="Name" className="h-8 w-28 text-xs" onChange={(e) => updateData<typeof data>((p) => ({
                  ...p,
                  customFields: (p.customFields ?? []).map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)),
                }))} />
                <Input type={cf.type === "hidden" ? "password" : "text"} value={cf.value} readOnly={!canEdit} placeholder="Value" className="h-8 flex-1 text-xs" onChange={(e) => updateData<typeof data>((p) => ({
                  ...p,
                  customFields: (p.customFields ?? []).map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)),
                }))} />
                {canEdit ? (
                  <Button type="button" variant="ghost" size="s" iconOnly aria-label="Remove field" onClick={() => updateData<typeof data>((p) => ({
                    ...p,
                    customFields: (p.customFields ?? []).filter((_, i) => i !== idx),
                  }))}>
                    <IconX className="size-3.5" />
                  </Button>
                ) : renderCopyBtn(`cf-${cf.id}`, cf.value, cf.name)}
              </div>
            ))}
          </div>
        )}

        {feedback && <p className="text-xs text-destructive">{feedback}</p>}
      </div>

      {/* Sticky Save / Discard bar */}
      {canEdit && (dirty || isCreate) && (
        <div className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t border-border bg-background/95 px-4 py-2.5 backdrop-blur-md">
          <Button
            type="button"
            variant="ghost"
            size="s"
            onClick={() => {
              if (isCreate) onDiscardCreate?.()
              else if (cipher) {
                setTitle(cipher.title)
                setData(structuredClone(cipher.data))
                setDirty(false)
              }
            }}
          >
            Discard
          </Button>
          <Button type="button" size="s" disabled={saving} onClick={() => void handleSave()}>
            {saving ? "Saving…" : isCreate ? "Create Item" : "Save Changes"}
          </Button>
        </div>
      )}
    </div>
  )
}
