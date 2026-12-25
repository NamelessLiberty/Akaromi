"use client"

import * as React from "react"
import { VaultProvider } from "@NamelessLiberty/akaromi-lib"
import { AppProvider } from "@NamelessLiberty/eleuthia-lib/react"
import type { AppSettingsLoader } from "@NamelessLiberty/eleuthia-lib/react"

const settingsLoaders: Record<string, AppSettingsLoader> = {
  akaromi: () => import("@NamelessLiberty/akaromi-lib/settings"),
}

export function AppProviders({ children, isDev = false }: { children: React.ReactNode; isDev?: boolean }) {
  return (
    <AppProvider settingsLoaders={settingsLoaders} isDev={isDev}>
      <VaultProvider>{children}</VaultProvider>
    </AppProvider>
  )
}
