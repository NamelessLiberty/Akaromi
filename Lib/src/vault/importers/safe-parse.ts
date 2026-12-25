export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024 // 25 MiB
export const MAX_IMPORT_ROWS = 10_000
export const MAX_IMPORT_COLUMNS = 256
export const MAX_FIELD_LENGTH = 65_536

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"])

/**
 * Parses JSON safely by stripping prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function safeJsonParse<T = unknown>(input: string): T {
  if (input.length > MAX_IMPORT_FILE_BYTES) {
    throw new Error(`Import file exceeds maximum allowed size (${MAX_IMPORT_FILE_BYTES} bytes).`)
  }
  return JSON.parse(input, (key, value) => {
    if (DANGEROUS_KEYS.has(key)) return undefined
    return value
  }) as T
}

export function clampString(value: unknown, maxLen = MAX_FIELD_LENGTH): string {
  if (typeof value !== "string") {
    if (value === null || value === undefined) return ""
    return String(value).slice(0, maxLen)
  }
  return value.length > maxLen ? value.slice(0, maxLen) : value
}

/**
 * Neutralizes any leading spreadsheet formula prefix if user imports CSVs that were previously neutralized,
 * or keeps plain strings bounded safely.
 */
export function stripOuterBom(input: string): string {
  return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
}

/**
 * Bounded RFC-4180 CSV parser returning `{ headers, rows }` with row/field limits.
 */
export function parseCsv(rawInput: string): { headers: string[]; rows: Record<string, string>[] } {
  const input = stripOuterBom(rawInput)
  if (input.length > MAX_IMPORT_FILE_BYTES) {
    throw new Error("CSV file exceeds maximum allowed size (25 MB).")
  }

  const matrix: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    const next = input[i + 1]

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        if (cell.length < MAX_FIELD_LENGTH) cell += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else if (cell.length < MAX_FIELD_LENGTH) {
        cell += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ",") {
      if (row.length >= MAX_IMPORT_COLUMNS - 1) {
        throw new Error(`CSV exceeds maximum allowed column count (${MAX_IMPORT_COLUMNS}).`)
      }
      row.push(cell)
      cell = ""
    } else if (ch === "\r" && next === "\n") {
      row.push(cell)
      if (row.length > MAX_IMPORT_COLUMNS) {
        throw new Error(`CSV exceeds maximum allowed column count (${MAX_IMPORT_COLUMNS}).`)
      }
      matrix.push(row)
      row = []
      cell = ""
      i++
      if (matrix.length > MAX_IMPORT_ROWS + 1) {
        throw new Error(`CSV exceeds maximum allowed row count (${MAX_IMPORT_ROWS}).`)
      }
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell)
      if (row.length > MAX_IMPORT_COLUMNS) {
        throw new Error(`CSV exceeds maximum allowed column count (${MAX_IMPORT_COLUMNS}).`)
      }
      matrix.push(row)
      row = []
      cell = ""
      if (matrix.length > MAX_IMPORT_ROWS + 1) {
        throw new Error(`CSV exceeds maximum allowed row count (${MAX_IMPORT_ROWS}).`)
      }
    } else if (cell.length < MAX_FIELD_LENGTH) {
      cell += ch
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    if (row.length > MAX_IMPORT_COLUMNS) {
      throw new Error(`CSV exceeds maximum allowed column count (${MAX_IMPORT_COLUMNS}).`)
    }
    matrix.push(row)
  }

  if (matrix.length === 0) return { headers: [], rows: [] }
  const headers = matrix[0]!.map((h) => h.trim().toLowerCase())
  const rows: Record<string, string>[] = []

  for (let r = 1; r < matrix.length; r++) {
    const values = matrix[r]!
    if (values.every((v) => v.trim() === "")) continue
    const obj: Record<string, string> = Object.create(null)
    for (let c = 0; c < headers.length; c++) {
      const header = headers[c]
      if (!header || DANGEROUS_KEYS.has(header)) continue
      obj[header] = values[c] ?? ""
    }
    rows.push(obj)
  }

  return { headers, rows }
}
