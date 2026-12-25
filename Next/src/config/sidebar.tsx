import type { AppSidebarConfig } from "@NamelessLiberty/hephaestus"
import {
  IconAtom,
  IconCertificate,
  IconCode,
  IconCreditCard,
  IconDice,
  IconHash,
  IconId,
  IconKey,
  IconLock,
  IconNote,
  IconShieldLock,
  IconStar,
  IconTerminal2,
  IconTrash,
  IconTypography,
} from "@NamelessLiberty/hephaestus/icons"

export const sidebarConfig: AppSidebarConfig = [
  {
    section: "Vault",
    dataKey: "vault-section",
    items: [
      { label: "All items", dataKey: "vault-all", href: "/vault", icon: <IconShieldLock className="size-4" /> },
      { label: "Favorites", dataKey: "vault-favorites", href: "/vault/favorites", icon: <IconStar className="size-4" /> },
      { label: "Logins", dataKey: "vault-logins", href: "/vault/logins", icon: <IconKey className="size-4" /> },
      { label: "Notes", dataKey: "vault-notes", href: "/vault/notes", icon: <IconNote className="size-4" /> },
      { label: "Credit cards", dataKey: "vault-cards", href: "/vault/cards", icon: <IconCreditCard className="size-4" /> },
      { label: "SSH keys", dataKey: "vault-ssh", href: "/vault/ssh", icon: <IconTerminal2 className="size-4" /> },
      { label: "Identities", dataKey: "vault-identities", href: "/vault/identities", icon: <IconId className="size-4" /> },
      { label: "Trash", dataKey: "vault-trash", href: "/vault/trash", icon: <IconTrash className="size-4" /> },
    ],
  },
  {
    section: "Tools",
    dataKey: "tools-section",
    items: [
      { label: "Password generator", dataKey: "tool-password", href: "/tools/password", icon: <IconDice className="size-4" /> },
      { label: "Passphrase generator", dataKey: "tool-passphrase", href: "/tools/passphrase", icon: <IconTypography className="size-4" /> },
      { label: "Base64 encode/decode", dataKey: "tool-base64", href: "/tools/base64", icon: <IconCode className="size-4" /> },
      { label: "RSA key gen", dataKey: "tool-rsa", href: "/tools/rsa", icon: <IconCertificate className="size-4" /> },
      { label: "PQE key gen", dataKey: "tool-pqe", href: "/tools/pqe", icon: <IconAtom className="size-4" /> },
      { label: "OpenSSL", dataKey: "tool-openssl", href: "/tools/openssl", icon: <IconLock className="size-4" /> },
      { label: "SSH key gen", dataKey: "tool-ssh", href: "/tools/ssh", icon: <IconTerminal2 className="size-4" /> },
      { label: "Hash & HMAC", dataKey: "tool-hash", href: "/tools/hash", icon: <IconHash className="size-4" /> },
    ],
  },
]
