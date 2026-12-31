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
  IconArrowLeft,
  IconBookmark,
  IconBookmarkFilled,
  IconCheck,
  IconCopy,
  IconCreditCard,
  IconDice,
  IconExternalLink,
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
} from "@NamelessLiberty/hephaestus"
import {
  generateId,
  parseOtpAuthUri,
  PasswordGenerator,
  TotpCodeDisplay,
  URI_MATCH_LABELS,
  useAkaromiVault,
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

export interface CipherInspectorProps {
  mode: "view" | "edit" | "create"
  cipher: DecryptedCipher | null
  draftType?: VaultCipherType
  activeVault: DecryptedVault | null
  writableVaults: DecryptedVault[]
  folders: DecryptedFolder[]
  onDirtyChange?: (dirty: boolean) => void
  onSaved?: (saved: DecryptedCipher) => void
  onDeleted?: () => void
  onDiscardCreate?: () => void
  onBack?: () => void
  onCopy?: (value: string) => void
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

export function CipherInspector({
  mode,
  cipher,
  draftType = "LOGIN",
  activeVault,
  writableVaults,
  folders,
  onDirtyChange,
  onSaved,
  onDeleted,
  onDiscardCreate,
  onBack,
  onCopy,
}: CipherInspectorProps) {
  const { t } = useAppI18n()
  const {
    createCipher,
    updateCipher,
    toggleCipherMeta,
    trashCipher,
    restoreCipher,
    deleteCipherPermanently,
    copySecret,
  } = useAkaromiVault()

  const isCreate = mode === "create"
  const canEdit = isCreate || (mode === "edit" && activeVault?.role !== "viewer" && !cipher?.deletedAt)

  const [title, setTitle] = React.useState("")
  const [vaultId, setVaultId] = React.useState("")
  const [folderId, setFolderId] = React.useState<string>("__none__")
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
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false)
  const passwordEval = React.useMemo(
    () => (data.itemType === "login" ? evaluatePasswordStrength(data.password) : null),
    [data],
  )

  // Sync local draft whenever selected cipher or mode changes
  React.useEffect(() => {
    setFeedback(null)
    setDirty(false)
    onDirtyChange?.(false)

    if (isCreate) {
      const targetVault = activeVault?.role !== "viewer" ? activeVault : writableVaults[0]
      setTitle("")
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
        setData({ itemType: "login", username: "", email: "", password: "", uris: [], notes: "", passkeys: [], customFields: [] })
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
  }, [activeVault, cipher, draftType, isCreate, onDirtyChange, writableVaults])

  const markDirty = () => {
    if (!dirty) {
      setDirty(true)
      onDirtyChange?.(true)
    }
  }

  const updateData = <T extends DecryptedCipherData>(updater: (prev: T) => T) => {
    markDirty()
    setData((prev) => updater(prev as T))
  }

  const doCopy = async (field: string, val: string) => {
    if (!val) return
    if (onCopy) onCopy(val)
    else await copySecret(val)
    if (cipher) void toggleCipherMeta(cipher.id, { touchLastUsed: true })
    setCopiedField(field)
    setTimeout(() => setCopiedField(null), 1300)
  }

  const handleSave = async () => {
    if (!title.trim()) {
      setFeedback("Title is required.")
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      const normalizedFolder = folderId === "__none__" ? null : folderId
      const saved = isCreate
        ? await createCipher({
            vaultId,
            folderId: normalizedFolder,
            type,
            title: title.trim(),
            data,
          })
        : await updateCipher(cipher!.id, {
            vaultId,
            folderId: normalizedFolder,
            type,
            title: title.trim(),
            data,
          })
      setDirty(false)
      onDirtyChange?.(false)
      setFeedback("Saved")
      setTimeout(() => setFeedback(null), 1400)
      onSaved?.(saved)
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to save item")
    } finally {
      setSaving(false)
    }
  }

  const handleDiscard = () => {
    setDirty(false)
    onDirtyChange?.(false)
    setFeedback(null)
    if (isCreate) {
      onDiscardCreate?.()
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
  }

  const vaultFolders = folders.filter((f) => f.vaultId === vaultId)
  const activeFolderName = vaultFolders.find((f) => f.id === cipher?.folderId)?.name ?? null

  if (!isCreate && !cipher) return null

  return (
    <div className="min-h-full flex w-full flex-col">
      {/* Sticky Translucent Header */}
      <div className="sticky top-0 z-10 gap-2 sm:gap-3 px-3 py-2.5 sm:px-5 sm:py-3.5 flex items-center justify-between border-b border-border/80 bg-background/80 backdrop-blur-xl">
        <div className="min-w-0 gap-2 sm:gap-2.5 flex flex-1 items-center">
          {onBack && (
            <Button
              type="button"
              variant="ghost"
              size="s"
              iconOnly
              aria-label={t("vault.backToList")}
              onClick={onBack}
              className="size-10 shrink-0 md:hidden touch-manipulation"
            >
              <IconArrowLeft className="size-5" aria-hidden="true" />
            </Button>
          )}
          <div className="size-9 rounded-xl hidden sm:flex shrink-0 items-center justify-center border border-border bg-surface/80">
            <TypeIcon type={type} />
          </div>
          <div className="min-w-0 flex-1">
            {canEdit ? (
              <Input
                value={title}
                placeholder={t("fields.title")}
                aria-label={t("fields.title")}
                onChange={(e) => {
                  markDirty()
                  setTitle(e.target.value)
                }}
                className="h-10 sm:h-9 text-base font-semibold tracking-tight"
              />
            ) : (
              <h2 className="text-base sm:text-lg font-semibold tracking-tight truncate">{title}</h2>
            )}
          </div>
        </div>

        <div className="gap-1 sm:gap-1.5 flex shrink-0 items-center">
          {!isCreate && cipher && !cipher.deletedAt && (
            <>
              <Tooltip>
                <TooltipTrigger>
                  <Button
                    type="button"
                    variant="ghost"
                    size="s"
                    iconOnly
                    aria-label={cipher.pinned ? "Unpin item" : "Pin item on top"}
                    className="size-10 sm:size-8 touch-manipulation"
                    onClick={() => void toggleCipherMeta(cipher.id, { pinned: !cipher.pinned })}
                  >
                    {cipher.pinned ? <IconPinFilled className="size-4 text-primary" aria-hidden="true" /> : <IconPin className="size-4" aria-hidden="true" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{cipher.pinned ? "Unpin from top" : "Pin to top"}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger>
                  <Button
                    type="button"
                    variant="ghost"
                    size="s"
                    iconOnly
                    aria-label={t("vault.favorite")}
                    className="size-10 sm:size-8 touch-manipulation"
                    onClick={() => void toggleCipherMeta(cipher.id, { favorite: !cipher.favorite })}
                  >
                    {cipher.favorite ? <IconBookmarkFilled className="size-4 text-primary" aria-hidden="true" /> : <IconBookmark className="size-4" aria-hidden="true" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{cipher.favorite ? "Remove from favorites" : "Add to favorites"}</TooltipContent>
              </Tooltip>
            </>
          )}

          {!isCreate && cipher && activeVault?.role !== "viewer" && (
            cipher.deletedAt ? (
              <>
                <Tooltip>
                  <TooltipTrigger>
                    <Button type="button" variant="outline" size="s" className="min-h-10 sm:min-h-0 touch-manipulation" onClick={() => void restoreCipher(cipher.id)}>
                      <IconRestore className="size-4" aria-hidden="true" />
                      <span className="hidden sm:inline">{t("vault.restore")}</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Restore item from Trash</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger>
                    <Button type="button" variant="destructive" size="s" className="min-h-10 sm:min-h-0 touch-manipulation" onClick={() => setDeleteConfirmOpen(true)}>
                      <IconTrash className="size-4" aria-hidden="true" />
                      <span className="hidden sm:inline">{t("vault.deletePermanent")}</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Delete permanently (cannot be undone)</TooltipContent>
                </Tooltip>
              </>
            ) : (
              <Tooltip>
                <TooltipTrigger>
                  <Button
                    type="button"
                    variant="ghost"
                    size="s"
                    iconOnly
                    aria-label={t("vault.delete")}
                    className="size-10 sm:size-8 touch-manipulation"
                    onClick={async () => {
                      await trashCipher(cipher.id)
                      onDeleted?.()
                    }}
                  >
                    <IconTrash className="size-4 text-destructive" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("vault.delete")}</TooltipContent>
              </Tooltip>
            )
          )}
        </div>
      </div>

      {/* Main Editable / View Body */}
      <div className="p-3 sm:p-5 space-y-4 sm:space-y-5 flex-1">
        {cipher?.deletedAt && (
          <div className="rounded-xl p-3 text-xs border border-destructive/40 bg-destructive/10 text-destructive">
            This item is in Trash (auto-purged 30 days after deletion).
          </div>
        )}

        {/* Metadata row (Vault + Folder + Type) */}
        <div className="gap-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Vault</Label>
            {canEdit ? (
              <Select
                value={vaultId}
                onValueChange={(v) => {
                  markDirty()
                  setVaultId(v)
                  setFolderId("__none__")
                }}
              >
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {writableVaults.map((v) => (
                    <SelectItem key={v.id} value={v.id}>{v.meta.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="text-sm font-medium">{activeVault?.meta.name ?? "—"}</div>
            )}
          </div>

          {(canEdit || activeFolderName) && (
            <div className="space-y-1">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Folder</Label>
              {canEdit ? (
                <Select
                  value={folderId}
                  onValueChange={(v) => {
                    markDirty()
                    setFolderId(v)
                  }}
                >
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No folder</SelectItem>
                    {vaultFolders.map((f) => (
                      <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="text-sm font-medium">{activeFolderName}</div>
              )}
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Type</Label>
            <div className="pt-1">
              <Badge variant="secondary">{type}</Badge>
            </div>
          </div>
        </div>

        {/* LOGIN */}
        {data.itemType === "login" && (
          <div className="space-y-4">
            {(canEdit || data.username.trim() || (data.email ?? "").trim()) && (
              <div className="gap-3 grid grid-cols-1 md:grid-cols-2">
                {(canEdit || data.username.trim()) && (
                  <FieldRow
                    label={t("fields.username")}
                    value={data.username}
                    editable={canEdit}
                    copied={copiedField === "username"}
                    onCopy={() => void doCopy("username", data.username)}
                    onChange={(v) => updateData<typeof data>((p) => ({ ...p, username: v }))}
                  />
                )}
                {(canEdit || (data.email ?? "").trim()) && (
                  <FieldRow
                    label={t("fields.email")}
                    value={data.email ?? ""}
                    editable={canEdit}
                    copied={copiedField === "email"}
                    onCopy={() => void doCopy("email", data.email ?? "")}
                    onChange={(v) => updateData<typeof data>((p) => ({ ...p, email: v }))}
                  />
                )}
              </div>
            )}

            {/* Password field + inline generator + strength meter */}
            {(canEdit || data.password.length > 0) && (
              <div className="space-y-2 rounded-xl p-3.5 border border-border bg-surface/40">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">{t("fields.password")}</Label>
                  <div className="gap-1 flex items-center">
                    {canEdit && (
                      <Popover>
                        <Tooltip>
                          <TooltipTrigger>
                            <PopoverTrigger type="button" variant="ghost" size="s">
                              <IconDice className="size-3.5" aria-hidden="true" />
                              <span>{t("fields.generate")}</span>
                            </PopoverTrigger>
                          </TooltipTrigger>
                          <TooltipContent>Open password generator</TooltipContent>
                        </Tooltip>
                        <PopoverContent className="max-h-[75vh] w-[420px] max-w-[92vw] overflow-y-auto p-4" align="end">
                          <PasswordGenerator
                            compact
                            onUsePassword={(pw) => updateData<typeof data>((p) => ({ ...p, password: pw }))}
                          />
                        </PopoverContent>
                      </Popover>
                    )}
                    <Tooltip>
                      <TooltipTrigger>
                        <Button
                          type="button"
                          variant="ghost"
                          size="s"
                          iconOnly
                          aria-label={copiedField === "password" ? "Copied password" : "Copy password"}
                          onClick={() => void doCopy("password", data.password)}
                        >
                          {copiedField === "password" ? <IconCheck className="size-4 text-primary" aria-hidden="true" /> : <IconCopy className="size-4" aria-hidden="true" />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{copiedField === "password" ? "Copied" : "Copy password"}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
                <PasswordInput
                  readOnly={!canEdit}
                  value={data.password}
                  placeholder="No password set"
                  onChange={(e) => updateData<typeof data>((p) => ({ ...p, password: e.target.value }))}
                  className="font-mono"
                />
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
              <div className="space-y-2.5 rounded-xl p-3.5 border border-border bg-surface/40">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold">Additional Passwords</Label>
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
                            { id: generateId("pw"), name: "", value: "" },
                          ],
                        }))
                      }
                    >
                      <IconPlus className="size-3.5" aria-hidden="true" />
                      <span>{t("fields.addPassword")}</span>
                    </Button>
                  )}
                </div>
                {(data.additionalPasswords ?? []).length === 0 ? null : (
                  <div className="space-y-2">
                    {(data.additionalPasswords ?? []).map((ap, idx) => {
                      if (!canEdit && !ap.value) return null
                      return (
                        <div key={ap.id} className="gap-2 flex flex-wrap items-center">
                          {canEdit ? (
                            <Input
                              value={ap.name}
                              placeholder="Label (e.g. Admin, Recovery)"
                              className="w-40 text-xs"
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
                            <span className="w-36 truncate text-xs font-medium text-muted-foreground">
                              {ap.name || "Additional password"}
                            </span>
                          )}
                          <div className="min-w-44 flex-1">
                            <PasswordInput
                              readOnly={!canEdit}
                              value={ap.value}
                              placeholder="Password"
                              className="font-mono text-xs"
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
                              <PopoverTrigger variant="ghost" size="s" iconOnly aria-label="Generate password">
                                <IconDice className="size-3.5" aria-hidden="true" />
                              </PopoverTrigger>
                              <PopoverContent className="max-h-[75vh] w-[420px] max-w-[92vw] overflow-y-auto p-4" align="end">
                                <PasswordGenerator
                                  compact
                                  onUsePassword={(pw) =>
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
                          {ap.value && (
                            <Tooltip>
                              <TooltipTrigger>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="s"
                                  iconOnly
                                  aria-label={`Copy ${ap.name || "additional password"}`}
                                  onClick={() => void doCopy(`ap-${ap.id}`, ap.value)}
                                >
                                  {copiedField === `ap-${ap.id}` ? (
                                    <IconCheck className="size-4 text-primary" aria-hidden="true" />
                                  ) : (
                                    <IconCopy className="size-4" aria-hidden="true" />
                                  )}
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>
                                {copiedField === `ap-${ap.id}` ? "Copied" : `Copy ${ap.name || "password"}`}
                              </TooltipContent>
                            </Tooltip>
                          )}
                          {canEdit && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="s"
                              iconOnly
                              aria-label="Remove additional password"
                              onClick={() =>
                                updateData<typeof data>((p) => ({
                                  ...p,
                                  additionalPasswords: (p.additionalPasswords ?? []).filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              <IconX className="size-3.5" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TOTP 2FA */}
            {(canEdit || data.totp?.secret) && (
              <div className="space-y-2.5 rounded-xl p-3.5 border border-border bg-surface/40">
                <div className="gap-2 flex items-center">
                  <IconShieldClock className="size-4 text-primary" aria-hidden="true" />
                  <Label className="text-xs font-semibold">{t("fields.totp")}</Label>
                </div>
                {canEdit && (
                  <Input
                    type={totpFocused ? "text" : "password"}
                    autoComplete="off"
                    value={totpInput}
                    placeholder="Paste Base32 secret or otpauth:// URI"
                    className="font-mono text-xs"
                    onFocus={() => setTotpFocused(true)}
                    onBlur={() => setTotpFocused(false)}
                    onChange={(e) => {
                      const val = e.target.value
                      setTotpInput(val)
                      markDirty()
                      const parsed = parseOtpAuthUri(val)
                      setData((prev) =>
                        prev.itemType === "login"
                          ? { ...prev, totp: parsed ?? undefined }
                          : prev,
                      )
                    }}
                  />
                )}
                {data.totp?.secret ? (
                  <TotpCodeDisplay
                    config={data.totp}
                    onCopy={(code) => void doCopy("totp", code)}
                  />
                ) : null}
              </div>
            )}

            {/* URIs */}
            {(canEdit || data.uris.length > 0) && (
              <div className="space-y-2 rounded-xl p-3.5 border border-border bg-surface/40">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold">{t("fields.uris")}</Label>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="s"
                      onClick={() =>
                        updateData<typeof data>((p) => ({
                          ...p,
                          uris: [...p.uris, { id: generateId("uri"), uri: "", match: "HOST" }],
                        }))
                      }
                    >
                      <IconPlus className="size-3.5" aria-hidden="true" />
                      <span>{t("fields.addUri")}</span>
                    </Button>
                  )}
                </div>
                {data.uris.length === 0 ? null : (
                  <div className="space-y-2">
                    {data.uris.map((u, idx) => (
                      <div key={u.id} className="gap-2 flex flex-wrap items-center">
                        {canEdit ? (
                          <>
                            <Input
                              value={u.uri}
                              placeholder="https://example.com"
                              className="flex-1 min-w-44 font-mono text-xs"
                              onChange={(e) =>
                                updateData<typeof data>((p) => ({
                                  ...p,
                                  uris: p.uris.map((x, i) => (i === idx ? { ...x, uri: e.target.value } : x)),
                                }))
                              }
                            />
                            <Select
                              value={u.match}
                              onValueChange={(m) =>
                                updateData<typeof data>((p) => ({
                                  ...p,
                                  uris: p.uris.map((x, i) =>
                                    i === idx ? { ...x, match: m as UriMatchMode } : x,
                                  ),
                                }))
                              }
                            >
                              <SelectTrigger className="w-36 h-9"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {Object.entries(URI_MATCH_LABELS).map(([k, lbl]) => (
                                  <SelectItem key={k} value={k}>{lbl}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Tooltip>
                              <TooltipTrigger>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="s"
                                  iconOnly
                                  aria-label="Remove URI"
                                  onClick={() =>
                                    updateData<typeof data>((p) => ({
                                      ...p,
                                      uris: p.uris.filter((_, i) => i !== idx),
                                    }))
                                  }
                                >
                                  <IconX className="size-4" aria-hidden="true" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Remove URI</TooltipContent>
                            </Tooltip>
                          </>
                        ) : (
                          <div className="gap-2 flex w-full items-center justify-between">
                            <span className="font-mono text-xs truncate">{u.uri}</span>
                            <div className="gap-1 flex shrink-0 items-center">
                              <Badge variant="secondary">{URI_MATCH_LABELS[u.match]}</Badge>
                              {/^https?:\/\//i.test(u.uri) && (
                                <Tooltip>
                                  <TooltipTrigger>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="s"
                                      iconOnly
                                      href={u.uri}
                                      aria-label="Open website"
                                    >
                                      <IconExternalLink className="size-3.5" aria-hidden="true" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>Open website</TooltipContent>
                                </Tooltip>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Passkeys */}
            {(data.passkeys ?? []).length > 0 && (
              <div className="space-y-3 rounded-xl p-3.5 border border-border bg-surface/40">
                <div className="gap-2 flex items-center justify-between">
                  <div className="gap-2 flex items-center">
                    <IconPasskey className="size-4 text-primary" aria-hidden="true" />
                    <Label className="text-xs font-semibold">{t("fields.passkeys")}</Label>
                  </div>
                  <Badge variant="secondary">{data.passkeys?.length ?? 0}</Badge>
                </div>
                <ul className="space-y-2">
                  {(data.passkeys ?? []).map((pk: StoredPasskeyRecord) => (
                    <li
                      key={pk.credentialId}
                      className="gap-2 px-3 py-2 flex items-center justify-between rounded-lg border border-border bg-background/70"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{pk.rpName || pk.rpId}</div>
                        <div className="text-[11px] text-muted-foreground font-mono truncate">
                          {pk.userName || pk.userDisplayName || pk.rpId} · {pk.kind} · count {pk.signCount}
                        </div>
                      </div>
                      {canEdit && (
                        <Tooltip>
                          <TooltipTrigger>
                            <Button
                              type="button"
                              variant="ghost"
                              size="s"
                              iconOnly
                              aria-label="Remove passkey"
                              onClick={() =>
                                updateData<typeof data>((p) => ({
                                  ...p,
                                  passkeys: (p.passkeys ?? []).filter((x) => x.credentialId !== pk.credentialId),
                                }))
                              }
                            >
                              <IconTrash className="size-3.5 text-destructive" aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Remove passkey</TooltipContent>
                        </Tooltip>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* CARD */}
        {data.itemType === "card" && (
          <div className="gap-3 grid grid-cols-1 md:grid-cols-2">
            {(canEdit || data.cardHolder.trim()) && (
              <FieldRow
                label="Cardholder name"
                value={data.cardHolder}
                editable={canEdit}
                copied={copiedField === "cardHolder"}
                onCopy={() => void doCopy("cardHolder", data.cardHolder)}
                onChange={(v) => updateData<typeof data>((p) => ({ ...p, cardHolder: v }))}
              />
            )}
            {(canEdit || (data.brand ?? "").trim()) && (
              <FieldRow
                label="Brand"
                value={data.brand ?? ""}
                editable={canEdit}
                copied={copiedField === "brand"}
                onCopy={() => void doCopy("brand", data.brand ?? "")}
                onChange={(v) => updateData<typeof data>((p) => ({ ...p, brand: v }))}
              />
            )}
            {(canEdit || data.cardNumber.trim()) && (
              <FieldRow
                label="Card number"
                value={data.cardNumber}
                secret
                mono
                editable={canEdit}
                copied={copiedField === "cardNumber"}
                onCopy={() => void doCopy("cardNumber", data.cardNumber)}
                onChange={(v) => updateData<typeof data>((p) => ({ ...p, cardNumber: v }))}
              />
            )}
            {(canEdit || data.cardExp.trim()) && (
              <FieldRow
                label="Expiration (MM/YY)"
                value={data.cardExp}
                mono
                editable={canEdit}
                copied={copiedField === "cardExp"}
                onCopy={() => void doCopy("cardExp", data.cardExp)}
                onChange={(v) => updateData<typeof data>((p) => ({ ...p, cardExp: v }))}
              />
            )}
            {(canEdit || data.cardCvv.trim()) && (
              <FieldRow
                label="CVV / Security code"
                value={data.cardCvv}
                secret
                mono
                editable={canEdit}
                copied={copiedField === "cardCvv"}
                onCopy={() => void doCopy("cardCvv", data.cardCvv)}
                onChange={(v) => updateData<typeof data>((p) => ({ ...p, cardCvv: v }))}
              />
            )}
            {(canEdit || (data.cardPin ?? "").trim()) && (
              <FieldRow
                label="PIN (optional)"
                value={data.cardPin ?? ""}
                secret
                mono
                editable={canEdit}
                copied={copiedField === "cardPin"}
                onCopy={() => void doCopy("cardPin", data.cardPin ?? "")}
                onChange={(v) => updateData<typeof data>((p) => ({ ...p, cardPin: v }))}
              />
            )}
          </div>
        )}

        {/* KEY (SSH / RSA only) */}
        {data.itemType === "key" && (
          <div className="space-y-3">
            <div className="gap-3 grid grid-cols-1 md:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Key Type</Label>
                {canEdit ? (
                  <Select
                    value={data.keySubtype}
                    onValueChange={(v) => updateData<typeof data>((p) => ({ ...p, keySubtype: v as "SSH" | "RSA" }))}
                  >
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="SSH">SSH</SelectItem>
                      <SelectItem value="RSA">RSA</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Badge>{data.keySubtype}</Badge>
                )}
              </div>
              {(canEdit || data.algorithm.trim()) && (
                <FieldRow
                  label="Algorithm"
                  value={data.algorithm}
                  mono
                  editable={canEdit}
                  copied={copiedField === "alg"}
                  onCopy={() => void doCopy("alg", data.algorithm)}
                  onChange={(v) => updateData<typeof data>((p) => ({ ...p, algorithm: v }))}
                />
              )}
              {(canEdit || data.fingerprint.trim()) && (
                <FieldRow
                  label="Fingerprint"
                  value={data.fingerprint}
                  mono
                  editable={canEdit}
                  copied={copiedField === "fp"}
                  onCopy={() => void doCopy("fp", data.fingerprint)}
                  onChange={(v) => updateData<typeof data>((p) => ({ ...p, fingerprint: v }))}
                />
              )}
            </div>

            {(canEdit || data.publicKey.trim()) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Public Key</Label>
                  <Button type="button" variant="ghost" size="s" onClick={() => void doCopy("pubKey", data.publicKey)}>
                    {copiedField === "pubKey" ? <IconCheck className="size-3.5 text-primary" aria-hidden="true" /> : <IconCopy className="size-3.5" aria-hidden="true" />}
                    <span>Copy</span>
                  </Button>
                </div>
                <Textarea
                  readOnly={!canEdit}
                  rows={4}
                  value={data.publicKey}
                  className="font-mono text-xs"
                  onChange={(e) => updateData<typeof data>((p) => ({ ...p, publicKey: e.target.value }))}
                />
              </div>
            )}

            {(canEdit || data.privateKey.trim()) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Private Key</Label>
                  <Button type="button" variant="ghost" size="s" onClick={() => void doCopy("privKey", data.privateKey)}>
                    {copiedField === "privKey" ? <IconCheck className="size-3.5 text-primary" aria-hidden="true" /> : <IconCopy className="size-3.5" aria-hidden="true" />}
                    <span>Copy</span>
                  </Button>
                </div>
                {canEdit ? (
                  <Textarea
                    rows={8}
                    value={data.privateKey}
                    className="font-mono text-xs"
                    onChange={(e) => updateData<typeof data>((p) => ({ ...p, privateKey: e.target.value }))}
                  />
                ) : (
                  <RedactedBlock label="Private Key" rows={4}>
                    <pre className="font-mono text-xs whitespace-pre-wrap break-all">{data.privateKey}</pre>
                  </RedactedBlock>
                )}
              </div>
            )}

            {(canEdit || (data.passphrase ?? "").trim()) && (
              <FieldRow
                label="Passphrase (optional)"
                value={data.passphrase ?? ""}
                secret
                mono
                editable={canEdit}
                copied={copiedField === "pass"}
                onCopy={() => void doCopy("pass", data.passphrase ?? "")}
                onChange={(v) => updateData<typeof data>((p) => ({ ...p, passphrase: v }))}
              />
            )}
          </div>
        )}

        {/* IDENTITY */}
        {data.itemType === "identity" && (
          <div className="gap-3 grid grid-cols-1 md:grid-cols-2">
            {(canEdit || data.fullName.trim()) && (
              <FieldRow label="Full name" value={data.fullName} editable={canEdit} copied={copiedField === "fullName"} onCopy={() => void doCopy("fullName", data.fullName)} onChange={(v) => updateData<typeof data>((p) => ({ ...p, fullName: v }))} />
            )}
            {(canEdit || data.email.trim()) && (
              <FieldRow label="Email" value={data.email} editable={canEdit} copied={copiedField === "idEmail"} onCopy={() => void doCopy("idEmail", data.email)} onChange={(v) => updateData<typeof data>((p) => ({ ...p, email: v }))} />
            )}
            {(canEdit || data.phone.trim()) && (
              <FieldRow label="Phone" value={data.phone} editable={canEdit} copied={copiedField === "phone"} onCopy={() => void doCopy("phone", data.phone)} onChange={(v) => updateData<typeof data>((p) => ({ ...p, phone: v }))} />
            )}
            {(canEdit || (data.company ?? "").trim()) && (
              <FieldRow label="Company" value={data.company ?? ""} editable={canEdit} copied={copiedField === "company"} onCopy={() => void doCopy("company", data.company ?? "")} onChange={(v) => updateData<typeof data>((p) => ({ ...p, company: v }))} />
            )}
            {(canEdit || (data.idNumber ?? "").trim()) && (
              <FieldRow label="ID / Passport number" value={data.idNumber ?? ""} secret mono editable={canEdit} copied={copiedField === "idNumber"} onCopy={() => void doCopy("idNumber", data.idNumber ?? "")} onChange={(v) => updateData<typeof data>((p) => ({ ...p, idNumber: v }))} />
            )}
            {(canEdit || data.address.trim()) && (
              <FieldRow label="Address" value={data.address} editable={canEdit} copied={copiedField === "address"} onCopy={() => void doCopy("address", data.address)} onChange={(v) => updateData<typeof data>((p) => ({ ...p, address: v }))} />
            )}
          </div>
        )}

        {/* Notes (redacted when not active, hidden if empty in view mode) */}
        {(canEdit || (data.notes ?? "").trim().length > 0) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                {data.itemType === "note" ? t("nav.notes") : t("fields.notes")}
              </Label>
              <Button type="button" variant="ghost" size="s" onClick={() => void doCopy("notes", data.notes ?? "")}>
                {copiedField === "notes" ? <IconCheck className="size-3.5 text-primary" aria-hidden="true" /> : <IconCopy className="size-3.5" aria-hidden="true" />}
                <span>Copy</span>
              </Button>
            </div>
            {canEdit ? (
              <Textarea
                rows={data.itemType === "note" ? 12 : 4}
                value={data.notes ?? ""}
                placeholder="Encrypted notes…"
                onChange={(e) => updateData((p) => ({ ...p, notes: e.target.value }))}
              />
            ) : (
              <RedactedBlock label={data.itemType === "note" ? "Secure Note" : "Notes"} rows={data.itemType === "note" ? 4 : 2}>
                <div className="whitespace-pre-wrap break-words text-sm">{data.notes}</div>
              </RedactedBlock>
            )}
          </div>
        )}

        {/* Custom Fields */}
        {(canEdit || (data.customFields ?? []).length > 0) && (
          <div className="space-y-2 rounded-xl p-3.5 border border-border bg-surface/40">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold">{t("fields.customFields")}</Label>
              {canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="s"
                  onClick={() =>
                    updateData((p) => ({
                      ...p,
                      customFields: [
                        ...(p.customFields ?? []),
                        { id: generateId("cf"), name: "", type: "text", value: "" },
                      ],
                    }))
                  }
                >
                  <IconPlus className="size-3.5" aria-hidden="true" />
                  <span>{t("fields.addField")}</span>
                </Button>
              )}
            </div>
            {(data.customFields ?? []).length === 0 ? null : (
              <div className="space-y-2">
                {(data.customFields ?? []).map((cf: CustomField, idx: number) => (
                  <div key={cf.id} className="gap-2 flex flex-wrap items-center">
                    {canEdit ? (
                      <>
                        <Input
                          value={cf.name}
                          placeholder="Field name"
                          className="w-40 text-xs"
                          onChange={(e) =>
                            updateData((p) => ({
                              ...p,
                              customFields: (p.customFields ?? []).map((x, i) =>
                                i === idx ? { ...x, name: e.target.value } : x,
                              ),
                            }))
                          }
                        />
                        <Input
                          type={cf.type === "hidden" ? "password" : "text"}
                          value={cf.value}
                          placeholder="Value"
                          className="flex-1 min-w-40 text-xs font-mono"
                          onChange={(e) =>
                            updateData((p) => ({
                              ...p,
                              customFields: (p.customFields ?? []).map((x, i) =>
                                i === idx ? { ...x, value: e.target.value } : x,
                              ),
                            }))
                          }
                        />
                        <Select
                          value={cf.type}
                          onValueChange={(t) =>
                            updateData((p) => ({
                              ...p,
                              customFields: (p.customFields ?? []).map((x, i) =>
                                i === idx ? { ...x, type: t as CustomField["type"] } : x,
                              ),
                            }))
                          }
                        >
                          <SelectTrigger className="w-28 h-9"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="text">Text</SelectItem>
                            <SelectItem value="hidden">Hidden</SelectItem>
                            <SelectItem value="url">URL</SelectItem>
                            <SelectItem value="email">Email</SelectItem>
                          </SelectContent>
                        </Select>
                        <Tooltip>
                          <TooltipTrigger>
                            <Button
                              type="button"
                              variant="ghost"
                              size="s"
                              iconOnly
                              aria-label="Remove custom field"
                              onClick={() =>
                                updateData((p) => ({
                                  ...p,
                                  customFields: (p.customFields ?? []).filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              <IconX className="size-4" aria-hidden="true" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Remove field</TooltipContent>
                        </Tooltip>
                      </>
                    ) : (
                      <div className="flex w-full items-center justify-between text-xs">
                        <span className="text-muted-foreground font-medium">{cf.name}</span>
                        <div className="gap-2 flex items-center">
                          <code className="font-mono">{cf.type === "hidden" ? "••••••••" : cf.value}</code>
                          <Tooltip>
                            <TooltipTrigger>
                              <Button type="button" variant="ghost" size="s" iconOnly aria-label={`Copy ${cf.name}`} onClick={() => void doCopy(cf.id, cf.value)}>
                                {copiedField === cf.id ? <IconCheck className="size-3.5 text-primary" aria-hidden="true" /> : <IconCopy className="size-3.5" aria-hidden="true" />}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{copiedField === cf.id ? "Copied" : `Copy ${cf.name}`}</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky Save / Discard Bar in Live Edit Mode or Create Mode */}
      {(canEdit && (dirty || isCreate || feedback)) && (
        <div className="sticky bottom-0 z-10 gap-3 px-3 py-2.5 sm:px-5 sm:py-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center justify-between border-t border-border bg-background/85 backdrop-blur-xl">
          <div className="text-xs min-w-0 truncate">
            {feedback ? (
              <span className={feedback === "Saved" ? "text-primary font-medium" : "text-destructive"}>
                {feedback}
              </span>
            ) : (
              <span className="text-muted-foreground">
                {isCreate ? "Drafting new encrypted item" : "Unsaved changes"}
              </span>
            )}
          </div>
          <div className="gap-2 flex shrink-0 items-center">
            <Button type="button" variant="outline" size="s" className="min-h-10 sm:min-h-0 touch-manipulation" onClick={handleDiscard} disabled={saving}>
              {t("vault.cancel")}
            </Button>
            <Button type="button" size="s" className="min-h-10 sm:min-h-0 touch-manipulation" onClick={() => void handleSave()} disabled={saving || (!isCreate && !dirty)}>
              {saving ? "Encrypting…" : t("vault.save")}
            </Button>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation (only irreversible destructive action uses a dialog) */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Permanently delete item?</DialogTitle>
            <DialogDescription>
              This cannot be undone. &ldquo;{title}&rdquo; will be erased immediately.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>Cancel</DialogCancel>
            <DialogAction
              onClick={async () => {
                setDeleteConfirmOpen(false)
                if (cipher) {
                  await deleteCipherPermanently(cipher.id)
                  onDeleted?.()
                }
              }}
            >
              Delete Forever
            </DialogAction>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function FieldRow({
  label,
  value,
  editable,
  secret = false,
  mono = false,
  copied = false,
  onCopy,
  onChange,
}: {
  label: string
  value: string
  editable: boolean
  secret?: boolean
  mono?: boolean
  copied?: boolean
  onCopy: () => void
  onChange: (val: string) => void
}) {
  return (
    <div className="space-y-1 rounded-xl p-3 border border-border bg-surface/40">
      <div className="flex items-center justify-between">
        <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</Label>
        <Tooltip>
          <TooltipTrigger>
            <Button type="button" variant="ghost" size="s" iconOnly aria-label={copied ? `Copied ${label}` : `Copy ${label}`} className="size-9 sm:size-6 touch-manipulation" onClick={onCopy}>
              {copied ? <IconCheck className="size-4 sm:size-3.5 text-primary" aria-hidden="true" /> : <IconCopy className="size-4 sm:size-3.5" aria-hidden="true" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{copied ? "Copied" : `Copy ${label}`}</TooltipContent>
        </Tooltip>
      </div>
      {secret ? (
        <PasswordInput
          readOnly={!editable}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={mono ? "font-mono text-sm" : "text-sm"}
        />
      ) : (
        <Input
          readOnly={!editable}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={mono ? "font-mono text-sm" : "text-sm"}
        />
      )}
    </div>
  )
}
