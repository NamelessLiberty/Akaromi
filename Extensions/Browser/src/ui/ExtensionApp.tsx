import * as React from "react"
import {
  AppSidebar,
  AppSidebarProvider,
  Badge,
  Button,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  IconAlertTriangle,
  IconBinary,
  IconCertificate,
  IconCopy,
  IconCreditCard,
  IconDice,
  IconFolder,
  IconId,
  IconKey,
  IconLock,
  IconNote,
  IconPasskey,
  IconPlus,
  IconRadar,
  IconRefresh,
  IconShieldClock,
  IconTerminal2,
  IconTypography,
  IconUsersGroup,
  IconVault,
  LanguageProvider,
  SidebarInset,
  Spinner,
  ThemeProvider,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useSidebar,
  type AppSidebarConfig,
  type SidebarItemChild,
} from "@NamelessLiberty/hephaestus"
import { AppProvider } from "@NamelessLiberty/eleuthia-lib/react"
import { useAppI18n, type DecryptedFolder, type VaultCipherType } from "@NamelessLiberty/akaromi-lib"
import { navigate, usePathname, useSearchParams } from "../shims/next-navigation"
import { hydrateSharedPreferences } from "../shims/shared-cookie"
import { ExtensionAuthShell } from "./auth/ExtensionAuthShell"
import { ExtensionVaultProvider, useExtensionVault } from "./providers/ExtensionVaultProvider"
import { ExtensionSettingsView } from "./settings/ExtensionSettingsView"
import { PasskeyWindow } from "./windows/PasskeyWindow"
import { SaveCredentialWindow } from "./windows/SaveCredentialWindow"
import { ExtensionBrandHeader, ExtensionUserFooter } from "./workspace/ExtensionSidebarChrome"
import {
  ExtensionGeneratorWorkspace,
  ExtensionReportsWorkspace,
  type GeneratorTool,
  type ReportTab,
} from "./workspace/ExtensionToolsAndReports"
import { ExtensionVaultGate } from "./workspace/ExtensionVaultGate"
import { ExtensionVaultWorkspace } from "./workspace/ExtensionVaultWorkspace"

