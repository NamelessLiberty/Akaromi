import { unzipSync } from "fflate"
import { generateId } from "../../crypto/csprng"
import { decryptAkaromiExport, EXPORT_FORMAT_ENCRYPTED, EXPORT_FORMAT_UNENCRYPTED } from "../../crypto/export-envelope"
import { parseOtpAuthUri } from "../../crypto/totp"
import { DEFAULT_URI_MATCH_MODE } from "../types"
import type {
  BackupCodeEntry,
  CustomField,
  CustomFieldType,
  DecryptedCipherData,
  DecryptedLoginData,
  LoginUri,
  PasskeyRecord,
  TotpEntry,
  VaultCipherType,
  VaultItemSubtype,
} from "../types"
import type { SshAlgorithm } from "../../crypto/keys"
import type { TotpAlgorithm } from "../../crypto/totp"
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

export interface ImportedItemDraft {
  source: Exclude<ImportSource, "auto">
  type: VaultCipherType
  title: string
  favorite: boolean
  data: DecryptedCipherData
}

function makeUri(raw: string): LoginUri | null {
  const uri = clampString(raw).trim()
  if (!uri) return null
  return { id: generateId("uri"), uri, match: DEFAULT_URI_MATCH_MODE }
}

function makeTotp(raw?: string) {
  if (!raw?.trim()) return undefined
  const parsed = parseOtpAuthUri(raw.trim())
  if (!parsed) return undefined
  return {
    secret: parsed.secret,
    algorithm: parsed.algorithm ?? "SHA-1",
    digits: parsed.digits ?? 6,
    period: parsed.period ?? 30,
    issuer: parsed.issuer,
    label: parsed.label,
  }
}

function makeLoginDraft(
  source: Exclude<ImportSource, "auto">,
  opts: {
    title: string
    username?: string
    email?: string
    password?: string
    uris?: string[]
    totp?: string
    notes?: string
    favorite?: boolean
    customFields?: CustomField[]
  }
): ImportedItemDraft {
  const uris = (opts.uris ?? []).map(makeUri).filter((u): u is LoginUri => u !== null)
  const password = clampString(opts.password ?? "")
  const email = clampString(opts.email ?? "").trim()
  const username = clampString(opts.username ?? "").trim()
  const hasSeparateEmail = Boolean(username && email && username !== email)

  const data: DecryptedLoginData = {
    itemType: "login",
    username: username || email,
    ...(hasSeparateEmail ? { email, hasSeparateEmail: true } : email && !username ? { email } : {}),
    passwords: password ? [{ id: generateId("pwd"), label: "Default", value: password }] : [],
    uris,
    ...(opts.totp ? { totp: makeTotp(opts.totp) } : {}),
    ...(opts.notes ? { notes: clampString(opts.notes) } : {}),
    ...(opts.customFields && opts.customFields.length > 0 ? { customFields: opts.customFields } : {}),
  }

  return {
    source,
    type: "LOGIN",
    title: clampString(opts.title).trim() || uris[0]?.uri || "Imported Login",
    favorite: Boolean(opts.favorite),
    data,
  }
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val)
}

function asArray(val: unknown): Record<string, unknown>[] {
  if (!Array.isArray(val)) return []
  return val.slice(0, MAX_IMPORT_ROWS).filter(isPlainObject)
}

const ALLOWED_CIPHER_TYPES = new Set<VaultCipherType>([
  "LOGIN",
  "NOTE",
  "CARD",
  "SSH_KEY",
  "IDENTITY",
  "OTHER",
])

const ALLOWED_CUSTOM_FIELD_TYPES = new Set<CustomFieldType>([
  "text",
  "hidden",
  "multiline",
  "url",
  "email",
  "number",
  "date",
  "boolean",
  "json",
])

const CIPHER_TYPE_TO_ITEM_TYPE: Record<VaultCipherType, VaultItemSubtype> = {
  LOGIN: "login",
  NOTE: "note",
  CARD: "card",
  SSH_KEY: "ssh",
  IDENTITY: "identity",
  OTHER: "other",
}

const ALLOWED_TOTP_ALGORITHMS = new Set<TotpAlgorithm>(["SHA-1", "SHA-256", "SHA-512"])
const ALLOWED_SSH_ALGORITHMS = new Set<SshAlgorithm>(["ED25519", "RSA_2048", "RSA_4096"])

