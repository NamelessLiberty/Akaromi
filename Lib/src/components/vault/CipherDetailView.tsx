"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CopyButton,
  IconCreditCard,
  IconExternalLink,
  IconId,
  IconKey,
  IconNote,
  IconPencil,
  IconRestore,
  IconShieldLock,
  IconStar,
  IconStarFilled,
  IconTerminal2,
  IconTrash,
  PasswordInput,
  PasswordStrength,
  RedactedBlock,
} from "@NamelessLiberty/hephaestus"
import type { PasswordMaskStyle } from "@NamelessLiberty/hephaestus"
import { scorePasswordStrength } from "../../crypto/generators"
import type { DecryptedCipher, VaultItemSubtype } from "../../vault/types"
import { BackupCodesSection } from "./BackupCodesSection"
import { CustomFieldsViewer } from "./CustomFieldsSection"
import { PasskeySection } from "./PasskeySection"
import { TotpLiveViewer } from "./TotpWidget"

export interface CipherDetailViewProps {
  cipher: DecryptedCipher
  maskStyle: PasswordMaskStyle
  fixedMaskLength: number
  onEdit: () => void
  onToggleFavorite: () => void
  onDelete: (permanent: boolean) => void
  onRestore: () => void
  onCopy: (text: string, label: string, durationMs?: number) => void
}

function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw.includes("://") ? raw : `https://${raw}`)
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null
  } catch {
    return null
  }
}

function DetailItemIcon({ subtype }: { subtype: VaultItemSubtype }) {
  switch (subtype) {
    case "note":
      return <IconNote className="size-5 text-foreground" aria-hidden="true" />
    case "card":
      return <IconCreditCard className="size-5 text-foreground" aria-hidden="true" />
    case "ssh":
      return <IconTerminal2 className="size-5 text-foreground" aria-hidden="true" />
    case "identity":
      return <IconId className="size-5 text-foreground" aria-hidden="true" />
    case "other":
      return <IconShieldLock className="size-5 text-foreground" aria-hidden="true" />
    default:
      return <IconKey className="size-5 text-foreground" aria-hidden="true" />
  }
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</h3>
}

