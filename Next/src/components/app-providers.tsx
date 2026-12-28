"use client"

import * as React from "react"
import { TooltipProvider } from "@NamelessLiberty/hephaestus"
import { AppProvider } from "@NamelessLiberty/eleuthia-lib/react"
import type { AppSettingsLoader } from "@NamelessLiberty/eleuthia-lib/react"
import { AkaromiVaultProvider } from "@NamelessLiberty/akaromi-lib"
import { publicAppConfig } from "../config/app"

const settingsLoaders: Record<string, AppSettingsLoader> = {
  [publicAppConfig.id]: () => import("@NamelessLiberty/akaromi-lib/settings"),
}

export function AppProviders({ children, isDev = false }: { children: React.ReactNode; isDev?: boolean }) {
  return (
    <TooltipProvider delayDuration={200}>
      <AppProvider settingsLoaders={settingsLoaders} isDev={isDev}>
        <AkaromiVaultProvider>{children}</AkaromiVaultProvider>
      </AppProvider>
    </TooltipProvider>
  )
}