export function parseBitwardenJson(text: string): ImportedItemDraft[] {
  const doc = safeJsonParse<Record<string, unknown>>(text)
  const items = asArray(doc.items)
  const drafts: ImportedItemDraft[] = []

  for (const item of items) {
    const title = clampString(item.name) || "Imported Item"
    const favorite = Boolean(item.favorite)
    const notes = clampString(item.notes)
    const itemTypeNum = Number(item.type)

    const customFields: CustomField[] = asArray(item.fields).map((f) => ({
      id: generateId("cf"),
      name: clampString(f.name) || "Field",
      type: Number(f.type) === 1 ? "hidden" : Number(f.type) === 2 ? "boolean" : "text",
      value: clampString(f.value),
    }))

    if (itemTypeNum === 2) {
      drafts.push({
        source: "bitwarden",
        type: "NOTE",
        title,
        favorite,
        data: { itemType: "note", notes, customFields },
      })
    } else if (itemTypeNum === 3 && item.card && typeof item.card === "object") {
      const c = item.card as Record<string, unknown>
      const expMonth = clampString(c.expMonth)
      const expYear = clampString(c.expYear)
      drafts.push({
        source: "bitwarden",
        type: "CARD",
        title,
        favorite,
        data: {
          itemType: "card",
          cardHolder: clampString(c.cardholderName),
          cardNumber: clampString(c.number),
          cardExp: expMonth && expYear ? `${expMonth}/${expYear}` : expMonth || expYear,
          cardCvv: clampString(c.code),
          brand: clampString(c.brand) || undefined,
          notes,
          customFields,
        },
      })
    } else if (itemTypeNum === 4 && item.identity && typeof item.identity === "object") {
      const id = item.identity as Record<string, unknown>
      const fullName = [clampString(id.firstName), clampString(id.middleName), clampString(id.lastName)]
        .filter(Boolean)
        .join(" ")
      const address = [clampString(id.address1), clampString(id.city), clampString(id.state), clampString(id.postalCode), clampString(id.country)]
        .filter(Boolean)
        .join(", ")
      drafts.push({
        source: "bitwarden",
        type: "IDENTITY",
        title,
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
    } else {
      const login = (item.login && typeof item.login === "object" ? item.login : {}) as Record<string, unknown>
      const uris = asArray(login.uris).map((u) => clampString(u.uri)).filter(Boolean)
      drafts.push(
        makeLoginDraft("bitwarden", {
          title,
          username: clampString(login.username),
          password: clampString(login.password),
          uris,
          totp: clampString(login.totp) || undefined,
          notes,
          favorite,
          customFields,
        })
      )
    }
  }
  return drafts
}

export function parseBitwardenCsv(text: string): ImportedItemDraft[] {
  const { rows } = parseCsv(text)
  return rows.map((r) => {
    const type = (r.type ?? "login").toLowerCase()
    if (type === "note") {
      return {
        source: "bitwarden",
        type: "NOTE",
        title: r.name || "Imported Note",
        favorite: r.favorite === "1" || r.favorite?.toLowerCase() === "true",
        data: { itemType: "note", notes: r.notes ?? "" },
      }
    }
    return makeLoginDraft("bitwarden", {
      title: r.name ?? "",
      username: r.login_username ?? "",
      password: r.login_password ?? "",
      uris: r.login_uri ? [r.login_uri] : [],
      totp: r.login_totp || undefined,
      notes: r.notes ?? "",
      favorite: r.favorite === "1" || r.favorite?.toLowerCase() === "true",
    })
  })
}

export function parseProtonPassJson(text: string): ImportedItemDraft[] {
  const doc = safeJsonParse<Record<string, unknown>>(text)
  const vaults =
    doc.vaults && typeof doc.vaults === "object" && !Array.isArray(doc.vaults)
      ? Object.values(doc.vaults as Record<string, unknown>)
          .slice(0, MAX_IMPORT_ROWS)
          .filter(isPlainObject)
      : []
  const drafts: ImportedItemDraft[] = []

  const processItems = (rawItems: Record<string, unknown>[]) => {
    for (const item of rawItems) {
      if (drafts.length >= MAX_IMPORT_ROWS) break
      const dataObj = isPlainObject(item.data) ? item.data : item
      const meta = isPlainObject(dataObj.metadata) ? dataObj.metadata : {}
      const content = isPlainObject(dataObj.content) ? dataObj.content : {}
      const title = clampString(meta.name) || "Proton Item"
      const notes = clampString(meta.note)
      const typeStr = clampString(dataObj.type).toLowerCase()
      const favorite = Boolean(item.pinned)

      if (typeStr === "note") {
        drafts.push({ source: "proton", type: "NOTE", title, favorite, data: { itemType: "note", notes } })
      } else if (typeStr === "creditcard") {
        drafts.push({
          source: "proton",
          type: "CARD",
          title,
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
          ? content.urls.slice(0, MAX_IMPORT_ROWS).map((u) => clampString(u))
          : []
        drafts.push(
          makeLoginDraft("proton", {
            title,
            username: clampString(content.itemUsername || content.username),
            email: clampString(content.itemEmail || content.email),
            password: clampString(content.password),
            uris: urls,
            totp: clampString(content.totpUri) || undefined,
            notes,
            favorite,
          })
        )
      }
    }
  }

  if (vaults.length > 0) {
    for (const v of vaults) {
      if (drafts.length >= MAX_IMPORT_ROWS) break
      processItems(asArray(v.items))
    }
  } else if (Array.isArray(doc.items)) {
    processItems(asArray(doc.items))
  }

  return drafts
}

export function parseProtonPassCsv(text: string): ImportedItemDraft[] {
  const { rows } = parseCsv(text)
  return rows.map((r) => {
    const type = (r.type ?? "login").toLowerCase()
    if (type === "note") {
      return { source: "proton", type: "NOTE", title: r.name || "Proton Note", favorite: false, data: { itemType: "note", notes: r.note ?? "" } }
    }
    return makeLoginDraft("proton", {
      title: r.name ?? "",
      username: r.username ?? "",
      email: r.email ?? "",
      password: r.password ?? "",
      uris: r.url ? r.url.split(",").map((u) => u.trim()) : [],
      totp: r.totp || undefined,
      notes: r.note ?? "",
    })
  })
}

export function parseGoogleCsv(text: string): ImportedItemDraft[] {
  const { rows } = parseCsv(text)
  return rows.map((r) =>
    makeLoginDraft("google", {
      title: r.name || r.url || "Google Password",
      username: r.username ?? "",
      password: r.password ?? "",
      uris: r.url ? [r.url] : [],
      notes: r.note ?? "",
    })
  )
}

export function parseAppleCsv(text: string): ImportedItemDraft[] {
  const { rows } = parseCsv(text)
  return rows.map((r) =>
    makeLoginDraft("apple", {
      title: r.title || r.url || "Apple Password",
      username: r.username ?? "",
      password: r.password ?? "",
      uris: r.url ? [r.url] : [],
      totp: r.otpauth || undefined,
      notes: r.notes ?? "",
    })
  )
}

export function parseNordPassCsv(text: string): ImportedItemDraft[] {
  const { rows } = parseCsv(text)
  return rows.map((r) => {
    const type = (r.type ?? "password").toLowerCase()
    if (type === "note") {
      return {
        source: "nordpass",
        type: "NOTE",
        title: r.name || "NordPass Note",
        favorite: false,
        data: { itemType: "note", notes: r.note ?? "" },
      }
    }
    if (type === "credit_card") {
      return {
        source: "nordpass",
        type: "CARD",
        title: r.name || "NordPass Card",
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
    }
    return makeLoginDraft("nordpass", {
      title: r.name || r.url || "NordPass Login",
      username: r.username ?? "",
      password: r.password ?? "",
      uris: r.url ? [r.url] : [],
      notes: r.note ?? "",
    })
  })
}

export function parseLastPassCsv(text: string): ImportedItemDraft[] {
  const { rows } = parseCsv(text)
  return rows.map((r) => {
    if ((r.url ?? "").toLowerCase() === "http://sn") {
      return {
        source: "lastpass",
        type: "NOTE",
        title: r.name || "LastPass Note",
        favorite: r.fav === "1",
        data: { itemType: "note", notes: r.extra ?? "" },
      }
    }
    return makeLoginDraft("lastpass", {
      title: r.name || r.url || "LastPass Login",
      username: r.username ?? "",
      password: r.password ?? "",
      uris: r.url ? [r.url] : [],
      totp: r.totp || undefined,
      notes: r.extra ?? "",
      favorite: r.fav === "1",
    })
  })
}

export function parse1PasswordCsv(text: string): ImportedItemDraft[] {
  const { rows } = parseCsv(text)
  return rows.map((r) => {
    const type = (r.type ?? "login").toLowerCase()
    if (type.includes("note")) {
      return {
        source: "1password",
        type: "NOTE",
        title: r.title || "1Password Note",
        favorite: r.favorite?.toLowerCase() === "true",
        data: { itemType: "note", notes: r.notes ?? "" },
      }
    }
    return makeLoginDraft("1password", {
      title: r.title || r.url || "1Password Login",
      username: r.username ?? "",
      password: r.password ?? "",
      uris: r.url ? [r.url] : [],
      totp: r.otpauth || r.totp || undefined,
      notes: r.notes ?? "",
      favorite: r.favorite?.toLowerCase() === "true",
    })
  })
}

export function parse1PuxArchive(bytes: Uint8Array): ImportedItemDraft[] {
  if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error("1PUX file exceeds maximum allowed size (25 MB).")
  }
  let matched = false
  let cumulativeSize = 0
  const files = unzipSync(bytes, {
    filter: (file) => {
      if (file.name !== "export.data") return false
      if (matched) return false
      if (
        typeof file.originalSize !== "number" ||
        !Number.isFinite(file.originalSize) ||
        file.originalSize < 0 ||
        file.originalSize > MAX_IMPORT_FILE_BYTES ||
        cumulativeSize + file.originalSize > MAX_IMPORT_FILE_BYTES
      ) {
        return false
      }
      matched = true
      cumulativeSize += file.originalSize
      return true
    },
  })
  const exportData = files["export.data"]
  if (!exportData) {
    throw new Error("Invalid .1pux archive: missing export.data.")
  }
  if (exportData.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error("1PUX export.data exceeds maximum allowed size (25 MB).")
  }
  const jsonText = new TextDecoder().decode(exportData)
  const doc = safeJsonParse<Record<string, unknown>>(jsonText)
  const drafts: ImportedItemDraft[] = []

  for (const account of asArray(doc.accounts)) {
    if (drafts.length >= MAX_IMPORT_ROWS) break
    for (const vault of asArray(account.vaults)) {
      if (drafts.length >= MAX_IMPORT_ROWS) break
      for (const item of asArray(vault.items)) {
        if (drafts.length >= MAX_IMPORT_ROWS) break
        const overview = isPlainObject(item.overview) ? item.overview : {}
        const details = isPlainObject(item.details) ? item.details : {}
        const title = clampString(overview.title) || "1Password Item"
        const favorite = Boolean(item.favIndex)
        const notes = clampString(details.notesPlain)
        const urls: string[] = []
        if (typeof overview.url === "string" && overview.url) urls.push(clampString(overview.url))
        for (const u of asArray(overview.urls)) {
          if (urls.length >= MAX_IMPORT_ROWS) break
          if (typeof u.url === "string" && u.url) urls.push(clampString(u.url))
        }

        const loginFields = asArray(details.loginFields)
        const usernameField = loginFields.find((f) => f.designation === "username")
        const passwordField = loginFields.find((f) => f.designation === "password")

        let totp: string | undefined
        for (const section of asArray(details.sections)) {
          for (const field of asArray(section.fields)) {
            const val = isPlainObject(field.value) ? field.value : undefined
            if (val && typeof val.totp === "string") totp = clampString(val.totp)
          }
        }

        drafts.push(
          makeLoginDraft("1password", {
            title,
            username: usernameField ? clampString(usernameField.value) : "",
            password: passwordField ? clampString(passwordField.value) : "",
            uris: urls,
            totp,
            notes,
            favorite,
          })
        )
      }
    }
  }
  return drafts
}

function mapNumericUriMatch(raw: unknown): LoginUri["match"] {
  if (raw === 0 || raw === "BASE_DOMAIN") return "BASE_DOMAIN"
  if (raw === 1 || raw === "HOST") return "HOST"
  if (raw === 2 || raw === "STARTS_WITH") return "STARTS_WITH"
  if (raw === 3 || raw === "EXACT") return "EXACT"
  if (raw === 4 || raw === "REGULAR_EXPRESSION") return "REGULAR_EXPRESSION"
  if (raw === 5 || raw === "NEVER") return "NEVER"
  return DEFAULT_URI_MATCH_MODE
}

export function parseIrisJson(text: string): ImportedItemDraft[] {
  const doc = safeJsonParse<Record<string, unknown>>(text)
  const items = asArray(doc.items)
  const drafts: ImportedItemDraft[] = []

  for (const item of items) {
    const title = clampString(item.title ?? item.name) || "Imported Item"
    const favorite = Boolean(item.favorite)
    const rawType = clampString(item.type).toUpperCase()
    const d = (item.data && typeof item.data === "object" ? item.data : {}) as Record<string, unknown>
    const itemType = clampString(d.itemType).toLowerCase()
    const notes = clampString(d.notes)
    const customFields: CustomField[] = asArray(d.customFields).map((f) => ({
      id: generateId("cf"),
      name: clampString(f.name) || "Field",
      type: f.isHidden || f.type === "hidden" ? "hidden" : "text",
      value: clampString(f.value),
    }))

    if (itemType === "note" || rawType === "NOTE") {
      drafts.push({
        source: "iris",
        type: "NOTE",
        title,
        favorite,
        data: { itemType: "note", notes, customFields },
      })
      continue
    }

    if (itemType === "card" || rawType === "CARD") {
      drafts.push({
        source: "iris",
        type: "CARD",
        title,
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

    if (itemType === "ssh" || rawType === "SSH_KEY") {
      const kt = clampString(d.keyType).toUpperCase()
      const keyType = kt === "RSA_4096" ? "RSA_4096" : kt === "RSA_2048" ? "RSA_2048" : "ED25519"
      drafts.push({
        source: "iris",
        type: "SSH_KEY",
        title,
        favorite,
        data: {
          itemType: "ssh",
          keyType,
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

    if (itemType === "identity" || rawType === "IDENTITY") {
      drafts.push({
        source: "iris",
        type: "IDENTITY",
        title,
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

    // LOGIN
    const uris: LoginUri[] = asArray(d.uris)
      .map((u) => {
        const uri = clampString(u.uri).trim()
        if (!uri) return null
        return { id: generateId("uri"), uri, match: mapNumericUriMatch(u.match) }
      })
      .filter((u): u is LoginUri => u !== null)

    const passwords = []
    const primaryPwd = clampString(d.password)
    if (primaryPwd) {
      passwords.push({ id: generateId("pwd"), label: "", value: primaryPwd })
    }
    for (const extra of asArray(d.additionalPasswords)) {
      const val = clampString(extra.value)
      if (!val) continue
      passwords.push({
        id: clampString(extra.id) || generateId("pwd"),
        label: clampString(extra.name || extra.label),
        value: val,
      })
    }

    const passkeys = []
    const rawPasskeys = d.passkey && typeof d.passkey === "object" ? [d.passkey as Record<string, unknown>] : asArray(d.passkeys)
    for (const pk of rawPasskeys) {
      const credId = clampString(pk.credentialId)
      const rpId = clampString(pk.rpId)
      if (!credId && !rpId) continue
      passkeys.push({
        credentialId: credId,
        rpId,
        rpName: clampString(pk.rpName) || undefined,
        userHandle: clampString(pk.userHandle) || undefined,
        userName: clampString(pk.userName) || undefined,
        publicKey: clampString(pk.publicKeySpki ?? pk.publicKey) || undefined,
        privateKeyEncrypted: pk.privateKey
          ? clampString(typeof pk.privateKey === "string" ? pk.privateKey : JSON.stringify(pk.privateKey))
          : undefined,
        counter: typeof pk.signCount === "number" ? pk.signCount : typeof pk.counter === "number" ? pk.counter : 0,
        createdAt: clampString(pk.createdAt) || new Date().toISOString(),
      })
    }

    const username = clampString(d.username).trim()
    const email = clampString(d.email).trim()
    const hasSeparateEmail = Boolean(username && email && username !== email)
    const totp = makeTotp(clampString(d.totpSecret ?? d.totp) || undefined)

    const data: DecryptedLoginData = {
      itemType: "login",
      username: username || email,
      ...(hasSeparateEmail ? { email, hasSeparateEmail: true } : email && !username ? { email } : {}),
      passwords,
      uris,
      ...(totp ? { totp } : {}),
      ...(passkeys.length > 0 ? { passkeys } : {}),
      ...(notes ? { notes } : {}),
      ...(customFields.length > 0 ? { customFields } : {}),
    }

    drafts.push({
      source: "iris",
      type: "LOGIN",
      title,
      favorite,
      data,
    })
  }

  return drafts
}

function sanitizeCustomFields(raw: unknown): CustomField[] {
  return asArray(raw).map((f) => {
    const rawFieldType = clampString(f.type).toLowerCase() as CustomFieldType
    return {
      id: clampString(f.id) || generateId("cf"),
      name: clampString(f.name) || "Field",
      type: ALLOWED_CUSTOM_FIELD_TYPES.has(rawFieldType) ? rawFieldType : "text",
      value: clampString(f.value),
    }
  })
}

function sanitizeTotpEntry(raw: unknown): TotpEntry | undefined {
  if (!isPlainObject(raw)) return undefined
  const secret = clampString(raw.secret).trim()
  if (!secret) return undefined
  const rawAlg = clampString(raw.algorithm).toUpperCase() as TotpAlgorithm
  const algorithm: TotpAlgorithm = ALLOWED_TOTP_ALGORITHMS.has(rawAlg) ? rawAlg : "SHA-1"
  const rawDigits = Number(raw.digits)
  const digits: 6 | 7 | 8 = rawDigits === 7 || rawDigits === 8 ? rawDigits : 6
  const rawPeriod = Number(raw.period)
  const period = Number.isFinite(rawPeriod) && rawPeriod >= 1 && rawPeriod <= 3600 ? Math.floor(rawPeriod) : 30
  const issuer = clampString(raw.issuer).trim()
  const label = clampString(raw.label).trim()
  return {
    secret,
    algorithm,
    digits,
    period,
    ...(issuer ? { issuer } : {}),
    ...(label ? { label } : {}),
  }
}

function sanitizePasskeys(raw: unknown): PasskeyRecord[] {
  const out: PasskeyRecord[] = []
  for (const pk of asArray(raw)) {
    const credentialId = clampString(pk.credentialId)
    const rpId = clampString(pk.rpId)
    if (!credentialId && !rpId) continue
    const counter =
      typeof pk.counter === "number" && Number.isFinite(pk.counter) && pk.counter >= 0 ? Math.floor(pk.counter) : 0
    const transports = Array.isArray(pk.transports)
      ? pk.transports.slice(0, 16).map((t) => clampString(t)).filter(Boolean)
      : undefined
    const privRaw = pk.privateKeyEncrypted
    const privateKeyEncrypted = privRaw
      ? clampString(typeof privRaw === "string" ? privRaw : JSON.stringify(privRaw))
      : undefined
    out.push({
      credentialId,
      rpId,
      ...(pk.rpName ? { rpName: clampString(pk.rpName) } : {}),
      ...(pk.userHandle ? { userHandle: clampString(pk.userHandle) } : {}),
      ...(pk.userName ? { userName: clampString(pk.userName) } : {}),
      ...(pk.publicKey ? { publicKey: clampString(pk.publicKey) } : {}),
      ...(privateKeyEncrypted ? { privateKeyEncrypted } : {}),
      counter,
      ...(transports && transports.length > 0 ? { transports } : {}),
      ...(pk.deviceType ? { deviceType: clampString(pk.deviceType) } : {}),
      ...(typeof pk.backedUp === "boolean" ? { backedUp: pk.backedUp } : {}),
      createdAt: clampString(pk.createdAt) || new Date().toISOString(),
    })
  }
  return out
}

function sanitizeBackupCodes(raw: unknown): BackupCodeEntry[] {
  return asArray(raw)
    .map((b) => ({
      id: clampString(b.id) || generateId("bc"),
      code: clampString(b.code),
      used: Boolean(b.used),
    }))
    .filter((b) => b.code.length > 0)
}

function sanitizeAkaromiData(type: VaultCipherType, rawData: Record<string, unknown>): DecryptedCipherData | null {
  const expectedItemType = CIPHER_TYPE_TO_ITEM_TYPE[type]
  const rawItemType = clampString(rawData.itemType).toLowerCase()
  if (rawItemType !== expectedItemType) return null

  const notes = rawData.notes !== undefined ? clampString(rawData.notes) : undefined
  const customFields = rawData.customFields !== undefined ? sanitizeCustomFields(rawData.customFields) : undefined
  const baseFields = {
    ...(notes !== undefined ? { notes } : {}),
    ...(customFields && customFields.length > 0 ? { customFields } : {}),
  }

  switch (type) {
    case "NOTE":
      return {
        itemType: "note",
        notes: clampString(rawData.notes),
        ...(customFields && customFields.length > 0 ? { customFields } : {}),
      }

    case "CARD":
      return {
        itemType: "card",
        cardHolder: clampString(rawData.cardHolder),
        cardNumber: clampString(rawData.cardNumber),
        cardExp: clampString(rawData.cardExp),
        cardCvv: clampString(rawData.cardCvv),
        ...(rawData.cardPin ? { cardPin: clampString(rawData.cardPin) } : {}),
        ...(rawData.brand ? { brand: clampString(rawData.brand) } : {}),
        ...baseFields,
      }

    case "SSH_KEY": {
      const rawKeyType = clampString(rawData.keyType).toUpperCase() as SshAlgorithm
      const keyType: SshAlgorithm = ALLOWED_SSH_ALGORITHMS.has(rawKeyType) ? rawKeyType : "ED25519"
      return {
        itemType: "ssh",
        keyType,
        publicKey: clampString(rawData.publicKey),
        privateKey: clampString(rawData.privateKey),
        ...(rawData.passphrase ? { passphrase: clampString(rawData.passphrase) } : {}),
        fingerprint: clampString(rawData.fingerprint),
        ...(rawData.comment ? { comment: clampString(rawData.comment) } : {}),
        ...baseFields,
      }
    }

    case "IDENTITY":
      return {
        itemType: "identity",
        fullName: clampString(rawData.fullName),
        email: clampString(rawData.email),
        phone: clampString(rawData.phone),
        address: clampString(rawData.address),
        ...(rawData.company ? { company: clampString(rawData.company) } : {}),
        ...(rawData.idNumber ? { idNumber: clampString(rawData.idNumber) } : {}),
        ...baseFields,
      }

    case "OTHER":
      return {
        itemType: "other",
        customFields: customFields ?? [],
        ...(notes !== undefined ? { notes } : {}),
      }

    case "LOGIN": {
      const passwords = asArray(rawData.passwords)
        .map((p) => ({
          id: clampString(p.id) || generateId("pwd"),
          label: clampString(p.label),
          value: clampString(p.value),
        }))
        .filter((p) => p.value.length > 0)

      const uris: LoginUri[] = asArray(rawData.uris)
        .map((u) => {
          const uri = clampString(u.uri).trim()
          if (!uri) return null
          return {
            id: clampString(u.id) || generateId("uri"),
            uri,
            match: mapNumericUriMatch(u.match),
          }
        })
        .filter((u): u is LoginUri => u !== null)

      const totp = sanitizeTotpEntry(rawData.totp)
      const passkeys = sanitizePasskeys(rawData.passkeys)
      const backupCodes = sanitizeBackupCodes(rawData.backupCodes)
      const email = rawData.email !== undefined ? clampString(rawData.email).trim() : undefined

      return {
        itemType: "login",
        username: clampString(rawData.username).trim(),
        ...(email ? { email } : {}),
        ...(rawData.hasSeparateEmail === true ? { hasSeparateEmail: true } : {}),
        passwords,
        uris,
        ...(totp ? { totp } : {}),
        ...(passkeys.length > 0 ? { passkeys } : {}),
        ...(backupCodes.length > 0 ? { backupCodes } : {}),
        ...baseFields,
      }
    }
  }
}

export async function parseAkaromiJson(text: string, passphrase?: string): Promise<ImportedItemDraft[]> {
  const peek = safeJsonParse<Record<string, unknown>>(text)
  const doc =
    peek.format === EXPORT_FORMAT_ENCRYPTED
      ? await decryptAkaromiExport(text, passphrase ?? "")
      : peek.format === EXPORT_FORMAT_UNENCRYPTED
        ? (peek as { items?: unknown[] })
        : null

  if (!doc || !Array.isArray(doc.items)) {
    throw new Error("Invalid Akaromi export JSON.")
  }

  const drafts: ImportedItemDraft[] = []
  for (const item of doc.items) {
    if (drafts.length >= MAX_IMPORT_ROWS) break
    if (!isPlainObject(item)) continue

    const rawType = clampString(item.type).trim().toUpperCase() as VaultCipherType
    if (!ALLOWED_CIPHER_TYPES.has(rawType)) continue
    if (!isPlainObject(item.data)) continue

    const data = sanitizeAkaromiData(rawType, item.data)
    if (!data) continue

    drafts.push({
      source: "akaromi",
      type: rawType,
      title: clampString(item.title).trim() || "Akaromi Item",
      favorite: Boolean(item.favorite),
      data,
    })
  }
  return drafts
}
