"use client"

import * as React from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, IconBell, IconSettings } from "@NamelessLiberty/hephaestus"
import { AppNotificationsSettings, type AppSettingsTab } from "@NamelessLiberty/eleuthia-lib/react"
import { useAkaromiI18n } from "./i18n"

function AkaromiGeneralSettings() {
  const { t } = useAkaromiI18n()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings.title")}</CardTitle>
        <CardDescription>{t("settings.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground">{t("settings.empty")}</p>
      </CardContent>
    </Card>
  )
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
    id: "notifications",
    label: "Notifications",
    icon: <IconBell className="size-4" />,
    component: AkaromiNotificationsSettings,
  },
]

export default settingsTabs
