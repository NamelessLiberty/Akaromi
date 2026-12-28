import { unzipSync } from "fflate"
import { generateId } from "../crypto/bytes"
import {
  decryptAkaromiExport,
  EXPORT_FORMAT_ENCRYPTED,
  EXPORT_FORMAT_UNENCRYPTED,
} from "../crypto/export-envelope"
import type { StoredPasskeyRecord } from "../crypto/fido2-passkey"
import { parseOtpAuthUri } from "../crypto/totp"
import type {
  CustomField,
  DecryptedCipherData,
  DecryptedLoginData,
  LoginUri,
  UriMatchMode,
  VaultCipherType,
} from "../types"
import { clampString, MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS, parseCsv, safeJsonParse } from "./safe-parse"

export type ImportSource =
  | "auto"
  | "iris"
  | "bitwarden"
  | "proton"
  | "google"
  | "apple"
  | "nordpass"
  | "1password"
  | "lastpass"
  | "akaromi"

export interface ImportedFolderDraft {
  sourceId?: string
  name: string
  parentSourceId?: string | null
}

export interface ImportedItemDraft {
  source: Exclude<ImportSource, "auto">
  type: VaultCipherType
  title: string
  folderName?: string
  favorite: boolean
  data: DecryptedCipherData
}

export interface ParsedImportBundle {
  detectedSource: Exclude<ImportSource, "auto">
  folders: ImportedFolderDraft[]
  items: ImportedItemDraft[]
  countsByType: Record<string, number>
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val)
}

function asArray(val: unknown): Record<string, unknown>[] {
  if (!Array.isArray(val)) return []
  return val.slice(0, MAX_IMPORT_ROWS).filter(isPlainObject)
}

function mapUriMatch(raw: unknown): UriMatchMode {
  if (raw === 0 || raw === "BASE_DOMAIN") return "BASE_DOMAIN"
  if (raw === 1 || raw === "HOST") return "HOST"
  if (raw === 2 || raw === "STARTS_WITH") return "STARTS_WITH"
  if (raw === 3 || raw === "EXACT") return "EXACT"
  if (raw === 4 || raw === "REGULAR_EXPRESSION") return "REGULAR_EXPRESSION"
  if (raw === 5 || raw === "NEVER") return "NEVER"
  return "HOST"
}

function makeUri(raw: string, match: UriMatchMode = "HOST"): LoginUri | null {
  const uri = clampString(raw).trim()
  if (!uri) return null
  return { id: generateId("uri"), uri, match }
}

function makeLoginDraft(
  source: Exclude<ImportSource, "auto">,
  opts: {
    title: string
    folderName?: string
    username?: string
    email?: string
    password?: string
    uris?: LoginUri[]
    totp?: string
    passkeys?: StoredPasskeyRecord[]
    notes?: string
    favorite?: boolean
    customFields?: CustomField[]
  },
): ImportedItemDraft {
  const totp = opts.totp ? parseOtpAuthUri(opts.totp) ?? undefined : undefined
  const data: DecryptedLoginData = {
    itemType: "login",
    username: clampString(opts.username ?? opts.email ?? "").trim(),
    ...(opts.email?.trim() ? { email: clampString(opts.email).trim() } : {}),
    password: clampString(opts.password ?? ""),
    uris: opts.uris ?? [],
    ...(totp ? { totp } : {}),
    ...(opts.passkeys && opts.passkeys.length > 0 ? { passkeys: opts.passkeys } : {}),
    ...(opts.notes ? { notes: clampString(opts.notes) } : {}),
    ...(opts.customFields && opts.customFields.length > 0 ? { customFields: opts.customFields } : {}),
  }
  return {
    source,
    type: "LOGIN",
    title: clampString(opts.title).trim() || data.uris[0]?.uri || "Imported Login",
    ...(opts.folderName ? { folderName: opts.folderName } : {}),
    favorite: Boolean(opts.favorite),
    data,
  }
}

