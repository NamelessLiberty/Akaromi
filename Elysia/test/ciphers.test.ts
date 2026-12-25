import { beforeEach, describe, expect, test } from "bun:test"
import { MAX_CIPHER_DATA_BYTES, MAX_CIPHERS_PER_USER, MAX_CIPHER_TITLE_BYTES, MAX_IMPORT_BATCH_SIZE } from "../src/constants"
import { mockDb, req, resetAllMocks, TOKEN_A, TOKEN_B, USER_A, USER_B } from "./helpers/harness"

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

describe("POST /akaromi/ciphers", () => {
  test("creates a cipher with defaults and returns 201", async () => {
    const res = await req("/akaromi/ciphers", {
      method: "POST",
      token: TOKEN_A,
      body: { type: "LOGIN", encryptedTitle: "akpq1.title", encryptedData: "akpq1.data" },
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { success: boolean; cipher: Record<string, unknown> }
    expect(body.success).toBe(true)
    expect(body.cipher.type).toBe("LOGIN")
    expect(body.cipher.favorite).toBe(false)
    expect(body.cipher.reprompt).toBe("NONE")
    expect(body.cipher.algorithm).toBe("ML-KEM-768+AES-256-GCM")
    expect(body.cipher.envelopeVersion).toBe(1)
    expect(body.cipher.deletedAt).toBeNull()
  })

  test("accepts explicit optional fields", async () => {
    const res = await req("/akaromi/ciphers", {
      method: "POST",
      token: TOKEN_A,
      body: {
        type: "NOTE",
        encryptedTitle: "t",
        encryptedData: "d",
        favorite: true,
        reprompt: "REQUIRE_MASTER_PASSWORD",
        algorithm: "ML-KEM-768+XChaCha20-Poly1305",
        envelopeVersion: 2,
      },
    })
    expect(res.status).toBe(201)
    const cipher = ((await res.json()) as { cipher: Record<string, unknown> }).cipher
    expect(cipher.type).toBe("NOTE")
    expect(cipher.favorite).toBe(true)
    expect(cipher.reprompt).toBe("REQUIRE_MASTER_PASSWORD")
    expect(cipher.envelopeVersion).toBe(2)
  })

  test("rejects oversized title or data with 413", async () => {
    const bigTitle = await req("/akaromi/ciphers", {
      method: "POST",
      token: TOKEN_A,
      body: { type: "LOGIN", encryptedTitle: "a".repeat(MAX_CIPHER_TITLE_BYTES + 1), encryptedData: "ok" },
    })
    expect(bigTitle.status).toBe(413)

    const bigData = await req("/akaromi/ciphers", {
      method: "POST",
      token: TOKEN_A,
      body: { type: "LOGIN", encryptedTitle: "ok", encryptedData: "a".repeat(MAX_CIPHER_DATA_BYTES + 1) },
    })
    expect(bigData.status).toBe(413)
  })

  test("rejects invalid schema with 422", async () => {
    expect(
      (await req("/akaromi/ciphers", { method: "POST", token: TOKEN_A, body: { type: "BOGUS", encryptedTitle: "t", encryptedData: "d" } })).status
    ).toBe(422)
    expect(
      (await req("/akaromi/ciphers", { method: "POST", token: TOKEN_A, body: { type: "LOGIN", encryptedTitle: "", encryptedData: "d" } })).status
    ).toBe(422)
    expect(
      (await req("/akaromi/ciphers", { method: "POST", token: TOKEN_A, body: { type: "LOGIN", encryptedTitle: "t", encryptedData: "d", envelopeVersion: 99 } })).status
    ).toBe(422)
  })
})

describe("GET /akaromi/ciphers & GET /akaromi/ciphers/:cipherId", () => {
  test("lists only authenticated user's ciphers and supports type/favorite/trash filters", async () => {
    const aLoginFav = await seedCipher({ type: "LOGIN", favorite: true })
    const aNote = await seedCipher({ type: "NOTE", favorite: false })
    const aTrashed = await seedCipher({ type: "LOGIN", favorite: true, deletedAt: new Date() })
    await seedCipher({ userId: USER_B.id, type: "LOGIN", favorite: true })

    const all = (await (await req("/akaromi/ciphers", { token: TOKEN_A })).json()) as { ciphers: Array<{ id: string }> }
    expect(all.ciphers.map((c) => c.id).sort()).toEqual([aLoginFav.id, aNote.id, aTrashed.id].sort())

    const byType = (await (await req("/akaromi/ciphers?type=NOTE", { token: TOKEN_A })).json()) as { ciphers: Array<{ id: string }> }
    expect(byType.ciphers.map((c) => c.id)).toEqual([aNote.id])

    const favOnly = (await (await req("/akaromi/ciphers?favorite=true&trash=false", { token: TOKEN_A })).json()) as { ciphers: Array<{ id: string }> }
    expect(favOnly.ciphers.map((c) => c.id)).toEqual([aLoginFav.id])

    const trashedOnly = (await (await req("/akaromi/ciphers?trash=true", { token: TOKEN_A })).json()) as { ciphers: Array<{ id: string }> }
    expect(trashedOnly.ciphers.map((c) => c.id)).toEqual([aTrashed.id])

    const notFav = (await (await req("/akaromi/ciphers?favorite=false", { token: TOKEN_A })).json()) as { ciphers: Array<{ id: string }> }
    expect(notFav.ciphers.map((c) => c.id)).toEqual([aNote.id])
  })

  test("rejects invalid type query param with 422", async () => {
    expect((await req("/akaromi/ciphers?type=INVALID", { token: TOKEN_A })).status).toBe(422)
  })

  test("supports pagination and validates limit/offset bounds", async () => {
    const t0 = new Date("2026-01-01T00:00:00Z").getTime()
    await seedCipher({ id: "c1", updatedAt: new Date(t0 + 1000) })
    await seedCipher({ id: "c2", updatedAt: new Date(t0 + 2000) })
    await seedCipher({ id: "c3", updatedAt: new Date(t0 + 3000) })

    const page1 = (await (await req("/akaromi/ciphers?limit=2&offset=0", { token: TOKEN_A })).json()) as {
      ciphers: Array<{ id: string }>
      pagination: { limit: number; offset: number; count: number; hasMore: boolean }
    }
    expect(page1.ciphers.map((c) => c.id)).toEqual(["c3", "c2"])
    expect(page1.pagination).toEqual({ limit: 2, offset: 0, count: 2, hasMore: true })

    const page2 = (await (await req("/akaromi/ciphers?limit=2&offset=2", { token: TOKEN_A })).json()) as {
      ciphers: Array<{ id: string }>
      pagination: { limit: number; offset: number; count: number; hasMore: boolean }
    }
    expect(page2.ciphers.map((c) => c.id)).toEqual(["c1"])
    expect(page2.pagination).toEqual({ limit: 2, offset: 2, count: 1, hasMore: false })

    expect((await req("/akaromi/ciphers?limit=0", { token: TOKEN_A })).status).toBe(400)
    expect((await req("/akaromi/ciphers?limit=1001", { token: TOKEN_A })).status).toBe(400)
    expect((await req("/akaromi/ciphers?offset=-1", { token: TOKEN_A })).status).toBe(400)
    expect((await req("/akaromi/ciphers?limit=abc", { token: TOKEN_A })).status).toBe(400)
  })

  test("enforces per-user cipher quota on POST /akaromi/ciphers", async () => {
    const now = new Date()
    for (let i = 0; i < MAX_CIPHERS_PER_USER; i++) {
      mockDb.vault_ciphers.rows.push({
        id: `q-${i}`,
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
    const res = await req("/akaromi/ciphers", {
      method: "POST",
      token: TOKEN_A,
      body: { type: "LOGIN", encryptedTitle: "t", encryptedData: "d" },
    })
    expect(res.status).toBe(403)
    expect(((await res.json()) as { code: string }).code).toBe("quota-exceeded")
  })

  test("GET /:cipherId returns owned cipher and 404 for missing or another user's cipher (IDOR)", async () => {
    const owned = await seedCipher({ userId: USER_A.id })
    const foreign = await seedCipher({ userId: USER_B.id })

    const ok = await req(`/akaromi/ciphers/${owned.id}`, { token: TOKEN_A })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { cipher: { id: string } }).cipher.id).toBe(owned.id)

    expect((await req("/akaromi/ciphers/does-not-exist", { token: TOKEN_A })).status).toBe(404)
    expect((await req(`/akaromi/ciphers/${foreign.id}`, { token: TOKEN_A })).status).toBe(404)
  })
})

describe("PUT & PATCH /akaromi/ciphers/:cipherId", () => {
  test("PUT overwrites ciphertext strictly without keeping history", async () => {
    const older = new Date("2025-01-01T00:00:00.000Z")
    const c = await seedCipher({ encryptedTitle: "old-t", encryptedData: "old-d", updatedAt: older })

    const res = await req(`/akaromi/ciphers/${c.id}`, {
      method: "PUT",
      token: TOKEN_A,
      body: { encryptedTitle: "new-t", encryptedData: "new-d", favorite: true, type: "CARD" },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { cipher: Record<string, unknown> }
    expect(body.cipher.encryptedTitle).toBe("new-t")
    expect(body.cipher.encryptedData).toBe("new-d")
    expect(body.cipher.favorite).toBe(true)
    expect(body.cipher.type).toBe("CARD")
    expect(new Date(body.cipher.updatedAt as string).getTime()).toBeGreaterThan(older.getTime())
  })

  test("PUT rejects missing/IDOR (404), trashed (409), and oversized payload (413)", async () => {
    const foreign = await seedCipher({ userId: USER_B.id })
    const trashed = await seedCipher({ deletedAt: new Date() })
    const active = await seedCipher()

    expect((await req(`/akaromi/ciphers/${foreign.id}`, { method: "PUT", token: TOKEN_A, body: { encryptedTitle: "x" } })).status).toBe(404)
    expect((await req("/akaromi/ciphers/missing", { method: "PUT", token: TOKEN_A, body: { encryptedTitle: "x" } })).status).toBe(404)
    expect((await req(`/akaromi/ciphers/${trashed.id}`, { method: "PUT", token: TOKEN_A, body: { encryptedTitle: "x" } })).status).toBe(409)
    expect(
      (await req(`/akaromi/ciphers/${active.id}`, { method: "PUT", token: TOKEN_A, body: { encryptedTitle: "a".repeat(MAX_CIPHER_TITLE_BYTES + 1) } })).status
    ).toBe(413)
    expect(
      (await req(`/akaromi/ciphers/${active.id}`, { method: "PUT", token: TOKEN_A, body: { encryptedData: "a".repeat(MAX_CIPHER_DATA_BYTES + 1) } })).status
    ).toBe(413)
  })

  test("PATCH updates favorite/reprompt and markUsed preserves updatedAt", async () => {
    const fixedTime = new Date("2025-06-01T12:00:00.000Z")
    const c = await seedCipher({ updatedAt: fixedTime })

    const usedRes = await req(`/akaromi/ciphers/${c.id}`, {
      method: "PATCH",
      token: TOKEN_A,
      body: { markUsed: true },
    })
    expect(usedRes.status).toBe(200)
    const usedCipher = ((await usedRes.json()) as { cipher: Record<string, unknown> }).cipher
    expect(usedCipher.lastUsedAt).not.toBeNull()
    expect(usedCipher.updatedAt).toBe(fixedTime.toISOString())

    const favRes = await req(`/akaromi/ciphers/${c.id}`, {
      method: "PATCH",
      token: TOKEN_A,
      body: { favorite: true, reprompt: "REQUIRE_MASTER_PASSWORD" },
    })
    expect(favRes.status).toBe(200)
    const favCipher = ((await favRes.json()) as { cipher: Record<string, unknown> }).cipher
    expect(favCipher.favorite).toBe(true)
    expect(favCipher.reprompt).toBe("REQUIRE_MASTER_PASSWORD")
    expect(new Date(favCipher.updatedAt as string).getTime()).toBeGreaterThan(fixedTime.getTime())
  })

  test("PATCH rejects missing/IDOR (404) and trashed (409)", async () => {
    const foreign = await seedCipher({ userId: USER_B.id })
    const trashed = await seedCipher({ deletedAt: new Date() })

    expect((await req(`/akaromi/ciphers/${foreign.id}`, { method: "PATCH", token: TOKEN_A, body: { favorite: true } })).status).toBe(404)
    expect((await req(`/akaromi/ciphers/${trashed.id}`, { method: "PATCH", token: TOKEN_A, body: { favorite: true } })).status).toBe(409)
  })
})

describe("DELETE, restore & empty trash", () => {
  test("soft delete -> restore -> permanent delete lifecycle and conflicts", async () => {
    const c = await seedCipher()

    // Cannot restore active cipher
    expect((await req(`/akaromi/ciphers/${c.id}/restore`, { method: "POST", token: TOKEN_A })).status).toBe(400)

    // Soft delete moves to trash
    const soft = await req(`/akaromi/ciphers/${c.id}`, { method: "DELETE", token: TOKEN_A })
    expect(soft.status).toBe(200)
    expect(((await soft.json()) as { permanent: boolean }).permanent).toBe(false)

    // Double soft delete conflicts
    expect((await req(`/akaromi/ciphers/${c.id}`, { method: "DELETE", token: TOKEN_A })).status).toBe(409)

    // Restore brings it back
    const rest = await req(`/akaromi/ciphers/${c.id}/restore`, { method: "POST", token: TOKEN_A })
    expect(rest.status).toBe(200)
    expect((await mockDb.vault_ciphers.where({ id: c.id }).first())?.deletedAt).toBeNull()

    // Permanent delete removes record
    const perm = await req(`/akaromi/ciphers/${c.id}?permanent=true`, { method: "DELETE", token: TOKEN_A })
    expect(perm.status).toBe(200)
    expect(((await perm.json()) as { permanent: boolean }).permanent).toBe(true)
    expect(await mockDb.vault_ciphers.where({ id: c.id }).first()).toBeNull()
  })

  test("DELETE and restore enforce tenant isolation (IDOR -> 404)", async () => {
    const foreign = await seedCipher({ userId: USER_B.id, deletedAt: new Date() })
    expect((await req(`/akaromi/ciphers/${foreign.id}`, { method: "DELETE", token: TOKEN_A })).status).toBe(404)
    expect((await req(`/akaromi/ciphers/${foreign.id}?permanent=true`, { method: "DELETE", token: TOKEN_A })).status).toBe(404)
    expect((await req(`/akaromi/ciphers/${foreign.id}/restore`, { method: "POST", token: TOKEN_A })).status).toBe(404)
    expect(await mockDb.vault_ciphers.where({ id: foreign.id }).first()).not.toBeNull()
  })

  test("DELETE /trash empties only current user's trashed ciphers", async () => {
    const aActive = await seedCipher({ userId: USER_A.id })
    const aTrash1 = await seedCipher({ userId: USER_A.id, deletedAt: new Date() })
    const aTrash2 = await seedCipher({ userId: USER_A.id, deletedAt: new Date() })
    const bTrash = await seedCipher({ userId: USER_B.id, deletedAt: new Date() })

    const res = await req("/akaromi/ciphers/trash", { method: "DELETE", token: TOKEN_A })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { count: number }).count).toBe(2)

    expect(await mockDb.vault_ciphers.where({ id: aActive.id }).first()).not.toBeNull()
    expect(await mockDb.vault_ciphers.where({ id: aTrash1.id }).first()).toBeNull()
    expect(await mockDb.vault_ciphers.where({ id: aTrash2.id }).first()).toBeNull()
    expect(await mockDb.vault_ciphers.where({ id: bTrash.id }).first()).not.toBeNull()

    const emptyAgain = await req("/akaromi/ciphers/trash", { method: "DELETE", token: TOKEN_A })
    expect(((await emptyAgain.json()) as { count: number }).count).toBe(0)
  })
})

describe("POST /akaromi/ciphers/batch", () => {
  test("validates ids bounds and action enum", async () => {
    expect((await req("/akaromi/ciphers/batch", { method: "POST", token: TOKEN_A, body: { ids: [], action: "trash" } })).status).toBe(422)
    expect((await req("/akaromi/ciphers/batch", { method: "POST", token: TOKEN_A, body: { ids: ["a"], action: "nuke" } })).status).toBe(422)
    const tooMany = Array.from({ length: MAX_IMPORT_BATCH_SIZE + 1 }, (_, i) => `id-${i}`)
    expect((await req("/akaromi/ciphers/batch", { method: "POST", token: TOKEN_A, body: { ids: tooMany, action: "trash" } })).status).toBe(422)
  })

  test("trash, favorite, restore, and delete act strictly on owned eligible items and deduplicate ids", async () => {
    const a1 = await seedCipher({ userId: USER_A.id, favorite: false })
    const a2 = await seedCipher({ userId: USER_A.id, favorite: false })
    const aTrashed = await seedCipher({ userId: USER_A.id, deletedAt: new Date() })
    const b1 = await seedCipher({ userId: USER_B.id, favorite: false })

    // Favorite defaults to true, ignores trashed and foreign items
    const favRes = await req("/akaromi/ciphers/batch", {
      method: "POST",
      token: TOKEN_A,
      body: { ids: [a1.id, a1.id, a2.id, aTrashed.id, b1.id], action: "favorite" },
    })
    expect(favRes.status).toBe(200)
    const favBody = (await favRes.json()) as { count: number; ids: string[] }
    expect(favBody.count).toBe(2)
    expect(favBody.ids.sort()).toEqual([a1.id, a2.id].sort())
    expect((await mockDb.vault_ciphers.where({ id: b1.id }).first())?.favorite).toBe(false)

    // Unfavorite with favorite: false
    const unfavRes = await req("/akaromi/ciphers/batch", {
      method: "POST",
      token: TOKEN_A,
      body: { ids: [a1.id], action: "favorite", favorite: false },
    })
    expect(unfavRes.status).toBe(200)
    expect((await mockDb.vault_ciphers.where({ id: a1.id }).first())?.favorite).toBe(false)

    // Trash ignores already trashed and foreign items
    const trashRes = await req("/akaromi/ciphers/batch", {
      method: "POST",
      token: TOKEN_A,
      body: { ids: [a1.id, aTrashed.id, b1.id], action: "trash" },
    })
    expect(trashRes.status).toBe(200)
    expect(((await trashRes.json()) as { count: number }).count).toBe(1)
    expect((await mockDb.vault_ciphers.where({ id: b1.id }).first())?.deletedAt).toBeNull()

    // Restore ignores active items and foreign items
    const restoreRes = await req("/akaromi/ciphers/batch", {
      method: "POST",
      token: TOKEN_A,
      body: { ids: [a1.id, a2.id, aTrashed.id, b1.id], action: "restore" },
    })
    expect(restoreRes.status).toBe(200)
    const restoreBody = (await restoreRes.json()) as { count: number; ids: string[] }
    expect(restoreBody.count).toBe(2)
    expect(restoreBody.ids.sort()).toEqual([a1.id, aTrashed.id].sort())

    // Permanent delete removes owned active + trashed items, preserves Bob's
    await mockDb.vault_ciphers.where({ id: aTrashed.id }).updateFirst({ deletedAt: new Date() })
    const delRes = await req("/akaromi/ciphers/batch", {
      method: "POST",
      token: TOKEN_A,
      body: { ids: [a1.id, aTrashed.id, b1.id], action: "delete" },
    })
    expect(delRes.status).toBe(200)
    expect(((await delRes.json()) as { count: number }).count).toBe(2)
    expect(await mockDb.vault_ciphers.where({ id: a1.id }).first()).toBeNull()
    expect(await mockDb.vault_ciphers.where({ id: aTrashed.id }).first()).toBeNull()
    expect(await mockDb.vault_ciphers.where({ id: b1.id }).first()).not.toBeNull()
    expect(TOKEN_B).toBeTruthy()
  })
})