function buildFolderTree(
  vaultId: string,
  allFolders: readonly DecryptedFolder[],
  parentId: string | null,
  itemCounts: ReadonlyMap<string, number>,
): SidebarItemChild[] {
  return allFolders
    .filter((f) => f.vaultId === vaultId && (f.parentId ?? null) === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((folder) => {
      const nested = buildFolderTree(vaultId, allFolders, folder.id, itemCounts)
      const count = itemCounts.get(folder.id) ?? 0
      return {
        dataKey: `folder-${folder.id}`,
        label: folder.name,
        href: `/vault?vault=${encodeURIComponent(vaultId)}&folder=${encodeURIComponent(folder.id)}`,
        icon: <IconFolder className="size-3.5" />,
        badge: count > 0 ? count : undefined,
        ...(nested.length > 0 ? { children: nested } : {}),
      }
    })
}

function HeaderBrandToggle({ vaultName, folderName }: { vaultName?: string; folderName?: string }) {
  const { toggleSidebar } = useSidebar()
  return (
    <button
      type="button"
      onClick={toggleSidebar}
      aria-label="Toggle sidebar"
      className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-accent/60"
    >
      <img src="/icons/icon-32.png" alt="Akaromi" className="size-5 shrink-0 object-contain" />
      <span className="truncate text-xs font-semibold">Akaromi</span>
      {vaultName && (
        <Badge variant="secondary" size="s" className="max-w-28 truncate text-[10px]">
          {vaultName}
        </Badge>
      )}
      {folderName && (
        <Badge variant="secondary" size="s" className="hidden max-w-24 truncate text-[10px] sm:inline-flex">
          {folderName}
        </Badge>
      )}
    </button>
  )
}

function ExtensionRouterContent({
  initialNewUrl,
  pendingCreateRequest,
  onConsumeCreateRequest,
}: {
  initialNewUrl?: string
  pendingCreateRequest: { type: VaultCipherType; nonce: number } | null
  onConsumeCreateRequest: () => void
}) {
  const { t } = useAppI18n()
  const pathname = usePathname()

  if (pathname === "/settings") {
    return <ExtensionSettingsView onClose={() => navigate("/vault")} />
  }

  const genMatch = pathname.match(/^\/tools\/generators\/([^/]+)/)
  if (genMatch) {
    const tool = genMatch[1] as GeneratorTool
    return <ExtensionGeneratorWorkspace tool={tool} />
  }

  if (pathname.startsWith("/tools/reports")) {
    const sub = pathname.replace(/^\/tools\/reports\/?/, "") as ReportTab | ""
    return <ExtensionReportsWorkspace initialTab={sub || "overview"} />
  }

  return (
    <ExtensionVaultWorkspace
      initialNewUrl={initialNewUrl}
      pendingCreateRequest={pendingCreateRequest}
      onConsumeCreateRequest={onConsumeCreateRequest}
    />
  )
}

function ExtensionMainShell({
  surface,
  windowMode,
  sessionId,
  draftId,
  initialNewUrl,
}: {
  surface: "popup" | "sidepanel" | "tab"
  windowMode: string | null
  sessionId: string | null
  draftId: string | null
  initialNewUrl?: string
}) {
  const {
    hydrated,
    isAuthenticated,
    serverConfig,
    settings,
    vaults,
    folders,
    ciphers,
    incomingInvites,
    lifecycle,
    offlineMode,
    lockVault,
    syncNow,
  } = useExtensionVault()
  const { t } = useAppI18n()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [pendingCreate, setPendingCreate] = React.useState<{ type: VaultCipherType; nonce: number } | null>(null)

  const paramVaultId = searchParams.get("vault")
  const paramFolderId = searchParams.get("folder")

  const activeVault = React.useMemo(() => {
    if (paramVaultId) {
      const f = vaults.find((v) => v.id === paramVaultId)
      if (f) return f
    }
    if (settings.defaultVaultId) {
      const d = vaults.find((v) => v.id === settings.defaultVaultId)
      if (d) return d
    }
    return vaults.find((v) => v.isPersonal) ?? vaults[0] ?? null
  }, [paramVaultId, settings.defaultVaultId, vaults])

  const activeFolder = React.useMemo(
    () => (paramFolderId ? folders.find((f) => f.id === paramFolderId) ?? null : null),
    [folders, paramFolderId],
  )

  const triggerCreate = (type: VaultCipherType) => {
    if (pathname !== "/vault") navigate("/vault")
    setPendingCreate({ type, nonce: Date.now() })
  }

  const sidebarConfig = React.useMemo<AppSidebarConfig>(() => {
    const vaultItemCounts = new Map<string, number>()
    const folderItemCounts = new Map<string, number>()
    for (const c of ciphers) {
      if (c.deletedAt) continue
      vaultItemCounts.set(c.vaultId, (vaultItemCounts.get(c.vaultId) ?? 0) + 1)
      if (c.folderId) folderItemCounts.set(c.folderId, (folderItemCounts.get(c.folderId) ?? 0) + 1)
    }

    const vaultItems: SidebarItemChild[] = vaults.map((v) => {
      const folderChildren = buildFolderTree(v.id, folders, null, folderItemCounts)
      const count = vaultItemCounts.get(v.id) ?? 0
      return {
        dataKey: `vault-${v.id}`,
        label: v.meta.name,
        href: `/vault?vault=${encodeURIComponent(v.id)}`,
        icon: v.isPersonal ? (
          <IconVault className="size-4 text-primary" />
        ) : v.members.length > 1 ? (
          <IconUsersGroup className="size-4" />
        ) : (
          <IconVault className="size-4" />
        ),
        badge: count > 0 ? count : undefined,
        ...(folderChildren.length > 0 ? { children: folderChildren } : {}),
      }
    })

    const toolsItems: SidebarItemChild[] = [
      {
        dataKey: "generators",
        label: "Generators",
        icon: <IconDice className="size-4" />,
        children: [
          { dataKey: "gen-password", label: t("nav.passwordGenerator"), href: "/tools/generators/password", icon: <IconDice className="size-3.5" /> },
          { dataKey: "gen-passphrase", label: t("nav.passphraseGenerator"), href: "/tools/generators/passphrase", icon: <IconTypography className="size-3.5" /> },
          { dataKey: "gen-base64", label: t("nav.base64"), href: "/tools/generators/base64", icon: <IconBinary className="size-3.5" /> },
          { dataKey: "gen-rsa", label: t("nav.rsa"), href: "/tools/generators/rsa", icon: <IconCertificate className="size-3.5" /> },
          { dataKey: "gen-ssh", label: t("nav.ssh"), href: "/tools/generators/ssh", icon: <IconTerminal2 className="size-3.5" /> },
        ],
      },
      {
        dataKey: "reports",
        label: "Reports",
        icon: <IconRadar className="size-4" />,
        children: [
          { dataKey: "rep-overview", label: "Overview", href: "/tools/reports", icon: <IconRadar className="size-3.5" /> },
          { dataKey: "rep-weak", label: "Weak Passwords", href: "/tools/reports/weak", icon: <IconAlertTriangle className="size-3.5" /> },
          { dataKey: "rep-reused", label: "Reused Passwords", href: "/tools/reports/reused", icon: <IconCopy className="size-3.5" /> },
          { dataKey: "rep-no-2fa", label: "No 2FA", href: "/tools/reports/no-2fa", icon: <IconShieldClock className="size-3.5" /> },
          { dataKey: "rep-no-passkey", label: "No Passkey", href: "/tools/reports/no-passkey", icon: <IconPasskey className="size-3.5" /> },
          { dataKey: "rep-breach", label: "Data Breach Check", href: "/tools/reports/breach", icon: <IconRadar className="size-3.5" /> },
        ],
      },
    ]

    return [
      {
        dataKey: "vaults-section",
        section: t("nav.vault"),
        items:
          vaultItems.length > 0
            ? vaultItems
            : [
                {
                  dataKey: "vault-locked",
                  label: lifecycle === "uninitialized" ? t("unlock.setupTitle") : t("unlock.unlockButton"),
                  href: "/vault",
                  icon: <IconLock className="size-4" />,
                  badge: incomingInvites.length > 0 ? incomingInvites.length : undefined,
                },
              ],
      },
      {
        dataKey: "tools-section",
        section: t("nav.tools"),
        items: toolsItems,
      },
    ]
  }, [ciphers, folders, incomingInvites.length, lifecycle, t, vaults])

  if (!hydrated) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-background text-foreground">
        <img src="/icons/icon-96.png" alt="Akaromi" className="size-10 object-contain" />
        <Spinner size="m" />
      </div>
    )
  }

  if (windowMode === "unlock") {
    if (!isAuthenticated) return <ExtensionAuthShell />
    return <ExtensionVaultGate showLogout onUnlocked={() => window.close()} />
  }

  if (windowMode === "passkey" && sessionId) {
    if (!isAuthenticated) return <ExtensionAuthShell />
    return <PasskeyWindow sessionId={sessionId} />
  }

  if (windowMode === "save-credential" && draftId) {
    if (!isAuthenticated) return <ExtensionAuthShell />
    return <SaveCredentialWindow draftId={draftId} />
  }

  if (!isAuthenticated) {
    return <ExtensionAuthShell />
  }

  return (
    <AppProvider apiBaseUrl={serverConfig.apiBaseUrl} appId="akaromi">
      <div className="flex h-full max-h-full w-full overflow-hidden">
        <AppSidebarProvider initialConfig={sidebarConfig} className="h-full max-h-full min-h-0! w-full overflow-hidden">
          <AppSidebar
            config={sidebarConfig}
            header={<ExtensionBrandHeader />}
            footer={<ExtensionUserFooter onOpenSettings={() => navigate("/settings")} />}
          />
          <SidebarInset className="flex h-full max-h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {surface !== "tab" && (
              <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/90 px-2 backdrop-blur-xl">
                <HeaderBrandToggle
                  vaultName={lifecycle === "unlocked" ? activeVault?.meta.name : undefined}
                  folderName={lifecycle === "unlocked" ? activeFolder?.name : undefined}
                />
                {lifecycle === "unlocked" && (
                  <div className="flex shrink-0 items-center gap-1">
                    <Tooltip>
                      <TooltipTrigger>
                        <Button
                          type="button"
                          variant="ghost"
                          size="s"
                          iconOnly
                          aria-label="Sync vault"
                          className="h-7 w-7"
                          onClick={() => void syncNow()}
                        >
                          <IconRefresh className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{offlineMode ? "Offline — Retry sync" : "Sync vault"}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger>
                        <Button
                          type="button"
                          variant="ghost"
                          size="s"
                          iconOnly
                          aria-label={t("vault.lockVault")}
                          className="h-7 w-7"
                          onClick={() => void lockVault()}
                        >
                          <IconLock className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{t("vault.lockVault")}</TooltipContent>
                    </Tooltip>
                    {activeVault && activeVault.role !== "viewer" && (
                      <Dropdown>
                        <Tooltip>
                          <TooltipTrigger>
                            <DropdownTrigger size="s" iconOnly aria-label="Add new item" className="h-7 w-7">
                              <IconPlus className="size-3.5" />
                            </DropdownTrigger>
                          </TooltipTrigger>
                          <TooltipContent>Add new</TooltipContent>
                        </Tooltip>
                        <DropdownContent align="end">
                          <DropdownItem onClick={() => triggerCreate("LOGIN")}><IconKey className="size-4" /><span>Login</span></DropdownItem>
                          <DropdownItem onClick={() => triggerCreate("NOTE")}><IconNote className="size-4" /><span>Secure Note</span></DropdownItem>
                          <DropdownItem onClick={() => triggerCreate("CARD")}><IconCreditCard className="size-4" /><span>Credit Card</span></DropdownItem>
                          <DropdownItem onClick={() => triggerCreate("KEY")}><IconTerminal2 className="size-4" /><span>Key (SSH / RSA)</span></DropdownItem>
                          <DropdownItem onClick={() => triggerCreate("IDENTITY")}><IconId className="size-4" /><span>Identity</span></DropdownItem>
                        </DropdownContent>
                      </Dropdown>
                    )}
                  </div>
                )}
              </header>
            )}

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {pathname === "/settings" ? (
                <ExtensionSettingsView onClose={() => navigate("/vault")} />
              ) : (
                <ExtensionVaultGate>
                  <ExtensionRouterContent
                    initialNewUrl={initialNewUrl}
                    pendingCreateRequest={pendingCreate}
                    onConsumeCreateRequest={() => setPendingCreate(null)}
                  />
                </ExtensionVaultGate>
              )}
            </div>
          </SidebarInset>
        </AppSidebarProvider>
      </div>
    </AppProvider>
  )
}