export function detectImportSource(fileName: string, content: string): Exclude<ImportSource, "auto"> {
  const lower = fileName.toLowerCase()
  if (lower.endsWith(".1pux")) return "1password"

  const trimmed = content.replace(/^\uFEFF/, "").trim()
  if (trimmed.startsWith("{")) {
    try {
      const obj = safeJsonParse<Record<string, unknown>>(trimmed)
      if (obj.format === EXPORT_FORMAT_ENCRYPTED || obj.format === EXPORT_FORMAT_UNENCRYPTED) return "akaromi"
      if (obj.exportDate && Array.isArray(obj.items)) return "iris"
      if (obj.vaults && typeof obj.vaults === "object") return "proton"
      if (Array.isArray(obj.items)) return "bitwarden"
    } catch {
      // fall through
    }
  }

  const first = (trimmed.split(/\r?\n/)[0] ?? "").toLowerCase()
  if (first.includes("login_uri") || first.includes("login_username")) return "bitwarden"
  if (first.includes("extra") && first.includes("grouping")) return "lastpass"
  if (first.includes("cardholdername") || first.includes("expirydate")) return "nordpass"
  if (first.includes("otpauth") && first.includes("title")) return "apple"
  if (first.includes("totpuri") || (first.includes("vault") && first.includes("note"))) return "proton"
  if (first.includes("title") && first.includes("username") && first.includes("password")) return "1password"
  return "google"
}

export function parseIrisJson(text: string): { folders: ImportedFolderDraft[]; items: ImportedItemDraft[] } {
  const doc = safeJsonParse<Record<string, unknown>>(text)
  const folders: ImportedFolderDraft[] = asArray(doc.folders).map((f) => ({
    sourceId: clampString(f.id) || undefined,
    name: clampString(f.name).trim() || "Folder",
    parentSourceId: f.parentId ? clampString(f.parentId) : null,
  }))
  const folderById = new Map(folders.filter((f) => f.sourceId).map((f) => [f.sourceId!, f.name]))

  const items: ImportedItemDraft[] = []
  for (const item of asArray(doc.items)) {
    const title = clampString(item.title ?? item.name).trim() || "Imported Item"
    const favorite = Boolean(item.favorite)
    const rawType = clampString(item.type).toUpperCase()
    const folderId = item.folderId ? clampString(item.folderId) : ""
    const folderName = folderById.get(folderId) || undefined
    const d = isPlainObject(item.data) ? item.data : {}
    const notes = clampString(d.notes)
    const customFields: CustomField[] = asArray(d.customFields).map((f) => ({
      id: generateId("cf"),
      name: clampString(f.name) || "Field",
      type: f.isHidden || f.type === "hidden" ? "hidden" : "text",
      value: clampString(f.value),
    }))

    if (rawType === "NOTE" || d.itemType === "note") {
      items.push({ source: "iris", type: "NOTE", title, folderName, favorite, data: { itemType: "note", notes, customFields } })
      continue
    }
    if (rawType === "CARD" || d.itemType === "card") {
      items.push({
        source: "iris",
        type: "CARD",
        title,
        folderName,
        favorite,
        data: {
          itemType: "card",
          cardHolder: clampString(d.cardHolder),
          cardNumber: clampString(d.cardNumber),
          cardExp: clampString(d.cardExp),
          cardCvv: clampString(d.cardCvv),
          cardPin: clampString(d.cardPin) || undefined,
          notes,
          customFields,
        },
      })
      continue
    }
    if (rawType === "SSH_KEY" || rawType === "KEY" || d.itemType === "ssh" || d.itemType === "key") {
      items.push({
        source: "iris",
        type: "KEY",
        title,
        folderName,
        favorite,
        data: {
          itemType: "key",
          keySubtype: clampString(d.keySubtype).toUpperCase() === "RSA" ? "RSA" : "SSH",
          algorithm: clampString(d.keyType ?? d.algorithm) || "ED25519",
          publicKey: clampString(d.publicKey),
          privateKey: clampString(d.privateKey),
          passphrase: clampString(d.passphrase) || undefined,
          fingerprint: clampString(d.fingerprint),
          notes,
          customFields,
        },
      })
      continue
    }
    if (rawType === "IDENTITY" || d.itemType === "identity") {
      items.push({
        source: "iris",
        type: "IDENTITY",
        title,
        folderName,
        favorite,
        data: {
          itemType: "identity",
          fullName: clampString(d.fullName),
          email: clampString(d.email),
          phone: clampString(d.phone),
          address: clampString(d.address),
          company: clampString(d.company) || undefined,
          notes,
          customFields,
        },
      })
      continue
    }

    const uris: LoginUri[] = asArray(d.uris)
      .map((u) => makeUri(clampString(u.uri), mapUriMatch(u.match)))
      .filter((u): u is LoginUri => u !== null)

    const passkeys: StoredPasskeyRecord[] = []
    const rawPasskeys = isPlainObject(d.passkey) ? [d.passkey] : asArray(d.passkeys)
    for (const pk of rawPasskeys) {
      const credentialId = clampString(pk.credentialId)
      const rpId = clampString(pk.rpId)
      if (!credentialId && !rpId) continue
      const privKey = isPlainObject(pk.privateKey) ? (pk.privateKey as unknown as JsonWebKey) : undefined
      passkeys.push({
        credentialId,
        rpId,
        ...(pk.rpName ? { rpName: clampString(pk.rpName) } : {}),
        ...(pk.userName ? { userName: clampString(pk.userName) } : {}),
        ...(pk.userDisplayName ? { userDisplayName: clampString(pk.userDisplayName) } : {}),
        ...(pk.userHandle ? { userHandle: clampString(pk.userHandle) } : {}),
        ...(privKey ? { privateKey: privKey } : {}),
        ...(pk.publicKeySpki || pk.publicKey
          ? { publicKeySpki: clampString(pk.publicKeySpki ?? pk.publicKey) }
          : {}),
        signCount: typeof pk.signCount === "number" ? pk.signCount : 0,
        kind: privKey ? "software-fido2" : "webauthn",
        createdAt: clampString(pk.createdAt) || new Date().toISOString(),
      })
    }

    items.push(
      makeLoginDraft("iris", {
        title,
        folderName,
        username: clampString(d.username),
        email: clampString(d.email),
        password: clampString(d.password),
        uris,
        totp: clampString(d.totpSecret ?? d.totp) || undefined,
        passkeys,
        notes,
        favorite,
        customFields,
      }),
    )
  }

  return { folders, items }
}

