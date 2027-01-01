declare const process: { env?: Record<string, string | undefined> }

/**
 * Client-safe metadata allow-listed from root `akaromi.json` and inlined via `NEXT_PUBLIC_APP_CONFIG`.
 */
export interface PublicAppMeta {
  id: string
  name: string
  shortName: string
  version: string
  description: string
  gradient: string
}

const fallbackMeta: PublicAppMeta = {
  id: "akaromi",
  name: "Akaromi",
  shortName: "akr",
  version: "0.1.0",
  description: "Self hosted password manager",
  gradient: "linear-gradient(135deg, #e11d48 0%, #c026d3 34%, #6366f1 72%, #4338ca 100%)",
}

function readAppMeta(): PublicAppMeta {
  const raw = typeof process !== "undefined" ? process.env?.NEXT_PUBLIC_APP_CONFIG : undefined
  if (!raw) return fallbackMeta
  try {
    const parsed = JSON.parse(raw) as Partial<PublicAppMeta>
    // Never let a host app's NEXT_PUBLIC_APP_CONFIG overwrite this sibling library's identity
    if (parsed.id && parsed.id !== fallbackMeta.id) return fallbackMeta
    return {
      id: parsed.id ?? fallbackMeta.id,
      name: parsed.name ?? fallbackMeta.name,
      shortName: parsed.shortName ?? fallbackMeta.shortName,
      version: parsed.version ?? fallbackMeta.version,
      description: parsed.description ?? fallbackMeta.description,
      gradient: parsed.gradient ?? fallbackMeta.gradient,
    }
  } catch {
    return fallbackMeta
  }
}

export const appMeta: PublicAppMeta = readAppMeta()
