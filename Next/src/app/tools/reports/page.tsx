import { VaultGate } from "../../../components/VaultGate"
import { ReportsWorkspace } from "../../../components/ReportsWorkspace"

export default function ReportsOverviewPage() {
  return (
    <VaultGate>
      <ReportsWorkspace initialTab="overview" />
    </VaultGate>
  )
}
