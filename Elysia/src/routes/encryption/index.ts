import { Elysia, t } from "elysia"
import {
  HTTP_BAD_GATEWAY,
  HTTP_BAD_REQUEST,
  HTTP_CONFLICT,
  HTTP_OK,
  ML_KEM_768_PUBLIC_KEY_BYTES,
  PQE_MAX_ITERATIONS,
  PQE_MIN_ITERATIONS,
  PQE_WRAP_IV_BYTES,
  PQE_WRAP_SALT_BYTES,
} from "../../constants"
import { akaromiAuthPlugin } from "../../plugins/auth"
import { eleuthiaServer } from "../../utils/eleuthia-eden"
import { decodeStrictBase64, problemResponse } from "../../utils/security"

const MAX_PQE_KEY_BYTES = 16_384

const pqeKeyUploadBody = t.Object({
  pqePublicKey: t.String({ minLength: 1, maxLength: MAX_PQE_KEY_BYTES }),
  pqeEncryptedPrivateKey: t.String({ minLength: 1, maxLength: MAX_PQE_KEY_BYTES }),
  pqeKeyVersion: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
  confirmRotate: t.Optional(t.Boolean()),
})

/**
 * Authenticated proxy to Eleuthia's encrypted PQE key-material endpoint via Eden Treaty.
 * Returns ONLY the user's own public key and *encrypted* private key envelope (+ salt/iv).
 */
