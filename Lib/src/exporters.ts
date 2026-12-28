import { encryptAkaromiExport, EXPORT_FORMAT_UNENCRYPTED } from "./crypto/export-envelope"
import { buildOtpAuthUri } from "./crypto/totp"
import type { DecryptedCipher, DecryptedFolder, UriMatchMode } from "./types"

function uriMatchToNumeric(m: UriMatchMode): number {
  switch (m) {
    case "BASE_DOMAIN":
      return 0
    case "HOST":
      return 1
    case "STARTS_WITH":
      return 2
    case "EXACT":
      return 3
    case "REGULAR_EXPRESSION":
      return 4
    case "NEVER":
      return 5
  }
}

function csvCell(val: string | undefined | null): string {
  const s = val ?? ""
  if (s.includes('"') || s.includes(",") || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export async function exportAkaromiEncryptedJson(
  folders: readonly DecryptedFolder[],
  ciphers: readonly DecryptedCipher[],
  passphrase: string,
): Promise<string> {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]))
  const payload = {
    folders: folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
    items: ciphers
      .filter((c) => !c.deletedAt)
      .map((c) => ({
        type: c.type,
        title: c.title,
        folderName: c.folderId ? folderMap.get(c.folderId) : undefined,
        favorite: c.favorite,
        data: c.data,
      })),
  }
  return encryptAkaromiExport(payload, passphrase)
}

export function exportAkaromiUnencryptedJson(
  folders: readonly DecryptedFolder[],
  ciphers: readonly DecryptedCipher[],
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]))
  return JSON.stringify(
    {
      format: EXPORT_FORMAT_UNENCRYPTED,
      exportedAt: new Date().toISOString(),
      folders: folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
      items: ciphers
        .filter((c) => !c.deletedAt)
        .map((c) => ({
          type: c.type,
          title: c.title,
          folderName: c.folderId ? folderMap.get(c.folderId) : undefined,
          favorite: c.favorite,
          data: c.data,
        })),
    },
    null,
    2,
  )
}

export function exportIrisPassJson(
  folders: readonly DecryptedFolder[],
  ciphers: readonly DecryptedCipher[],
): string {
  return JSON.stringify(
    {
      encrypted: false,
      version: "1.0",
      exportDate: new Date().toISOString(),
      folders: folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
      items: ciphers
        .filter((c) => !c.deletedAt)
        .map((c) => {
          if (c.data.itemType === "login") {
            const pk = c.data.passkeys?.[0]
            return {
              id: c.id,
              type: "LOGIN",
              title: c.title,
              favorite: c.favorite,
              folderId: c.folderId,
              data: {
                username: c.data.username,
                password: c.data.password,
                uris: c.data.uris.map((u) => ({ uri: u.uri, match: uriMatchToNumeric(u.match) })),
                totpSecret: c.data.totp ? buildOtpAuthUri(c.data.totp) : "",
                notes: c.data.notes ?? "",
                ...(pk
                  ? {
                      passkey: {
                        credentialId: pk.credentialId,
                        rpId: pk.rpId,
                        rpName: pk.rpName ?? pk.rpId,
                        userName: pk.userName ?? "",
                        userDisplayName: pk.userDisplayName ?? pk.userName ?? "",
                        userHandle: pk.userHandle ?? "",
                        ...(pk.privateKey ? { privateKey: pk.privateKey } : {}),
                        publicKeySpki: pk.publicKeySpki ?? "",
                        signCount: pk.signCount,
                        createdAt: pk.createdAt,
                      },
                    }
                  : {}),
              },
              createdAt: c.createdAt,
            }
          }
          return {
            id: c.id,
            type: c.type,
            title: c.title,
            favorite: c.favorite,
            folderId: c.folderId,
            data: c.data,
            createdAt: c.createdAt,
          }
        }),
    },
    null,
    2,
  )
}

export function exportBitwardenJson(
  folders: readonly DecryptedFolder[],
  ciphers: readonly DecryptedCipher[],
): string {
  return JSON.stringify(
    {
      encrypted: false,
      folders: folders.map((f) => ({ id: f.id, name: f.name })),
      items: ciphers
        .filter((c) => !c.deletedAt)
        .map((c) => {
          const base = {
            id: c.id,
            folderId: c.folderId,
            name: c.title,
            favorite: c.favorite,
            notes: c.data.notes ?? null,
          }
          if (c.data.itemType === "note") return { ...base, type: 2, secureNote: { type: 0 } }
          if (c.data.itemType === "card") {
            const [m = "", y = ""] = c.data.cardExp.split("/")
            return {
              ...base,
              type: 3,
              card: {
                cardholderName: c.data.cardHolder,
                number: c.data.cardNumber,
                expMonth: m,
                expYear: y,
                code: c.data.cardCvv,
                brand: c.data.brand ?? null,
              },
            }
          }
          if (c.data.itemType === "identity") {
            return {
              ...base,
              type: 4,
              identity: {
                firstName: c.data.fullName,
                email: c.data.email,
                phone: c.data.phone,
                address1: c.data.address,
                company: c.data.company ?? null,
              },
            }
          }
          if (c.data.itemType === "key") {
            return {
              ...base,
              type: 5,
              sshKey: {
                publicKey: c.data.publicKey,
                privateKey: c.data.privateKey,
                keyFingerprint: c.data.fingerprint,
              },
            }
          }
          return {
            ...base,
            type: 1,
            login: {
              username: c.data.username,
              password: c.data.password,
              totp: c.data.totp ? buildOtpAuthUri(c.data.totp) : null,
              uris: c.data.uris.map((u) => ({ uri: u.uri, match: uriMatchToNumeric(u.match) })),
              fido2Credentials: (c.data.passkeys ?? []).map((pk) => ({
                credentialId: pk.credentialId,
                rpId: pk.rpId,
                rpName: pk.rpName ?? pk.rpId,
                userName: pk.userName ?? "",
                userDisplayName: pk.userDisplayName ?? "",
                userHandle: pk.userHandle ?? "",
                counter: String(pk.signCount),
                creationDate: pk.createdAt,
              })),
            },
          }
        }),
    },
    null,
    2,
  )
}

export function exportCsv(
  folders: readonly DecryptedFolder[],
  ciphers: readonly DecryptedCipher[],
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]))
  const header = "folder,favorite,type,name,notes,login_uri,login_username,login_password,login_totp"
  const lines = [header]
  for (const c of ciphers) {
    if (c.deletedAt) continue
    const folder = c.folderId ? (folderMap.get(c.folderId) ?? "") : ""
    const login = c.data.itemType === "login" ? c.data : null
    lines.push(
      [
        csvCell(folder),
        c.favorite ? "1" : "0",
        c.type.toLowerCase(),
        csvCell(c.title),
        csvCell(c.data.notes),
        login ? csvCell(login.uris[0]?.uri) : "",
        login ? csvCell(login.username) : "",
        login ? csvCell(login.password) : "",
        login?.totp ? csvCell(buildOtpAuthUri(login.totp)) : "",
      ].join(","),
    )
  }
  return lines.join("\n")
}
