import { beforeEach, describe, expect, test } from "bun:test"
import { mockEleuthia, req, resetAllMocks, TOKEN_A, USER_A } from "./helpers/harness"

beforeEach(() => {
  resetAllMocks()
})

describe("GET /akaromi/encryption/keys", () => {
  test("returns encrypted PQE key material for authenticated user", async () => {
    const res = await req("/akaromi/encryption/keys", { token: TOKEN_A })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.success).toBe(true)
    expect(body.userId).toBe(USER_A.id)
    expect(body.algorithm).toBe("ML-KEM-768+AES-256-GCM")
    expect(body.pqePublicKey).toBe("pub-key-alice")
    expect(body.pqeKeyVersion).toBe(2)
  })

  test("returns null key fields when user has not initialized PQE keys yet", async () => {
    mockEleuthia.pqeGetResult = {
      data: { pqePublicKey: null, pqeEncryptedPrivateKey: null, pqeKeyVersion: null },
      error: null,
    }
    const res = await req("/akaromi/encryption/keys", { token: TOKEN_A })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.pqePublicKey).toBeNull()
    expect(body.pqeEncryptedPrivateKey).toBeNull()
    expect(body.pqeKeyVersion).toBeNull()
  })

  test("returns 502 when Eleuthia responds with error", async () => {
    mockEleuthia.pqeGetResult = { data: null, error: { status: 500 } }
    const res = await req("/akaromi/encryption/keys", { token: TOKEN_A })
    expect(res.status).toBe(502)
    expect(((await res.json()) as { code: string }).code).toBe("eleuthia-error")
  })

  test("returns 502 when Eleuthia is unreachable", async () => {
    mockEleuthia.pqeGetThrow = true
    const res = await req("/akaromi/encryption/keys", { token: TOKEN_A })
    expect(res.status).toBe(502)
    expect(((await res.json()) as { code: string }).code).toBe("eleuthia-unreachable")
  })
})

