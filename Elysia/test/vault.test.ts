import { beforeEach, describe, expect, test } from "bun:test"
import { MAX_CIPHER_DATA_BYTES, MAX_CIPHERS_PER_USER, MAX_IMPORT_BATCH_SIZE, MAX_REQUEST_BODY_BYTES } from "../src/constants"
import { mockDb, req, resetAllMocks, TOKEN_A, USER_A, USER_B } from "./helpers/harness"

async function seedCipher(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date()
  const row = {
    id: crypto.randomUUID(),
    userId: USER_A.id,
    type: "LOGIN",
    favorite: false,
    reprompt: "NONE",
    encryptedTitle: "enc-title",
    encryptedData: "enc-data",
    algorithm: "ML-KEM-768+AES-256-GCM",
    envelopeVersion: 1,
    deletedAt: null,
    lastUsedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
  await mockDb.vault_ciphers.create(row)
  return row
}

beforeEach(() => {
  resetAllMocks()
})

describe("GET /akaromi/vault/sync", () => {
  test("returns all owned ciphers and deletedCipherIds isolated by user", async () => {
    const active = await seedCipher({ updatedAt: new Date("2026-01-01T00:00:00Z") })
    const trashed = await seedCipher({ updatedAt: new Date("2026-02-01T00:00:00Z"), deletedAt: new Date("2026-02-01T00:00:00Z") })
    await seedCipher({ userId: USER_B.id, updatedAt: new Date("2026-03-01T00:00:00Z") })

    const res = await req("/akaromi/vault/sync", { token: TOKEN_A })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { serverTime: string; ciphers: Array<{ id: string }>; deletedCipherIds: string[] }
    expect(Number.isNaN(new Date(body.serverTime).getTime())).toBe(false)
    expect(body.ciphers.map((c) => c.id).sort()).toEqual([active.id, trashed.id].sort())
    expect(body.deletedCipherIds).toEqual([trashed.id])
  })

  test("filters incrementally with since timestamp", async () => {
    await seedCipher({ updatedAt: new Date("2026-01-01T00:00:00Z") })
    const newer = await seedCipher({ updatedAt: new Date("2026-06-01T00:00:00Z") })

    const res = await req("/akaromi/vault/sync?since=2026-03-01T00:00:00.000Z", { token: TOKEN_A })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { ciphers: Array<{ id: string }> }
    expect(body.ciphers.map((c) => c.id)).toEqual([newer.id])
  })

  test("rejects invalid since timestamp with 400", async () => {
    const res = await req("/akaromi/vault/sync?since=not-a-date", { token: TOKEN_A })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe("invalid-timestamp")
  })

  test("supports pagination on sync and export", async () => {
    const t0 = new Date("2026-01-01T00:00:00Z").getTime()
    await seedCipher({ id: "s1", createdAt: new Date(t0 + 1000), updatedAt: new Date(t0 + 1000) })
    await seedCipher({ id: "s2", createdAt: new Date(t0 + 2000), updatedAt: new Date(t0 + 2000) })
    await seedCipher({ id: "s3", createdAt: new Date(t0 + 3000), updatedAt: new Date(t0 + 3000) })

    const syncPage = (await (await req("/akaromi/vault/sync?limit=2&offset=0", { token: TOKEN_A })).json()) as {
      ciphers: Array<{ id: string }>
      pagination: { limit: number; offset: number; count: number; hasMore: boolean }
    }
    expect(syncPage.ciphers.map((c) => c.id)).toEqual(["s1", "s2"])
    expect(syncPage.pagination).toEqual({ limit: 2, offset: 0, count: 2, hasMore: true })

    const exportPage = (await (await req("/akaromi/vault/export?limit=2&offset=2", { token: TOKEN_A })).json()) as {
      ciphers: Array<{ id: string }>
      pagination: { limit: number; offset: number; count: number; hasMore: boolean }
    }
    expect(exportPage.ciphers.map((c) => c.id)).toEqual(["s3"])
    expect(exportPage.pagination).toEqual({ limit: 2, offset: 2, count: 1, hasMore: false })
  })
})

describe("GET /akaromi/vault/export", () => {
  test("excludes trash by default and includes trash when includeTrash=true", async () => {
    const active = await seedCipher({ userId: USER_A.id })
    const trashed = await seedCipher({ userId: USER_A.id, deletedAt: new Date() })
    await seedCipher({ userId: USER_B.id })

    const resDefault = await req("/akaromi/vault/export", { token: TOKEN_A })
    expect(resDefault.status).toBe(200)
    const bodyDefault = (await resDefault.json()) as { exportedAt: string; ciphers: Array<{ id: string }> }
    expect(Number.isNaN(new Date(bodyDefault.exportedAt).getTime())).toBe(false)
    expect(bodyDefault.ciphers.map((c) => c.id)).toEqual([active.id])

    const resAll = await req("/akaromi/vault/export?includeTrash=true", { token: TOKEN_A })
    expect(resAll.status).toBe(200)
    const bodyAll = (await resAll.json()) as { ciphers: Array<{ id: string }> }
    expect(bodyAll.ciphers.map((c) => c.id).sort()).toEqual([active.id, trashed.id].sort())
  })
})

describe("POST /akaromi/vault/import", () => {
  test("imports fresh ciphers and reports importedCount", async () => {
    const res = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      body: {
        ciphers: [
          { type: "LOGIN", encryptedTitle: "t1", encryptedData: "d1", favorite: true },
          { type: "NOTE", encryptedTitle: "t2", encryptedData: "d2" },
        ],
      },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { importedCount: number; updatedCount: number }
    expect(body.importedCount).toBe(2)
    expect(body.updatedCount).toBe(0)
    expect(mockDb.vault_ciphers.rows).toHaveLength(2)
  })

  test("overwriteExisting updates owned item (clearing trash) and never overwrites another user's item (IDOR)", async () => {
    const ownedTrashed = await seedCipher({ userId: USER_A.id, encryptedTitle: "old", deletedAt: new Date() })
    const foreign = await seedCipher({ userId: USER_B.id, encryptedTitle: "bob-secret" })

    const res = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      body: {
        overwriteExisting: true,
        ciphers: [
          { id: ownedTrashed.id, type: "LOGIN", encryptedTitle: "new", encryptedData: "new-d" },
          { id: foreign.id, type: "LOGIN", encryptedTitle: "alice-copy", encryptedData: "alice-d" },
        ],
      },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { importedCount: number; updatedCount: number }
    expect(body.updatedCount).toBe(1)
    expect(body.importedCount).toBe(1)

    const updatedOwned = await mockDb.vault_ciphers.where({ id: ownedTrashed.id }).first()
    expect(updatedOwned?.encryptedTitle).toBe("new")
    expect(updatedOwned?.deletedAt).toBeNull()

    const untouchedForeign = await mockDb.vault_ciphers.where({ id: foreign.id }).first()
    expect(untouchedForeign?.encryptedTitle).toBe("bob-secret")
    expect(untouchedForeign?.userId).toBe(USER_B.id)
  })

  test("rejects batch exceeding MAX_IMPORT_BATCH_SIZE with 422", async () => {
    const ciphers = Array.from({ length: MAX_IMPORT_BATCH_SIZE + 1 }, () => ({
      type: "LOGIN",
      encryptedTitle: "t",
      encryptedData: "d",
    }))
    const res = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      body: { ciphers },
    })
    expect(res.status).toBe(422)
  })

  test("rejects oversized single item with 422 (schema) or 413 (UTF-8 bytes)", async () => {
    const tooLongChars = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      body: {
        ciphers: [{ type: "LOGIN", encryptedTitle: "t", encryptedData: "x".repeat(MAX_CIPHER_DATA_BYTES + 1) }],
      },
    })
    expect(tooLongChars.status).toBe(422)

    // Multi-byte UTF-8 chars fit char maxLength but exceed byte limit -> 413
    const tooManyBytes = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      body: {
        ciphers: [{ type: "LOGIN", encryptedTitle: "t", encryptedData: "é".repeat(Math.floor(MAX_CIPHER_DATA_BYTES / 2) + 1) }],
      },
    })
    expect(tooManyBytes.status).toBe(413)
    expect(((await tooManyBytes.json()) as { code: string }).code).toBe("item-too-large")
  })

  test("rejects oversized Content-Length header early with 413", async () => {
    const res = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      headers: { "content-length": String(MAX_REQUEST_BODY_BYTES + 1) },
      body: { ciphers: [] },
    })
    expect(res.status).toBe(413)
    expect(((await res.json()) as { code: string }).code).toBe("payload-too-large")
  })

  test("enforces per-user total cipher quota on import", async () => {
    const now = new Date()
    for (let i = 0; i < MAX_CIPHERS_PER_USER - 1; i++) {
      mockDb.vault_ciphers.rows.push({
        id: `v-${i}`,
        userId: USER_A.id,
        type: "LOGIN",
        favorite: false,
        reprompt: "NONE",
        encryptedTitle: "t",
        encryptedData: "d",
        algorithm: "ML-KEM-768+AES-256-GCM",
        envelopeVersion: 1,
        deletedAt: null,
        lastUsedAt: null,
        createdAt: now,
        updatedAt: now,
      })
    }

    const res = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      body: {
        ciphers: [
          { type: "LOGIN", encryptedTitle: "t1", encryptedData: "d1" },
          { type: "LOGIN", encryptedTitle: "t2", encryptedData: "d2" },
        ],
      },
    })
    expect(res.status).toBe(403)
    expect(((await res.json()) as { code: string }).code).toBe("quota-exceeded")
  })

  test("rejects batch whose total bytes exceed 25MB with 413", async () => {
    const bigData = "x".repeat(260_000) // under 262,144 per-item limit
    const ciphers = Array.from({ length: 102 }, () => ({
      type: "NOTE",
      encryptedTitle: "t",
      encryptedData: bigData,
    }))
    const res = await req("/akaromi/vault/import", {
      method: "POST",
      token: TOKEN_A,
      body: { ciphers },
    })
    expect(res.status).toBe(413)
    expect(((await res.json()) as { code: string }).code).toBe("batch-bytes-exceeded")
  })
})
