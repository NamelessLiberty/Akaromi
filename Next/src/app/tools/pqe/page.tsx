import type { Metadata } from "next"
import { PqeKeyGenTool } from "@NamelessLiberty/akaromi-lib"

export const metadata: Metadata = {
  title: "Tools > PQE Key Gen",
}

export default function PqeToolPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PqeKeyGenTool />
    </div>
  )
}
