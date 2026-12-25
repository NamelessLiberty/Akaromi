"use client"

import * as React from "react"
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  IconKey,
  IconLock,
  IconShieldLock,
  Label,
  PasswordInput,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@NamelessLiberty/hephaestus"
import { MAX_PIN_ATTEMPTS, MAX_PIN_LENGTH, MIN_PIN_LENGTH } from "../../crypto/pin-vault"
import { useAkaromiI18n } from "../../i18n"
import { useVault } from "./VaultContext"

export function VaultUnlockView({ loginHref = "/login" }: { loginHref?: string }) {
  const { t } = useAkaromiI18n()
  const vault = useVault()
  const [mode, setMode] = React.useState<"password" | "pin">(vault.pinAvailable ? "pin" : "password")
  const [password, setPassword] = React.useState("")
  const [pin, setPin] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)
  const [formError, setFormError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (vault.pinAvailable && !vault.pinLocked) setMode("pin")
  }, [vault.pinAvailable, vault.pinLocked])

  if (vault.isAuthLoading || vault.isCheckingKeys || (vault.isAuthenticated && vault.keyStatus === "loading")) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-64" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!vault.isAuthenticated) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-lg border border-border bg-muted">
              <IconLock className="size-5 text-primary" aria-hidden="true" />
            </div>
            <CardTitle>{t("unlock.signInRequired")}</CardTitle>
            <CardDescription>{t("unlock.signInDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button href={loginHref} className="w-full">
              {t("unlock.goToLogin")}
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (vault.keyStatus === "error") {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-lg border border-border bg-muted">
              <IconShieldLock className="size-5 text-destructive" aria-hidden="true" />
            </div>
            <CardTitle>{t("vault.errorTitle")}</CardTitle>
            <CardDescription>
              {vault.keyError ?? "Unable to verify your vault encryption keys. Vault setup is disabled to protect existing keys."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" className="w-full" onClick={vault.retryKeyFetch}>
              {t("vault.retry")}
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const handleInit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setFormError(null)
    const res = await vault.initializeKeys(password)
    setPassword("")
    if (!res.ok) setFormError(res.error ?? "Failed to initialize keys.")
    setSubmitting(false)
  }

  if (vault.keyStatus === "missing") {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-lg border border-border bg-muted">
              <IconShieldLock className="size-5 text-primary" aria-hidden="true" />
            </div>
            <CardTitle>{t("unlock.setupTitle")}</CardTitle>
            <CardDescription>{t("unlock.setupDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleInit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="akaromi-init-pw">{t("unlock.passwordLabel")}</Label>
                <PasswordInput
                  id="akaromi-init-pw"
                  value={password}
                  maskStyle={vault.preferences.maskStyle}
                  fixedMaskLength={0}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              {formError && (
                <p role="alert" className="text-sm font-medium text-destructive">
                  {formError}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? t("unlock.unlocking") : t("unlock.initializeButton")}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  const handlePasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setFormError(null)
    const res = await vault.unlockWithPassword(password)
    setPassword("")
    if (!res.ok) setFormError(res.error ?? "Failed to unlock vault.")
    setSubmitting(false)
  }

  const handlePinUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setFormError(null)
    const res = await vault.unlockWithPin(pin)
    setPin("")
    if (!res.ok) setFormError(res.error ?? "Incorrect PIN.")
    setSubmitting(false)
  }

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-lg border border-border bg-muted">
            <IconKey className="size-5 text-primary" aria-hidden="true" />
          </div>
          <CardTitle>{t("unlock.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {vault.pinAvailable && !vault.pinLocked ? (
            <Tabs value={mode} onValueChange={(v) => setMode(v as "password" | "pin")} className="space-y-4">
              <TabsList className="w-full">
                <TabsTrigger value="pin" className="flex-1">{t("unlock.pinTab")}</TabsTrigger>
                <TabsTrigger value="password" className="flex-1">{t("unlock.passwordTab")}</TabsTrigger>
              </TabsList>

              <TabsContent value="pin">
                <form onSubmit={handlePinUnlock} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="akaromi-pin-input">{t("unlock.pinLabel")}</Label>
                    <PasswordInput
                      id="akaromi-pin-input"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      minLength={MIN_PIN_LENGTH}
                      maxLength={MAX_PIN_LENGTH}
                      value={pin}
                      maskStyle={vault.preferences.maskStyle}
                      fixedMaskLength={0}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, MAX_PIN_LENGTH))}
                      required
                    />
                    <p className="text-xs text-muted-foreground">
                      Enter your {MIN_PIN_LENGTH}-{MAX_PIN_LENGTH} digit PIN. {vault.pinRemainingAttempts}/{MAX_PIN_ATTEMPTS} attempts remaining before local wipe &amp; logout.
                    </p>
                  </div>
                  {formError && (
                    <p role="alert" className="text-sm font-medium text-destructive">
                      {formError}
                    </p>
                  )}
                  <Button type="submit" className="w-full" disabled={submitting || pin.length < MIN_PIN_LENGTH}>
                    {submitting ? t("unlock.unlocking") : t("unlock.unlockButton")}
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="password">
                <form onSubmit={handlePasswordUnlock} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="akaromi-pw-input">{t("unlock.passwordLabel")}</Label>
                    <PasswordInput
                      id="akaromi-pw-input"
                      value={password}
                      maskStyle={vault.preferences.maskStyle}
                      fixedMaskLength={0}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </div>
                  {formError && (
                    <p role="alert" className="text-sm font-medium text-destructive">
                      {formError}
                    </p>
                  )}
                  <Button type="submit" className="w-full" disabled={submitting}>
                    {submitting ? t("unlock.unlocking") : t("unlock.unlockButton")}
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          ) : (
            <form onSubmit={handlePasswordUnlock} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="akaromi-pw-only">{t("unlock.passwordLabel")}</Label>
                <PasswordInput
                  id="akaromi-pw-only"
                  value={password}
                  maskStyle={vault.preferences.maskStyle}
                  fixedMaskLength={0}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              {formError && (
                <p role="alert" className="text-sm font-medium text-destructive">
                  {formError}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? t("unlock.unlocking") : t("unlock.unlockButton")}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
