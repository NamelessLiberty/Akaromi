import { beforeEach, describe, expect, test } from "bun:test"
import { req, resetAllMocks, TOKEN_A, TOKEN_B } from "./helpers/harness"

beforeEach(() => {
  resetAllMocks()
})

describe("GET & PUT /akaromi/settings", () => {
  test("returns defaults when user has no saved settings", async () => {
    const res = await req("/akaromi/settings", { token: TOKEN_A })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      settings: {
        autoLockMinutes: 15,
        clipboardTimeoutSeconds: 30,
        maskStyle: "pixel",
        fixedMaskLength: 12,
      },
    })
  })

  test("upserts settings and isolates per user", async () => {
    const put1 = await req("/akaromi/settings", {
      method: "PUT",
      token: TOKEN_A,
      body: {
        autoLockMinutes: 5,
        clipboardTimeoutSeconds: 60,
        maskStyle: "diamonds",
        fixedMaskLength: 0,
      },
    })
    expect(put1.status).toBe(200)
    expect(((await put1.json()) as { settings: Record<string, unknown> }).settings).toEqual({
      autoLockMinutes: 5,
      clipboardTimeoutSeconds: 60,
      maskStyle: "diamonds",
      fixedMaskLength: 0,
    })

    // Bob still sees defaults
    const bobGet = await req("/akaromi/settings", { token: TOKEN_B })
    expect(((await bobGet.json()) as { settings: { maskStyle: string } }).settings.maskStyle).toBe("pixel")

    // Update Alice's existing row
    const put2 = await req("/akaromi/settings", {
      method: "PUT",
      token: TOKEN_A,
      body: {
        autoLockMinutes: 30,
        clipboardTimeoutSeconds: 15,
        maskStyle: "dots",
        fixedMaskLength: 16,
      },
    })
    expect(put2.status).toBe(200)

    const aliceGet = await req("/akaromi/settings", { token: TOKEN_A })
    expect(await aliceGet.json()).toEqual({
      success: true,
      settings: {
        autoLockMinutes: 30,
        clipboardTimeoutSeconds: 15,
        maskStyle: "dots",
        fixedMaskLength: 16,
      },
    })
  })

  test("rejects out-of-bounds values and disallowed maskStyle (e.g. blur) with 422", async () => {
    const badPayloads = [
      { autoLockMinutes: -1, clipboardTimeoutSeconds: 30, maskStyle: "pixel", fixedMaskLength: 12 },
      { autoLockMinutes: 1441, clipboardTimeoutSeconds: 30, maskStyle: "pixel", fixedMaskLength: 12 },
      { autoLockMinutes: 15, clipboardTimeoutSeconds: 601, maskStyle: "pixel", fixedMaskLength: 12 },
      { autoLockMinutes: 15, clipboardTimeoutSeconds: 30, maskStyle: "blur", fixedMaskLength: 12 },
      { autoLockMinutes: 15, clipboardTimeoutSeconds: 30, maskStyle: "pixel", fixedMaskLength: 33 },
    ]
    for (const body of badPayloads) {
      const res = await req("/akaromi/settings", { method: "PUT", token: TOKEN_A, body })
      expect(res.status).toBe(422)
    }
  })
})
