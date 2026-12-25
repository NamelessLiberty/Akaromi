"use client"

import * as React from "react"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@NamelessLiberty/hephaestus"
import { PassphraseGeneratorTool } from "../tools/PassphraseGeneratorTool"
import { PasswordGeneratorTool } from "../tools/PasswordGeneratorTool"

export interface GeneratorModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onApply: (value: string) => void
}

export function GeneratorModal({ open, onOpenChange, onApply }: GeneratorModalProps) {
  const [mode, setMode] = React.useState<"password" | "passphrase">("password")

  const handleApply = (value: string) => {
    onApply(value)
    onOpenChange(false)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        size="l"
        className="flex h-full w-full max-w-none flex-col overflow-hidden sm:max-w-none md:w-[40vw] md:max-w-[40vw]"
      >
        <SheetHeader className="shrink-0 border-b border-border px-5 py-4">
          <SheetTitle>Generate Secret</SheetTitle>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <Tabs value={mode} onValueChange={(v) => setMode(v as "password" | "passphrase")} className="flex flex-col gap-4">
            <TabsList className="w-full">
              <TabsTrigger value="password" className="flex-1">Password</TabsTrigger>
              <TabsTrigger value="passphrase" className="flex-1">Passphrase</TabsTrigger>
            </TabsList>
            <TabsContent value="password">
              <PasswordGeneratorTool compact onApply={handleApply} />
            </TabsContent>
            <TabsContent value="passphrase">
              <PassphraseGeneratorTool compact onApply={handleApply} />
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  )
}
