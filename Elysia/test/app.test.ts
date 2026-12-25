import { beforeEach, describe, expect, test } from "bun:test"
import { mockDb, mockEleuthia, req, resetAllMocks, TOKEN_A, USER_A } from "./helpers/harness"

const { env } = await import("../src/env/env")
const { isValidInternalService } = await import("../src/plugins/auth")
const { getRequestToken, normalizeByteLength, problemResponse, safeSecretEqual } = await import("../src/utils/security")

beforeEach(() => {
  resetAllMocks()
})

describe("System & public routes", () => {
  test("GET /health returns ok", async () => {
    const res = await req("/health")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, service: "akaromi" })
  })

  test("GET /akaromi/time returns valid UTC epoch and ISO string", async () => {
    const before = Date.now()
    const res = await req("/akaromi/time")
    const after = Date.now()
    expect(res.status).toBe(200)
    const body = (await res.json()) as { serverTimeMs: number; iso: string }
    expect(typeof body.serverTimeMs).toBe("number")
    expect(body.serverTimeMs).toBeGreaterThanOrEqual(before - 5)
    expect(body.serverTimeMs).toBeLessThanOrEqual(after + 5)
    expect(Number.isNaN(new Date(body.iso).getTime())).toBe(false)
  })

  test("GET /info returns app metadata", async () => {
    const res = await req("/info")
    expect(res.status).toBe(200)
    const body = (await res.json()) as { name?: string }
    expect(body.name).toBeTruthy()
  })

  test("GET /config returns defaults and POST /config updates runtime config", async () => {
    const svcHeaders = { "x-service-secret": env.INTERNAL_SERVICE_SECRET }
    const unauthRes = await req("/config")
    expect(unauthRes.status).toBe(401)

    const getRes = await req("/config", { headers: svcHeaders })
    expect(getRes.status).toBe(200)
    const initial = (await getRes.json()) as { id: string; settings: { rateLimit: { limit: number; windowMs: number } } }
    expect(initial.id).toBe("akaromi")
    expect(initial.settings.rateLimit.limit).toBeGreaterThan(0)

    const postRes = await req("/config", {
      method: "POST",
      headers: svcHeaders,
      body: {
        settings: {
          rateLimit: { limit: 500, windowMs: 60_000 },
        },
      },
    })
    expect(postRes.status).toBe(200)
    const updated = (await postRes.json()) as { settings: { rateLimit: { limit: number; windowMs: number } } }
    expect(updated.settings.rateLimit).toEqual({ limit: 500, windowMs: 60_000 })
    expect(mockDb.config.rows.length).toBe(1)
  })

  test("POST /config rejects invalid schema", async () => {
    const res = await req("/config", {
      method: "POST",
      headers: { "x-service-secret": env.INTERNAL_SERVICE_SECRET },
      body: {
        settings: {
          rateLimit: { limit: 0, windowMs: 10 },
        },
      },
    })
    expect(res.status).toBe(422)
  })
})

