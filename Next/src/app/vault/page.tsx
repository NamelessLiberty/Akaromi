import { Suspense } from "react"
import { VaultGate } from "../../components/VaultGate"
import { VaultWorkspace } from "../../components/VaultWorkspace"

export default function VaultPage() {
  return (
    <VaultGate>
      <Suspense>
        <VaultWorkspace />
      </Suspense>
    </VaultGate>
  )
}
