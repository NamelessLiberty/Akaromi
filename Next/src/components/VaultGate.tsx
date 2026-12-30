"use client"

import * as React from "react"
import {
  Badge,
  Button,
  IconAlertTriangle,
  IconLock,
  IconRefresh,
  IconVault,
  Label,
  PasswordInput,
  PasswordStrength,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@NamelessLiberty/hephaestus"
import { PASSWORD_RULE_COUNT, evaluatePasswordStrength } from "@NamelessLiberty/eleuthia-lib"
import { useAkaromiVault, useAppI18n, type KdfType } from "@NamelessLiberty/akaromi-lib"

export function VaultGate({ children }: { children: React.ReactNode }) {
  const { t } = useAppI18n()
  const {
    lifecycle,
    error,
    account,
    pinEnabled,
    isBusy,
    incomingInvites,
    refreshStatus,
    initializeAccount,
    unlockWithPassword,
    unlockWithLocalPin,
    respondInvite,
  } = useAkaromiVault()

  const [password, setPassword] = React.useState("")
  const [confirmPassword, setConfirmPassword] = React.useState("")
  const [kdfType, setKdfType] = React.useState<KdfType>("argon2id")
  const [pin, setPin] = React.useState("")
  const [usePinMode, setUsePinMode] = React.useState(false)
  const [localError, setLocalError] = React.useState<string | null>(null)
  const pwEval = React.useMemo(() => evaluatePasswordStrength(password), [password])

  React.useEffect(() => {
    setUsePinMode(pinEnabled)
  }, [pinEnabled])

  if (lifecycle === "unlocked") {
    return <>{children}</>
  }

  if (lifecycle === "loading") {
    return (
      <div className="min-h-[calc(100vh-2rem)] w-full flex flex-col items-center justify-center gap-3 p-6">
        <Spinner size="l" />
        <p className="text-sm text-muted-foreground">{t("vault.loading")}</p>
      </div>
    )
  }

  const isSetup = lifecycle === "uninitialized"
  const statusMissing = !isSetup && !account

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)

    if (isSetup) {
      if (password.length < 12) {
        setLocalError("Use at least 12 characters for your Master Password.")
        return
      }
      if (password !== confirmPassword) {
        setLocalError("Passwords do not match.")
        return
      }
      try {
        await initializeAccount(password, kdfType)
        setPassword("")
        setConfirmPassword("")
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : "Initialization failed")
      }
      return
    }

    if (usePinMode) {
      const res = await unlockWithLocalPin(pin)
      setPin("")
      if (!res.ok) {
        setLocalError(
          res.wiped
            ? "PIN cleared. Unlock with your Master Password."
            : `Incorrect PIN. ${res.remainingAttempts} attempts left.`,
        )
        if (res.wiped) setUsePinMode(false)
      }
      return
    }

    try {
      await unlockWithPassword(password)
      setPassword("")
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Failed to unlock vault")
    }
  }

  return (
    <div className="min-h-full w-full flex items-center justify-center p-6 lg:p-12">
      <div className="w-full max-w-md space-y-6">
        <div className="gap-3 flex items-center">
          <div className="size-11 rounded-2xl flex items-center justify-center border border-primary/30 bg-primary/10 text-primary">
            <IconVault className="size-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("appName")}</h1>
            <p className="text-xs text-muted-foreground">{isSetup ? t("unlock.setupDescription") : t("unlock.title")}</p>
          </div>
        </div>

        {statusMissing && (
          <div role="alert" className="rounded-xl p-3.5 space-y-2.5 border border-destructive/40 bg-destructive/10 text-xs text-destructive">
            <div className="gap-2 flex items-center font-medium">
              <IconAlertTriangle className="size-4 shrink-0" />
              <span>{error ?? t("vault.errorTitle")}</span>
            </div>
            <Button type="button" variant="outline" size="s" onClick={() => void refreshStatus()}>
              <IconRefresh className="size-3.5" />
              <span>{t("vault.retry")}</span>
            </Button>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {!isSetup && pinEnabled && (
            <div className="gap-2 p-1 grid grid-cols-2 rounded-xl border border-border bg-surface/50">
              <button
                type="button"
                onClick={() => setUsePinMode(true)}
                className={
                  usePinMode
                    ? "rounded-lg py-1.5 text-xs font-semibold bg-background shadow-xs"
                    : "rounded-lg py-1.5 text-xs text-muted-foreground"
                }
              >
                {t("unlock.pinTab")}
              </button>
              <button
                type="button"
                onClick={() => setUsePinMode(false)}
                className={
                  !usePinMode
                    ? "rounded-lg py-1.5 text-xs font-semibold bg-background shadow-xs"
                    : "rounded-lg py-1.5 text-xs text-muted-foreground"
                }
              >
                {t("unlock.passwordTab")}
              </button>
            </div>
          )}

          {usePinMode && !isSetup ? (
            <div className="space-y-1.5">
              <Label htmlFor="gate-pin">{t("unlock.pinLabel")}</Label>
              <PasswordInput
                id="gate-pin"
                autoFocus
                value={pin}
                placeholder="Enter PIN"
                onChange={(e) => setPin(e.target.value)}
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="gate-mp">{t("unlock.passwordLabel")}</Label>
                <PasswordInput
                  id="gate-mp"
                  autoFocus
                  value={password}
                  placeholder={isSetup ? "Choose a master password (12+ chars)" : "Enter your master password"}
                  onChange={(e) => setPassword(e.target.value)}
                />
                {isSetup && password.length > 0 && (
                  <PasswordStrength
                    score={pwEval.score}
                    maxScore={PASSWORD_RULE_COUNT}
                    strengthLabel={pwEval.strengthLabel}
                    rules={pwEval.rules}
                  />
                )}
              </div>

              {isSetup && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="gate-confirm">Confirm Master Password</Label>
                    <PasswordInput
                      id="gate-confirm"
                      value={confirmPassword}
                      placeholder="Confirm master password"
                      onChange={(e) => setConfirmPassword(e.target.value)}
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
                </>
              )}
            </div>
          )}

          {(localError || (error && !statusMissing)) && (
            <div role="alert" className="rounded-xl p-3 text-xs border border-destructive/40 bg-destructive/10 text-destructive">
              {localError ?? error}
            </div>
          )}

          <Button type="submit" disabled={isBusy} className="w-full active:scale-[0.99] transition-transform">
            <IconLock className="size-4" />
            <span>
              {isBusy
                ? isSetup
                  ? t("unlock.unlocking")
                  : t("unlock.unlocking")
                : isSetup
                  ? t("unlock.initializeButton")
                  : t("unlock.unlockButton")}
            </span>
          </Button>
        </form>

        {incomingInvites.length > 0 && (
          <div className="space-y-2 rounded-2xl p-4 border border-primary/30 bg-primary/5">
            <div className="gap-2 flex items-center justify-between">
              <span className="text-xs font-semibold">Pending Vault Invites</span>
              <Badge>{incomingInvites.length}</Badge>
            </div>
            {incomingInvites.map((inv) => (
              <div key={inv.memberId} className="text-xs space-y-1.5 pt-2 border-t border-border/60">
                <p>
                  <span className="font-semibold">@{inv.invitedBy.username}</span> invited you as{" "}
                  <span className="font-medium capitalize">{inv.role}</span>.
                </p>
                {inv.customMessage && (
                  <p className="italic text-muted-foreground">&ldquo;{inv.customMessage}&rdquo;</p>
                )}
                {isSetup ? (
                  <p className="text-[11px] text-primary">Create your vault first to accept.</p>
                ) : (
                  <Button
                    type="button"
                    size="s"
                    variant="outline"
                    onClick={() => void respondInvite(inv.vaultId, false)}
                  >
                    Decline
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
