"use client"

import { Suspense } from "react"
import { useParams } from "next/navigation"
import { VaultGate } from "../../../../components/VaultGate"
import { ReportsWorkspace, type ReportTab } from "../../../../components/ReportsWorkspace"

const VALID_TABS = new Set<ReportTab>(["overview", "weak", "reused", "no-2fa", "no-passkey", "breach"])

function ReportsTabInner() {
  const params = useParams<{ report: string }>()
  const raw = (params?.report ?? "overview").toLowerCase() as ReportTab
  const tab: ReportTab = VALID_TABS.has(raw) ? raw : "overview"

  return (
    <VaultGate>
      <ReportsWorkspace initialTab={tab} />
    </VaultGate>
  )
}

export default function ReportsTabPage() {
  return (
    <Suspense>
      <ReportsTabInner />
    </Suspense>
  )
}
