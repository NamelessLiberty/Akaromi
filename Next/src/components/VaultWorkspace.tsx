"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"
import {
  Badge,
  Button,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  DualPaneLayout,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  IconBookmark,
  IconBookmarkFilled,
  IconCheck,
  IconCopy,
  IconCreditCard,
  IconEdit,
  IconId,
  IconKey,
  IconLock,
  IconMail,
  IconNote,
  IconPinFilled,
  IconPlus,
  IconSearch,
  IconShieldClock,
  IconTerminal2,
  IconTrash,
  IconUser,
  IconVault,
} from "@NamelessLiberty/hephaestus"
import {
  generateTotpCode,
  getCipherSubtitle,
  getLoginCopyItems,
  useAkaromiVault,
  useAppI18n,
  type CipherFilter,
  type DecryptedCipher,
  type LoginCopyItem,
  type VaultCipherType,
  type VaultSortOption,
} from "@NamelessLiberty/akaromi-lib"
import { CipherInspector } from "./CipherInspector"

const FILTER_CHIP_META: ReadonlyArray<{ id: CipherFilter; icon: React.ReactNode }> = [
  { id: "all", icon: <IconVault className="size-3.5" /> },
  { id: "favorites", icon: <IconBookmark className="size-3.5" /> },
  { id: "login", icon: <IconKey className="size-3.5" /> },
  { id: "note", icon: <IconNote className="size-3.5" /> },
  { id: "card", icon: <IconCreditCard className="size-3.5" /> },
  { id: "key", icon: <IconTerminal2 className="size-3.5" /> },
  { id: "identity", icon: <IconId className="size-3.5" /> },
  { id: "trash", icon: <IconTrash className="size-3.5" /> },
]

function itemIcon(type: VaultCipherType) {
  switch (type) {
    case "NOTE":
      return <IconNote className="size-4 text-primary" />
    case "CARD":
      return <IconCreditCard className="size-4 text-primary" />
    case "KEY":
      return <IconTerminal2 className="size-4 text-primary" />
    case "IDENTITY":
      return <IconId className="size-4 text-primary" />
    default:
      return <IconKey className="size-4 text-primary" />
  }
}

