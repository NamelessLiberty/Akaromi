import * as React from "react"
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownSub,
  DropdownSubContent,
  DropdownSubTrigger,
  DropdownTrigger,
  Flag,
  HEPHAESTUS_THEMES,
  IconCheck,
  IconLanguage,
  IconLock,
  IconLogout,
  IconMoon,
  IconMoonStars,
  IconRefresh,
  IconSettings,
  IconSun,
  LOCALE_GROUPS,
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
  getLocaleFlagCode,
  normalizeLocaleCode,
  useHephaestusI18n,
  useSidebar,
  useTheme,
} from "@NamelessLiberty/hephaestus"
import { useEleuthia } from "@NamelessLiberty/eleuthia-lib/react"
import { useAppI18n } from "@NamelessLiberty/akaromi-lib"
import { resolveActiveAssetUrl } from "../../lib/server-url"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"

function ThemeIcon({ theme }: { theme: string }) {
  if (theme === "light") return <IconSun className="size-3.5" />
  if (theme === "amoled") return <IconMoonStars className="size-3.5" />
  return <IconMoon className="size-3.5" />
}

/**
 * Clean static Akaromi branding header replacing Eleuthia's multi-app `AppMenu`.
 * Always shows the bundled Akaromi logo icon (`/icons/icon-96.png`).
 */
