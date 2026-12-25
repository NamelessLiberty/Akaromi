import type { Metadata } from "next"
import { VaultWorkspace } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Vault",
}

export default function VaultAllPage() {
  return <VaultWorkspace filter="all" />
}
