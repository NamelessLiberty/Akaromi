import { EXPORT_FORMAT_ENCRYPTED, EXPORT_FORMAT_UNENCRYPTED } from "../../crypto/export-envelope"
import {
  parse1PasswordCsv,
  parse1PuxArchive,
  parseAkaromiJson,
  parseAppleCsv,
  parseBitwardenCsv,
  parseBitwardenJson,
  parseGoogleCsv,
  parseIrisJson,
  parseLastPassCsv,
  parseNordPassCsv,
  parseProtonPassCsv,
  parseProtonPassJson,
} from "./parsers"
import type { ImportedItemDraft, ImportSource } from "./parsers"
import { MAX_IMPORT_FILE_BYTES, safeJsonParse, stripOuterBom } from "./safe-parse"

export type { ImportedItemDraft, ImportSource } from "./parsers"

export function detectImportSource(fileName: string, content: string): Exclude<ImportSource, "auto"> {
  const lowerName = fileName.toLowerCase()
  if (lowerName.endsWith(".1pux")) return "1password"

  const trimmed = stripOuterBom(content).trim()
  if (trimmed.startsWith("{")) {
    try {
      const obj = safeJsonParse<Record<string, unknown>>(trimmed)
      if (obj.format === EXPORT_FORMAT_UNENCRYPTED || obj.format === EXPORT_FORMAT_ENCRYPTED) return "akaromi"
      if (obj.exportDate && Array.isArray(obj.items)) return "iris"
      if (obj.vaults && typeof obj.vaults === "object") return "proton"
      if (Array.isArray(obj.items)) return "bitwarden"
    } catch {
      // Fallback below
    }
  }

  const firstLine = (trimmed.split(/\r?\n/)[0] ?? "").toLowerCase()
  if (firstLine.includes("login_uri") || firstLine.includes("login_username")) return "bitwarden"
  if (firstLine.includes("extra") && firstLine.includes("grouping")) return "lastpass"
  if (firstLine.includes("cardholdername") || firstLine.includes("expirydate")) return "nordpass"
  if (firstLine.includes("otpauth") && firstLine.includes("title")) return "apple"
  if (firstLine.includes("totpuri") || (firstLine.includes("vault") && firstLine.includes("note"))) return "proton"
  if (firstLine.includes("title") && firstLine.includes("username") && firstLine.includes("password")) return "1password"
  return "google"
}

export interface ParseImportResult {
  detectedSource: Exclude<ImportSource, "auto">
  items: ImportedItemDraft[]
  countsByType: Record<string, number>
}

export async function parseImportInput(input: {
  fileName: string
  textContent?: string
  binaryContent?: Uint8Array
  source?: ImportSource
  passphrase?: string
}): Promise<ParseImportResult> {
  if (input.binaryContent && input.binaryContent.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error("Import file exceeds maximum allowed size (25 MB).")
  }
  if (input.textContent && input.textContent.length > MAX_IMPORT_FILE_BYTES) {
    throw new Error("Import file exceeds maximum allowed size (25 MB).")
  }

  const lowerName = input.fileName.toLowerCase()
  const is1Pux = lowerName.endsWith(".1pux")
  const text = input.textContent ?? ""
  const resolvedSource: Exclude<ImportSource, "auto"> =
    input.source && input.source !== "auto" ? input.source : detectImportSource(input.fileName, text)

  let items: ImportedItemDraft[] = []

  if (is1Pux) {
    if (!input.binaryContent) throw new Error("Binary content is required to parse .1pux archives.")
    items = parse1PuxArchive(input.binaryContent)
  } else {
    const isJson = stripOuterBom(text).trim().startsWith("{")
    switch (resolvedSource) {
      case "akaromi":
        items = await parseAkaromiJson(text, input.passphrase)
        break
      case "iris":
        items = parseIrisJson(text)
        break
      case "bitwarden":
        items = isJson ? parseBitwardenJson(text) : parseBitwardenCsv(text)
        break
      case "proton":
        items = isJson ? parseProtonPassJson(text) : parseProtonPassCsv(text)
        break
      case "google":
        items = parseGoogleCsv(text)
        break
      case "apple":
        items = parseAppleCsv(text)
        break
      case "nordpass":
        items = parseNordPassCsv(text)
        break
      case "1password":
        items = parse1PasswordCsv(text)
        break
      case "lastpass":
        items = parseLastPassCsv(text)
        break
    }
  }

  const countsByType: Record<string, number> = {}
  for (const item of items) {
    const k = item.data.itemType
    countsByType[k] = (countsByType[k] ?? 0) + 1
  }

  return {
    detectedSource: resolvedSource,
    items,
    countsByType,
  }
}
