"use client"

import * as React from "react"
import { AppNotificationsSettings, type AppSettingsTab } from "@NamelessLiberty/eleuthia-lib/react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  IconBell,
  IconFileImport,
  IconSettings,
  Input,
  Label,
  PasswordInput,
  RedactionGlyphs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@NamelessLiberty/hephaestus"
import type { PasswordMaskStyle } from "@NamelessLiberty/hephaestus"
import { ImportExportView } from "./components/vault/ImportExportView"
import { useVault } from "./components/vault/VaultContext"
import { elysia } from "./elysia"
import { useAkaromiI18n } from "./i18n"
import { loadPreferences, MASK_STYLE_OPTIONS, savePreferences } from "./preferences"
import type { AkaromiPreferences } from "./preferences"

function PinSettingsCard() {
  const vault = useVault()
  const [pin, setPin] = React.useState("")
  const [confirmPin, setConfirmPin] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!/^\d{4,12}$/.test(pin)) {
      setError("PIN must be 4–12 numeric digits.")
      return
    }
    if (pin !== confirmPin) {
      setError("PINs do not match.")
      return
    }
    setBusy(true)
    const res = await vault.setupPin(pin)
    setBusy(false)
    if (!res.ok) {
      setError(res.error ?? "Failed to save PIN.")
      return
    }
    setPin("")
    setConfirmPin("")
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>PIN Unlock</CardTitle>
        <Badge variant={vault.pinAvailable ? "positive" : "outline"}>
          {vault.pinAvailable ? "Enabled" : "Disabled"}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!vault.isUnlocked ? (
          <p className="text-sm text-muted-foreground">Unlock your vault to set or change your PIN.</p>
        ) : (
          <>
            <form onSubmit={handleSavePin} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="akaromi-settings-pin">
                  {vault.pinAvailable ? "New PIN (4–12 digits)" : "PIN (4–12 digits)"}
                </Label>
                <PasswordInput
                  id="akaromi-settings-pin"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={12}
                  value={pin}
                  maskStyle={vault.preferences.maskStyle}
                  fixedMaskLength={0}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="akaromi-settings-pin-confirm">Confirm PIN</Label>
                <PasswordInput
                  id="akaromi-settings-pin-confirm"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={12}
                  value={confirmPin}
                  maskStyle={vault.preferences.maskStyle}
                  fixedMaskLength={0}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                />
              </div>
              {error && (
                <p role="alert" className="text-sm font-medium text-destructive">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={busy || pin.length < 4}>
                  {busy ? "Saving..." : vault.pinAvailable ? "Update PIN" : "Enable PIN"}
                </Button>
                {vault.pinAvailable && (
                  <Button type="button" variant="outline" onClick={() => void vault.disablePin()}>
                    Disable PIN
                  </Button>
                )}
              </div>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function AkaromiGeneralSettings() {
  const { t } = useAkaromiI18n()
  const [prefs, setPrefs] = React.useState<AkaromiPreferences>(() => loadPreferences())
  const [saving, setSaving] = React.useState(false)

  const handleSave = async () => {
    setSaving(true)
    const normalized: AkaromiPreferences = {
      autoLockMinutes: Math.max(0, Math.min(1440, Math.round(prefs.autoLockMinutes))),
      clipboardTimeoutSeconds: Math.max(0, Math.min(600, Math.round(prefs.clipboardTimeoutSeconds))),
      maskStyle: prefs.maskStyle,
      fixedMaskLength: Math.max(0, Math.min(32, Math.round(prefs.fixedMaskLength))),
    }
    setPrefs(normalized)
    savePreferences(normalized)
    try {
      await elysia.akaromi.settings.put(normalized)
    } catch {
      // Local preferences remain saved even when offline
    } finally {
      setSaving(false)
      toast.success(t("settings.saved"))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.title")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="akaromi-autolock">{t("settings.autoLockLabel")}</Label>
            <Input
              id="akaromi-autolock"
              type="number"
              min={0}
              max={1440}
              value={prefs.autoLockMinutes}
              onChange={(e) => setPrefs((p) => ({ ...p, autoLockMinutes: Number(e.target.value) }))}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="akaromi-clipboard">{t("settings.clipboardLabel")}</Label>
            <Input
              id="akaromi-clipboard"
              type="number"
              min={0}
              max={600}
              value={prefs.clipboardTimeoutSeconds}
              onChange={(e) => setPrefs((p) => ({ ...p, clipboardTimeoutSeconds: Number(e.target.value) }))}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="akaromi-mask-style">{t("settings.maskStyleLabel")}</Label>
            <Select
              value={prefs.maskStyle}
              onValueChange={(val) => setPrefs((p) => ({ ...p, maskStyle: val as PasswordMaskStyle }))}
            >
              <SelectTrigger id="akaromi-mask-style">
                <SelectValue>{MASK_STYLE_OPTIONS.find((opt) => opt.value === prefs.maskStyle)?.label ?? prefs.maskStyle}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {MASK_STYLE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
              <RedactionGlyphs maskStyle={prefs.maskStyle} length={12} />
            </div>
          </div>

          <div>
            <Button type="button" onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : t("vault.save")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <PinSettingsCard />
    </div>
  )
}

function AkaromiImportExportSettings() {
  return <ImportExportView />
}

function AkaromiNotificationsSettings() {
  return <AppNotificationsSettings appId="akaromi" appName="Akaromi" />
}

export const settingsTabs: AppSettingsTab[] = [
  {
    id: "general",
    label: "General",
    icon: <IconSettings className="size-4" />,
    component: AkaromiGeneralSettings,
  },
  {
    id: "import-export",
    label: "Import / Export",
    icon: <IconFileImport className="size-4" />,
    component: AkaromiImportExportSettings,
  },
  {
    id: "notifications",
    label: "Notifications",
    icon: <IconBell className="size-4" />,
    component: AkaromiNotificationsSettings,
  },
]

export default settingsTabs
