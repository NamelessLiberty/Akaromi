"use client"

import * as React from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, IconSettings } from "@NamelessLiberty/hephaestus"
import type { AppSettingsTab } from "@NamelessLiberty/eleuthia-lib/react"

function AkaromiGeneralSettings() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Akaromi Settings</CardTitle>
        <CardDescription>Configure preferences for Akaromi.</CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        No Akaromi-specific settings configured yet.
      </CardContent>
    </Card>
  )
}

export const settingsTabs: AppSettingsTab[] = [
  {
    id: "general",
    label: "General",
    icon: <IconSettings className="size-4" />,
    component: AkaromiGeneralSettings,
  },
]

export default settingsTabs