describe("Authentication plugin & token parsing", () => {
  test("accepts Bearer token, eleuthia_session cookie, x-api-key, and apikey headers", async () => {
    expect((await req("/akaromi/settings", { token: TOKEN_A })).status).toBe(200)
    expect((await req("/akaromi/settings", { cookie: `other=1; eleuthia_session=${encodeURIComponent(TOKEN_A)}` })).status).toBe(200)
    expect((await req("/akaromi/settings", { headers: { "x-api-key": TOKEN_A } })).status).toBe(200)
    expect((await req("/akaromi/settings", { headers: { apikey: TOKEN_A } })).status).toBe(200)
  })

  test("rejects missing or invalid tokens with 401 problem response", async () => {
    const resMissing = await req("/akaromi/ciphers")
    expect(resMissing.status).toBe(401)
    expect(((await resMissing.json()) as { code: string }).code).toBe("unauthorized")

    mockEleuthia.verifyBehavior = "invalid"
    const resInvalid = await req("/akaromi/ciphers", { token: "bad-token" })
    expect(resInvalid.status).toBe(401)
  })

  test("fails closed (401) when Eleuthia verifier throws", async () => {
    mockEleuthia.verifyBehavior = "throw"
    const res = await req("/akaromi/ciphers", { token: TOKEN_A })
    expect(res.status).toBe(401)
  })

  test("x-service-secret NEVER bypasses zero-knowledge vault authentication", async () => {
    const res = await req("/akaromi/ciphers", {
      headers: { "x-service-secret": env.INTERNAL_SERVICE_SECRET || "any-secret" },
    })
    expect(res.status).toBe(401)
  })

  test("all protected endpoints reject unauthenticated requests with 401", async () => {
    const endpoints: Array<[string, string, unknown?]> = [
      ["GET", "/akaromi/ciphers"],
      ["GET", "/akaromi/ciphers/some-id"],
      ["POST", "/akaromi/ciphers", { type: "LOGIN", encryptedTitle: "t", encryptedData: "d" }],
      ["PUT", "/akaromi/ciphers/some-id", { encryptedTitle: "t" }],
      ["PATCH", "/akaromi/ciphers/some-id", { favorite: true }],
      ["POST", "/akaromi/ciphers/some-id/restore"],
      ["DELETE", "/akaromi/ciphers/trash"],
      ["DELETE", "/akaromi/ciphers/some-id"],
      ["POST", "/akaromi/ciphers/batch", { ids: ["id-1"], action: "trash" }],
      ["GET", "/akaromi/encryption/keys"],
      ["PUT", "/akaromi/encryption/keys", { pqePublicKey: "pk", pqeEncryptedPrivateKey: '{"salt":"s","iv":"i","wrapped":"w"}' }],
      ["GET", "/akaromi/vault/sync"],
      ["GET", "/akaromi/vault/export"],
      ["POST", "/akaromi/vault/import", { ciphers: [] }],
      ["GET", "/akaromi/pin/status"],
      ["POST", "/akaromi/pin/attempt"],
      ["POST", "/akaromi/pin/reset"],
      ["POST", "/akaromi/passkeys/register/options", {}],
      ["POST", "/akaromi/passkeys/register/verify", { challengeId: "c1", response: {} }],
      ["POST", "/akaromi/passkeys/authenticate/options", {}],
      ["POST", "/akaromi/passkeys/authenticate/verify", { challengeId: "c1", publicKey: "pk", credentialId: "id", counter: 0, response: {} }],
      ["GET", "/akaromi/settings"],
      ["PUT", "/akaromi/settings", { autoLockMinutes: 15, clipboardTimeoutSeconds: 30, maskStyle: "pixel", fixedMaskLength: 12 }],
    ]
    for (const [method, path, body] of endpoints) {
      const res = await req(path, { method, body })
      expect(res.status).toBe(401)
    }
  })

  test("security helper utilities", () => {
    expect(safeSecretEqual("super-secret", "super-secret")).toBe(true)
    expect(safeSecretEqual("super-secret", "super-secreX")).toBe(false)
    expect(safeSecretEqual("short", "longer")).toBe(false)

    expect(getRequestToken(new Headers({ authorization: "Bearer abc" }))).toBe("abc")
    expect(getRequestToken(new Headers({ "x-api-key": "k1" }))).toBe("k1")
    expect(getRequestToken(new Headers({ apikey: "k2" }))).toBe("k2")
    expect(getRequestToken(new Headers({ cookie: "eleuthia_session=tok%2B1" }))).toBe("tok+1")
    expect(getRequestToken(new Headers({ cookie: "eleuthia_session=%E0%A4%A" }))).toBeNull()
    expect(getRequestToken(new Headers())).toBeNull()

    expect(isValidInternalService(new Headers())).toBe(false)
    expect(isValidInternalService(new Headers({ "x-service-secret": "wrong" }))).toBe(false)
    if (env.INTERNAL_SERVICE_SECRET) {
      expect(isValidInternalService(new Headers({ "x-service-secret": env.INTERNAL_SERVICE_SECRET }))).toBe(true)
    }

    expect(normalizeByteLength("héllo")).toBe(6)
    expect(problemResponse(404, "not-found", "Not Found", "Missing")).toEqual({
      type: "urn:akaromi:problem:not-found",
      title: "Not Found",
      status: 404,
      detail: "Missing",
      code: "not-found",
    })
    expect(USER_A.id).toBe("user-a-id")
  })

  test("enforces CSRF protection on cookie-authenticated mutations only", async () => {
    const cookieHeader = `eleuthia_session=${encodeURIComponent(TOKEN_A)}`
    const payload = { autoLockMinutes: 10, clipboardTimeoutSeconds: 30, maskStyle: "pixel", fixedMaskLength: 12 }

    // Missing Origin/Referer/Sec-Fetch-Site rejected
    const missing = await req("/akaromi/settings", { method: "PUT", cookie: cookieHeader, body: payload })
    expect(missing.status).toBe(403)
    expect(((await missing.json()) as { code: string }).code).toBe("csrf-forbidden")

    // Cross-site rejected even with matching Origin
    const crossSite = await req("/akaromi/settings", {
      method: "PUT",
      cookie: cookieHeader,
      headers: { origin: "http://localhost:10000", "sec-fetch-site": "cross-site" },
      body: payload,
    })
    expect(crossSite.status).toBe(403)

    // Foreign Origin rejected
    const foreignOrigin = await req("/akaromi/settings", {
      method: "PUT",
      cookie: cookieHeader,
      headers: { origin: "https://evil.example" },
      body: payload,
    })
    expect(foreignOrigin.status).toBe(403)

    // Trusted Origin allowed
    const allowedOrigin = await req("/akaromi/settings", {
      method: "PUT",
      cookie: cookieHeader,
      headers: { origin: "http://localhost:10000" },
      body: payload,
    })
    expect(allowedOrigin.status).toBe(200)

    // Same-origin Sec-Fetch-Site without Origin allowed
    const sameOriginFetch = await req("/akaromi/settings", {
      method: "PUT",
      cookie: cookieHeader,
      headers: { "sec-fetch-site": "same-origin" },
      body: payload,
    })
    expect(sameOriginFetch.status).toBe(200)

    // Bearer token without Origin allowed (non-cookie auth)
    const bearer = await req("/akaromi/settings", { method: "PUT", token: TOKEN_A, body: payload })
    expect(bearer.status).toBe(200)
  })
})
