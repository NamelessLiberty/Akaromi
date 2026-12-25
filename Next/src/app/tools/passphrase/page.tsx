import type { Metadata } from "next"
import { PassphraseGeneratorTool } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Tools > Passphrase Generator",
}

export default function PassphraseToolPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PassphraseGeneratorTool />
    </div>
  )
}