export function ExtensionBrandHeader() {
  const { t } = useAppI18n()
  const { state, isMobile } = useSidebar()
  const collapsed = state === "collapsed" && !isMobile

  return (
    <div
      className={cn(
        "flex h-12 w-full items-center gap-2.5 rounded-xl border border-border bg-surface/70 px-2.5",
        collapsed && "mx-auto size-10 justify-center px-0",
      )}
    >
      <img
        src="/icons/icon-96.png"
        alt="Akaromi"
        className="size-7 shrink-0 object-contain"
      />
      {!collapsed && (
        <div className="flex min-w-0 flex-col">
          <span
            className="truncate text-sm font-semibold leading-tight"
            style={{
              backgroundImage: "linear-gradient(135deg, #e11d48 0%, #c026d3 34%, #6366f1 72%, #4338ca 100%)",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            {t("appName")}
          </span>
          <span className="truncate text-[11px] text-muted-foreground">{t("tagline")}</span>
        </div>
      )}
    </div>
  )
}

/**
 * Extension user card replacing `UserMenu`'s broken `SettingsSheet` trigger.
 * Always resolves avatar/frame/nameplate URLs against the configured server URL.
 */
export function ExtensionUserFooter({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { user: authUser, syncNow, lockVault, logout } = useExtensionVault()
  const { user: liveUser } = useEleuthia()
  const { state, position, isMobile } = useSidebar()
  const { theme, setTheme } = useTheme()
  const { locale: rawLocale, setLocale, t: th } = useHephaestusI18n()

  const [open, setOpen] = React.useState(false)
  const user = liveUser ?? authUser
  const currentLocale = normalizeLocaleCode(rawLocale)
  const currentFlagCode = getLocaleFlagCode(currentLocale)
  const currentTheme = theme ?? "amoled"

  const collapsed = state === "collapsed" && !isMobile
  const popoverSide = position === "top" ? "bottom" : position === "bottom" ? "top" : position === "right" ? "left" : "right"

  if (!user) return null

  const displayName = user.displayName || user.username
  const initial = (displayName[0] ?? "U").toUpperCase()
  const avatarSrc = resolveActiveAssetUrl(user.avatarUrl)
  const avatarFrameSrc = resolveActiveAssetUrl(user.avatarFrame)
  const nameplateSrc = resolveActiveAssetUrl(user.nameplate)
  const subtitle = user.status || `@${user.username}`

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        variant="ghost"
        className={cn(
          "relative h-12 w-full min-w-0 cursor-pointer overflow-hidden rounded-xl border border-border bg-surface/80 p-0 hover:bg-surface focus-visible:ring-0",
          collapsed && "mx-auto size-10",
        )}
      >
        {nameplateSrc && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-35"
            style={{ backgroundImage: `url(${nameplateSrc})` }}
          />
        )}
        <div className={cn("relative z-10 flex h-full w-full items-center gap-2.5 px-2.5 text-start", collapsed && "justify-center px-0")}>
          <div className="relative shrink-0">
            <Avatar size="s">
              {avatarSrc && <AvatarImage src={avatarSrc} alt={displayName} />}
              <AvatarFallback className="text-xs font-bold">{initial}</AvatarFallback>
            </Avatar>
            {avatarFrameSrc && (
              <img
                src={avatarFrameSrc}
                alt=""
                className="pointer-events-none absolute inset-0 size-full scale-[1.22] object-contain"
              />
            )}
          </div>
          {!collapsed && (
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold leading-tight text-primary">{displayName}</span>
              <span className="truncate text-[11px] text-muted-foreground">{subtitle}</span>
            </div>
          )}
        </div>
      </PopoverTrigger>

      <PopoverContent side={popoverSide} align="end" offset={8} className="z-[80]! w-60 space-y-1 p-2">
        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface/50 px-2.5 py-2">
          <Avatar size="s">
            {avatarSrc && <AvatarImage src={avatarSrc} alt={displayName} />}
            <AvatarFallback className="text-xs font-bold">{initial}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold">{displayName}</div>
            <div className="truncate text-[11px] text-muted-foreground">{user.email || `@${user.username}`}</div>
          </div>
        </div>

        <Dropdown>
          <DropdownTrigger variant="ghost" size="s" className="w-full justify-between px-2.5 text-xs">
            <span className="flex items-center gap-2">
              <ThemeIcon theme={currentTheme} />
              <span>Theme</span>
            </span>
            <span className="text-[10px] uppercase text-muted-foreground">{currentTheme}</span>
          </DropdownTrigger>
          <DropdownContent className="z-[90]! min-w-44">
            {HEPHAESTUS_THEMES.map((tName) => (
              <DropdownItem
                key={tName}
                onClick={() => setTheme(tName)}
                className={cn("justify-between text-xs", currentTheme === tName && "font-semibold text-primary")}
              >
                <span className="flex items-center gap-2">
                  <ThemeIcon theme={tName} />
                  <span className="capitalize">{tName}</span>
                </span>
                {currentTheme === tName && <IconCheck className="size-3.5" />}
              </DropdownItem>
            ))}
          </DropdownContent>
        </Dropdown>

        <Dropdown>
          <DropdownTrigger variant="ghost" size="s" className="w-full justify-between px-2.5 text-xs">
            <span className="flex items-center gap-2">
              <IconLanguage className="size-3.5" />
              <span>{th("languageSelector.language")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[10px] uppercase text-muted-foreground">
              <Flag code={currentFlagCode} type="rectangle" size="xs" decorative />
              <span>{currentLocale}</span>
            </span>
          </DropdownTrigger>
          <DropdownContent className="scrollbar z-[90]! max-h-64 min-w-48 overflow-y-auto">
            {LOCALE_GROUPS.map((group) => {
              if (group.variants.length > 1) {
                return (
                  <DropdownSub key={group.id}>
                    <DropdownSubTrigger className="justify-between text-xs">
                      <span className="flex min-w-0 items-center gap-2">
                        <Flag code={group.flagCode} type="rectangle" size="xs" decorative />
                        <span className="truncate">{group.nativeLabel}</span>
                      </span>
                    </DropdownSubTrigger>
                    <DropdownSubContent className="z-[95]! min-w-40">
                      {group.variants.map((v) => (
                        <DropdownItem key={v.code} onClick={() => setLocale(v.code)} className="justify-between text-xs">
                          <span className="flex items-center gap-2">
                            <Flag code={v.flagCode} type="rectangle" size="xs" decorative />
                            <span>{v.label}</span>
                          </span>
                          {v.code === currentLocale && <IconCheck className="size-3.5" />}
                        </DropdownItem>
                      ))}
                    </DropdownSubContent>
                  </DropdownSub>
                )
              }
              return (
                <DropdownItem key={group.id} onClick={() => setLocale(group.defaultLocale)} className="justify-between text-xs">
                  <span className="flex min-w-0 items-center gap-2">
                    <Flag code={group.flagCode} type="rectangle" size="xs" decorative />
                    <span className="truncate">{group.nativeLabel}</span>
                  </span>
                  {group.defaultLocale === currentLocale && <IconCheck className="size-3.5" />}
                </DropdownItem>
              )
            })}
          </DropdownContent>
        </Dropdown>

        <div className="my-1 h-px bg-border" />

        <Button
          type="button"
          variant="ghost"
          size="s"
          className="w-full justify-start gap-2 text-xs"
          onClick={() => {
            setOpen(false)
            onOpenSettings()
          }}
        >
          <IconSettings className="size-3.5" />
          <span>Settings</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="s"
          className="w-full justify-start gap-2 text-xs"
          onClick={() => {
            setOpen(false)
            void syncNow()
          }}
        >
          <IconRefresh className="size-3.5" />
          <span>Sync Vault</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="s"
          className="w-full justify-start gap-2 text-xs"
          onClick={() => {
            setOpen(false)
            void lockVault()
          }}
        >
          <IconLock className="size-3.5" />
          <span>Lock Vault</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="s"
          className="w-full justify-start gap-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => {
            setOpen(false)
            void logout()
          }}
        >
          <IconLogout className="size-3.5" />
          <span>Sign Out</span>
        </Button>
      </PopoverContent>
    </Popover>
  )
}
