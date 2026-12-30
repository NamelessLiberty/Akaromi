import * as React from "react"
import { browser } from "wxt/browser"
import {
  Badge,
  Button,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  DualPaneLayout,
  IconArrowsSort,
  IconBookmark,
  IconBookmarkFilled,
  IconCheck,
  IconCopy,
  IconCreditCard,
  IconEdit,
  IconFilter,
  IconForms,
  IconId,
  IconKey,
  IconLock,
  IconMail,
  IconNote,
  IconPinFilled,
  IconSearch,
  IconShieldClock,
  IconTerminal2,
  IconTrash,
  IconUser,
  IconVault,
  Input,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@NamelessLiberty/hephaestus"
import {
  generateTotpCode,
  getCipherSubtitle,
  getLoginCopyItems,
  useAppI18n,
  type CipherFilter,
  type DecryptedCipher,
  type LoginCopyItem,
  type VaultCipherType,
  type VaultSortOption,
} from "@NamelessLiberty/akaromi-lib"
import { useSearchParams } from "../../shims/next-navigation"
import { STORAGE_KEYS } from "../../lib/storage-types"
import { getBestCipherMatchRank, matchTierLabel, URI_MATCH_RANK } from "../../lib/uri-matching"
import { useExtensionVault } from "../providers/ExtensionVaultProvider"
import { SaveCredentialWindow } from "../windows/SaveCredentialWindow"
import { ExtensionCipherInspector } from "./ExtensionCipherInspector"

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

const SORT_OPTION_IDS: readonly VaultSortOption[] = [
  "title_asc",
  "title_desc",
  "updated_desc",
  "created_desc",
  "recent_used",
]

export function ExtensionVaultWorkspace({
  initialNewUrl,
  pendingCreateRequest,
  onConsumeCreateRequest,
}: {
  initialNewUrl?: string
  pendingCreateRequest?: { type: VaultCipherType; nonce: number } | null
  onConsumeCreateRequest?: () => void
}) {
  const { t } = useAppI18n()
  const searchParams = useSearchParams()
  const {
    vaults,
    folders,
    ciphers,
    incomingInvites,
    pendingDrafts,
    settings,
    offlineMode,
    activeTabUrl,
    respondInvite,
    emptyTrash,
    copySecret,
    toggleCipherMeta,
    autofillCipher,
    dismissDraft,
    refreshSnapshot,
  } = useExtensionVault()

  const paramVaultId = searchParams.get("vault")
  const paramFolderId = searchParams.get("folder")
  const paramNew = searchParams.get("new")
  const paramUrl = searchParams.get("url")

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

  const writableVaults = React.useMemo(() => vaults.filter((v) => v.role !== "viewer"), [vaults])

  const [filter, setFilter] = React.useState<CipherFilter>("all")
  const [sort, setSort] = React.useState<VaultSortOption>("title_asc")
  const [search, setSearch] = React.useState("")
  const [searchLoaded, setSearchLoaded] = React.useState(false)
  const [editMode, setEditMode] = React.useState(false)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [createType, setCreateType] = React.useState<VaultCipherType | null>(paramNew === "login" ? "LOGIN" : null)
  const [reviewingDraftId, setReviewingDraftId] = React.useState<string | null>(null)
  const [copiedId, setCopiedId] = React.useState<string | null>(null)

  React.useEffect(() => {
    let active = true
    const sessionStore = browser.storage.session
    if (!sessionStore) {
      setSearchLoaded(true)
      return
    }
    void sessionStore
      .get([STORAGE_KEYS.SESSION_SEARCH_QUERY])
      .then((res) => {
        if (!active) return
        const saved = (res as Record<string, unknown>)[STORAGE_KEYS.SESSION_SEARCH_QUERY]
        if (typeof saved === "string") setSearch(saved)
      })
      .catch(() => {})
      .finally(() => {
        if (active) setSearchLoaded(true)
      })
    return () => {
      active = false
    }
  }, [])

  React.useEffect(() => {
    if (!searchLoaded) return
    const sessionStore = browser.storage.session
    if (!sessionStore) return
    if (search) {
      void sessionStore.set({ [STORAGE_KEYS.SESSION_SEARCH_QUERY]: search }).catch(() => {})
    } else {
      void sessionStore.remove([STORAGE_KEYS.SESSION_SEARCH_QUERY]).catch(() => {})
    }
  }, [search, searchLoaded])

  React.useEffect(() => {
    if (paramNew === "login") {
      setSelectedId(null)
      setCreateType("LOGIN")
    }
  }, [paramNew])

  React.useEffect(() => {
    if (pendingCreateRequest) {
      setSelectedId(null)
      setCreateType(pendingCreateRequest.type)
      onConsumeCreateRequest?.()
    }
  }, [pendingCreateRequest, onConsumeCreateRequest])

  const prefillUrl = paramUrl || initialNewUrl || activeTabUrl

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
      return c.title.toLowerCase().includes(q) || sub.includes(q) || (c.data.notes ?? "").toLowerCase().includes(q)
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

  // Dedicated "Matching Current Site" section pinned at top of All / Logins
  const currentSiteMatches = React.useMemo(() => {
    if (!activeTabUrl || !/^https?:\/\//i.test(activeTabUrl)) return []
    if (filter !== "all" && filter !== "login") return []
    const ranked: Array<{ cipher: DecryptedCipher; rank: number }> = []
    for (const c of filteredItems) {
      if (c.deletedAt || c.type !== "LOGIN") continue
      const rank = getBestCipherMatchRank(c, activeTabUrl)
      if (rank > URI_MATCH_RANK.NONE) ranked.push({ cipher: c, rank })
    }
    ranked.sort((a, b) => b.rank - a.rank || a.cipher.title.localeCompare(b.cipher.title))
    return ranked
  }, [activeTabUrl, filter, filteredItems])

  const currentSiteIds = React.useMemo(
    () => new Set(currentSiteMatches.map((m) => m.cipher.id)),
    [currentSiteMatches],
  )

  const pinnedItems = React.useMemo(
    () => (filter === "trash" ? [] : filteredItems.filter((c) => c.pinned && !currentSiteIds.has(c.id))),
    [currentSiteIds, filter, filteredItems],
  )

  const regularItems = React.useMemo(
    () => (filter === "trash" ? filteredItems : filteredItems.filter((c) => !c.pinned && !currentSiteIds.has(c.id))),
    [currentSiteIds, filter, filteredItems],
  )

  const selectedCipher = React.useMemo(
    () => ciphers.find((c) => c.id === selectedId) ?? null,
    [ciphers, selectedId],
  )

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
    setTimeout(() => setCopiedId(null), 1200)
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
    await copySecret(value, item.label)
    void toggleCipherMeta(cipher.id, { touchLastUsed: true })
    setCopiedId(cipher.id)
    setTimeout(() => setCopiedId(null), 1200)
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

  const renderRow = (c: DecryptedCipher, matchRank?: number) => {
    const active = !createType && !reviewingDraftId && selectedId === c.id
    const loginCopyItems = c.data.itemType === "login" ? getLoginCopyItems(c.data) : null

    return (
      <li key={c.id}>
        <div
          className={`group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
            active ? "border border-primary/35 bg-primary/12" : "border border-transparent hover:bg-accent/50"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setReviewingDraftId(null)
              setCreateType(null)
              setSelectedId(c.id)
            }}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-start active:scale-[0.99]"
          >
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border bg-surface/70">
              {itemIcon(c.type)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-medium">{c.title}</span>
                {c.pinned && <IconPinFilled className="size-3 shrink-0 text-primary" />}
                {c.favorite && <IconBookmarkFilled className="size-3 shrink-0 text-primary" />}
                {matchRank ? (
                  <Badge variant="primary" size="s" className="px-1.5 py-0 text-[9px]">
                    {matchTierLabel(matchRank as 1 | 2 | 3 | 4 | 5)}
                  </Badge>
                ) : null}
              </div>
              <div className="truncate text-xs text-muted-foreground">{getCipherSubtitle(c)}</div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {matchRank && !c.deletedAt && (
              <Tooltip>
                <TooltipTrigger>
                  <Button
                    type="button"
                    variant="ghost"
                    size="s"
                    iconOnly
                    aria-label={`Autofill ${c.title}`}
                    onClick={() => void autofillCipher(c.id)}
                    className="size-7 rounded-lg border border-primary/40 bg-primary/15 text-primary hover:bg-primary/25"
                  >
                    <IconForms className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Autofill</TooltipContent>
              </Tooltip>
            )}

            {loginCopyItems ? (
              <Dropdown>
                <Tooltip>
                  <TooltipTrigger>
                    <DropdownTrigger
                      variant="ghost"
                      size="s"
                      iconOnly
                      aria-label={`Copy from ${c.title}`}
                      className="size-7 rounded-lg border border-border/60 opacity-80 hover:bg-background group-hover:opacity-100"
                    >
                      {copiedId === c.id ? <IconCheck className="size-3.5 text-primary" /> : <IconCopy className="size-3.5" />}
                    </DropdownTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Copy</TooltipContent>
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
                    aria-label={`Quick copy ${c.title}`}
                    onClick={(e) => void quickCopy(e, c)}
                    className="size-7 rounded-lg border border-border/60 opacity-80 hover:bg-background group-hover:opacity-100"
                  >
                    {copiedId === c.id ? <IconCheck className="size-3.5 text-primary" /> : <IconCopy className="size-3.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Quick copy</TooltipContent>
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
  const sortLabels: Record<VaultSortOption, string> = {
    title_asc: t("sort.titleAsc"),
    title_desc: t("sort.titleDesc"),
    updated_desc: t("sort.updatedDesc"),
    created_desc: t("sort.createdDesc"),
    recent_used: t("sort.recentUsed"),
  }

  const activeFilterChip = FILTER_CHIP_META.find((c) => c.id === filter) ?? FILTER_CHIP_META[0]!

  const toolbar = (
    <div className="flex w-full items-center gap-1.5 bg-background/85 px-2.5 py-2 backdrop-blur-xl">
      <div className="relative min-w-0 flex-1">
        <IconSearch className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={search}
          placeholder={t("vault.searchPlaceholder")}
          aria-label={t("vault.searchPlaceholder")}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 ps-8 text-xs"
        />
      </div>

      <Dropdown>
        <Tooltip>
          <TooltipTrigger>
            <DropdownTrigger variant="outline" size="s" iconOnly aria-label={filterLabels[activeFilterChip.id]} className="h-8 w-8 shrink-0">
              {filter === "all" ? <IconFilter className="size-3.5" /> : activeFilterChip.icon}
            </DropdownTrigger>
          </TooltipTrigger>
          <TooltipContent>{filterLabels[activeFilterChip.id]}</TooltipContent>
        </Tooltip>
        <DropdownContent align="end" className="min-w-44">
          {FILTER_CHIP_META.map((chip) => (
            <DropdownItem key={chip.id} onClick={() => setFilter(chip.id)} className="justify-between text-xs">
              <span className="flex items-center gap-2">
                {chip.icon}
                <span>{filterLabels[chip.id]}</span>
              </span>
              {filter === chip.id && <IconCheck className="size-3.5 text-primary" />}
            </DropdownItem>
          ))}
        </DropdownContent>
      </Dropdown>

      <Dropdown>
        <Tooltip>
          <TooltipTrigger>
            <DropdownTrigger variant="outline" size="s" iconOnly aria-label={t("vault.sortBy")} className="h-8 w-8 shrink-0">
              <IconArrowsSort className="size-3.5" />
            </DropdownTrigger>
          </TooltipTrigger>
          <TooltipContent>{t("vault.sortBy")}</TooltipContent>
        </Tooltip>
        <DropdownContent align="end" className="min-w-44">
          {SORT_OPTION_IDS.map((id) => (
            <DropdownItem key={id} onClick={() => setSort(id)} className="justify-between text-xs">
              <span>{sortLabels[id]}</span>
              {sort === id && <IconCheck className="size-3.5 text-primary" />}
            </DropdownItem>
          ))}
        </DropdownContent>
      </Dropdown>

      <Tooltip>
        <TooltipTrigger>
          <label className="flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-border bg-surface/50 px-1.5 text-[11px] font-medium">
            <IconEdit className="size-3 text-primary" />
            <Switch size="s" checked={editMode} onCheckedChange={(c) => setEditMode(Boolean(c))} />
          </label>
        </TooltipTrigger>
        <TooltipContent>{t("vault.edit")}</TooltipContent>
      </Tooltip>

      {filter === "trash" && filteredItems.length > 0 && activeVault?.role !== "viewer" && (
        <Button variant="destructive" size="s" className="h-8 shrink-0 text-[11px]" onClick={() => {
          if (window.confirm("Permanently empty Trash?")) void emptyTrash(activeVault?.id)
        }}>
          {t("vault.emptyTrash")}
        </Button>
      )}
    </div>
  )

  const master = (
    <div className="flex w-full flex-col p-2.5 pb-6 space-y-3">
      {/* Pending Save / Update credential banner (inline review card, zero external window!) */}
      {pendingDrafts.length > 0 && (
        <div className="rounded-xl border border-primary/40 bg-primary/10 p-2.5 text-xs space-y-2">
          <div className="font-semibold text-primary">
            {pendingDrafts[0]!.isPasswordChange ? "Password change detected" : "New login detected"}
          </div>
          <div className="truncate text-muted-foreground">
            {pendingDrafts[0]!.hostname} — {pendingDrafts[0]!.username || "Account"}
          </div>
          <div className="flex gap-1.5">
            <Button
              size="s"
              onClick={() => {
                setSelectedId(null)
                setCreateType(null)
                setReviewingDraftId(pendingDrafts[0]!.id)
              }}
            >
              <span>Review &amp; Save</span>
            </Button>
            <Button size="s" variant="ghost" onClick={() => void dismissDraft(pendingDrafts[0]!.id)}>Dismiss</Button>
          </div>
        </div>
      )}

      {/* Incoming shared vault invites */}
      {incomingInvites.length > 0 && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-2.5 text-xs space-y-2">
          <div className="flex items-center justify-between font-semibold">
            <span>Vault Invites</span>
            <Badge>{incomingInvites.length}</Badge>
          </div>
          {incomingInvites.map((inv) => (
            <div key={inv.memberId} className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
              <span className="truncate">@{inv.invitedBy.username} ({inv.role})</span>
              <div className="flex gap-1">
                {inv.status === "accepted_awaiting_key" ? (
                  <span className="text-[10px] text-muted-foreground">Awaiting key</span>
                ) : (
                  <Button size="s" onClick={() => void respondInvite(inv.vaultId, true)}>Accept</Button>
                )}
                <Button size="s" variant="ghost" onClick={() => void respondInvite(inv.vaultId, false)}>Decline</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {currentSiteMatches.length > 0 && (
        <section className="space-y-1">
          <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-primary">
            Matching Current Site ({currentSiteMatches.length})
          </div>
          <ul className="space-y-0.5">
            {currentSiteMatches.map(({ cipher, rank }) => renderRow(cipher, rank))}
          </ul>
        </section>
      )}

      {pinnedItems.length > 0 && (
        <section className="space-y-1">
          <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Pinned ({pinnedItems.length})
          </div>
          <ul className="space-y-0.5">{pinnedItems.map((c) => renderRow(c))}</ul>
        </section>
      )}

      {regularItems.length > 0 ? (
        <section className="space-y-1">
          {(currentSiteMatches.length > 0 || pinnedItems.length > 0) && (
            <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              All Items ({regularItems.length})
            </div>
          )}
          <ul className="space-y-0.5">{regularItems.map((c) => renderRow(c))}</ul>
        </section>
      ) : currentSiteMatches.length === 0 && pinnedItems.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
          <IconVault className="size-8 opacity-40" />
          <p>No items match your filter.</p>
        </div>
      ) : null}
    </div>
  )

  const hasSelection = Boolean(reviewingDraftId || createType || selectedCipher)
  const detail = reviewingDraftId ? (
    <SaveCredentialWindow
      draftId={reviewingDraftId}
      inline
      onClose={() => {
        setReviewingDraftId(null)
        void refreshSnapshot()
      }}
    />
  ) : hasSelection ? (
    <ExtensionCipherInspector
      mode={createType ? "create" : editMode ? "edit" : "view"}
      cipher={createType ? null : selectedCipher}
      draftType={createType ?? "LOGIN"}
      prefillUrl={prefillUrl}
      activeVault={activeVault}
      writableVaults={writableVaults}
      folders={folders}
      onSaved={(saved) => {
        setCreateType(null)
        setSelectedId(saved.id)
        void refreshSnapshot()
      }}
      onDeleted={() => {
        setSelectedId(null)
        setCreateType(null)
      }}
      onDiscardCreate={() => setCreateType(null)}
      onBack={() => {
        setSelectedId(null)
        setCreateType(null)
      }}
    />
  ) : (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-xs text-muted-foreground">
      <IconKey className="size-8 opacity-35" />
      <p>Select an item to inspect or click + to add one.</p>
    </div>
  )

  return (
    <DualPaneLayout
      className="h-full min-h-0 flex-1"
      toolbar={toolbar}
      master={master}
      detail={detail}
      hasSelection={hasSelection}
      hideMobileHeader={!reviewingDraftId}
      onBack={() => {
        setReviewingDraftId(null)
        setSelectedId(null)
        setCreateType(null)
      }}
      masterDefaultSize={42}
      masterMinSize={30}
    />
  )
}
