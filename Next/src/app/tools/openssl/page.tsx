import type { Metadata } from "next"
import { OpenSslTool } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Tools > OpenSSL",
}

export default function OpenSslToolPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <OpenSslTool />
    </div>
  )
}
