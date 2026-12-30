import * as React from "react"
import {
  Badge,
  Button,
  Card,
  CardContent,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownSub,
  DropdownSubContent,
  DropdownSubTrigger,
  DropdownTrigger,
  Field,
  FieldLabel,
  Flag,
  HEPHAESTUS_THEMES,
  IconAlertCircle,
  IconCheck,
  IconChevronDown,
  IconDeviceMobile,
  IconKey,
  IconLanguage,
  IconMail,
  IconMoon,
  IconMoonStars,
  IconServer,
  IconShieldCheck,
  IconSun,
  Input,
  InputCode,
  InputCodeGroup,
  InputCodeSeparator,
  InputCodeSlot,
  LOCALE_GROUPS,
  PasswordInput,
  PasswordStrength,
  Spinner,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
  getLocaleFlagCode,
  normalizeLocaleCode,
  toast,
  useHephaestusI18n,
  useTheme,
} from "@NamelessLiberty/hephaestus"
import { PASSWORD_RULE_COUNT, evaluatePasswordStrength } from "@NamelessLiberty/eleuthia-lib"
import { toSafeUser } from "@NamelessLiberty/eleuthia-lib/react"
import { probeAndResolveServerConfig } from "../../lib/server-url"
import type { ServerConfig, StoredAuthSession } from "../../lib/storage-types"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"

type AuthTab = "login" | "register"
type MfaMethod = "totp" | "email" | "backup"

interface QuickConnectState {
  code: string
  secret: string
  expiresAt: string
}

function ThemeIcon({ theme }: { theme: string }) {
  if (theme === "light") return <IconSun className="size-3.5" />
  if (theme === "amoled") return <IconMoonStars className="size-3.5" />
  return <IconMoon className="size-3.5" />
}

