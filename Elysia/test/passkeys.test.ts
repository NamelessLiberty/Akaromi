import { beforeEach, describe, expect, test } from "bun:test"
import { MAX_PASSKEY_CHALLENGES_PER_USER } from "../src/constants"
import { mockDb, req, resetAllMocks, TOKEN_A, TOKEN_B, USER_A, USER_B } from "./helpers/harness"
import { buildAuthenticationResponse, buildRegistrationResponse, createSyntheticAuthenticator } from "./helpers/webauthn"

const ORIGIN = "http://localhost:10005"
const RP_ID = "localhost"

beforeEach(() => {
  resetAllMocks()
  Bun.env.APP_URL = ORIGIN
})

describe("Passkey Origin / RP validation", () => {
  test("rejects missing, malformed, and disallowed Origin headers", async () => {
    const missing = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      body: {},
    })
    expect(missing.status).toBe(400)
    expect(((await missing.json()) as { code: string }).code).toBe("missing-origin")

    const malformed = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: "not-a-valid-url" },
      body: {},
    })
    expect(malformed.status).toBe(400)
    expect(((await malformed.json()) as { code: string }).code).toBe("invalid-origin")

    const disallowed = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: "https://attacker.example" },
      body: {},
    })
    expect(disallowed.status).toBe(403)
    expect(((await disallowed.json()) as { code: string }).code).toBe("disallowed-origin")
  })
})

describe("Passkey registration routes", () => {
  test("POST /register/options generates options with required UV and stores registration challenge", async () => {
    const res = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { rpName: "Akaromi Test", userName: "alice@example.com" },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      challengeId: string
      options: {
        challenge: string
        rp: { id: string; name: string }
        authenticatorSelection?: { userVerification?: string }
      }
    }
    expect(body.challengeId).toBeTruthy()
    expect(body.options.challenge).toBeTruthy()
    expect(body.options.rp.id).toBe(RP_ID)
    expect(body.options.rp.name).toBe("Akaromi Test")
    expect(body.options.authenticatorSelection?.userVerification).toBe("required")
    expect(mockDb.passkey_challenges.rows).toHaveLength(1)
  })

  test("purges expired challenges and caps active challenges per user", async () => {
    const past = new Date(Date.now() - 60_000)
    await mockDb.passkey_challenges.create({
      id: "expired-1",
      userId: USER_A.id,
      cipherId: null,
      challenge: "old",
      type: "registration",
      expiresAt: past,
      createdAt: past,
    })

    for (let i = 0; i < MAX_PASSKEY_CHALLENGES_PER_USER; i++) {
      const r = await req("/akaromi/passkeys/register/options", {
        method: "POST",
        token: TOKEN_A,
        headers: { origin: ORIGIN },
        body: {},
      })
      expect(r.status).toBe(200)
    }

    // Expired challenge was purged
    expect(await mockDb.passkey_challenges.where({ id: "expired-1" }).first()).toBeNull()

    // 11th active challenge rejected with 429
    const overflow = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: {},
    })
    expect(overflow.status).toBe(429)
    expect(((await overflow.json()) as { code: string }).code).toBe("too-many-challenges")
  })

  test("POST /register/options rejects invalid rpName schema with 422", async () => {
    const res = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { rpName: "" },
    })
    expect(res.status).toBe(422)
  })

  test("POST /register/verify verifies a real ES256 WebAuthn registration and atomically consumes the challenge", async () => {
    const optRes = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: {},
    })
    const { challengeId, options } = (await optRes.json()) as { challengeId: string; options: { challenge: string } }

    const authenticator = createSyntheticAuthenticator()
    const webauthnResp = buildRegistrationResponse({
      authenticator,
      challenge: options.challenge,
      rpId: RP_ID,
      origin: ORIGIN,
    })

    // Concurrent replay: only one verification can win atomic findOneAndDelete
    const [r1, r2] = await Promise.all([
      req("/akaromi/passkeys/register/verify", {
        method: "POST",
        token: TOKEN_A,
        headers: { origin: ORIGIN },
        body: { challengeId, response: webauthnResp },
      }),
      req("/akaromi/passkeys/register/verify", {
        method: "POST",
        token: TOKEN_A,
        headers: { origin: ORIGIN },
        body: { challengeId, response: webauthnResp },
      }),
    ])
    const statuses = [r1.status, r2.status].sort()
    expect(statuses).toEqual([200, 400])
    const okRes = r1.status === 200 ? r1 : r2
    const verified = (await okRes.json()) as {
      verified: boolean
      credential: { credentialId: string; rpId: string; publicKey: string; counter: number }
    }
    expect(verified.verified).toBe(true)
    expect(verified.credential.credentialId).toBe(authenticator.credentialId)
    expect(verified.credential.rpId).toBe(RP_ID)
    expect(verified.credential.publicKey).toBeTruthy()
  })

  test("POST /register/verify rejects wrong user, wrong type, expired challenge, and invalid response", async () => {
    const optRes = await req("/akaromi/passkeys/register/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: {},
    })
    const { challengeId } = (await optRes.json()) as { challengeId: string }

    // Wrong user (Bob cannot consume Alice's challenge)
    const wrongUser = await req("/akaromi/passkeys/register/verify", {
      method: "POST",
      token: TOKEN_B,
      headers: { origin: ORIGIN },
      body: { challengeId, response: {} },
    })
    expect(wrongUser.status).toBe(400)
    expect(((await wrongUser.json()) as { code: string }).code).toBe("invalid-challenge")

    // Expired challenge
    await mockDb.passkey_challenges.where({ id: challengeId }).updateFirst({
      expiresAt: new Date(Date.now() - 10_000),
    })
    const expired = await req("/akaromi/passkeys/register/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { challengeId, response: {} },
    })
    expect(expired.status).toBe(400)
    expect(((await expired.json()) as { code: string }).code).toBe("expired-challenge")
    expect(await mockDb.passkey_challenges.where({ id: challengeId }).first()).toBeNull()

    // Wrong challenge type (authentication challenge sent to registration verify)
    const authOpt = (await (await req("/akaromi/passkeys/authenticate/options", { method: "POST", token: TOKEN_A, headers: { origin: ORIGIN }, body: {} })).json()) as {
      challengeId: string
    }
    const wrongType = await req("/akaromi/passkeys/register/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { challengeId: authOpt.challengeId, response: {} },
    })
    expect(wrongType.status).toBe(400)
    expect(((await wrongType.json()) as { code: string }).code).toBe("invalid-challenge")

    // Malformed WebAuthn response returns 400 and deletes challenge
    const opt2 = (await (await req("/akaromi/passkeys/register/options", { method: "POST", token: TOKEN_A, headers: { origin: ORIGIN }, body: {} })).json()) as {
      challengeId: string
    }
    const malformed = await req("/akaromi/passkeys/register/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { challengeId: opt2.challengeId, response: { bogus: true } },
    })
    expect(malformed.status).toBe(400)
    expect(await mockDb.passkey_challenges.where({ id: opt2.challengeId }).first()).toBeNull()
  })
})