export function VaultWorkspace() {
  const { t } = useAppI18n()
  const searchParams = useSearchParams()
  const {
    vaults,
    folders,
    ciphers,
    incomingInvites,
    settings,
    lockVault,
    respondInvite,
    emptyTrash,
    copySecret,
    toggleCipherMeta,
  } = useAkaromiVault()

  const paramVaultId = searchParams.get("vault")
  const paramFolderId = searchParams.get("folder")
  const paramItemId = searchParams.get("item")

  // Default directly to Personal vault (no "All Vaults" view)
  const activeVault = React.useMemo(() => {
    if (paramVaultId) {
      const found = vaults.find((v) => v.id === paramVaultId)
      if (found) return found
    }
    if (settings.defaultVaultId) {
      const def = vaults.find((v) => v.id === settings.defaultVaultId)
      if (def) return def
    }
    return vaults.find((v) => v.isPersonal) ?? vaults[0] ?? null
  }, [paramVaultId, settings.defaultVaultId, vaults])

  const writableVaults = React.useMemo(
    () => vaults.filter((v) => v.role !== "viewer"),
    [vaults],
  )

  const [filter, setFilter] = React.useState<CipherFilter>("all")
  const [sort, setSort] = React.useState<VaultSortOption>("title_asc")
  const [search, setSearch] = React.useState("")
  const [editMode, setEditMode] = React.useState(false)
  const [selectedId, setSelectedId] = React.useState<string | null>(paramItemId)
  const [createType, setCreateType] = React.useState<VaultCipherType | null>(null)
  const [inspectorDirty, setInspectorDirty] = React.useState(false)
  const [copiedId, setCopiedId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (paramItemId) {
      setSelectedId(paramItemId)
      setCreateType(null)
      setInspectorDirty(false)
    }
  }, [paramItemId])

  React.useEffect(() => {
    if (!createType && !selectedId) {
      setInspectorDirty(false)
    }
  }, [createType, selectedId])

  const activeFolder = React.useMemo(
    () => (paramFolderId ? folders.find((f) => f.id === paramFolderId) ?? null : null),
    [folders, paramFolderId],
  )

  const filteredItems = React.useMemo(() => {
    if (!activeVault) return []
    const q = search.trim().toLowerCase()

    const list = ciphers.filter((c) => {
      if (c.vaultId !== activeVault.id) return false
      if (filter === "trash") {
        if (!c.deletedAt) return false
      } else {
        if (c.deletedAt) return false
        if (paramFolderId && c.folderId !== paramFolderId) return false
        if (filter === "favorites" && !c.favorite) return false
        if (filter === "login" && c.type !== "LOGIN") return false
        if (filter === "note" && c.type !== "NOTE") return false
        if (filter === "card" && c.type !== "CARD") return false
        if (filter === "key" && c.type !== "KEY") return false
        if (filter === "identity" && c.type !== "IDENTITY") return false
      }
      if (!q) return true
      const sub = getCipherSubtitle(c).toLowerCase()
      return (
        c.title.toLowerCase().includes(q) ||
        sub.includes(q) ||
        (c.data.notes ?? "").toLowerCase().includes(q)
      )
    })

    list.sort((a, b) => {
      switch (sort) {
        case "title_desc":
          return b.title.localeCompare(a.title)
        case "updated_desc":
          return b.updatedAt.localeCompare(a.updatedAt)
        case "created_desc":
          return b.createdAt.localeCompare(a.createdAt)
        case "recent_used":
          return (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? "")
        default:
          return a.title.localeCompare(b.title)
      }
    })
    return list
  }, [activeVault, ciphers, filter, paramFolderId, search, sort])

  const pinnedItems = React.useMemo(
    () => (filter === "trash" ? [] : filteredItems.filter((c) => c.pinned)),
    [filter, filteredItems],
  )
  const regularItems = React.useMemo(
    () => (filter === "trash" ? filteredItems : filteredItems.filter((c) => !c.pinned)),
    [filter, filteredItems],
  )

  const selectedCipher = React.useMemo(
    () => ciphers.find((c) => c.id === selectedId) ?? null,
    [ciphers, selectedId],
  )

  const selectItem = (item: DecryptedCipher) => {
    setCreateType(null)
    setSelectedId(item.id)
    setInspectorDirty(false)
  }

  const startCreate = (type: VaultCipherType) => {
    setSelectedId(null)
    setCreateType(type)
    setInspectorDirty(false)
  }

  const quickCopy = async (e: React.MouseEvent, cipher: DecryptedCipher) => {
    e.stopPropagation()
    const val =
      cipher.data.itemType === "login"
        ? cipher.data.password || cipher.data.username
        : cipher.data.itemType === "card"
          ? cipher.data.cardNumber
          : cipher.data.itemType === "key"
            ? cipher.data.publicKey
            : cipher.data.itemType === "identity"
              ? cipher.data.email
              : cipher.data.notes
    if (!val) return
    await copySecret(val)
    void toggleCipherMeta(cipher.id, { touchLastUsed: true })
    setCopiedId(cipher.id)
    setTimeout(() => setCopiedId(null), 1300)
  }

  const copyLoginMenuItem = async (cipher: DecryptedCipher, item: LoginCopyItem) => {
    if (cipher.data.itemType !== "login") return
    let value = item.value
    if (item.kind === "totp") {
      if (!cipher.data.totp) return
      try {
        const res = await generateTotpCode(cipher.data.totp)
        value = res.code
      } catch {
        return
      }
    }
    if (!value) return
    await copySecret(value)
    void toggleCipherMeta(cipher.id, { touchLastUsed: true })
    setCopiedId(cipher.id)
    setTimeout(() => setCopiedId(null), 1300)
  }

  const renderCopyMenuIcon = (kind: LoginCopyItem["kind"]) => {
    switch (kind) {
      case "username":
        return <IconUser className="size-3.5 text-muted-foreground" />
      case "email":
        return <IconMail className="size-3.5 text-muted-foreground" />
      case "totp":
        return <IconShieldClock className="size-3.5 text-primary" />
      case "password":
        return <IconKey className="size-3.5 text-primary" />
      default:
        return <IconLock className="size-3.5 text-muted-foreground" />
    }
  }

  const renderRow = (c: DecryptedCipher) => {
    const active = !createType && selectedId === c.id
    const loginCopyItems = c.data.itemType === "login" ? getLoginCopyItems(c.data) : null

    return (
      <li key={c.id}>
        <div
          className={`group gap-2 px-3 py-2.5 flex w-full items-center rounded-xl transition-colors ${
            active
              ? "bg-primary/12 border border-primary/35"
              : "border border-transparent hover:bg-accent/50"
          }`}
        >
          <button
            type="button"
            onClick={() => selectItem(c)}
            className="gap-3 flex min-w-0 flex-1 cursor-pointer items-center text-start active:scale-[0.99]"
          >
            <div className="size-9 rounded-xl flex shrink-0 items-center justify-center border border-border bg-surface/70">
              {itemIcon(c.type)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="gap-1.5 flex items-center">
                <span className="text-sm font-medium truncate">{c.title}</span>
                {c.pinned && <IconPinFilled className="size-3 shrink-0 text-primary" />}
                {c.favorite && <IconBookmarkFilled className="size-3 shrink-0 text-primary" />}
              </div>
              <div className="text-xs text-muted-foreground truncate">{getCipherSubtitle(c)}</div>
            </div>
          </button>

          <div className="gap-1 flex shrink-0 items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            {loginCopyItems ? (
              <Dropdown>
                <Tooltip>
                  <TooltipTrigger>
                    <DropdownTrigger
                      variant="ghost"
                      size="s"
                      iconOnly
                      aria-label={copiedId === c.id ? `Copied ${c.title}` : `Copy from ${c.title}`}
                      className="size-7 rounded-lg hover:bg-background border border-border/60"
                    >
                      {copiedId === c.id ? <IconCheck className="size-3.5 text-primary" aria-hidden="true" /> : <IconCopy className="size-3.5" aria-hidden="true" />}
                    </DropdownTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{copiedId === c.id ? "Copied" : "Copy"}</TooltipContent>
                </Tooltip>
                <DropdownContent align="end" className="min-w-44">
                  {loginCopyItems.length === 0 ? (
                    <DropdownItem disabled className="text-xs text-muted-foreground">
                      Nothing to copy
                    </DropdownItem>
                  ) : (
                    loginCopyItems.map((entry) => (
                      <DropdownItem
                        key={entry.key}
                        onClick={() => void copyLoginMenuItem(c, entry)}
                        className="gap-2 text-xs"
                      >
                        {renderCopyMenuIcon(entry.kind)}
                        <span className="truncate">{entry.label}</span>
                      </DropdownItem>
                    ))
                  )}
                </DropdownContent>
              </Dropdown>
            ) : (
              <Tooltip>
                <TooltipTrigger>
                  <Button
                    type="button"
                    variant="ghost"
                    size="s"
                    iconOnly
                    aria-label={copiedId === c.id ? `Copied ${c.title}` : `Quick copy ${c.title}`}
                    onClick={(e) => void quickCopy(e, c)}
                    className="size-7 rounded-lg hover:bg-background border border-border/60"
                  >
                    {copiedId === c.id ? <IconCheck className="size-3.5 text-primary" aria-hidden="true" /> : <IconCopy className="size-3.5" aria-hidden="true" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{copiedId === c.id ? "Copied" : "Quick copy"}</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
      </li>
    )
  }

  const filterLabels: Record<CipherFilter, string> = {
    all: t("nav.allItems"),
    favorites: t("nav.favorites"),
    login: t("nav.logins"),
    note: t("nav.notes"),
    card: t("nav.cards"),
    key: t("nav.sshKeys"),
    identity: t("nav.identities"),
    trash: t("nav.trash"),
  }

  const toolbar = (
    <div className="gap-2.5 px-4 py-2.5 flex w-full flex-col bg-background/85 backdrop-blur-xl">
      {/* Top row: Vault name, search, Live Edit toggle, New Item, Manage, Lock */}
      <div className="gap-2.5 flex flex-wrap items-center justify-between">
        <div className="gap-2 flex min-w-0 items-center">
          <IconVault className="size-4 shrink-0 text-primary" />
          <h1 className="text-sm font-semibold tracking-tight truncate">
            {activeVault?.meta.name ?? t("nav.vault")}
          </h1>
          {activeFolder && (
            <>
              <span className="text-muted-foreground text-xs">/</span>
              <Badge variant="secondary">{activeFolder.name}</Badge>
            </>
          )}
          {activeVault && (
            <Badge variant="secondary" className="hidden sm:inline-flex capitalize">
              {activeVault.isPersonal ? "Personal" : activeVault.role}
            </Badge>
          )}
        </div>

        <div className="gap-2 flex flex-wrap flex-1 sm:flex-initial items-center justify-end">
          <div className="relative min-w-44 flex-1 sm:w-64 sm:flex-initial">
            <IconSearch className="size-3.5 text-muted-foreground pointer-events-none absolute start-3 top-1/2 -translate-y-1/2" />
            <Input
              type="search"
              value={search}
              placeholder={t("vault.searchPlaceholder")}
              aria-label={t("vault.searchPlaceholder")}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 ps-8 text-xs"
            />
          </div>

          <Tooltip>
            <TooltipTrigger>
              <label className="gap-2 px-2.5 py-1 flex cursor-pointer items-center rounded-lg border border-border bg-surface/50 text-xs font-medium select-none">
                <IconEdit className="size-3.5 text-primary" aria-hidden="true" />
                <span className="hidden md:inline">{t("vault.edit")}</span>
                <Switch
                  checked={editMode}
                  onCheckedChange={(checked) => setEditMode(Boolean(checked))}
                />
              </label>
            </TooltipTrigger>
            <TooltipContent>Edit credentials directly in place</TooltipContent>
          </Tooltip>

          {activeVault && activeVault.role !== "viewer" && (
            <Dropdown>
              <DropdownTrigger size="s">
                <IconPlus className="size-3.5" />
                <span>{t("vault.newItem")}</span>
              </DropdownTrigger>
              <DropdownContent align="end">
                <DropdownItem onClick={() => startCreate("LOGIN")}>
                  <IconKey className="size-4" />
                  <span>Login</span>
                </DropdownItem>
                <DropdownItem onClick={() => startCreate("NOTE")}>
                  <IconNote className="size-4" />
                  <span>Secure Note</span>
                </DropdownItem>
                <DropdownItem onClick={() => startCreate("CARD")}>
                  <IconCreditCard className="size-4" />
                  <span>Credit Card</span>
                </DropdownItem>
                <DropdownItem onClick={() => startCreate("KEY")}>
                  <IconTerminal2 className="size-4" />
                  <span>Key (SSH / RSA)</span>
                </DropdownItem>
                <DropdownItem onClick={() => startCreate("IDENTITY")}>
                  <IconId className="size-4" />
                  <span>Identity</span>
                </DropdownItem>
              </DropdownContent>
            </Dropdown>
          )}

          <Tooltip>
            <TooltipTrigger>
              <Button
                type="button"
                variant="ghost"
                size="s"
                iconOnly
                aria-label={t("vault.lockVault")}
                onClick={lockVault}
              >
                <IconLock className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("vault.lockVault")}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Bottom row: Filter chips + sort */}
      <div className="gap-2 flex flex-wrap items-center justify-between">
        <div className="gap-1 flex flex-wrap items-center">
          {FILTER_CHIP_META.map((chip) => {
            const active = filter === chip.id
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={`gap-1.5 px-2.5 py-1 text-xs font-medium flex cursor-pointer items-center rounded-lg border transition-colors ${
                  active
                    ? "border-primary/40 bg-primary/15 text-primary"
                    : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                }`}
              >
                {chip.icon}
                <span>{filterLabels[chip.id]}</span>
              </button>
            )
          })}
        </div>

        <div className="gap-2 flex items-center">
          {filter === "trash" && filteredItems.length > 0 && activeVault?.role !== "viewer" && (
            <Button
              type="button"
              variant="destructive"
              size="s"
              onClick={() => {
                if (typeof window !== "undefined" && window.confirm("Permanently empty Trash for this vault?")) {
                  void emptyTrash(activeVault?.id)
                }
              }}
            >
              {t("vault.emptyTrash")}
            </Button>
          )}
          <Select value={sort} onValueChange={(v) => setSort(v as VaultSortOption)}>
            <SelectTrigger className="h-7 w-36 text-xs" aria-label={t("vault.sortBy")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="title_asc">{t("sort.titleAsc")}</SelectItem>
              <SelectItem value="title_desc">{t("sort.titleDesc")}</SelectItem>
              <SelectItem value="updated_desc">{t("sort.updatedDesc")}</SelectItem>
              <SelectItem value="created_desc">{t("sort.createdDesc")}</SelectItem>
              <SelectItem value="recent_used">{t("sort.recentUsed")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  )

  const master = (
    <div className="p-2.5 space-y-3 w-full">
      {/* Incoming Invites Banner */}
      {incomingInvites.length > 0 && (
        <div className="space-y-2 rounded-xl p-3 border border-primary/35 bg-primary/5">
          <div className="text-xs font-semibold">Pending Vault Invites ({incomingInvites.length})</div>
          {incomingInvites.map((inv) => (
            <div key={inv.memberId} className="space-y-1.5 pt-1.5 border-t border-border/60 text-xs">
              <p>
                <span className="font-semibold">@{inv.invitedBy.username}</span> invited you ({inv.role})
              </p>
              {inv.customMessage && (
                <p className="italic text-muted-foreground">&ldquo;{inv.customMessage}&rdquo;</p>
              )}
              {inv.status === "accepted_awaiting_key" ? (
                <Badge variant="secondary">Waiting for owner to seal key…</Badge>
              ) : (
                <div className="gap-1.5 flex">
                  <Button type="button" size="s" onClick={() => void respondInvite(inv.vaultId, true)}>
                    Accept
                  </Button>
                  <Button type="button" variant="outline" size="s" onClick={() => void respondInvite(inv.vaultId, false)}>
                    Decline
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div className="py-12 px-4 text-center space-y-2">
          <p className="text-sm font-medium">{t("vault.emptyTitle")}</p>
          <p className="text-xs text-muted-foreground">
            {t("vault.emptyDescription")}
          </p>
          {activeVault && activeVault.role !== "viewer" && filter !== "trash" && (
            <Button type="button" size="s" variant="outline" onClick={() => startCreate("LOGIN")}>
              <IconPlus className="size-3.5" />
              <span>Create Login</span>
            </Button>
          )}
        </div>
      ) : (
        <>
          {pinnedItems.length > 0 && (
            <div className="space-y-1">
              <div className="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <IconPinFilled className="size-3 text-primary" />
                <span>Pinned</span>
              </div>
              <ul role="list" className="space-y-0.5">
                {pinnedItems.map(renderRow)}
              </ul>
            </div>
          )}

          {regularItems.length > 0 && (
            <div className="space-y-1">
              {pinnedItems.length > 0 && (
                <div className="px-2 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Items ({regularItems.length})
                </div>
              )}
              <ul role="list" className="space-y-0.5">
                {regularItems.map(renderRow)}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  )

  const hasSelection = Boolean(createType) || Boolean(selectedCipher)

  const detail = (
    <CipherInspector
      mode={createType ? "create" : editMode ? "edit" : "view"}
      cipher={createType ? null : selectedCipher}
      draftType={createType ?? "LOGIN"}
      activeVault={activeVault}
      writableVaults={writableVaults}
      folders={folders}
      onDirtyChange={setInspectorDirty}
      onSaved={(saved) => {
        setCreateType(null)
        setSelectedId(saved.id)
        setInspectorDirty(false)
      }}
      onDeleted={() => {
        setSelectedId(null)
        setCreateType(null)
        setInspectorDirty(false)
      }}
      onDiscardCreate={() => {
        setCreateType(null)
        setInspectorDirty(false)
      }}
    />
  )

  // Suppress unused variable warning while keeping dirty tracking hook ready
  void inspectorDirty

  return (
    <div className="h-[calc(100vh)] min-h-0 w-full flex flex-1 flex-col overflow-hidden">
      <DualPaneLayout
        toolbar={toolbar}
        master={master}
        detail={detail}
        hasSelection={hasSelection}
        storageKey="akaromi-vault-split"
        masterDefaultSize={30}
        masterMinSize={22}
        masterMaxSize={48}
        onBack={() => {
          setSelectedId(null)
          setCreateType(null)
          setInspectorDirty(false)
        }}
        emptyState={
          <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="size-12 rounded-2xl flex items-center justify-center border border-border bg-surface/60">
              <IconVault className="size-6 text-primary" />
            </div>
            <h2 className="text-base font-semibold tracking-tight">{t("vault.selectPromptTitle")}</h2>
            <p className="text-xs text-muted-foreground max-w-sm">
              {t("vault.selectPromptDescription")}
            </p>
          </div>
        }
      />
    </div>
  )
}
