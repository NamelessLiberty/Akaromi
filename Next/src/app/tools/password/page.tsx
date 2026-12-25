import type { Metadata } from "next"
import { PasswordGeneratorTool } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Tools > Password Generator",
}

export default function PasswordToolPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PasswordGeneratorTool />
    </div>
  )
}