export function CipherDetailView({
  cipher,
  maskStyle,
  fixedMaskLength = 0,
  onEdit,
  onToggleFavorite,
  onDelete,
  onRestore,
  onCopy,
}: CipherDetailViewProps) {
  const isTrashed = cipher.deletedAt !== null
  const data = cipher.data
  const primaryUri = data.itemType === "login" ? data.uris[0]?.uri : undefined
  const primaryHref = primaryUri ? safeHref(primaryUri) : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header matching reference layout */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/50">
            <DetailItemIcon subtype={data.itemType} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-semibold">{cipher.title}</h2>
              {!isTrashed && (
                <button
                  type="button"
                  onClick={onToggleFavorite}
                  aria-label={cipher.favorite ? "Remove from favorites" : "Add to favorites"}
                  aria-pressed={cipher.favorite}
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                >
                  {cipher.favorite ? (
                    <IconStarFilled className="size-4 text-warning" aria-hidden="true" />
                  ) : (
                    <IconStar className="size-4" aria-hidden="true" />
                  )}
                </button>
              )}
              {isTrashed && <Badge variant="warning">Trash</Badge>}
            </div>
            {primaryUri && (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="truncate">{primaryUri}</span>
                {primaryHref && (
                  <a href={primaryHref} target="_blank" rel="noopener noreferrer" aria-label={`Open ${primaryUri}`} className="shrink-0 hover:text-foreground">
                    <IconExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isTrashed ? (
            <>
              <Button type="button" variant="outline" size="s" onClick={onEdit}>
                <IconPencil className="size-3.5" aria-hidden="true" />
                Edit
              </Button>
              <Button type="button" variant="ghost" size="s" iconOnly aria-label="Move to trash" onClick={() => onDelete(false)}>
                <IconTrash className="size-4 text-destructive" aria-hidden="true" />
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" size="s" onClick={onRestore}>
                <IconRestore className="size-3.5" aria-hidden="true" />
                Restore
              </Button>
              <Button type="button" variant="destructive" size="s" onClick={() => onDelete(true)}>
                <IconTrash className="size-3.5" aria-hidden="true" />
                Delete permanently
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Card sections */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 md:px-6">
        {data.itemType === "login" && (
          <>
            <Card variant="outline" size="s" className="shrink-0">
              <CardContent className="flex flex-col gap-4">
                <SectionHeading>Credentials</SectionHeading>

                {(data.username || !data.hasSeparateEmail) && (
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {data.hasSeparateEmail ? "Username" : "Username or Email"}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm select-all">{data.username || "—"}</span>
                      {data.username && (
                        <CopyButton value={data.username} size="xs" onCopy={(v) => onCopy(v, "Username")} />
                      )}
                    </div>
                  </div>
                )}

                {data.email && (
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">Email</span>
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm select-all">{data.email}</span>
                      <CopyButton value={data.email} size="xs" onCopy={(v) => onCopy(v, "Email")} />
                    </div>
                  </div>
                )}

                {data.passwords.map((pwd, idx) => {
                  const strength = scorePasswordStrength(pwd.value)
                  return (
                    <div key={pwd.id} className="flex flex-col gap-2">
                      <span className="text-xs text-muted-foreground">
                        {idx === 0 ? "Password" : pwd.label || `Password ${idx + 1}`}
                      </span>
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <PasswordInput
                            key={`${cipher.id}-${pwd.id}`}
                            readOnly
                            value={pwd.value}
                            maskStyle={maskStyle}
                            fixedMaskLength={fixedMaskLength}
                            aria-label={idx === 0 ? "Password" : pwd.label || `Password ${idx + 1}`}
                          />
                        </div>
                        <CopyButton
                          value={pwd.value}
                          size="s"
                          aria-label={`Copy ${idx === 0 ? "password" : pwd.label || "password"}`}
                          onCopy={(v) => onCopy(v, idx === 0 ? "Password" : pwd.label || "Password")}
                        />
                      </div>
                      {idx === 0 && pwd.value && (
                        <PasswordStrength
                          strengthLabel={strength.label}
                          score={strength.score}
                          showRules={false}
                        />
                      )}
                    </div>
                  )
                })}
              </CardContent>
            </Card>

            {data.totp && (
              <Card variant="outline" size="s" className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                  <SectionHeading>TOTP Code</SectionHeading>
                  <TotpLiveViewer totp={data.totp} onCopy={onCopy} />
                </CardContent>
              </Card>
            )}

            {data.passkeys && data.passkeys.length > 0 && (
              <Card variant="outline" size="s" className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                  <PasskeySection cipherId={cipher.id} passkeys={data.passkeys} />
                </CardContent>
              </Card>
            )}

            {data.backupCodes && data.backupCodes.length > 0 && (
              <Card variant="outline" size="s" className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                  <BackupCodesSection key={cipher.id} codes={data.backupCodes} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} onCopy={onCopy} />
                </CardContent>
              </Card>
            )}

            {data.uris.length > 0 && (
              <Card variant="outline" size="s" className="shrink-0">
                <CardContent className="flex flex-col gap-3">
                  <SectionHeading>Addresses</SectionHeading>
                  <ul className="flex flex-col gap-2">
                    {data.uris.map((u) => {
                      const href = safeHref(u.uri)
                      return (
                        <li key={u.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2">
                          <span className="min-w-0 flex-1 truncate font-mono text-xs">{u.uri}</span>
                          <div className="flex items-center gap-1">
                            <CopyButton value={u.uri} size="xs" onCopy={(v) => onCopy(v, "Address")} />
                            {href && (
                              <Button href={href} target="_blank" rel="noopener noreferrer" variant="ghost" size="xs" iconOnly aria-label={`Open ${u.uri}`}>
                                <IconExternalLink className="size-3.5" aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </CardContent>
              </Card>
            )}
          </>
        )}

        {data.itemType === "card" && (
          <Card variant="outline" size="s" className="shrink-0">
            <CardContent className="flex flex-col gap-3">
              <SectionHeading>Card Details</SectionHeading>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Cardholder</span>
                <p className="text-sm">{data.cardHolder || "—"}</p>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Card number</span>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <PasswordInput key={cipher.id} readOnly value={data.cardNumber} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} />
                  </div>
                  <CopyButton value={data.cardNumber} size="s" onCopy={(v) => onCopy(v, "Card number")} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Expiry</span>
                  <p className="font-mono text-sm">{data.cardExp || "—"}</p>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">CVV</span>
                  <PasswordInput key={cipher.id} readOnly value={data.cardCvv} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} />
                </div>
                {data.cardPin && (
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">PIN</span>
                    <PasswordInput key={cipher.id} readOnly value={data.cardPin} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {data.itemType === "ssh" && (
          <Card variant="outline" size="s" className="shrink-0">
            <CardContent className="flex flex-col gap-3">
              <SectionHeading>SSH Key</SectionHeading>
              <div className="flex items-center gap-2 text-xs">
                <Badge variant="outline">{data.keyType.replace("_", "-")}</Badge>
                <span className="font-mono break-all text-muted-foreground">{data.fingerprint}</span>
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Public key</span>
                  <CopyButton value={data.publicKey} size="xs" onCopy={(v) => onCopy(v, "SSH public key")} />
                </div>
                <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs select-all">{data.publicKey}</pre>
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Private key</span>
                  <CopyButton value={data.privateKey} size="xs" onCopy={(v) => onCopy(v, "SSH private key")} />
                </div>
                <RedactedBlock key={cipher.id} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} rows={3} rehideOnBlur label="SSH private key">
                  <pre className="overflow-x-auto font-mono text-xs select-all whitespace-pre-wrap">{data.privateKey}</pre>
                </RedactedBlock>
              </div>
              {data.passphrase && (
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">Passphrase</span>
                  <PasswordInput key={cipher.id} readOnly value={data.passphrase} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} />
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {data.itemType === "identity" && (
          <Card variant="outline" size="s" className="shrink-0">
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2"><SectionHeading>Identity</SectionHeading></div>
              {(
                [
                  ["Full name", data.fullName],
                  ["Email", data.email],
                  ["Phone", data.phone],
                  ["Company", data.company],
                  ["Address", data.address],
                  ["ID number", data.idNumber],
                ] as const
              ).map(([label, val]) =>
                val ? (
                  <div key={label} className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">{label}</span>
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 text-sm">{val}</span>
                      <CopyButton value={val} size="xs" onCopy={(v) => onCopy(v, label)} />
                    </div>
                  </div>
                ) : null
              )}
            </CardContent>
          </Card>
        )}

        {data.notes && (
          <Card variant="outline" size="s" className="shrink-0">
            <CardContent className="flex flex-col gap-2">
              <SectionHeading>Notes</SectionHeading>
              <div>
                <CopyButton value={data.notes} label="Copy" copiedLabel="Copied" size="xs" onCopy={(v) => onCopy(v, "Notes")} />
              </div>
              <RedactedBlock
                key={cipher.id}
                maskStyle={maskStyle}
                fixedMaskLength={fixedMaskLength}
                rows={data.itemType === "note" ? 3 : 2}
                rehideOnBlur
                label="Notes"
              >
                <div className="whitespace-pre-wrap break-words text-sm select-all">{data.notes}</div>
              </RedactedBlock>
            </CardContent>
          </Card>
        )}

        {/* Metadata card matching reference */}
        <Card variant="outline" size="s" className="shrink-0">
          <CardContent className="flex flex-col gap-2">
            <SectionHeading>Metadata</SectionHeading>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Last Modified</span>
              <span className="font-medium tabular-nums">{new Date(cipher.updatedAt).toLocaleString()}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Created</span>
              <span className="font-medium tabular-nums">{new Date(cipher.createdAt).toLocaleString()}</span>
            </div>
          </CardContent>
        </Card>

        {data.customFields && data.customFields.length > 0 && (
          <Card variant="outline" size="s" className="shrink-0">
            <CardContent>
              <CustomFieldsViewer key={cipher.id} fields={data.customFields} maskStyle={maskStyle} fixedMaskLength={fixedMaskLength} onCopy={onCopy} />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
