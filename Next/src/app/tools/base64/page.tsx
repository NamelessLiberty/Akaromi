import type { Metadata } from "next"
import { Base64Tool } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Tools > Base64",
}

export default function Base64ToolPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <Base64Tool />
    </div>
  )
}
