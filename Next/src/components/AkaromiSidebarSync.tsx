"use client"

import * as React from "react"
import {
  IconAlertTriangle,
  IconBinary,
  IconCertificate,
  IconCopy,
  IconDice,
  IconFolder,
  IconLock,
  IconPasskey,
  IconRadar,
  IconShieldClock,
  IconTerminal2,
  IconTypography,
  IconUsersGroup,
  IconVault,
  useAppSidebar,
  type AppSidebarConfig,
  type SidebarItemChild,
} from "@NamelessLiberty/hephaestus"
import { useAkaromiVault, useAppI18n, type DecryptedFolder } from "@NamelessLiberty/akaromi-lib"

function buildFolderTree(
  vaultId: string,
  allFolders: readonly DecryptedFolder[],
  parentId: string | null,
  itemCounts: ReadonlyMap<string, number>,
): SidebarItemChild[] {
  const children = allFolders
    .filter((f) => f.vaultId === vaultId && (f.parentId ?? null) === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))

  return children.map((folder) => {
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

export function AkaromiSidebarSync() {
  const { setSidebarConfig } = useAppSidebar()
  const { t } = useAppI18n()
  const { vaults, folders, ciphers, incomingInvites, lifecycle } = useAkaromiVault()

  React.useEffect(() => {
    const vaultItemCounts = new Map<string, number>()
    const folderItemCounts = new Map<string, number>()
    for (const c of ciphers) {
      if (c.deletedAt) continue
      vaultItemCounts.set(c.vaultId, (vaultItemCounts.get(c.vaultId) ?? 0) + 1)
      if (c.folderId) {
        folderItemCounts.set(c.folderId, (folderItemCounts.get(c.folderId) ?? 0) + 1)
      }
    }

    // NO "All Vaults" item per user preference — Personal first, then each custom/shared vault.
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

    const config: AppSidebarConfig = [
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

    setSidebarConfig(config)
  }, [ciphers, folders, incomingInvites.length, lifecycle, setSidebarConfig, t, vaults])

  return null
}