export function parseBitwardenJson(text: string): { folders: ImportedFolderDraft[]; items: ImportedItemDraft[] } {
  const doc = safeJsonParse<Record<string, unknown>>(text)
  const folders: ImportedFolderDraft[] = asArray(doc.folders).map((f) => ({
    sourceId: clampString(f.id) || undefined,
    name: clampString(f.name).trim() || "Folder",
  }))
  const folderById = new Map(folders.filter((f) => f.sourceId).map((f) => [f.sourceId!, f.name]))

  const items: ImportedItemDraft[] = []
  for (const item of asArray(doc.items)) {
    const title = clampString(item.name).trim() || "Imported Item"
    const favorite = Boolean(item.favorite)
    const notes = clampString(item.notes)
    const folderName = item.folderId ? folderById.get(clampString(item.folderId)) : undefined
    const typeNum = Number(item.type)
    const customFields: CustomField[] = asArray(item.fields).map((f) => ({
      id: generateId("cf"),
      name: clampString(f.name) || "Field",
      type: Number(f.type) === 1 ? "hidden" : Number(f.type) === 2 ? "boolean" : "text",
      value: clampString(f.value),
    }))

    if (typeNum === 2) {
      items.push({ source: "bitwarden", type: "NOTE", title, folderName, favorite, data: { itemType: "note", notes, customFields } })
    } else if (typeNum === 3 && isPlainObject(item.card)) {
      const c = item.card
      const m = clampString(c.expMonth)
      const y = clampString(c.expYear)
      items.push({
        source: "bitwarden",
        type: "CARD",
        title,
        folderName,
        favorite,
        data: {
          itemType: "card",
          cardHolder: clampString(c.cardholderName),
          cardNumber: clampString(c.number),
          cardExp: m && y ? `${m}/${y}` : m || y,
          cardCvv: clampString(c.code),
          brand: clampString(c.brand) || undefined,
          notes,
          customFields,
        },
      })
    } else if (typeNum === 4 && isPlainObject(item.identity)) {
      const id = item.identity
      const fullName = [clampString(id.firstName), clampString(id.middleName), clampString(id.lastName)].filter(Boolean).join(" ")
      const address = [clampString(id.address1), clampString(id.city), clampString(id.state), clampString(id.postalCode), clampString(id.country)].filter(Boolean).join(", ")
      items.push({
        source: "bitwarden",
        type: "IDENTITY",
        title,
        folderName,
        favorite,
        data: {
          itemType: "identity",
          fullName,
          email: clampString(id.email),
          phone: clampString(id.phone),
          address,
          company: clampString(id.company) || undefined,
          notes,
          customFields,
        },
      })
    } else if (typeNum === 5 && isPlainObject(item.sshKey)) {
      const s = item.sshKey
      items.push({
        source: "bitwarden",
        type: "KEY",
        title,
        folderName,
        favorite,
        data: {
          itemType: "key",
          keySubtype: "SSH",
          algorithm: "ED25519",
          publicKey: clampString(s.publicKey),
          privateKey: clampString(s.privateKey),
          fingerprint: clampString(s.keyFingerprint),
          notes,
          customFields,
        },
      })
    } else {
      const login = isPlainObject(item.login) ? item.login : {}
      const uris = asArray(login.uris)
        .map((u) => makeUri(clampString(u.uri), mapUriMatch(u.match)))
        .filter((u): u is LoginUri => u !== null)
      const passkeys: StoredPasskeyRecord[] = asArray(login.fido2Credentials).map((pk) => ({
        credentialId: clampString(pk.credentialId),
        rpId: clampString(pk.rpId),
        rpName: clampString(pk.rpName) || undefined,
        userName: clampString(pk.userName) || undefined,
        userDisplayName: clampString(pk.userDisplayName) || undefined,
        userHandle: clampString(pk.userHandle) || undefined,
        signCount: Number(pk.counter) || 0,
        kind: "software-fido2",
        createdAt: clampString(pk.creationDate) || new Date().toISOString(),
      }))
      items.push(
        makeLoginDraft("bitwarden", {
          title,
          folderName,
          username: clampString(login.username),
          password: clampString(login.password),
          uris,
          totp: clampString(login.totp) || undefined,
          passkeys,
          notes,
          favorite,
          customFields,
        }),
      )
    }
  }
  return { folders, items }
}

