import * as React from "react"
import {
  Badge,
  Button,
  IconAlertTriangle,
  IconLock,
  IconLogout,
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
import { useAppI18n, type KdfType } from "@NamelessLiberty/akaromi-lib"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"

export function ExtensionVaultGate({
  children,
  showLogout = true,
  onUnlocked,
}: {
  children?: React.ReactNode
  showLogout?: boolean
  onUnlocked?: () => void
}) {
  const { t } = useAppI18n()
  const {
    lifecycle,
    error,
    pinEnabled,
    isBusy,
    incomingInvites,
    serverConfig,
    initializeAccount,
    unlockWithPassword,
    unlockWithLocalPin,
    respondInvite,
    logout,
  } = useExtensionVault()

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

  React.useEffect(() => {
    if (lifecycle === "unlocked") onUnlocked?.()
  }, [lifecycle, onUnlocked])

  if (lifecycle === "unlocked") return <>{children}</>

  if (lifecycle === "loading") {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6">
        <Spinner size="l" />
        <p className="text-xs text-muted-foreground">{t("vault.loading")}</p>
      </div>
    )
  }

  const isSetup = lifecycle === "uninitialized"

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
          res.error ?? (res.wiped ? "PIN cleared. Unlock with Master Password." : `Incorrect PIN (${res.remainingAttempts} left)`),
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
    <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto p-5">
      <div className="w-full max-w-sm space-y-5">
        <div className="flex items-center gap-3">
          <img src="/icons/icon-96.png" alt="Akaromi" className="size-10 shrink-0 object-contain" />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">{t("appName")}</h1>
            <p className="truncate text-[11px] text-muted-foreground">
              {isSetup ? t("unlock.setupTitle") : `${t("unlock.title")} · ${serverConfig.serverUrl}`}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {!isSetup && pinEnabled && (
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface/50 p-1">
              <button
                type="button"
                onClick={() => setUsePinMode(true)}
                className={usePinMode ? "rounded-lg bg-background py-1.5 text-xs font-semibold shadow-xs" : "rounded-lg py-1.5 text-xs text-muted-foreground"}
              >
                {t("unlock.pinTab")}
              </button>
              <button
                type="button"
                onClick={() => setUsePinMode(false)}
                className={!usePinMode ? "rounded-lg bg-background py-1.5 text-xs font-semibold shadow-xs" : "rounded-lg py-1.5 text-xs text-muted-foreground"}
              >
                {t("unlock.passwordTab")}
              </button>
            </div>
          )}

          {usePinMode && !isSetup ? (
            <div className="space-y-1.5">
              <Label htmlFor="gate-pin">{t("unlock.pinLabel")}</Label>
              <PasswordInput id="gate-pin" autoFocus value={pin} placeholder="Enter PIN" onChange={(e) => setPin(e.target.value)} />
            </div>
          ) : (
            <div className="space-y-3">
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
                  <PasswordStrength score={pwEval.score} maxScore={PASSWORD_RULE_COUNT} strengthLabel={pwEval.strengthLabel} rules={pwEval.rules} />
                )}
              </div>
              {isSetup && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="gate-confirm">Confirm Master Password</Label>
                    <PasswordInput id="gate-confirm" value={confirmPassword} placeholder="Confirm master password" onChange={(e) => setConfirmPassword(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>KDF</Label>
                    <Select value={kdfType} onValueChange={(v) => setKdfType(v as KdfType)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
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

          {(localError || error) && (
            <div role="alert" className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
              <IconAlertTriangle className="size-4 shrink-0" />
              <span>{localError ?? error}</span>
            </div>
          )}

          <Button type="submit" disabled={isBusy} className="w-full">
            <IconLock className="size-4" />
            <span>{isBusy ? t("unlock.unlocking") : isSetup ? t("unlock.initializeButton") : t("unlock.unlockButton")}</span>
          </Button>
        </form>

        {incomingInvites.length > 0 && (
          <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs">
            <div className="flex items-center justify-between font-semibold">
              <span>Pending Invites</span>
              <Badge>{incomingInvites.length}</Badge>
            </div>
            {incomingInvites.map((inv) => (
              <div key={inv.memberId} className="flex items-center justify-between border-t border-border/60 pt-2">
                <span>@{inv.invitedBy.username} ({inv.role})</span>
                {!isSetup && <Button size="s" variant="outline" onClick={() => void respondInvite(inv.vaultId, false)}>Decline</Button>}
              </div>
            ))}
          </div>
        )}

        {showLogout && (
          <Button type="button" variant="ghost" size="s" onClick={() => void logout()} className="w-full text-muted-foreground">
            <IconLogout className="size-3.5" />
            <span>Log out / Change server</span>
          </Button>
        )}

        <span className="sr-only"><IconVault /></span>
      </div>
    </div>
  )
}
