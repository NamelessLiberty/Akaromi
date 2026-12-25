import type { Metadata } from "next"
import { HashTool } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Tools > Hash & HMAC",
}

export default function HashToolPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <HashTool />
    </div>
  )
}
