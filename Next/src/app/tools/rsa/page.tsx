import type { Metadata } from "next"
import { RsaKeyGenTool } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Tools > RSA Key Gen",
}

export default function RsaToolPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <RsaKeyGenTool />
    </div>
  )
}
