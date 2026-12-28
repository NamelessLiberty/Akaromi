import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

export const CIPHER_TYPES = ["LOGIN", "NOTE", "CARD", "KEY", "IDENTITY"] as const
export type VaultCipherType = (typeof CIPHER_TYPES)[number]

export const VAULT_ROLES = ["owner", "admin", "editor", "viewer"] as const
export type VaultRole = (typeof VAULT_ROLES)[number]

export const MEMBER_STATUSES = [
    "invited_pending_setup",
    "invited",
    "accepted_awaiting_key",
    "active",
] as const
export type VaultMemberStatus = (typeof MEMBER_STATUSES)[number]

export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
export const MAX_PASSKEY_CHALLENGES_PER_USER = 10
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000
export const MAX_CIPHER_BATCH_SIZE = 2000
export const MAX_INVITE_MESSAGE_LENGTH = 280
export const MAX_ENVELOPE_BYTES = 256 * 1024

export function generateId(): string {
    return randomBytes(16).toString("hex")
}

export function sha256Hex(value: string): string {
    return createHash("sha256").update(value, "utf8").digest("hex")
}

export async function hashVerifier(clientAuthHash: string, serverSalt: string): Promise<string> {
    return Bun.password.hash(`${serverSalt}:${clientAuthHash}`, { algorithm: "argon2id" })
}

export async function verifyVerifier(
    clientAuthHash: string,
    serverSalt: string,
    storedHash: string,
): Promise<boolean> {
    try {
        return await Bun.password.verify(`${serverSalt}:${clientAuthHash}`, storedHash)
    } catch {
        return false
    }
}

export function safeEqual(a: string, b: string): boolean {
    const ba = createHash("sha256").update(a, "utf8").digest()
    const bb = createHash("sha256").update(b, "utf8").digest()
    return timingSafeEqual(ba, bb)
}

export function canManageVault(role: string): boolean {
    return role === "owner" || role === "admin"
}

export function canWriteVault(role: string): boolean {
    return role === "owner" || role === "admin" || role === "editor"
}

export function sanitizeCustomMessage(raw: string | undefined | null): string | null {
    if (!raw) return null
    const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim()
    if (!cleaned) return null
    return cleaned.slice(0, MAX_INVITE_MESSAGE_LENGTH)
}

/**
 * Validates that an EncString payload looks like Type 2 (`2.iv|ct|mac`)
 * or Type 4 (`4.b64`), preventing unencrypted plaintext storage.
 */
export function isValidEncString(value: string, allowedTypes: readonly number[] = [2]): boolean {
    if (!value || value.length > MAX_ENVELOPE_BYTES) return false
    const dot = value.indexOf(".")
    if (dot !== 1) return false
    const type = Number(value.slice(0, 1))
    if (!allowedTypes.includes(type)) return false
    const body = value.slice(2)
    if (!body) return false
    if (type === 2) {
        const parts = body.split("|")
        return parts.length === 3 && parts.every((p) => p.length > 0)
    }
    return body.length > 16
}

export function validateSpkiBase64(spki: string): boolean {
    if (!spki || spki.length < 100 || spki.length > 4096) return false
    return /^[A-Za-z0-9+/=]+$/.test(spki.trim())
}