export function parseProtonPassJson(text: string): { folders: ImportedFolderDraft[]; items: ImportedItemDraft[] } {
  const doc = safeJsonParse<Record<string, unknown>>(text)
  const folders: ImportedFolderDraft[] = []
  const items: ImportedItemDraft[] = []

  const vaults = isPlainObject(doc.vaults) ? Object.values(doc.vaults).filter(isPlainObject) : []
  const processItems = (rawItems: Record<string, unknown>[], folderName?: string) => {
    for (const item of rawItems) {
      const dataObj = isPlainObject(item.data) ? item.data : item
      const meta = isPlainObject(dataObj.metadata) ? dataObj.metadata : {}
      const content = isPlainObject(dataObj.content) ? dataObj.content : {}
      const title = clampString(meta.name) || "Proton Item"
      const notes = clampString(meta.note)
      const t = clampString(dataObj.type).toLowerCase()
      const favorite = Boolean(item.pinned)
      if (t === "note") {
        items.push({ source: "proton", type: "NOTE", title, folderName, favorite, data: { itemType: "note", notes } })
      } else if (t === "creditcard") {
        items.push({
          source: "proton",
          type: "CARD",
          title,
          folderName,
          favorite,
          data: {
            itemType: "card",
            cardHolder: clampString(content.cardholderName),
            cardNumber: clampString(content.number),
            cardExp: clampString(content.expirationDate),
            cardCvv: clampString(content.verificationNumber),
            cardPin: clampString(content.pin) || undefined,
            notes,
          },
        })
      } else {
        const urls = Array.isArray(content.urls)
          ? content.urls.map((u) => makeUri(clampString(u))).filter((u): u is LoginUri => u !== null)
          : []
        items.push(
          makeLoginDraft("proton", {
            title,
            folderName,
            username: clampString(content.itemUsername || content.username),
            email: clampString(content.itemEmail || content.email),
            password: clampString(content.password),
            uris: urls,
            totp: clampString(content.totpUri) || undefined,
            notes,
            favorite,
          }),
        )
      }
    }
  }

  for (const v of vaults) {
    const vName = isPlainObject(v.meta) ? clampString(v.meta.name).trim() : undefined
    if (vName) folders.push({ name: vName })
    processItems(asArray(v.items), vName || undefined)
  }
  if (vaults.length === 0 && Array.isArray(doc.items)) {
    processItems(asArray(doc.items))
  }
  return { folders, items }
}

function parseSimpleCsv(
  source: Exclude<ImportSource, "auto">,
  text: string,
  mapRow: (r: Record<string, string>) => ImportedItemDraft | null,
): { folders: ImportedFolderDraft[]; items: ImportedItemDraft[] } {
  const { rows } = parseCsv(text)
  const items: ImportedItemDraft[] = []
  const folderSet = new Set<string>()
  for (const r of rows) {
    const draft = mapRow(r)
    if (!draft) continue
    if (draft.folderName) folderSet.add(draft.folderName)
    items.push(draft)
  }
  return { folders: Array.from(folderSet).map((name) => ({ name })), items }
}