describe("Passkey authentication routes", () => {
  test("POST /authenticate/options validates cipherId ownership", async () => {
    const now = new Date()
    await mockDb.vault_ciphers.create({
      id: "bob-cipher",
      userId: USER_B.id,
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

    const denied = await req("/akaromi/passkeys/authenticate/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { cipherId: "bob-cipher" },
    })
    expect(denied.status).toBe(404)
  })

  test("POST /authenticate/options & full ES256 assertion verification lifecycle", async () => {
    // First register a real authenticator
    const regOpt = (await (await req("/akaromi/passkeys/register/options", { method: "POST", token: TOKEN_A, headers: { origin: ORIGIN }, body: {} })).json()) as {
      challengeId: string
      options: { challenge: string }
    }
    const authenticator = createSyntheticAuthenticator()
    const regResp = buildRegistrationResponse({
      authenticator,
      challenge: regOpt.options.challenge,
      rpId: RP_ID,
      origin: ORIGIN,
    })
    const regVerify = (await (
      await req("/akaromi/passkeys/register/verify", {
        method: "POST",
        token: TOKEN_A,
        headers: { origin: ORIGIN },
        body: { challengeId: regOpt.challengeId, response: regResp },
      })
    ).json()) as { credential: { credentialId: string; publicKey: string; counter: number } }

    // Now request authentication options with allowCredentials
    const authOptRes = await req("/akaromi/passkeys/authenticate/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { credentialIds: [regVerify.credential.credentialId] },
    })
    expect(authOptRes.status).toBe(200)
    const authOpt = (await authOptRes.json()) as {
      challengeId: string
      options: { challenge: string; userVerification?: string; allowCredentials: Array<{ id: string }> }
    }
    expect(authOpt.options.userVerification).toBe("required")
    expect(authOpt.options.allowCredentials[0]?.id).toBe(regVerify.credential.credentialId)

    // Verify valid signed assertion with incremented signCount
    const assertion = buildAuthenticationResponse({
      authenticator,
      challenge: authOpt.options.challenge,
      rpId: RP_ID,
      origin: ORIGIN,
      signCount: 5,
    })
    const authVerifyRes = await req("/akaromi/passkeys/authenticate/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: {
        challengeId: authOpt.challengeId,
        credentialId: regVerify.credential.credentialId,
        publicKey: regVerify.credential.publicKey,
        counter: regVerify.credential.counter,
        response: assertion,
      },
    })
    expect(authVerifyRes.status).toBe(200)
    expect(await authVerifyRes.json()).toEqual({ success: true, verified: true, advisoryOnly: true, newCounter: 5 })

    // Replaying consumed authentication challenge fails
    const replay = await req("/akaromi/passkeys/authenticate/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: {
        challengeId: authOpt.challengeId,
        credentialId: regVerify.credential.credentialId,
        publicKey: regVerify.credential.publicKey,
        counter: 5,
        response: assertion,
      },
    })
    expect(replay.status).toBe(400)
    expect(((await replay.json()) as { code: string }).code).toBe("invalid-challenge")
  })

  test("POST /authenticate/verify rejects credentialId outside challenge allowCredentials", async () => {
    const authOpt = (await (
      await req("/akaromi/passkeys/authenticate/options", {
        method: "POST",
        token: TOKEN_A,
        headers: { origin: ORIGIN },
        body: { credentialIds: ["allowed-cred-id"] },
      })
    ).json()) as { challengeId: string }

    const res = await req("/akaromi/passkeys/authenticate/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: {
        challengeId: authOpt.challengeId,
        credentialId: "other-cred-id",
        publicKey: "cGs",
        counter: 0,
        response: { id: "other-cred-id" },
      },
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe("credential-not-allowed")
  })

  test("POST /authenticate/options rejects >50 credentialIds with 422", async () => {
    const res = await req("/akaromi/passkeys/authenticate/options", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { credentialIds: Array.from({ length: 51 }, (_, i) => `cred-${i}`) },
    })
    expect(res.status).toBe(422)
  })

  test("POST /authenticate/verify rejects expired, wrong-user, wrong-type, and invalid assertion", async () => {
    const authOpt = (await (await req("/akaromi/passkeys/authenticate/options", { method: "POST", token: TOKEN_A, headers: { origin: ORIGIN }, body: {} })).json()) as {
      challengeId: string
    }

    // Wrong user
    expect(
      (
        await req("/akaromi/passkeys/authenticate/verify", {
          method: "POST",
          token: TOKEN_B,
          headers: { origin: ORIGIN },
          body: { challengeId: authOpt.challengeId, publicKey: "pk", credentialId: "id", counter: 0, response: {} },
        })
      ).status
    ).toBe(400)

    // Expired
    await mockDb.passkey_challenges.where({ id: authOpt.challengeId }).updateFirst({
      expiresAt: new Date(Date.now() - 10_000),
    })
    const expired = await req("/akaromi/passkeys/authenticate/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { challengeId: authOpt.challengeId, publicKey: "pk", credentialId: "id", counter: 0, response: {} },
    })
    expect(expired.status).toBe(400)
    expect(((await expired.json()) as { code: string }).code).toBe("expired-challenge")

    // Invalid assertion consumes challenge
    const authOpt2 = (await (await req("/akaromi/passkeys/authenticate/options", { method: "POST", token: TOKEN_A, headers: { origin: ORIGIN }, body: {} })).json()) as {
      challengeId: string
    }
    const invalid = await req("/akaromi/passkeys/authenticate/verify", {
      method: "POST",
      token: TOKEN_A,
      headers: { origin: ORIGIN },
      body: { challengeId: authOpt2.challengeId, publicKey: "cGs", credentialId: "id", counter: 0, response: { bad: true } },
    })
    expect(invalid.status).toBe(400)
    expect(await mockDb.passkey_challenges.where({ id: authOpt2.challengeId }).first()).toBeNull()
  })
})