describe("PUT /akaromi/encryption/keys", () => {
  const validPublicKey = Buffer.alloc(1184, 7).toString("base64")
  const validPublicKey2 = Buffer.alloc(1184, 9).toString("base64")
  const validSalt = Buffer.alloc(16, 1).toString("base64")
  const validIv = Buffer.alloc(12, 2).toString("base64")
  const validWrapped = Buffer.alloc(64, 3).toString("base64")
  const validEnvelope = JSON.stringify({
    version: 2,
    iterations: 310_000,
    salt: validSalt,
    iv: validIv,
    wrapped: validWrapped,
  })

  test("stores valid client-wrapped keypair on initial setup with default version 2", async () => {
    mockEleuthia.pqeGetResult = {
      data: { pqePublicKey: null, pqeEncryptedPrivateKey: null, pqeKeyVersion: null },
      error: null,
    }
    const res = await req("/akaromi/encryption/keys", {
      method: "PUT",
      token: TOKEN_A,
      body: { pqePublicKey: validPublicKey, pqeEncryptedPrivateKey: validEnvelope },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(mockEleuthia.pqePutCalls).toHaveLength(1)
    expect(mockEleuthia.pqePutCalls[0]!.body).toEqual({
      pqePublicKey: validPublicKey,
      pqeEncryptedPrivateKey: validEnvelope,
      pqeKeyVersion: 2,
    })
  })

  test("rejects overwriting existing keypair without confirmRotate: true", async () => {
    const res = await req("/akaromi/encryption/keys", {
      method: "PUT",
      token: TOKEN_A,
      body: { pqePublicKey: validPublicKey2, pqeEncryptedPrivateKey: validEnvelope, pqeKeyVersion: 3 },
    })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe("key-already-exists")
    expect(mockEleuthia.pqePutCalls).toHaveLength(0)
  })

  test("rejects key rotation with non-monotonic pqeKeyVersion", async () => {
    const res = await req("/akaromi/encryption/keys", {
      method: "PUT",
      token: TOKEN_A,
      body: { pqePublicKey: validPublicKey2, pqeEncryptedPrivateKey: validEnvelope, pqeKeyVersion: 2, confirmRotate: true },
    })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe("invalid-key-version")
    expect(mockEleuthia.pqePutCalls).toHaveLength(0)
  })

  test("allows explicit rotation with confirmRotate: true and strictly higher pqeKeyVersion", async () => {
    const res = await req("/akaromi/encryption/keys", {
      method: "PUT",
      token: TOKEN_A,
      body: { pqePublicKey: validPublicKey2, pqeEncryptedPrivateKey: validEnvelope, pqeKeyVersion: 3, confirmRotate: true },
    })
    expect(res.status).toBe(200)
    expect((mockEleuthia.pqePutCalls[0]!.body as { pqeKeyVersion: number }).pqeKeyVersion).toBe(3)
  })

  test("rejects invalid public key length or malformed base64 with 400", async () => {
    for (const badKey of ["not-base64!!!", Buffer.alloc(32, 1).toString("base64")]) {
      const res = await req("/akaromi/encryption/keys", {
        method: "PUT",
        token: TOKEN_A,
        body: { pqePublicKey: badKey, pqeEncryptedPrivateKey: validEnvelope },
      })
      expect(res.status).toBe(400)
      expect(((await res.json()) as { code: string }).code).toBe("invalid-public-key")
    }
    expect(mockEleuthia.pqePutCalls).toHaveLength(0)
  })

  test("rejects non-JSON encrypted private key envelope with 400", async () => {
    const res = await req("/akaromi/encryption/keys", {
      method: "PUT",
      token: TOKEN_A,
      body: { pqePublicKey: validPublicKey, pqeEncryptedPrivateKey: "not-json{{{" },
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe("invalid-envelope")
    expect(mockEleuthia.pqePutCalls).toHaveLength(0)
  })

  test("rejects JSON envelope missing or invalid salt/iv/wrapped/iterations with 400", async () => {
    const badEnvelopes = [
      { salt: validSalt, iv: validIv },
      { salt: validSalt, wrapped: validWrapped },
      { iv: validIv, wrapped: validWrapped },
      { salt: Buffer.alloc(8).toString("base64"), iv: validIv, wrapped: validWrapped, iterations: 310_000 },
      { salt: validSalt, iv: Buffer.alloc(16).toString("base64"), wrapped: validWrapped, iterations: 310_000 },
      { salt: validSalt, iv: validIv, wrapped: "!!!", iterations: 310_000 },
      { salt: validSalt, iv: validIv, wrapped: validWrapped, iterations: 50_000 },
      { salt: validSalt, iv: validIv, wrapped: validWrapped, iterations: 3_000_000 },
      { salt: validSalt, iv: validIv, wrapped: validWrapped, iterations: 150_000.5 },
      { salt: validSalt, iv: validIv, wrapped: validWrapped },
      "hello",
      null,
      [],
    ]
    for (const bad of badEnvelopes) {
      const res = await req("/akaromi/encryption/keys", {
        method: "PUT",
        token: TOKEN_A,
        body: { pqePublicKey: validPublicKey, pqeEncryptedPrivateKey: JSON.stringify(bad) },
      })
      expect(res.status).toBe(400)
      expect(((await res.json()) as { code: string }).code).toBe("invalid-envelope")
    }
    expect(mockEleuthia.pqePutCalls).toHaveLength(0)
  })

  test("rejects invalid body schema with 422", async () => {
    expect(
      (await req("/akaromi/encryption/keys", { method: "PUT", token: TOKEN_A, body: { pqePublicKey: "", pqeEncryptedPrivateKey: validEnvelope } })).status
    ).toBe(422)
    expect(
      (await req("/akaromi/encryption/keys", { method: "PUT", token: TOKEN_A, body: { pqePublicKey: validPublicKey, pqeEncryptedPrivateKey: validEnvelope, pqeKeyVersion: 0 } })).status
    ).toBe(422)
    expect(
      (await req("/akaromi/encryption/keys", { method: "PUT", token: TOKEN_A, body: { pqePublicKey: "x".repeat(16_385), pqeEncryptedPrivateKey: validEnvelope } })).status
    ).toBe(422)
  })

  test("returns 502 when Eleuthia fails or throws during save", async () => {
    mockEleuthia.pqeGetResult = {
      data: { pqePublicKey: null, pqeEncryptedPrivateKey: null, pqeKeyVersion: null },
      error: null,
    }
    mockEleuthia.pqePutResult = { data: null, error: { status: 500 } }
    expect(
      (await req("/akaromi/encryption/keys", { method: "PUT", token: TOKEN_A, body: { pqePublicKey: validPublicKey, pqeEncryptedPrivateKey: validEnvelope } })).status
    ).toBe(502)

    mockEleuthia.pqePutThrow = true
    expect(
      (await req("/akaromi/encryption/keys", { method: "PUT", token: TOKEN_A, body: { pqePublicKey: validPublicKey, pqeEncryptedPrivateKey: validEnvelope } })).status
    ).toBe(502)
  })
})