export function parse1PuxArchive(bytes: Uint8Array): { folders: ImportedFolderDraft[]; items: ImportedItemDraft[] } {
  if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error("1PUX file exceeds 25 MB limit.")
  }
  const files = unzipSync(bytes, { filter: (f) => f.name === "export.data" })
  const raw = files["export.data"]
  if (!raw) throw new Error("Invalid .1pux archive: missing export.data")
  const doc = safeJsonParse<Record<string, unknown>>(new TextDecoder().decode(raw))
  const folders: ImportedFolderDraft[] = []
  const items: ImportedItemDraft[] = []

  for (const acc of asArray(doc.accounts)) {
    for (const v of asArray(acc.vaults)) {
      const attrs = isPlainObject(v.attrs) ? v.attrs : {}
      const folderName = clampString(attrs.name).trim() || undefined
      if (folderName) folders.push({ name: folderName })
      for (const item of asArray(v.items)) {
        const overview = isPlainObject(item.overview) ? item.overview : {}
        const details = isPlainObject(item.details) ? item.details : {}
        const loginFields = asArray(details.loginFields)
        const uris: LoginUri[] = []
        if (typeof overview.url === "string") {
          const u = makeUri(overview.url)
          if (u) uris.push(u)
        }
        for (const u of asArray(overview.urls)) {
          const parsed = makeUri(clampString(u.url))
          if (parsed) uris.push(parsed)
        }
        let totp: string | undefined
        for (const s of asArray(details.sections)) {
          for (const f of asArray(s.fields)) {
            if (isPlainObject(f.value) && typeof f.value.totp === "string") totp = f.value.totp
          }
        }
        items.push(
          makeLoginDraft("1password", {
            title: clampString(overview.title) || "1Password Login",
            folderName,
            username: clampString(loginFields.find((f) => f.designation === "username")?.value),
            password: clampString(loginFields.find((f) => f.designation === "password")?.value),
            uris,
            totp,
            notes: clampString(details.notesPlain),
            favorite: Boolean(item.favIndex),
          }),
        )
      }
    }
  }
  return { folders, items }
}

async function parseAkaromiExport(
  text: string,
  passphrase?: string,
): Promise<{ folders: ImportedFolderDraft[]; items: ImportedItemDraft[] }> {
  const doc = safeJsonParse<Record<string, unknown>>(text)
  const raw =
    doc.format === EXPORT_FORMAT_ENCRYPTED
      ? await decryptAkaromiExport<{ folders?: Array<{ name: string }>; items?: ImportedItemDraft[] }>(
          text,
          passphrase ?? "",
        )
      : (doc as { folders?: Array<{ name: string }>; items?: ImportedItemDraft[] })

  const folders: ImportedFolderDraft[] = (raw.folders ?? []).map((f) => ({ name: clampString(f.name).trim() || "Folder" }))
  const items: ImportedItemDraft[] = (raw.items ?? []).map((i) => ({
    ...i,
    source: "akaromi",
  }))
  return { folders, items }
}

