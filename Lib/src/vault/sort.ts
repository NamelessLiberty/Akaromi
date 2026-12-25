import { scorePasswordStrength } from "../crypto/generators"
import { getDefaultPassword } from "./types"
import type { DecryptedCipher, VaultSortOption } from "./types"

const TYPE_ORDER: Record<string, number> = {
  login: 0,
  note: 1,
  card: 2,
  ssh: 3,
  identity: 4,
  other: 5,
}

function compareTitle(a: DecryptedCipher, b: DecryptedCipher): number {
  return a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
}

function toTimestamp(iso: string | null | undefined): number {
  if (!iso) return 0
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : 0
}

function strengthValue(cipher: DecryptedCipher): number {
  const pwd = getDefaultPassword(cipher)
  if (!pwd) return -1
  return scorePasswordStrength(pwd).entropyBits
}

/**
 * Sorts vault items strictly according to the 11 supported sort options.
 */
export function sortCiphers(ciphers: readonly DecryptedCipher[], sortOption: VaultSortOption): DecryptedCipher[] {
  const list = [...ciphers]
  list.sort((a, b) => {
    switch (sortOption) {
      case "title_desc":
        return compareTitle(b, a)
      case "favorites_first": {
        if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
        return compareTitle(a, b)
      }
      case "updated_desc":
        return toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt) || compareTitle(a, b)
      case "updated_asc":
        return toTimestamp(a.updatedAt) - toTimestamp(b.updatedAt) || compareTitle(a, b)
      case "created_desc":
        return toTimestamp(b.createdAt) - toTimestamp(a.createdAt) || compareTitle(a, b)
      case "created_asc":
        return toTimestamp(a.createdAt) - toTimestamp(b.createdAt) || compareTitle(a, b)
      case "recent_used": {
        const diff = toTimestamp(b.lastUsedAt) - toTimestamp(a.lastUsedAt)
        return diff !== 0 ? diff : compareTitle(a, b)
      }
      case "strength_asc": {
        const aHas = a.data.itemType === "login" && getDefaultPassword(a).length > 0
        const bHas = b.data.itemType === "login" && getDefaultPassword(b).length > 0
        if (aHas !== bHas) return aHas ? -1 : 1
        return strengthValue(a) - strengthValue(b) || compareTitle(a, b)
      }
      case "strength_desc": {
        const aHas = a.data.itemType === "login" && getDefaultPassword(a).length > 0
        const bHas = b.data.itemType === "login" && getDefaultPassword(b).length > 0
        if (aHas !== bHas) return aHas ? -1 : 1
        return strengthValue(b) - strengthValue(a) || compareTitle(a, b)
      }
      case "type": {
        const diff = (TYPE_ORDER[a.data.itemType] ?? 99) - (TYPE_ORDER[b.data.itemType] ?? 99)
        return diff !== 0 ? diff : compareTitle(a, b)
      }
      case "title_asc":
      default:
        return compareTitle(a, b)
    }
  })
  return list
}
