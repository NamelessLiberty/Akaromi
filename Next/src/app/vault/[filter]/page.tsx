import { Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { VaultWorkspace } from "@NamelessLiberty/akaromi-lib"
import type { VaultFilter } from "@NamelessLiberty/akaromi-lib"

const VALID_FILTERS = ["favorites", "logins", "notes", "cards", "ssh", "identities", "trash"] as const
const VALID_FILTER_SET = new Set<string>(VALID_FILTERS)

const FILTER_TITLES: Record<(typeof VALID_FILTERS)[number], string> = {
  favorites: "Vault > Favorites",
  logins: "Vault > Logins",
  notes: "Vault > Notes",
  cards: "Vault > Credit Cards",
  ssh: "Vault > SSH Keys",
  identities: "Vault > Identities",
  trash: "Vault > Trash",
}

export function generateStaticParams() {
  return VALID_FILTERS.map((filter) => ({ filter }))
}

export async function generateMetadata({ params }: { params: Promise<{ filter: string }> }): Promise<Metadata> {
  const { filter } = await params
  const label = FILTER_TITLES[filter as (typeof VALID_FILTERS)[number]]
  return {
    title: label ?? "Vault",
  }
}

async function VaultFilterLoader({ params }: { params: Promise<{ filter: string }> }) {
  const { filter } = await params
  if (!VALID_FILTER_SET.has(filter)) {
    notFound()
  }
  return <VaultWorkspace filter={filter as VaultFilter} />
}

export default function VaultFilterPage({ params }: { params: Promise<{ filter: string }> }) {
  return (
    <Suspense>
      <VaultFilterLoader params={params} />
    </Suspense>
  )
}
