"use client"

import * as React from "react"
import {
  Button,
  Card,
  CardContent,
  IconCreditCard,
  IconDice,
  IconId,
  IconKey,
  IconLink,
  IconNote,
  IconPencil,
  IconPlus,
  IconShieldLock,
  IconTerminal2,
  IconTrash,
  Input,
  Label,
  PasswordInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Textarea,
} from "@NamelessLiberty/hephaestus"
import type { PasswordMaskStyle } from "@NamelessLiberty/hephaestus"
import { generateId } from "../../crypto/csprng"
import { validateSafeRegex } from "../../vault/uri-match"
import { DEFAULT_URI_MATCH_MODE, subtypeToCipherType, URI_MATCH_LABELS } from "../../vault/types"
import type {
  BackupCodeEntry,
  CustomField,
  DecryptedCipher,
  DecryptedCipherData,
  LoginUri,
  PasskeyRecord,
  PasswordEntry,
  TotpEntry,
  UriMatchMode,
  VaultCipherType,
  VaultItemSubtype,
} from "../../vault/types"
import { BackupCodesSection } from "./BackupCodesSection"
import { CustomFieldsEditor } from "./CustomFieldsSection"
import { GeneratorModal } from "./GeneratorModal"
import { PasskeySection } from "./PasskeySection"
import { TotpEditor } from "./TotpWidget"

export interface CipherEditorModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialCipher?: DecryptedCipher | null
  defaultSubtype?: VaultItemSubtype
  maskStyle: PasswordMaskStyle
  fixedMaskLength?: number
  onCopy?: (text: string, label: string) => void
  onSave: (input: { type: VaultCipherType; title: string; favorite: boolean; data: DecryptedCipherData }) => Promise<void>
}

const MATCH_MODES: readonly UriMatchMode[] = ["HOST", "BASE_DOMAIN", "STARTS_WITH", "EXACT", "REGULAR_EXPRESSION", "NEVER"]

const SUBTYPE_TITLES: Record<VaultItemSubtype, string> = {
  login: "Login",
  note: "Secure Note",
  card: "Credit Card",
  ssh: "SSH Key",
  identity: "Identity",
  other: "Item",
}

function SubtypeIcon({ subtype }: { subtype: VaultItemSubtype }) {
  switch (subtype) {
    case "note":
      return <IconNote className="size-4 text-primary" aria-hidden="true" />
    case "card":
      return <IconCreditCard className="size-4 text-primary" aria-hidden="true" />
    case "ssh":
      return <IconTerminal2 className="size-4 text-primary" aria-hidden="true" />
    case "identity":
      return <IconId className="size-4 text-primary" aria-hidden="true" />
    case "other":
      return <IconShieldLock className="size-4 text-primary" aria-hidden="true" />
    default:
      return <IconKey className="size-4 text-primary" aria-hidden="true" />
  }
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</h3>
}