export const encryptionRoutes = new Elysia({ name: "akaromi-encryption-routes", prefix: "/akaromi/encryption" })
  .use(akaromiAuthPlugin)
  .get(
    "/keys",
    {
      requireAuth: true,
      detail: { summary: "Fetch authenticated user's encrypted PQE key material", tags: ["Encryption"] },
    },
    async ({ auth, status }) => {
      const user = auth.user!
      const token = auth.token!

      try {
        const { data, error } = await eleuthiaServer.eleuthia.encryption["pqe-key"].get({
          headers: { authorization: `Bearer ${token}` },
        })

        if (error || !data) {
          return status(
            HTTP_BAD_GATEWAY,
            problemResponse(HTTP_BAD_GATEWAY, "eleuthia-error", "Bad Gateway", "Unable to retrieve encryption key material from Eleuthia.")
          )
        }

        const payload = data as {
          pqePublicKey: string | null
          pqeEncryptedPrivateKey: string | null
          pqeKeyVersion: number | null
        }

        return status(HTTP_OK, {
          success: true,
          userId: user.id,
          algorithm: "ML-KEM-768+AES-256-GCM",
          pqePublicKey: payload.pqePublicKey ?? null,
          pqeEncryptedPrivateKey: payload.pqeEncryptedPrivateKey ?? null,
          pqeKeyVersion: payload.pqeKeyVersion ?? null,
        })
      } catch {
        return status(
          HTTP_BAD_GATEWAY,
          problemResponse(HTTP_BAD_GATEWAY, "eleuthia-unreachable", "Bad Gateway", "Encryption key service is temporarily unavailable.")
        )
      }
    }
  )
  .put(
    "/keys",
    {
      requireAuth: true,
      body: pqeKeyUploadBody,
      detail: { summary: "Store authenticated user's client-wrapped PQE keypair", tags: ["Encryption"] },
    },
    async ({ auth, body, status }) => {
      const token = auth.token!

      const decodedPublicKey = decodeStrictBase64(body.pqePublicKey)
      if (!decodedPublicKey || decodedPublicKey.length !== ML_KEM_768_PUBLIC_KEY_BYTES) {
        return status(
          HTTP_BAD_REQUEST,
          problemResponse(
            HTTP_BAD_REQUEST,
            "invalid-public-key",
            "Bad Request",
            `Public key must be valid base64 encoding exactly ${ML_KEM_768_PUBLIC_KEY_BYTES} bytes (ML-KEM-768).`
          )
        )
      }

      let parsedEnvelope: unknown
      try {
        parsedEnvelope = JSON.parse(body.pqeEncryptedPrivateKey)
      } catch {
        return status(
          HTTP_BAD_REQUEST,
          problemResponse(HTTP_BAD_REQUEST, "invalid-envelope", "Bad Request", "Encrypted private key must be a valid JSON envelope.")
        )
      }

      if (typeof parsedEnvelope !== "object" || parsedEnvelope === null || Array.isArray(parsedEnvelope)) {
        return status(
          HTTP_BAD_REQUEST,
          problemResponse(HTTP_BAD_REQUEST, "invalid-envelope", "Bad Request", "Encrypted private key envelope must be a JSON object.")
        )
      }

      const envObj = parsedEnvelope as Record<string, unknown>
      if (typeof envObj.salt !== "string" || typeof envObj.iv !== "string" || typeof envObj.wrapped !== "string") {
        return status(
          HTTP_BAD_REQUEST,
          problemResponse(HTTP_BAD_REQUEST, "invalid-envelope", "Bad Request", "Encrypted private key envelope is missing required fields.")
        )
      }

      const decodedSalt = decodeStrictBase64(envObj.salt)
      const decodedIv = decodeStrictBase64(envObj.iv)
      const decodedWrapped = decodeStrictBase64(envObj.wrapped)
      if (
        !decodedSalt ||
        decodedSalt.length !== PQE_WRAP_SALT_BYTES ||
        !decodedIv ||
        decodedIv.length !== PQE_WRAP_IV_BYTES ||
        !decodedWrapped ||
        decodedWrapped.length === 0
      ) {
        return status(
          HTTP_BAD_REQUEST,
          problemResponse(
            HTTP_BAD_REQUEST,
            "invalid-envelope",
            "Bad Request",
            `Envelope must contain valid base64 salt (${PQE_WRAP_SALT_BYTES} bytes), iv (${PQE_WRAP_IV_BYTES} bytes), and non-empty wrapped ciphertext.`
          )
        )
      }

      if (
        typeof envObj.iterations !== "number" ||
        !Number.isInteger(envObj.iterations) ||
        envObj.iterations < PQE_MIN_ITERATIONS ||
        envObj.iterations > PQE_MAX_ITERATIONS
      ) {
        return status(
          HTTP_BAD_REQUEST,
          problemResponse(
            HTTP_BAD_REQUEST,
            "invalid-envelope",
            "Bad Request",
            `Envelope iterations must be an integer between ${PQE_MIN_ITERATIONS} and ${PQE_MAX_ITERATIONS}.`
          )
        )
      }

      const nextVersion = body.pqeKeyVersion ?? 2

      try {
        const { data: existingData, error: getError } = await eleuthiaServer.eleuthia.encryption["pqe-key"].get({
          headers: { authorization: `Bearer ${token}` },
        })
        if (getError || !existingData) {
          return status(
            HTTP_BAD_GATEWAY,
            problemResponse(HTTP_BAD_GATEWAY, "eleuthia-error", "Bad Gateway", "Unable to verify existing encryption key state.")
          )
        }

        const existing = existingData as {
          pqePublicKey: string | null
          pqeEncryptedPrivateKey: string | null
          pqeKeyVersion: number | null
        }

        const hasExistingKeys = existing.pqePublicKey !== null || existing.pqeEncryptedPrivateKey !== null
        if (hasExistingKeys) {
          if (body.confirmRotate !== true) {
            return status(
              HTTP_CONFLICT,
              problemResponse(
                HTTP_CONFLICT,
                "key-already-exists",
                "Conflict",
                "Existing encryption keys cannot be overwritten without confirmRotate: true."
              )
            )
          }
          if (typeof existing.pqeKeyVersion === "number" && nextVersion <= existing.pqeKeyVersion) {
            return status(
              HTTP_CONFLICT,
              problemResponse(
                HTTP_CONFLICT,
                "invalid-key-version",
                "Conflict",
                `Key rotation requires pqeKeyVersion greater than current version (${existing.pqeKeyVersion}).`
              )
            )
          }
        }

        const { error } = await eleuthiaServer.eleuthia.encryption["pqe-key"].put(
          {
            pqePublicKey: body.pqePublicKey,
            pqeEncryptedPrivateKey: body.pqeEncryptedPrivateKey,
            pqeKeyVersion: nextVersion,
          },
          {
            headers: { authorization: `Bearer ${token}` },
          }
        )

        if (error) {
          return status(
            HTTP_BAD_GATEWAY,
            problemResponse(HTTP_BAD_GATEWAY, "eleuthia-error", "Bad Gateway", "Failed to save encryption key material.")
          )
        }

        return { success: true }
      } catch {
        return status(
          HTTP_BAD_GATEWAY,
          problemResponse(HTTP_BAD_GATEWAY, "eleuthia-unreachable", "Bad Gateway", "Encryption key service is temporarily unavailable.")
        )
      }
    }
  )
