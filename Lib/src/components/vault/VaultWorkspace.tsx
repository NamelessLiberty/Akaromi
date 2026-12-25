"use client"

import * as React from "react"
import {
  Badge,
  Button,
  Checkbox,
  DualPaneLayout,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  IconArrowsSort,
  IconCheck,
  IconCreditCard,
  IconId,
  IconKey,
  IconLock,
  IconNote,
  IconPlus,
  IconRefresh,
  IconRestore,
  IconShieldLock,
  IconStar,
  IconStarFilled,
  IconTerminal2,
  IconTrash,
  IconX,
  Skeleton,
  TokenizedSearch,
} from "@NamelessLiberty/hephaestus"
import type { SearchTokenPill } from "@NamelessLiberty/hephaestus"
import { useAkaromiI18n } from "../../i18n"
import { combineSearchFilters, filterCiphersBySearch, VAULT_SEARCH_TOKENS } from "../../vault/search"
import { sortCiphers } from "../../vault/sort"
import { SORT_OPTIONS } from "../../vault/types"
import type { DecryptedCipher, VaultItemSubtype } from "../../vault/types"
import { CipherDetailView } from "./CipherDetailView"
import { CipherEditorModal } from "./CipherEditorModal"
import { useVault } from "./VaultContext"
import { VaultUnlockView } from "./VaultUnlockView"

export type VaultFilter = "all" | "favorites" | "logins" | "notes" | "cards" | "ssh" | "identities" | "trash"

function itemIcon(subtype: VaultItemSubtype) {
  switch (subtype) {
    case "note":
      return <IconNote className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    case "card":
      return <IconCreditCard className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    case "ssh":
      return <IconTerminal2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    case "identity":
      return <IconId className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    default:
      return <IconKey className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  }
}