export function CipherEditorModal({
  open,
  onOpenChange,
  initialCipher,
  defaultSubtype = "login",
  maskStyle,
  fixedMaskLength = 0,
  onCopy,
  onSave,
}: CipherEditorModalProps) {
  const [subtype, setSubtype] = React.useState<VaultItemSubtype>(defaultSubtype)
  const [title, setTitle] = React.useState("")
  const [favorite, setFavorite] = React.useState(false)
  const [notes, setNotes] = React.useState("")
  const [customFields, setCustomFields] = React.useState<CustomField[]>([])

  // Login fields
  const [username, setUsername] = React.useState("")
  const [email, setEmail] = React.useState("")
  const [hasSeparateEmail, setHasSeparateEmail] = React.useState(false)
  const [passwords, setPasswords] = React.useState<PasswordEntry[]>([])
  const [uris, setUris] = React.useState<LoginUri[]>([])
  const [totp, setTotp] = React.useState<TotpEntry | undefined>(undefined)
  const [passkeys, setPasskeys] = React.useState<PasskeyRecord[]>([])
  const [backupCodes, setBackupCodes] = React.useState<BackupCodeEntry[]>([])

  // Card fields
  const [cardHolder, setCardHolder] = React.useState("")
  const [cardNumber, setCardNumber] = React.useState("")
  const [cardExp, setCardExp] = React.useState("")
  const [cardCvv, setCardCvv] = React.useState("")
  const [cardPin, setCardPin] = React.useState("")

  // SSH fields
  const [sshKeyType, setSshKeyType] = React.useState<"ED25519" | "RSA_2048" | "RSA_4096">("ED25519")
  const [sshPublicKey, setSshPublicKey] = React.useState("")
  const [sshPrivateKey, setSshPrivateKey] = React.useState("")
  const [sshPassphrase, setSshPassphrase] = React.useState("")
  const [sshFingerprint, setSshFingerprint] = React.useState("")

  // Identity fields
  const [fullName, setFullName] = React.useState("")
  const [idEmail, setIdEmail] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [address, setAddress] = React.useState("")
  const [company, setCompany] = React.useState("")

  const [genTargetId, setGenTargetId] = React.useState<string | null>(null)
  const [expandedPwdField, setExpandedPwdField] = React.useState<Record<string, "label" | "password">>({})
  const [saving, setSaving] = React.useState(false)
  const [formError, setFormError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setFormError(null)
    if (initialCipher) {
      const d = initialCipher.data
      setSubtype(d.itemType)
      setTitle(initialCipher.title)
      setFavorite(initialCipher.favorite)
      setNotes(d.notes ?? "")
      setCustomFields(d.customFields ? [...d.customFields] : [])
      if (d.itemType === "login") {
        setUsername(d.username)
        setEmail(d.email ?? "")
        setHasSeparateEmail(Boolean(d.hasSeparateEmail || d.email))
        setPasswords(d.passwords.length > 0 ? [...d.passwords] : [{ id: generateId("pwd"), label: "", value: "" }])
        setUris([...d.uris])
        setTotp(d.totp)
        setPasskeys(d.passkeys ? [...d.passkeys] : [])
        setBackupCodes(d.backupCodes ? [...d.backupCodes] : [])
      } else if (d.itemType === "card") {
        setCardHolder(d.cardHolder)
        setCardNumber(d.cardNumber)
        setCardExp(d.cardExp)
        setCardCvv(d.cardCvv)
        setCardPin(d.cardPin ?? "")
      } else if (d.itemType === "ssh") {
        setSshKeyType(d.keyType)
        setSshPublicKey(d.publicKey)
        setSshPrivateKey(d.privateKey)
        setSshPassphrase(d.passphrase ?? "")
        setSshFingerprint(d.fingerprint)
      } else if (d.itemType === "identity") {
        setFullName(d.fullName)
        setIdEmail(d.email)
        setPhone(d.phone)
        setAddress(d.address)
        setCompany(d.company ?? "")
      }
    } else {
      setSubtype(defaultSubtype)
      setTitle("")
      setFavorite(false)
      setNotes("")
      setCustomFields([])
      setUsername("")
      setEmail("")
      setHasSeparateEmail(false)
      setPasswords([{ id: generateId("pwd"), label: "", value: "" }])
      setExpandedPwdField({})
      setUris([])
      setTotp(undefined)
      setPasskeys([])
      setBackupCodes([])
      setCardHolder("")
      setCardNumber("")
      setCardExp("")
      setCardCvv("")
      setCardPin("")
      setSshKeyType("ED25519")
      setSshPublicKey("")
      setSshPrivateKey("")
      setSshPassphrase("")
      setSshFingerprint("")
      setFullName("")
      setIdEmail("")
      setPhone("")
      setAddress("")
      setCompany("")
    }
  }, [open, initialCipher, defaultSubtype])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) {
      setFormError("Title is required.")
      return
    }
    if (subtype === "login") {
      for (const u of uris) {
        if (u.match === "REGULAR_EXPRESSION" && u.uri.trim()) {
          const check = validateSafeRegex(u.uri.trim())
          if (!check.safe) {
            setFormError(check.reason ?? "Invalid regex URI pattern.")
            return
          }
        }
      }
    }

    let data: DecryptedCipherData
    if (subtype === "login") {
      data = {
        itemType: "login",
        username: username.trim(),
        ...(hasSeparateEmail && email.trim() ? { email: email.trim(), hasSeparateEmail: true } : {}),
        passwords: passwords.filter((p) => p.value.length > 0 || passwords.length === 1),
        uris: uris.filter((u) => u.uri.trim().length > 0),
        ...(totp ? { totp } : {}),
        ...(passkeys.length > 0 ? { passkeys } : {}),
        ...(backupCodes.length > 0 ? { backupCodes } : {}),
        notes,
        customFields,
      }
    } else if (subtype === "note") {
      data = { itemType: "note", notes, customFields }
    } else if (subtype === "card") {
      data = { itemType: "card", cardHolder, cardNumber, cardExp, cardCvv, cardPin: cardPin || undefined, notes, customFields }
    } else if (subtype === "ssh") {
      data = { itemType: "ssh", keyType: sshKeyType, publicKey: sshPublicKey, privateKey: sshPrivateKey, passphrase: sshPassphrase || undefined, fingerprint: sshFingerprint, notes, customFields }
    } else if (subtype === "identity") {
      data = { itemType: "identity", fullName, email: idEmail, phone, address, company: company || undefined, notes, customFields }
    } else {
      data = { itemType: "other", customFields, notes }
    }

    setSaving(true)
    setFormError(null)
    try {
      await onSave({
        type: subtypeToCipherType(subtype),
        title: title.trim(),
        favorite,
        data,
      })
      onOpenChange(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save item.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          size="l"
          showCloseButton
          className="flex h-full w-full max-w-none flex-col overflow-hidden sm:max-w-none md:w-[40vw] md:max-w-[40vw]"
        >
          <SheetHeader className="shrink-0 border-b border-border px-5 py-3.5">
            <SheetTitle>
              {initialCipher ? `Edit ${SUBTYPE_TITLES[subtype]}` : `New ${SUBTYPE_TITLES[subtype]}`}
            </SheetTitle>
          </SheetHeader>

          <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
              {/* Title card */}
              <Card variant="outline" size="s" className="shrink-0">
                <CardContent className="flex items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/60">
                    <SubtypeIcon subtype={subtype} />
                  </div>
                  <Input
                    id="cipher-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Title (required)"
                    aria-label="Title"
                    required
                    className="flex-1"
                  />
                </CardContent>
              </Card>

              {subtype === "login" && (
                <>
                  {/* Credentials card */}
                  <Card variant="outline" size="s" className="shrink-0">
                    <CardContent className="flex flex-col gap-4">
                      <SectionHeading>Credentials</SectionHeading>

                      <div className="flex flex-col gap-2">
                        <Label htmlFor="cipher-username">{hasSeparateEmail ? "Username" : "Username or Email"}</Label>
                        <Input
                          id="cipher-username"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder={hasSeparateEmail ? "Username" : "Username or email address"}
                        />
                        {!hasSeparateEmail ? (
                          <div>
                            <Button type="button" variant="ghost" size="s" onClick={() => setHasSeparateEmail(true)}>
                              <IconPlus className="size-3.5" aria-hidden="true" />
                              Add Email
                            </Button>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1.5 pt-1">
                            <div className="flex items-center justify-between">
                              <Label htmlFor="cipher-email">Email</Label>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                onClick={() => {
                                  setHasSeparateEmail(false)
                                  setEmail("")
                                }}
                              >
                                Remove
                              </Button>
                            </div>
                            <Input
                              id="cipher-email"
                              type="email"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="name@example.com"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col gap-2">
                        <Label htmlFor="cipher-primary-password">Password</Label>
                        {passwords[0] && (
                          <PasswordInput
                            id="cipher-primary-password"
                            value={passwords[0].value}
                            maskStyle={maskStyle}
                            fixedMaskLength={fixedMaskLength}
                            placeholder="Password"
                            onChange={(e) => {
                              const firstId = passwords[0]!.id
                              setPasswords((prev) => prev.map((p) => (p.id === firstId ? { ...p, value: e.target.value } : p)))
                            }}
                            endAdornment={
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                iconOnly
                                onClick={() => setGenTargetId(passwords[0]!.id)}
                                aria-label="Generate password"
                              >
                                <IconDice className="size-4" aria-hidden="true" />
                              </Button>
                            }
                          />
                        )}

                        {passwords.slice(1).map((pwd, offset) => {
                          const activeField = expandedPwdField[pwd.id] ?? "password"
                          return (
                            <div key={pwd.id} className="flex items-center gap-2">
                              {activeField === "label" ? (
                                <>
                                  <Input
                                    autoFocus
                                    className="min-w-0 flex-1"
                                    value={pwd.label}
                                    placeholder="Password name (e.g. PIN)"
                                    aria-label={`Password ${offset + 2} name`}
                                    onChange={(e) =>
                                      setPasswords((prev) => prev.map((p) => (p.id === pwd.id ? { ...p, label: e.target.value } : p)))
                                    }
                                  />
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="s"
                                    iconOnly
                                    title="Edit password"
                                    aria-label={`Edit ${pwd.label || `password ${offset + 2}`}`}
                                    onClick={() => setExpandedPwdField((prev) => ({ ...prev, [pwd.id]: "password" }))}
                                  >
                                    <IconKey className="size-4" aria-hidden="true" />
                                  </Button>
                                </>
                              ) : (
                                <>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="s"
                                    iconOnly
                                    title={pwd.label || "Password name"}
                                    aria-label={`Edit name for ${pwd.label || `password ${offset + 2}`}`}
                                    onClick={() => setExpandedPwdField((prev) => ({ ...prev, [pwd.id]: "label" }))}
                                  >
                                    <IconPencil className="size-4" aria-hidden="true" />
                                  </Button>
                                  <div className="min-w-0 flex-1">
                                    <PasswordInput
                                      value={pwd.value}
                                      maskStyle={maskStyle}
                                      fixedMaskLength={fixedMaskLength}
                                      placeholder={pwd.label || "Password"}
                                      aria-label={pwd.label || `Password ${offset + 2}`}
                                      onChange={(e) =>
                                        setPasswords((prev) => prev.map((p) => (p.id === pwd.id ? { ...p, value: e.target.value } : p)))
                                      }
                                      endAdornment={
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="xs"
                                          iconOnly
                                          onClick={() => setGenTargetId(pwd.id)}
                                          aria-label={`Generate ${pwd.label || "password"}`}
                                        >
                                          <IconDice className="size-4" aria-hidden="true" />
                                        </Button>
                                      }
                                    />
                                  </div>
                                </>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                iconOnly
                                aria-label={`Remove ${pwd.label || "password"}`}
                                onClick={() => {
                                  setPasswords((prev) => prev.filter((p) => p.id !== pwd.id))
                                  setExpandedPwdField((prev) => {
                                    const next = { ...prev }
                                    delete next[pwd.id]
                                    return next
                                  })
                                }}
                              >
                                <IconTrash className="size-4 text-destructive" aria-hidden="true" />
                              </Button>
                            </div>
                          )
                        })}

                        <div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="s"
                            onClick={() =>
                              setPasswords((prev) => [...prev, { id: generateId("pwd"), label: "", value: "" }])
                            }
                          >
                            <IconPlus className="size-3.5" aria-hidden="true" />
                            Add Password
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  {/* TOTP card */}
                  <Card variant="outline" size="s" className="shrink-0">
                    <CardContent className="flex flex-col gap-3">
                      <SectionHeading>2-Step Verification (TOTP)</SectionHeading>
                      <TotpEditor value={totp} onChange={setTotp} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} />
                    </CardContent>
                  </Card>

                  {/* Addresses card */}
                  <Card variant="outline" size="s" className="shrink-0">
                    <CardContent className="flex flex-col gap-3">
                      <SectionHeading>Addresses</SectionHeading>
                      {uris.map((u) => {
                        const regexError = u.match === "REGULAR_EXPRESSION" && u.uri ? validateSafeRegex(u.uri) : null
                        return (
                          <div key={u.id} className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <IconLink className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <Input
                                className="min-w-0 flex-1 font-mono text-xs"
                                placeholder="https://example.com"
                                value={u.uri}
                                onChange={(e) => setUris((prev) => prev.map((x) => (x.id === u.id ? { ...x, uri: e.target.value } : x)))}
                              />
                              <Select value={u.match} onValueChange={(m) => setUris((prev) => prev.map((x) => (x.id === u.id ? { ...x, match: m as UriMatchMode } : x)))}>
                                <SelectTrigger className="w-32 shrink-0" aria-label="URI match mode">
                                  <SelectValue>{URI_MATCH_LABELS[u.match]}</SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                  {MATCH_MODES.map((m) => (
                                    <SelectItem key={m} value={m}>{URI_MATCH_LABELS[m]}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                iconOnly
                                aria-label="Remove address"
                                onClick={() => setUris((prev) => prev.filter((x) => x.id !== u.id))}
                              >
                                <IconTrash className="size-4 text-destructive" aria-hidden="true" />
                              </Button>
                            </div>
                            {regexError && !regexError.safe && (
                              <p role="alert" className="text-xs text-destructive">{regexError.reason}</p>
                            )}
                          </div>
                        )
                      })}
                      <div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="s"
                          onClick={() => setUris((prev) => [...prev, { id: generateId("uri"), uri: "", match: DEFAULT_URI_MATCH_MODE }])}
                        >
                          <IconPlus className="size-3.5" aria-hidden="true" />
                          Add Address
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Passkeys card */}
                  <Card variant="outline" size="s" className="shrink-0">
                    <CardContent className="flex flex-col gap-3">
                      <PasskeySection cipherId={initialCipher?.id} passkeys={passkeys} editable onChange={setPasskeys} />
                    </CardContent>
                  </Card>

                  {/* Backup codes card */}
                  <Card variant="outline" size="s" className="shrink-0">
                    <CardContent className="flex flex-col gap-3">
                      <BackupCodesSection codes={backupCodes} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} editable onChange={setBackupCodes} onCopy={onCopy} />
                    </CardContent>
                  </Card>
                </>
              )}

              {subtype === "card" && (
                <Card variant="outline" size="s" className="shrink-0">
                  <CardContent className="flex flex-col gap-3">
                    <SectionHeading>Card Details</SectionHeading>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="card-holder">Cardholder name</Label>
                      <Input id="card-holder" value={cardHolder} onChange={(e) => setCardHolder(e.target.value)} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="card-number">Card number</Label>
                      <PasswordInput id="card-number" value={cardNumber} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} onChange={(e) => setCardNumber(e.target.value)} />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="card-exp">Expiry (MM/YY)</Label>
                        <Input id="card-exp" value={cardExp} onChange={(e) => setCardExp(e.target.value)} placeholder="12/28" />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="card-cvv">CVV</Label>
                        <PasswordInput id="card-cvv" value={cardCvv} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} onChange={(e) => setCardCvv(e.target.value)} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="card-pin">PIN</Label>
                        <PasswordInput id="card-pin" value={cardPin} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} onChange={(e) => setCardPin(e.target.value)} />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              {subtype === "ssh" && (
                <Card variant="outline" size="s" className="shrink-0">
                  <CardContent className="flex flex-col gap-3">
                    <SectionHeading>SSH Key</SectionHeading>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="ssh-type">Key type</Label>
                        <Select value={sshKeyType} onValueChange={(v) => setSshKeyType(v as "ED25519" | "RSA_2048" | "RSA_4096")}>
                          <SelectTrigger id="ssh-type">
                            <SelectValue>{sshKeyType.replace("_", "-")}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ED25519">ED25519</SelectItem>
                            <SelectItem value="RSA_2048">RSA-2048</SelectItem>
                            <SelectItem value="RSA_4096">RSA-4096</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="ssh-fp">Fingerprint</Label>
                        <Input id="ssh-fp" value={sshFingerprint} onChange={(e) => setSshFingerprint(e.target.value)} placeholder="SHA256:..." />
                      </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="ssh-pub-ed">Public key</Label>
                      <Textarea id="ssh-pub-ed" rows={3} className="font-mono text-xs" value={sshPublicKey} onChange={(e) => setSshPublicKey(e.target.value)} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="ssh-priv-ed">Private key</Label>
                      <Textarea id="ssh-priv-ed" rows={4} className="font-mono text-xs" value={sshPrivateKey} onChange={(e) => setSshPrivateKey(e.target.value)} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="ssh-pass-ed">Passphrase</Label>
                      <PasswordInput id="ssh-pass-ed" value={sshPassphrase} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} onChange={(e) => setSshPassphrase(e.target.value)} />
                    </div>
                  </CardContent>
                </Card>
              )}

              {subtype === "identity" && (
                <Card variant="outline" size="s" className="shrink-0">
                  <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2"><SectionHeading>Identity Details</SectionHeading></div>
                    <div className="flex flex-col gap-1.5"><Label htmlFor="id-name">Full name</Label><Input id="id-name" value={fullName} onChange={(e) => setFullName(e.target.value)} /></div>
                    <div className="flex flex-col gap-1.5"><Label htmlFor="id-email">Email</Label><Input id="id-email" type="email" value={idEmail} onChange={(e) => setIdEmail(e.target.value)} /></div>
                    <div className="flex flex-col gap-1.5"><Label htmlFor="id-phone">Phone</Label><Input id="id-phone" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
                    <div className="flex flex-col gap-1.5"><Label htmlFor="id-company">Company</Label><Input id="id-company" value={company} onChange={(e) => setCompany(e.target.value)} /></div>
                    <div className="flex flex-col gap-1.5 sm:col-span-2"><Label htmlFor="id-address">Address</Label><Input id="id-address" value={address} onChange={(e) => setAddress(e.target.value)} /></div>
                  </CardContent>
                </Card>
              )}

              {/* Notes card */}
              <Card variant="outline" size="s" className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                  <SectionHeading>Notes</SectionHeading>
                  <Textarea
                    id="cipher-notes"
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional encrypted notes..."
                    aria-label="Notes"
                  />
                </CardContent>
              </Card>

              {/* Custom Fields card */}
              <Card variant="outline" size="s" className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                  <SectionHeading>Custom Fields</SectionHeading>
                  <CustomFieldsEditor fields={customFields} onChange={setCustomFields} />
                </CardContent>
              </Card>

              {formError && (
                <p role="alert" className="text-sm font-medium text-destructive">{formError}</p>
              )}
            </div>

            <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border px-5 py-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <GeneratorModal
        open={genTargetId !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setGenTargetId(null)
        }}
        onApply={(generated) => {
          if (!genTargetId) return
          setPasswords((prev) => prev.map((p) => (p.id === genTargetId ? { ...p, value: generated } : p)))
        }}
      />
    </>
  )
}
