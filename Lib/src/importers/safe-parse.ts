export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024 // 25 MB
export const MAX_IMPORT_ROWS = 10_000
export const MAX_STRING_LEN = 128 * 1024

export function stripOuterBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

export function clampString(val: unknown, max = MAX_STRING_LEN): string {
  if (val === null || val === undefined) return ""
  const s = typeof val === "string" ? val : String(val)
  return s.length > max ? s.slice(0, max) : s
}

export function safeJsonParse<T>(text: string): T {
  const cleaned = stripOuterBom(text).trim()
  if (cleaned.length > MAX_IMPORT_FILE_BYTES) {
    throw new Error("JSON file exceeds maximum allowed size (25 MB).")
  }
  return JSON.parse(cleaned, (key, value) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return undefined
    }
    return value
  }) as T
}

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const cleaned = stripOuterBom(text)
  const records: string[][] = []
  let current: string[] = []
  let field = ""
  let inQuotes = false

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!
    const next = cleaned[i + 1]

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ",") {
      current.push(field)
      field = ""
    } else if (ch === "\r" && next === "\n") {
      current.push(field)
      field = ""
      records.push(current)
      current = []
      i++
      if (records.length > MAX_IMPORT_ROWS + 1) break
    } else if (ch === "\n" || ch === "\r") {
      current.push(field)
      field = ""
      records.push(current)
      current = []
      if (records.length > MAX_IMPORT_ROWS + 1) break
    } else {
      field += ch
    }
  }
  if (field.length > 0 || current.length > 0) {
    current.push(field)
    records.push(current)
  }

  const nonEmpty = records.filter((r) => r.some((c) => c.trim().length > 0))
  if (nonEmpty.length === 0) return { headers: [], rows: [] }

  const headers = nonEmpty[0]!.map((h) => h.trim().toLowerCase())
  const rows: Record<string, string>[] = []
  for (let r = 1; r < nonEmpty.length && rows.length < MAX_IMPORT_ROWS; r++) {
    const cells = nonEmpty[r]!
    const obj: Record<string, string> = {}
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c]
      if (h) obj[h] = cells[c] ?? ""
    }
    rows.push(obj)
  }

  return { headers, rows }
}
