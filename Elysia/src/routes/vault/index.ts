import { MongoFieldFilter } from "@prisma/orm-mongo/query-ast/execution"
import { Elysia, t } from "elysia"
import {
  CIPHER_TYPES,
  DEFAULT_ENVELOPE_VERSION,
  DEFAULT_PQE_ALGORITHM,
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_PAYLOAD_TOO_LARGE,
  MAX_CIPHER_DATA_BYTES,
  MAX_CIPHERS_PER_USER,
  MAX_CIPHER_TITLE_BYTES,
  MAX_IMPORT_BATCH_SIZE,
  MAX_IMPORT_TOTAL_BYTES,
  MAX_REQUEST_BODY_BYTES,
  REPROMPT_TYPES,
} from "../../constants"
import { akaromiAuthPlugin } from "../../plugins/auth"
import { db } from "../../prisma/db"
import { generateUuid, normalizeByteLength, problemResponse } from "../../utils/security"
import { countUserCiphers, parsePaginationQuery, serializeCipher } from "../ciphers"

const cipherTypeSchema = t.Union(CIPHER_TYPES.map((v) => t.Literal(v)))
const repromptSchema = t.Union(REPROMPT_TYPES.map((v) => t.Literal(v)))

export const vaultRoutes = new Elysia({ name: "akaromi-vault-routes", prefix: "/akaromi/vault" })
  .onRequest(({ request }) => {
    if (request.method !== "POST") return
    const pathname = new URL(request.url).pathname
    if (pathname !== "/akaromi/vault/import" && pathname !== "/akaromi/vault/import/") return
    const contentLengthHeader = request.headers.get("content-length")
    if (contentLengthHeader !== null) {
      const parsed = Number(contentLengthHeader)
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_REQUEST_BODY_BYTES) {
        return new Response(
          JSON.stringify(
            problemResponse(
              HTTP_PAYLOAD_TOO_LARGE,
              "payload-too-large",
              "Payload Too Large",
              `Request body exceeds maximum allowed size of ${MAX_REQUEST_BODY_BYTES} bytes.`
            )
          ),
          {
            status: HTTP_PAYLOAD_TOO_LARGE,
            headers: { "content-type": "application/json" },
          }
        )
      }
    }
  })
  .use(akaromiAuthPlugin)
  .get(
    "/sync",
    {
      requireAuth: true,
      query: t.Object({
        since: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
      detail: { summary: "Synchronize encrypted vault ciphers since a timestamp", tags: ["Vault"] },
    },
    async ({ auth, query, status }) => {
      const user = auth.user!
      let sinceDate: Date | null = null
      if (query.since) {
        const parsed = new Date(query.since)
        if (Number.isNaN(parsed.getTime())) {
          return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "invalid-timestamp", "Bad Request", "Invalid ISO 8601 timestamp in 'since'."))
        }
        sinceDate = parsed
      }

      const pagination = parsePaginationQuery(query.limit, query.offset)
      if (!pagination.ok) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "invalid-pagination", "Bad Request", pagination.detail))
      }

      let dbQuery = db.orm.vault_ciphers.where({ userId: user.id })
      if (sinceDate) {
        dbQuery = dbQuery.where(MongoFieldFilter.gt("updatedAt", sinceDate))
      }

      const rows = await dbQuery
        .orderBy({ updatedAt: 1, id: 1 })
        .offset(pagination.offset)
        .limit(pagination.limit + 1)
        .all()

      const hasMore = rows.length > pagination.limit
      const page = hasMore ? rows.slice(0, pagination.limit) : rows

      return {
        success: true,
        serverTime: new Date().toISOString(),
        ciphers: page.map(serializeCipher),
        deletedCipherIds: page.filter((r) => r.deletedAt !== null).map((r) => r.id),
        pagination: {
          limit: pagination.limit,
          offset: pagination.offset,
          count: page.length,
          hasMore,
        },
      }
    }
  )
  .get(
    "/export",
    {
      requireAuth: true,
      query: t.Object({
        includeTrash: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
      detail: { summary: "Export opaque encrypted vault records for the authenticated user", tags: ["Vault"] },
    },
    async ({ auth, query, status }) => {
      const user = auth.user!
      const includeTrash = query.includeTrash === "true"
      const pagination = parsePaginationQuery(query.limit, query.offset)
      if (!pagination.ok) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "invalid-pagination", "Bad Request", pagination.detail))
      }

      let dbQuery = db.orm.vault_ciphers.where({ userId: user.id })
      if (!includeTrash) {
        dbQuery = dbQuery.where(MongoFieldFilter.isNull("deletedAt"))
      }

      const rows = await dbQuery
        .orderBy({ createdAt: 1, id: 1 })
        .offset(pagination.offset)
        .limit(pagination.limit + 1)
        .all()

      const hasMore = rows.length > pagination.limit
      const page = hasMore ? rows.slice(0, pagination.limit) : rows

      return {
        success: true,
        exportedAt: new Date().toISOString(),
        ciphers: page.map(serializeCipher),
        pagination: {
          limit: pagination.limit,
          offset: pagination.offset,
          count: page.length,
          hasMore,
        },
      }
    }
  )
  .post(
    "/import",
    {
      requireAuth: true,
      body: t.Object({
        ciphers: t.Array(
          t.Object({
            id: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
            type: cipherTypeSchema,
            encryptedTitle: t.String({ minLength: 1, maxLength: MAX_CIPHER_TITLE_BYTES }),
            encryptedData: t.String({ minLength: 1, maxLength: MAX_CIPHER_DATA_BYTES }),
            favorite: t.Optional(t.Boolean()),
            reprompt: t.Optional(repromptSchema),
            algorithm: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
            envelopeVersion: t.Optional(t.Integer({ minimum: 1, maximum: 10 })),
          }),
          { maxItems: MAX_IMPORT_BATCH_SIZE }
        ),
        overwriteExisting: t.Optional(t.Boolean()),
      }),
      detail: { summary: "Batch-import client-encrypted vault ciphers", tags: ["Vault"] },
    },
    async ({ auth, body, status }) => {
      const user = auth.user!
      if (body.ciphers.length > MAX_IMPORT_BATCH_SIZE) {
        return status(
          HTTP_PAYLOAD_TOO_LARGE,
          problemResponse(HTTP_PAYLOAD_TOO_LARGE, "batch-too-large", "Payload Too Large", `Import batch exceeds maximum of ${MAX_IMPORT_BATCH_SIZE} items.`)
        )
      }

      let totalBytes = 0
      for (const item of body.ciphers) {
        const titleBytes = normalizeByteLength(item.encryptedTitle)
        const dataBytes = normalizeByteLength(item.encryptedData)
        if (titleBytes > MAX_CIPHER_TITLE_BYTES || dataBytes > MAX_CIPHER_DATA_BYTES) {
          return status(
            HTTP_PAYLOAD_TOO_LARGE,
            problemResponse(HTTP_PAYLOAD_TOO_LARGE, "item-too-large", "Payload Too Large", "An imported cipher exceeds allowed ciphertext size.")
          )
        }
        totalBytes += titleBytes + dataBytes
        if (totalBytes > MAX_IMPORT_TOTAL_BYTES) {
          return status(
            HTTP_PAYLOAD_TOO_LARGE,
            problemResponse(HTTP_PAYLOAD_TOO_LARGE, "batch-bytes-exceeded", "Payload Too Large", "Import batch total size exceeds limit.")
          )
        }
      }

      const existingById = new Map<string, { favorite: boolean; reprompt: string }>()
      if (body.overwriteExisting) {
        const candidateIds = [...new Set(body.ciphers.map((c) => c.id).filter((id): id is string => Boolean(id)))]
        if (candidateIds.length > 0) {
          const existingRows = await db.orm.vault_ciphers
            .where({ userId: user.id })
            .where(MongoFieldFilter.in("id", candidateIds))
            .select("id", "favorite", "reprompt")
            .all()
          for (const row of existingRows) {
            existingById.set(row.id, { favorite: row.favorite, reprompt: row.reprompt })
          }
        }
      }

      let netNewCount = 0
      for (const item of body.ciphers) {
        if (!(body.overwriteExisting && item.id && existingById.has(item.id))) {
          netNewCount++
        }
      }
      if (netNewCount > 0) {
        const currentCount = await countUserCiphers(user.id)
        if (currentCount + netNewCount > MAX_CIPHERS_PER_USER) {
          return status(
            HTTP_FORBIDDEN,
            problemResponse(
              HTTP_FORBIDDEN,
              "quota-exceeded",
              "Forbidden",
              `Import would exceed vault item quota (maximum ${MAX_CIPHERS_PER_USER} items).`
            )
          )
        }
      }

      const now = new Date()
      let importedCount = 0
      let updatedCount = 0

      for (const item of body.ciphers) {
        if (body.overwriteExisting && item.id && existingById.has(item.id)) {
          const existing = existingById.get(item.id)!
          await db.orm.vault_ciphers.where({ id: item.id, userId: user.id }).updateFirst({
            type: item.type,
            encryptedTitle: item.encryptedTitle,
            encryptedData: item.encryptedData,
            favorite: item.favorite ?? existing.favorite,
            reprompt: item.reprompt ?? existing.reprompt,
            algorithm: item.algorithm ?? DEFAULT_PQE_ALGORITHM,
            envelopeVersion: item.envelopeVersion ?? DEFAULT_ENVELOPE_VERSION,
            deletedAt: null,
            updatedAt: now,
          })
          updatedCount++
          continue
        }

        await db.orm.vault_ciphers.create({
          id: generateUuid(),
          userId: user.id,
          type: item.type,
          favorite: item.favorite ?? false,
          reprompt: item.reprompt ?? "NONE",
          encryptedTitle: item.encryptedTitle,
          encryptedData: item.encryptedData,
          algorithm: item.algorithm ?? DEFAULT_PQE_ALGORITHM,
          envelopeVersion: item.envelopeVersion ?? DEFAULT_ENVELOPE_VERSION,
          deletedAt: null,
          lastUsedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        importedCount++
      }

      return {
        success: true,
        importedCount,
        updatedCount,
        message: `Imported ${importedCount} item(s)${updatedCount > 0 ? `, updated ${updatedCount}` : ""}`,
      }
    }
  )