async function eleuthiaPost<T>(
  apiBaseUrl: string,
  path: string,
  body: Record<string, unknown>,
): Promise<{ status: number; ok: boolean; data: T }> {
  const res = await fetch(`${apiBaseUrl}${path}`, {
    method: "POST",
    credentials: "omit",
    headers: {
      "content-type": "application/json",
      "x-target-app": "eleuthia",
    },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as T
  return { status: res.status, ok: res.ok, data }
}

export function ExtensionAuthShell() {
  const { serverConfig, setServerUrl, completeAuthLogin, unlockWithPassword } = useExtensionVault()
  const { locale: rawLocale, setLocale, t: th } = useHephaestusI18n()
  const { theme, setTheme } = useTheme()

  const currentLocale = normalizeLocaleCode(rawLocale)
  const currentFlagCode = getLocaleFlagCode(currentLocale)
  const currentGroup = LOCALE_GROUPS.find((g) => g.variants.some((v) => v.code === currentLocale)) ?? LOCALE_GROUPS[0]
  const currentTheme = theme ?? "amoled"

  const [tab, setTab] = React.useState<AuthTab>("login")
  const [serverDraft, setServerDraft] = React.useState(serverConfig.serverUrl)
  const [serverStatus, setServerStatus] = React.useState<"idle" | "checking" | "ok" | "error">("idle")
  const [activeConfig, setActiveConfig] = React.useState<ServerConfig>(serverConfig)

  // Login state
  const [identifier, setIdentifier] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [mfaTicket, setMfaTicket] = React.useState<string | null>(null)
  const [mfaMethods, setMfaMethods] = React.useState<MfaMethod[]>([])
  const [mfaMethod, setMfaMethod] = React.useState<MfaMethod>("totp")
  const [mfaCode, setMfaCode] = React.useState("")
  const [quickConnect, setQuickConnect] = React.useState<QuickConnectState | null>(null)

  // Register state
  const [regUsername, setRegUsername] = React.useState("")
  const [regEmail, setRegEmail] = React.useState("")
  const [regDisplayName, setRegDisplayName] = React.useState("")
  const [regPassword, setRegPassword] = React.useState("")
  const pwEval = React.useMemo(() => evaluatePasswordStrength(regPassword), [regPassword])

  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    setServerDraft(serverConfig.serverUrl)
    setActiveConfig(serverConfig)
  }, [serverConfig])

  const resolveServerBeforeAuth = async (): Promise<ServerConfig | null> => {
    setServerStatus("checking")
    const probe = await probeAndResolveServerConfig(serverDraft)
    if (!probe.ok) {
      setServerStatus("error")
      setError(probe.error ?? "Cannot reach server")
      return null
    }
    setServerStatus("ok")
    setActiveConfig(probe.config)
    await setServerUrl(probe.config.serverUrl)
    return probe.config
  }

  const finishLogin = async (
    cfg: ServerConfig,
    payload: { accessToken?: string; refreshToken?: string; expiresAt?: string; user?: Record<string, unknown> },
    candidateMasterPassword?: string,
  ) => {
    if (!payload.accessToken || !payload.user) {
      throw new Error("Server did not return an extension access token")
    }
    let mergedUser: Record<string, unknown> = { ...payload.user }
    try {
      const profRes = await fetch(`${cfg.apiBaseUrl}/profile`, {
        method: "GET",
        credentials: "omit",
        headers: {
          authorization: `Bearer ${payload.accessToken}`,
          "x-target-app": "eleuthia",
        },
      })
      if (profRes.ok) {
        const profJson = (await profRes.json()) as { profile?: Record<string, unknown> }
        if (profJson?.profile) {
          mergedUser = { ...mergedUser, ...profJson.profile }
        }
      }
    } catch {
      // Non-fatal; fallback to auth user payload
    }

    const session: StoredAuthSession = {
      serverConfig: cfg,
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken ?? "",
      expiresAt: payload.expiresAt ?? new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      user: toSafeUser(mergedUser),
    }
    await completeAuthLogin(session)

    if (candidateMasterPassword) {
      try {
        await unlockWithPassword(candidateMasterPassword)
      } catch {
        // Vault is uninitialized or uses a separate Master Password — fall back to gate silently
      }
    }
    toast.success(`Signed in as ${session.user.username}`)
  }

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const cfg = await resolveServerBeforeAuth()
      if (!cfg) return

      const res = await eleuthiaPost<{
        status?: string
        mfaTicket?: string
        methods?: string[]
        accessToken?: string
        refreshToken?: string
        expiresAt?: string
        user?: Record<string, unknown>
        error?: string
        message?: string
      }>(cfg.apiBaseUrl, "/auth/login", {
        identifier: identifier.trim(),
        password,
        clientType: "extension",
        deviceName: "Akaromi Browser Extension",
      })

      if (res.status === 202 && res.data.mfaTicket) {
        const supported = (res.data.methods ?? ["totp"]).filter(
          (m): m is MfaMethod => m === "totp" || m === "email" || m === "backup",
        )
        setMfaTicket(res.data.mfaTicket)
        setMfaMethods(supported.length > 0 ? supported : ["totp"])
        setMfaMethod(supported[0] ?? "totp")
        setMfaCode("")
        return
      }

      if (!res.ok) {
        setError(res.data.error ?? res.data.message ?? "Invalid credentials")
        return
      }

      await finishLogin(cfg, res.data, password)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed")
    } finally {
      setBusy(false)
    }
  }

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!mfaTicket) return
    setError(null)
    setBusy(true)
    try {
      const path =
        mfaMethod === "email"
          ? "/auth/mfa/email/verify"
          : mfaMethod === "backup"
            ? "/auth/mfa/backup"
            : "/auth/mfa/totp"
      const res = await eleuthiaPost<{
        accessToken?: string
        refreshToken?: string
        expiresAt?: string
        user?: Record<string, unknown>
        error?: string
      }>(activeConfig.apiBaseUrl, path, {
        mfaTicket,
        code: mfaCode.trim(),
      })
      if (!res.ok) {
        setError(res.data.error ?? "Invalid verification code")
        return
      }
      await finishLogin(activeConfig, res.data, password)
    } catch (err) {
      setError(err instanceof Error ? err.message : "MFA verification failed")
    } finally {
      setBusy(false)
    }
  }

  const handleSendEmailOtp = async () => {
    if (!mfaTicket) return
    setBusy(true)
    try {
      const res = await eleuthiaPost<{ error?: string }>(activeConfig.apiBaseUrl, "/auth/mfa/email/send", { mfaTicket })
      if (res.ok) toast.success("Verification code sent to your email")
      else setError(res.data.error ?? "Failed to send email code")
    } finally {
      setBusy(false)
    }
  }

  const handleStartQuickConnect = async () => {
    setError(null)
    setBusy(true)
    try {
      const cfg = await resolveServerBeforeAuth()
      if (!cfg) return
      const res = await eleuthiaPost<{ code?: string; secret?: string; expiresAt?: string; error?: string }>(
        cfg.apiBaseUrl,
        "/auth/quick-connect/init",
        {
          clientType: "extension",
          deviceName: "Akaromi Browser Extension",
        },
      )
      if (!res.ok || !res.data.code || !res.data.secret) {
        setError(res.data.error ?? "Quick Connect is unavailable")
        return
      }
      setQuickConnect({
        code: res.data.code,
        secret: res.data.secret,
        expiresAt: res.data.expiresAt ?? "",
      })
    } finally {
      setBusy(false)
    }
  }

  React.useEffect(() => {
    if (!quickConnect) return
    let cancelled = false
    const timer = setInterval(() => {
      void (async () => {
        try {
          const res = await eleuthiaPost<{
            status?: string
            accessToken?: string
            refreshToken?: string
            expiresAt?: string
            user?: Record<string, unknown>
          }>(activeConfig.apiBaseUrl, "/auth/quick-connect/poll", { secret: quickConnect.secret })
          if (cancelled) return
          if (res.ok && res.data.accessToken && res.data.user) {
            clearInterval(timer)
            setQuickConnect(null)
            await finishLogin(activeConfig, res.data)
          } else if (res.data.status === "expired" || res.status === 410 || res.status === 404) {
            clearInterval(timer)
            setQuickConnect(null)
            setError("Quick Connect code expired.")
          }
        } catch {
          // Keep polling
        }
      })()
    }, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [quickConnect, activeConfig])

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const cfg = await resolveServerBeforeAuth()
      if (!cfg) return
      const res = await eleuthiaPost<{
        accessToken?: string
        refreshToken?: string
        expiresAt?: string
        user?: Record<string, unknown>
        error?: string
      }>(cfg.apiBaseUrl, "/auth/register", {
        username: regUsername.trim(),
        email: regEmail.trim(),
        displayName: regDisplayName.trim() || undefined,
        password: regPassword,
        clientType: "extension",
        deviceName: "Akaromi Browser Extension",
      })
      if (!res.ok) {
        setError(res.data.error ?? "Registration failed")
        return
      }
      await finishLogin(cfg, res.data, regPassword)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-background text-foreground flex h-full w-full flex-col overflow-y-auto p-4">
      <div className="mx-auto my-auto flex w-full max-w-sm flex-col gap-4">
        {/* Branding Header */}
        <div className="flex items-center gap-3">
          <img src="/icons/icon-96.png" alt="Akaromi" className="size-10 shrink-0 object-contain" />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight leading-tight">Akaromi</h1>
            <p className="text-xs text-muted-foreground">Zero-knowledge password manager</p>
          </div>
        </div>

        <Card className="border-border bg-surface/60">
          <CardContent className="flex flex-col gap-4 p-4">
            {/* Server URL Selector */}
            <Field className="gap-1.5">
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor="ext-server-url" className="flex items-center gap-1.5 text-xs">
                  <IconServer className="size-3.5 text-primary" />
                  <span>Server URL</span>
                </FieldLabel>
                {serverStatus === "ok" && <Badge variant="primary" size="s">Connected</Badge>}
                {serverStatus === "checking" && <Spinner size="s" />}
                {serverStatus === "error" && <Badge variant="secondary" size="s" className="text-destructive">Unreachable</Badge>}
              </div>
              <div className="flex gap-1.5">
                <Input
                  id="ext-server-url"
                  type="url"
                  value={serverDraft}
                  onChange={(e) => {
                    setServerDraft(e.target.value)
                    setServerStatus("idle")
                  }}
                  placeholder="http://localhost:10005"
                  className="h-8 font-mono text-xs"
                />
                <Button
                  type="button"
                  size="s"
                  variant="outline"
                  disabled={serverStatus === "checking"}
                  onClick={() => void resolveServerBeforeAuth()}
                >
                  Test
                </Button>
              </div>
            </Field>

            {quickConnect ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-center">
                <IconDeviceMobile className="size-6 text-primary" />
                <div className="text-xs text-muted-foreground">Approve this device from your Eleuthia session:</div>
                <div className="font-mono text-xl font-bold tracking-widest text-primary">
                  {quickConnect.code.slice(0, 4)} - {quickConnect.code.slice(4)}
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Spinner size="s" />
                  <span>Waiting for approval…</span>
                </div>
                <Button type="button" variant="ghost" size="s" onClick={() => setQuickConnect(null)}>
                  Cancel
                </Button>
              </div>
            ) : mfaTicket ? (
              <form onSubmit={(e) => void handleMfaSubmit(e)} className="flex flex-col gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <IconShieldCheck className="size-4 text-primary" />
                  <span>Two-Factor Verification</span>
                </div>

                {mfaMethods.length > 1 && (
                  <div className="flex flex-wrap gap-1">
                    {mfaMethods.map((m) => (
                      <Button
                        key={m}
                        type="button"
                        size="s"
                        variant={mfaMethod === m ? "primary" : "outline"}
                        onClick={() => {
                          setMfaMethod(m)
                          setMfaCode("")
                        }}
                        className="h-7 text-[11px] capitalize"
                      >
                        {m === "totp" ? "TOTP" : m === "email" ? "Email" : "Backup"}
                      </Button>
                    ))}
                  </div>
                )}

                {mfaMethod === "email" && (
                  <Button type="button" variant="outline" size="s" disabled={busy} onClick={() => void handleSendEmailOtp()}>
                    <IconMail className="size-3.5" />
                    <span>Send email code</span>
                  </Button>
                )}

                {mfaMethod === "backup" ? (
                  <Input
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="XXXX-XXXX"
                    autoFocus
                    className="font-mono"
                  />
                ) : (
                  <div className="flex justify-center">
                    <InputCode maxLength={6} value={mfaCode} onChange={setMfaCode} autoFocus>
                      <InputCodeGroup>
                        <InputCodeSlot index={0} />
                        <InputCodeSlot index={1} />
                        <InputCodeSlot index={2} />
                      </InputCodeGroup>
                      <InputCodeSeparator />
                      <InputCodeGroup>
                        <InputCodeSlot index={3} />
                        <InputCodeSlot index={4} />
                        <InputCodeSlot index={5} />
                      </InputCodeGroup>
                    </InputCode>
                  </div>
                )}

                {error && (
                  <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
                    <IconAlertCircle className="size-3.5 shrink-0" />
                    <span>{error}</span>
                  </p>
                )}

                <div className="flex gap-2">
                  <Button type="button" variant="ghost" size="s" className="flex-1" onClick={() => setMfaTicket(null)}>
                    Back
                  </Button>
                  <Button type="submit" size="s" className="flex-1" disabled={busy || !mfaCode.trim()}>
                    {busy ? "Verifying…" : "Verify"}
                  </Button>
                </div>
              </form>
            ) : (
              <>
                <Tabs value={tab} onValueChange={(v) => { setTab(v as AuthTab); setError(null) }}>
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="login">Sign In</TabsTrigger>
                    <TabsTrigger value="register">Register</TabsTrigger>
                  </TabsList>
                </Tabs>

                {tab === "login" ? (
                  <form onSubmit={(e) => void handleLoginSubmit(e)} className="flex flex-col gap-3">
                    <Field className="gap-1">
                      <FieldLabel htmlFor="ext-id" className="text-xs">Username or email</FieldLabel>
                      <Input
                        id="ext-id"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        autoComplete="username"
                        required
                      />
                    </Field>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="ext-pw" className="text-xs">Password</FieldLabel>
                      <PasswordInput
                        id="ext-pw"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="current-password"
                        required
                      />
                    </Field>

                    {error && (
                      <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
                        <IconAlertCircle className="size-3.5 shrink-0" />
                        <span>{error}</span>
                      </p>
                    )}

                    <Button type="submit" disabled={busy} className="w-full">
                      <IconKey className="size-4" />
                      <span>{busy ? "Signing in…" : "Sign in with Eleuthia"}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="s"
                      disabled={busy}
                      onClick={() => void handleStartQuickConnect()}
                      className="w-full"
                    >
                      <IconDeviceMobile className="size-3.5" />
                      <span>Quick Connect Code</span>
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={(e) => void handleRegisterSubmit(e)} className="flex flex-col gap-3">
                    <Field className="gap-1">
                      <FieldLabel htmlFor="reg-user" className="text-xs">Username</FieldLabel>
                      <Input id="reg-user" value={regUsername} onChange={(e) => setRegUsername(e.target.value)} required />
                    </Field>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="reg-email" className="text-xs">Email</FieldLabel>
                      <Input id="reg-email" type="email" value={regEmail} onChange={(e) => setRegEmail(e.target.value)} required />
                    </Field>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="reg-name" className="text-xs">Display name (optional)</FieldLabel>
                      <Input id="reg-name" value={regDisplayName} onChange={(e) => setRegDisplayName(e.target.value)} />
                    </Field>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="reg-pw" className="text-xs">Password</FieldLabel>
                      <PasswordInput id="reg-pw" value={regPassword} onChange={(e) => setRegPassword(e.target.value)} required />
                      {regPassword && (
                        <PasswordStrength
                          score={pwEval.score}
                          maxScore={PASSWORD_RULE_COUNT}
                          strengthLabel={pwEval.strengthLabel}
                          rules={pwEval.rules}
                        />
                      )}
                    </Field>

                    {error && (
                      <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
                        <IconAlertCircle className="size-3.5 shrink-0" />
                        <span>{error}</span>
                      </p>
                    )}

                    <Button type="submit" disabled={busy} className="w-full">
                      {busy ? "Creating account…" : "Create Account"}
                    </Button>
                  </form>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* All 52 Hephaestus Locales & All 10 Themes Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
          <Dropdown>
            <DropdownTrigger variant="ghost" size="s" className="gap-1.5 text-xs text-muted-foreground hover:text-foreground">
              <Flag code={currentFlagCode} type="rectangle" size="xs" decorative />
              <span className="max-w-28 truncate">{currentGroup?.nativeLabel ?? currentLocale}</span>
              <IconChevronDown className="size-3 opacity-70" />
            </DropdownTrigger>
            <DropdownContent side="top" align="start" offset={6} className="scrollbar max-h-64 min-w-48 overflow-y-auto">
              {LOCALE_GROUPS.map((group) => {
                const isGroupActive = group.variants.some((v) => v.code === currentLocale)
                if (group.variants.length > 1) {
                  return (
                    <DropdownSub key={group.id}>
                      <DropdownSubTrigger className={cn("text-xs justify-between", isGroupActive && "font-semibold text-primary")}>
                        <span className="flex min-w-0 items-center gap-2">
                          <Flag code={group.flagCode} type="rectangle" size="xs" decorative />
                          <span className="truncate">{group.nativeLabel}</span>
                        </span>
                      </DropdownSubTrigger>
                      <DropdownSubContent className="min-w-40">
                        {group.variants.map((variant) => (
                          <DropdownItem
                            key={variant.code}
                            onClick={() => setLocale(variant.code)}
                            className={cn("text-xs justify-between", variant.code === currentLocale && "font-semibold text-primary")}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Flag code={variant.flagCode} type="rectangle" size="xs" decorative />
                              <span className="truncate">{variant.label}</span>
                            </span>
                            {variant.code === currentLocale && <IconCheck className="size-3.5" />}
                          </DropdownItem>
                        ))}
                      </DropdownSubContent>
                    </DropdownSub>
                  )
                }
                return (
                  <DropdownItem
                    key={group.id}
                    onClick={() => setLocale(group.defaultLocale)}
                    className={cn("text-xs justify-between", currentLocale === group.defaultLocale && "font-semibold text-primary")}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Flag code={group.flagCode} type="rectangle" size="xs" decorative />
                      <span className="truncate">{group.nativeLabel}</span>
                    </span>
                    {currentLocale === group.defaultLocale && <IconCheck className="size-3.5" />}
                  </DropdownItem>
                )
              })}
            </DropdownContent>
          </Dropdown>

          <Dropdown>
            <DropdownTrigger variant="ghost" size="s" className="gap-1.5 text-xs text-muted-foreground hover:text-foreground" aria-label={th("languageSelector.language")}>
              <ThemeIcon theme={currentTheme} />
              <span className="capitalize">{currentTheme}</span>
              <IconChevronDown className="size-3 opacity-70" />
            </DropdownTrigger>
            <DropdownContent side="top" align="end" offset={6} className="min-w-44">
              {HEPHAESTUS_THEMES.map((tName) => (
                <DropdownItem
                  key={tName}
                  onClick={() => setTheme(tName)}
                  className={cn("text-xs justify-between", currentTheme === tName && "font-semibold text-primary")}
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
        </div>

        <span className="sr-only"><IconLanguage /></span>
      </div>
    </div>
  )
}