export async function parseImportInput(input: {
  fileName: string
  textContent?: string
  binaryContent?: Uint8Array
  source?: ImportSource
  passphrase?: string
}): Promise<ParsedImportBundle> {
  if (input.fileName.toLowerCase().endsWith(".1pux")) {
    if (!input.binaryContent) throw new Error("Binary content is required for .1pux files")
    const parsed = parse1PuxArchive(input.binaryContent)
    return summarize("1password", parsed)
  }
  const text = input.textContent ?? ""
  const src = input.source && input.source !== "auto" ? input.source : detectImportSource(input.fileName, text)
  const isJson = text.replace(/^\uFEFF/, "").trim().startsWith("{")

  let parsed: { folders: ImportedFolderDraft[]; items: ImportedItemDraft[] }
  switch (src) {
    case "akaromi":
      parsed = await parseAkaromiExport(text, input.passphrase)
      break
    case "iris":
      parsed = parseIrisJson(text)
      break
    case "bitwarden":
      parsed = isJson
        ? parseBitwardenJson(text)
        : parseSimpleCsv("bitwarden", text, (r) =>
            (r.type ?? "login").toLowerCase() === "note"
              ? {
                  source: "bitwarden",
                  type: "NOTE",
                  title: r.name || "Imported Note",
                  folderName: r.folder || undefined,
                  favorite: r.favorite === "1" || r.favorite?.toLowerCase() === "true",
                  data: { itemType: "note", notes: r.notes ?? "" },
                }
              : makeLoginDraft("bitwarden", {
                  title: r.name ?? "",
                  folderName: r.folder || undefined,
                  username: r.login_username ?? "",
                  password: r.login_password ?? "",
                  uris: r.login_uri ? [makeUri(r.login_uri)!].filter(Boolean) : [],
                  totp: r.login_totp || undefined,
                  notes: r.notes ?? "",
                  favorite: r.favorite === "1" || r.favorite?.toLowerCase() === "true",
                }),
          )
      break
    case "proton":
      parsed = isJson
        ? parseProtonPassJson(text)
        : parseSimpleCsv("proton", text, (r) =>
            makeLoginDraft("proton", {
              title: r.name ?? "",
              folderName: r.vault || undefined,
              username: r.username ?? "",
              email: r.email ?? "",
              password: r.password ?? "",
              uris: r.url ? r.url.split(",").map((u) => makeUri(u)).filter((u): u is LoginUri => u !== null) : [],
              totp: r.totp || undefined,
              notes: r.note ?? "",
            }),
          )
      break
    case "apple":
      parsed = parseSimpleCsv("apple", text, (r) =>
        makeLoginDraft("apple", {
          title: r.title || r.url || "Apple Login",
          username: r.username ?? "",
          password: r.password ?? "",
          uris: r.url ? [makeUri(r.url)!].filter(Boolean) : [],
          totp: r.otpauth || undefined,
          notes: r.notes ?? "",
        }),
      )
      break
    case "nordpass":
      parsed = parseSimpleCsv("nordpass", text, (r) =>
        (r.type ?? "").toLowerCase() === "credit_card"
          ? {
              source: "nordpass",
              type: "CARD",
              title: r.name || "Card",
              folderName: r.folder || undefined,
              favorite: false,
              data: {
                itemType: "card",
                cardHolder: r.cardholdername ?? "",
                cardNumber: r.cardnumber ?? "",
                cardExp: r.expirydate ?? "",
                cardCvv: r.cvc ?? "",
                notes: r.note ?? "",
              },
            }
          : makeLoginDraft("nordpass", {
              title: r.name || r.url || "NordPass Login",
              folderName: r.folder || undefined,
              username: r.username ?? "",
              password: r.password ?? "",
              uris: r.url ? [makeUri(r.url)!].filter(Boolean) : [],
              notes: r.note ?? "",
            }),
      )
      break
    case "lastpass":
      parsed = parseSimpleCsv("lastpass", text, (r) =>
        (r.url ?? "").toLowerCase() === "http://sn"
          ? {
              source: "lastpass",
              type: "NOTE",
              title: r.name || "Note",
              folderName: r.grouping || undefined,
              favorite: r.fav === "1",
              data: { itemType: "note", notes: r.extra ?? "" },
            }
          : makeLoginDraft("lastpass", {
              title: r.name || r.url || "LastPass Login",
              folderName: r.grouping || undefined,
              username: r.username ?? "",
              password: r.password ?? "",
              uris: r.url ? [makeUri(r.url)!].filter(Boolean) : [],
              totp: r.totp || undefined,
              notes: r.extra ?? "",
              favorite: r.fav === "1",
            }),
      )
      break
    case "1password":
      parsed = parseSimpleCsv("1password", text, (r) =>
        makeLoginDraft("1password", {
          title: r.title || r.url || "1Password Login",
          username: r.username ?? "",
          password: r.password ?? "",
          uris: r.url ? [makeUri(r.url)!].filter(Boolean) : [],
          totp: r.otpauth || r.totp || undefined,
          notes: r.notes ?? "",
          favorite: r.favorite?.toLowerCase() === "true",
        }),
      )
      break
    default:
      parsed = parseSimpleCsv("google", text, (r) =>
        makeLoginDraft("google", {
          title: r.name || r.url || "Google Login",
          username: r.username ?? "",
          password: r.password ?? "",
          uris: r.url ? [makeUri(r.url)!].filter(Boolean) : [],
          notes: r.note ?? "",
        }),
      )
  }

  return summarize(src, parsed)
}

function summarize(
  detectedSource: Exclude<ImportSource, "auto">,
  parsed: { folders: ImportedFolderDraft[]; items: ImportedItemDraft[] },
): ParsedImportBundle {
  const countsByType: Record<string, number> = {}
  for (const item of parsed.items) {
    countsByType[item.type] = (countsByType[item.type] ?? 0) + 1
  }
  return { detectedSource, ...parsed, countsByType }
}
