import * as React from "react"
import {
  Button,
  IconArrowLeft,
  IconSettings,
  Spinner,
  cn,
} from "@NamelessLiberty/hephaestus"
import { extensionAkaromiSettingsTabs } from "./ExtensionSettingsTabs"

/**
 * Clean, 100% responsive Akaromi-only Settings view designed for Extension Popup
 * and Side Panel (narrow or expanded).
 */
export function ExtensionSettingsView({
  initialTabId = "extension",
  onClose,
}: {
  initialTabId?: string
  onClose: () => void
}) {
  const tabs = extensionAkaromiSettingsTabs
  const [activeId, setActiveId] = React.useState(initialTabId)
  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0]!
  const ActiveComponent = activeTab.component

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-background/90 px-3 py-2.5 backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-2">
          <Button type="button" variant="ghost" size="s" onClick={onClose} aria-label="Back to Vault">
            <IconArrowLeft className="size-4" />
            <span className="hidden sm:inline">Back</span>
          </Button>
          <IconSettings className="size-4 shrink-0 text-primary" />
          <h1 className="truncate text-sm font-semibold">Settings</h1>
        </div>
        <span className="truncate text-[11px] font-medium text-muted-foreground">
          {activeTab.label}
        </span>
      </div>

      {/* Responsive Tab Bar (Akaromi settings only) */}
      <div className="shrink-0 border-b border-border bg-surface/40 px-3 py-2">
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveId(tab.id)}
                className={cn(
                  "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                  isActive
                    ? "border-primary/40 bg-primary/15 text-primary"
                    : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                {tab.icon}
                <span className="whitespace-nowrap">{tab.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Scrollable Active Settings Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
        <div className="mx-auto w-full max-w-3xl pb-6">
          <React.Suspense
            fallback={
              <div className="flex items-center justify-center rounded-2xl border border-border bg-surface/40 p-10">
                <Spinner size="l" />
              </div>
            }
          >
            <ActiveComponent />
          </React.Suspense>
        </div>
      </div>
    </div>
  )
}
