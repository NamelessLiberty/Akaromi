import { decryptType2Json, encryptType2Json } from "./enc-string"
import {
  createDefaultKdfParams,
  deriveMasterKey,
  stretchMasterKey,
  type KdfParams,
} from "./kdf"

export const EXPORT_FORMAT_UNENCRYPTED = "akaromi-export-v2"
export const EXPORT_FORMAT_ENCRYPTED = "akaromi-encrypted-export-v2"

export interface AkaromiEncryptedExportFile {
  format: typeof EXPORT_FORMAT_ENCRYPTED
  exportedAt: string
  kdfParams: KdfParams
  payload: string // EncString Type 2
}

export async function encryptAkaromiExport<T>(
  data: T,
  passphrase: string,
): Promise<string> {
  const kdfParams = createDefaultKdfParams("pbkdf2-sha256")
  const mk = await deriveMasterKey(passphrase, kdfParams)
  const stretched = stretchMasterKey(mk)
  const payload = await encryptType2Json(data, stretched, { recordType: "vault" })
  const doc: AkaromiEncryptedExportFile = {
    format: EXPORT_FORMAT_ENCRYPTED,
    exportedAt: new Date().toISOString(),
    kdfParams,
    payload,
  }
  return JSON.stringify(doc, null, 2)
}

export async function decryptAkaromiExport<T>(
  jsonText: string,
  passphrase: string,
): Promise<T> {
  const doc = JSON.parse(jsonText) as Partial<AkaromiEncryptedExportFile>
  if (doc.format !== EXPORT_FORMAT_ENCRYPTED || !doc.kdfParams || !doc.payload) {
    throw new Error("Invalid Akaromi encrypted export file")
  }
  const mk = await deriveMasterKey(passphrase, doc.kdfParams)
  const stretched = stretchMasterKey(mk)
  return decryptType2Json<T>(doc.payload, stretched, { recordType: "vault" })
}