export function VaultWorkspace({ filter = "all" }: { filter?: VaultFilter }) {
  const { t } = useAkaromiI18n()
  const vault = useVault()

  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())
  const [selectMode, setSelectMode] = React.useState(false)
  const [batchBusy, setBatchBusy] = React.useState(false)
  const [searchPills, setSearchPills] = React.useState<SearchTokenPill[]>([])
  const [searchText, setSearchText] = React.useState("")
  const [editorOpen, setEditorOpen] = React.useState(false)
  const [editingCipher, setEditingCipher] = React.useState<DecryptedCipher | null>(null)
  const [createSubtype, setCreateSubtype] = React.useState<VaultItemSubtype | null>(null)
  const lastClickedItemRef = React.useRef<HTMLButtonElement | null>(null)
  const prevUserIdRef = React.useRef<string | null>(vault.userId)

  React.useEffect(() => {
    if (!vault.isUnlocked || prevUserIdRef.current !== vault.userId) {
      setEditingCipher(null)
      setEditorOpen(false)
      setCreateSubtype(null)
      setSelectedId(null)
      setSelectedIds(new Set())
      setSelectMode(false)
      setSearchPills([])
      setSearchText("")
      setBatchBusy(false)
      lastClickedItemRef.current = null
    }
    prevUserIdRef.current = vault.userId
  }, [vault.isUnlocked, vault.userId])

  const filteredItems = React.useMemo(() => {
    const byBucket = vault.ciphers.filter((c) => {
      if (filter === "trash") return c.deletedAt !== null
      if (c.deletedAt !== null) return false
      if (filter === "favorites") return c.favorite
      if (filter === "logins") return c.data.itemType === "login"
      if (filter === "notes") return c.data.itemType === "note"
      if (filter === "cards") return c.data.itemType === "card"
      if (filter === "ssh") return c.data.itemType === "ssh"
      if (filter === "identities") return c.data.itemType === "identity"
      return true
    })
    const parsedSearch = combineSearchFilters(searchPills, searchText)
    const matched = filterCiphersBySearch(byBucket, parsedSearch)
    return sortCiphers(matched, vault.sortOption)
  }, [vault.ciphers, filter, searchPills, searchText, vault.sortOption])

  const selectedCipher = React.useMemo(
    () => filteredItems.find((c) => c.id === selectedId) ?? vault.ciphers.find((c) => c.id === selectedId) ?? null,
    [filteredItems, vault.ciphers, selectedId]
  )

  if (!vault.isUnlocked) {
    return <VaultUnlockView />
  }

  const defaultSubtype: VaultItemSubtype =
    filter === "notes" ? "note" : filter === "cards" ? "card" : filter === "ssh" ? "ssh" : filter === "identities" ? "identity" : "login"

  const toggleChecked = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const clearSelection = () => {
    setSelectedIds(new Set())
    setSelectMode(false)
  }

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredItems.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(filteredItems.map((i) => i.id)))
    }
  }

  const handleBatchDelete = async () => {
    if (selectedIds.size === 0) return
    setBatchBusy(true)
    const ids = [...selectedIds]
    await vault.batchDelete(ids, filter === "trash")
    if (selectedId && ids.includes(selectedId)) setSelectedId(null)
    clearSelection()
    setBatchBusy(false)
  }

  const handleBatchRestore = async () => {
    if (selectedIds.size === 0) return
    setBatchBusy(true)
    await vault.batchRestore([...selectedIds])
    clearSelection()
    setBatchBusy(false)
  }

  const handleBatchFavorite = async () => {
    if (selectedIds.size === 0) return
    setBatchBusy(true)
    const selectedItems = filteredItems.filter((i) => selectedIds.has(i.id))
    const allFav = selectedItems.length > 0 && selectedItems.every((i) => i.favorite)
    await vault.batchSetFavorite([...selectedIds], !allFav)
    clearSelection()
    setBatchBusy(false)
  }

  const openCreate = (subtype: VaultItemSubtype = defaultSubtype) => {
    setEditingCipher(null)
    setCreateSubtype(subtype)
    setEditorOpen(true)
  }

  const openEdit = (cipher: DecryptedCipher) => {
    setEditingCipher(cipher)
    setCreateSubtype(null)
    setEditorOpen(true)
  }

  const activeSortLabel = SORT_OPTIONS.find((s) => s.value === vault.sortOption)?.defaultLabel ?? "Title (A → Z)"

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 md:px-4">
      <div className="min-w-48 flex-1">
        <TokenizedSearch
          tokens={VAULT_SEARCH_TOKENS}
          pills={searchPills}
          onPillsChange={setSearchPills}
          text={searchText}
          onTextChange={setSearchText}
          placeholder={t("vault.searchPlaceholder")}
          ariaLabel="Search vault items"
        />
      </div>

      <Dropdown>
        <DropdownTrigger variant="outline" size="s">
          <IconArrowsSort className="size-4" aria-hidden="true" />
          <span className="hidden sm:inline">{activeSortLabel}</span>
        </DropdownTrigger>
        <DropdownContent align="end" className="w-64">
          {SORT_OPTIONS.map((opt) => (
            <DropdownItem key={opt.value} onClick={() => vault.setSortOption(opt.value)} className="justify-between gap-2">
              <span>{t(opt.labelKey)}</span>
              {vault.sortOption === opt.value && <IconCheck className="size-4 text-primary" aria-hidden="true" />}
            </DropdownItem>
          ))}
        </DropdownContent>
      </Dropdown>

      <Button
        type="button"
        variant={selectMode ? "primary" : "ghost"}
        size="s"
        aria-pressed={selectMode}
        onClick={() => {
          if (selectMode) clearSelection()
          else setSelectMode(true)
        }}
      >
        <IconCheck className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">{selectMode ? "Done" : "Select"}</span>
      </Button>

      <Button type="button" variant="ghost" size="s" iconOnly aria-label="Refresh vault" onClick={() => void vault.refreshVault()}>
        <IconRefresh className="size-4" aria-hidden="true" />
      </Button>

      <Button type="button" variant="ghost" size="s" iconOnly aria-label={t("vault.lockVault")} onClick={() => vault.lockVault(true)}>
        <IconLock className="size-4" aria-hidden="true" />
      </Button>

      {filter === "trash" ? (
        <Button type="button" variant="destructive" size="s" disabled={filteredItems.length === 0} onClick={() => void vault.emptyTrash()}>
          <IconTrash className="size-4" aria-hidden="true" />
          {t("vault.emptyTrash")}
        </Button>
      ) : (
        <Dropdown>
          <DropdownTrigger size="s">
            <IconPlus className="size-4" aria-hidden="true" />
            <span>{t("vault.newItem")}</span>
          </DropdownTrigger>
          <DropdownContent align="end" className="w-48">
            <DropdownItem onClick={() => openCreate("login")}>
              <IconKey className="size-4" aria-hidden="true" />
              <span>Login</span>
            </DropdownItem>
            <DropdownItem onClick={() => openCreate("note")}>
              <IconNote className="size-4" aria-hidden="true" />
              <span>Secure note</span>
            </DropdownItem>
            <DropdownItem onClick={() => openCreate("card")}>
              <IconCreditCard className="size-4" aria-hidden="true" />
              <span>Credit card</span>
            </DropdownItem>
            <DropdownItem onClick={() => openCreate("ssh")}>
              <IconTerminal2 className="size-4" aria-hidden="true" />
              <span>SSH key</span>
            </DropdownItem>
            <DropdownItem onClick={() => openCreate("identity")}>
              <IconId className="size-4" aria-hidden="true" />
              <span>Identity</span>
            </DropdownItem>
            <DropdownItem onClick={() => openCreate("other")}>
              <IconShieldLock className="size-4" aria-hidden="true" />
              <span>Other</span>
            </DropdownItem>
          </DropdownContent>
        </Dropdown>
      )}
    </div>
  )

  const masterPane = vault.isLoading ? (
    <div className="space-y-2 p-3" role="status" aria-busy="true" aria-label={t("vault.loading")}>
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full rounded-lg" />
      ))}
    </div>
  ) : vault.error ? (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
      <p className="text-sm font-medium text-destructive">{t("vault.errorTitle")}</p>
      <p className="text-xs text-muted-foreground">{vault.error}</p>
      <Button type="button" variant="outline" size="s" onClick={() => void vault.refreshVault()}>
        {t("vault.retry")}
      </Button>
    </div>
  ) : filteredItems.length === 0 ? (
    <div className="flex flex-1 items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t("vault.emptyTitle")}</EmptyTitle>
          <EmptyDescription>{t("vault.emptyDescription")}</EmptyDescription>
        </EmptyHeader>
        {filter !== "trash" && (
          <Button type="button" size="s" onClick={() => openCreate(defaultSubtype)}>
            <IconPlus className="size-4" aria-hidden="true" />
            {t("vault.newItem")}
          </Button>
        )}
      </Empty>
    </div>
  ) : (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {(selectMode || selectedIds.size > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <Checkbox
              checked={filteredItems.length > 0 && selectedIds.size === filteredItems.length}
              onCheckedChange={toggleSelectAll}
              aria-label="Select all items"
            />
            <span className="font-medium">{selectedIds.size} selected</span>
          </div>
          <div className="flex items-center gap-1">
            {filter === "trash" ? (
              <>
                <Button type="button" variant="outline" size="xs" disabled={selectedIds.size === 0 || batchBusy} onClick={() => void handleBatchRestore()}>
                  <IconRestore className="size-3.5" aria-hidden="true" />
                  Restore
                </Button>
                <Button type="button" variant="destructive" size="xs" disabled={selectedIds.size === 0 || batchBusy} onClick={() => void handleBatchDelete()}>
                  <IconTrash className="size-3.5" aria-hidden="true" />
                  Delete
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outline" size="xs" disabled={selectedIds.size === 0 || batchBusy} onClick={() => void handleBatchFavorite()}>
                  <IconStar className="size-3.5" aria-hidden="true" />
                  Favorite
                </Button>
                <Button type="button" variant="destructive" size="xs" disabled={selectedIds.size === 0 || batchBusy} onClick={() => void handleBatchDelete()}>
                  <IconTrash className="size-3.5" aria-hidden="true" />
                  Delete
                </Button>
              </>
            )}
            <Button type="button" variant="ghost" size="xs" iconOnly aria-label="Clear selection" onClick={clearSelection}>
              <IconX className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
      <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2" role="listbox" aria-label="Vault items">
        {filteredItems.map((item) => {
          const isSelected = item.id === selectedId
          const isChecked = selectedIds.has(item.id)
          const subtitle =
            item.data.itemType === "login"
              ? item.data.username || item.data.email || item.data.uris[0]?.uri || ""
              : item.data.itemType === "card"
                ? item.data.cardHolder
                : item.data.itemType === "identity"
                  ? item.data.email || item.data.fullName
                  : item.data.itemType === "ssh"
                    ? item.data.fingerprint
                    : ""
          return (
            <li key={item.id} className="group flex items-center gap-1.5">
              {(selectMode || selectedIds.size > 0) && (
                <div className="ps-1.5">
                  <Checkbox
                    checked={isChecked}
                    onCheckedChange={() => toggleChecked(item.id)}
                    aria-label={`Select ${item.title}`}
                  />
                </div>
              )}
              <button
                ref={isSelected ? lastClickedItemRef : undefined}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={(e) => {
                  if (selectMode) {
                    toggleChecked(item.id)
                    return
                  }
                  lastClickedItemRef.current = e.currentTarget
                  setSelectedId(item.id)
                }}
                className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2.5 text-start transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                  isSelected && !selectMode ? "bg-accent text-foreground" : isChecked ? "bg-accent/70 text-foreground" : "text-foreground"
                }`}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/60">
                  {itemIcon(item.data.itemType)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{item.title}</span>
                    {item.favorite && <IconStarFilled className="size-3 shrink-0 text-warning" aria-label="Favorite" />}
                  </div>
                  {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
                </div>
                {item.data.itemType === "login" && item.data.totp && (
                  <Badge variant="outline" className="shrink-0">2FA</Badge>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )

  const detailPane = selectedCipher ? (
    <CipherDetailView
      cipher={selectedCipher}
      maskStyle={vault.preferences.maskStyle}
      fixedMaskLength={vault.preferences.fixedMaskLength}
      onEdit={() => openEdit(selectedCipher)}
      onToggleFavorite={() => void vault.toggleFavorite(selectedCipher.id)}
      onDelete={(permanent) => {
        void vault.deleteCipher(selectedCipher.id, permanent).then((ok) => {
          if (ok && (permanent || filter !== "trash")) setSelectedId(null)
        })
      }}
      onRestore={() => {
        void vault.restoreCipher(selectedCipher.id).then((ok) => {
          if (ok && filter === "trash") setSelectedId(null)
        })
      }}
      onCopy={(text, label, durationMs) => {
        vault.markUsed(selectedCipher.id)
        void vault.copySensitiveText(text, label, durationMs)
      }}
    />
  ) : null

  const emptyState = (
    <div className="flex h-full flex-1 items-center justify-center p-6">
      <Empty>
        <IconShieldLock className="size-10 text-muted-foreground" aria-hidden="true" />
        <EmptyHeader>
          <EmptyTitle>{t("vault.selectPromptTitle")}</EmptyTitle>
          <EmptyDescription>{t("vault.selectPromptDescription")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  )

  return (
    <div className="flex h-dvh max-h-dvh min-h-0 w-full flex-col overflow-hidden">
      <DualPaneLayout
        toolbar={toolbar}
        master={masterPane}
        detail={detailPane}
        emptyState={emptyState}
        hasSelection={Boolean(selectedCipher)}
        onBack={() => setSelectedId(null)}
        backLabel={t("vault.backToList")}
        mobileDetailTitle={selectedCipher?.title}
        storageKey="akaromi:vault-split-ratio"
        returnFocusRef={lastClickedItemRef}
        className="min-h-0 w-full flex-1"
      />

      <CipherEditorModal
        open={editorOpen}
        onOpenChange={setEditorOpen}
        initialCipher={editingCipher}
        defaultSubtype={createSubtype ?? defaultSubtype}
        maskStyle={vault.preferences.maskStyle}
        fixedMaskLength={vault.preferences.fixedMaskLength}
        onCopy={(text, label) => void vault.copySensitiveText(text, label)}
        onSave={async (input) => {
          if (editingCipher) {
            await vault.updateCipher(editingCipher.id, input)
          } else {
            const created = await vault.createCipher(input)
            if (created) setSelectedId(created.id)
          }
        }}
      />
    </div>
  )
}