export function ExtensionApp({ defaultSurface }: { defaultSurface: "popup" | "sidepanel" }) {
  const params = React.useMemo(() => new URLSearchParams(window.location.search), [])
  const windowMode = params.get("window")
  const viewMode = params.get("view")
  const sessionId = params.get("sessionId")
  const draftId = params.get("draftId")
  const routeParam = params.get("route")
  const surface: "popup" | "sidepanel" | "tab" =
    viewMode === "tab" || windowMode ? "tab" : defaultSurface

  const [initialNewUrl, setInitialNewUrl] = React.useState<string | undefined>(undefined)

  React.useEffect(() => {
    if (routeParam) {
      navigate(routeParam)
      try {
        const parsed = new URL(routeParam, "http://ext.local")
        const u = parsed.searchParams.get("url")
        if (u) setInitialNewUrl(u)
      } catch {
        // ignore
      }
    }
    void hydrateSharedPreferences(["hephaestus_theme", "hephaestus_locale"])
  }, [routeParam])

  return (
    <ThemeProvider defaultTheme="amoled" enableSystem={false}>
      <LanguageProvider defaultLocale="en">
        <TooltipProvider delayDuration={180}>
          <ExtensionVaultProvider>
            <ExtensionMainShell
              surface={surface}
              windowMode={windowMode}
              sessionId={sessionId}
              draftId={draftId}
              initialNewUrl={initialNewUrl}
            />
          </ExtensionVaultProvider>
        </TooltipProvider>
      </LanguageProvider>
    </ThemeProvider>
  )
}
