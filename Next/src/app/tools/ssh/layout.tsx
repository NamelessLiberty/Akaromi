import type { Metadata } from "next"
import type { ReactNode } from "react"

export const metadata: Metadata = {
  title: "Tools > SSH Key Gen",
}

export default function SshToolLayout({ children }: { children: ReactNode }) {
  return children
}
