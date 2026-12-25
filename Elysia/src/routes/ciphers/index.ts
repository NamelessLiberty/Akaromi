import { MongoFieldFilter } from "@prisma/orm-mongo/query-ast/execution"
import { Elysia, t } from "elysia"
import {
  CIPHER_TYPES,
  DEFAULT_ENVELOPE_VERSION,
  DEFAULT_LIST_LIMIT,
  DEFAULT_PQE_ALGORITHM,
  HTTP_BAD_REQUEST,
  HTTP_CONFLICT,
  HTTP_CREATED,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_PAYLOAD_TOO_LARGE,
  MAX_CIPHER_DATA_BYTES,
  MAX_CIPHERS_PER_USER,
  MAX_CIPHER_TITLE_BYTES,
  MAX_IMPORT_BATCH_SIZE,
  MAX_LIST_LIMIT,
  REPROMPT_TYPES,
} from "../../constants"
import { akaromiAuthPlugin } from "../../plugins/auth"
import { db } from "../../prisma/db"
import { generateUuid, normalizeByteLength, problemResponse } from "../../utils/security"

const cipherTypeSchema = t.Union(CIPHER_TYPES.map((v) => t.Literal(v)))
const repromptSchema = t.Union(REPROMPT_TYPES.map((v) => t.Literal(v)))

const NON_NEGATIVE_INT_RE = /^\d+$/

export function parsePaginationQuery(
  limitRaw?: string,
  offsetRaw?: string
): { ok: true; limit: number; offset: number } | { ok: false; detail: string } {
  let limit = DEFAULT_LIST_LIMIT
  if (limitRaw !== undefined) {
    if (!NON_NEGATIVE_INT_RE.test(limitRaw)) {
      return { ok: false, detail: `Query parameter 'limit' must be an integer between 1 and ${MAX_LIST_LIMIT}.` }
    }
    limit = Number(limitRaw)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
      return { ok: false, detail: `Query parameter 'limit' must be between 1 and ${MAX_LIST_LIMIT}.` }
    }
  }

  let offset = 0
  if (offsetRaw !== undefined) {
    if (!NON_NEGATIVE_INT_RE.test(offsetRaw)) {
      return { ok: false, detail: "Query parameter 'offset' must be a non-negative integer." }
    }
    offset = Number(offsetRaw)
    if (!Number.isSafeInteger(offset) || offset < 0) {
      return { ok: false, detail: "Query parameter 'offset' must be a non-negative integer." }
    }
  }

  return { ok: true, limit, offset }
}

export async function countUserCiphers(userId: string): Promise<number> {
  const plan = db.raw
    .collection("vault_ciphers")
    .aggregate<{ count: number }>([{ $match: { userId } }, { $count: "count" }])
    .build()
  const runtime = await db.runtime()
  for await (const row of runtime.query(plan)) {
    return typeof row.count === "number" ? row.count : 0
  }
  return 0
}

export interface SerializedCipher {
  id: string
  type: string
  favorite: boolean
  reprompt: string
  encryptedTitle: string
  encryptedData: string
  algorithm: string
  envelopeVersion: number
  deletedAt: string | null
  lastUsedAt: string | null
  createdAt: string
  updatedAt: string
}

export function serializeCipher(row: {
  id: string
  type: string
  favorite: boolean
  reprompt: string
  encryptedTitle: string
  encryptedData: string
  algorithm: string
  envelopeVersion: number
  deletedAt: Date | null
  lastUsedAt: Date | null
  createdAt: Date
  updatedAt: Date
}): SerializedCipher {
  return {
    id: row.id,
    type: row.type,
    favorite: row.favorite,
    reprompt: row.reprompt,
    encryptedTitle: row.encryptedTitle,
    encryptedData: row.encryptedData,
    algorithm: row.algorithm,
    envelopeVersion: row.envelopeVersion,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export const cipherRoutes = new Elysia({ name: "akaromi-cipher-routes", prefix: "/akaromi/ciphers" })
  .use(akaromiAuthPlugin)
  .get(
    "/",
    {
      requireAuth: true,
      query: t.Object({
        type: t.Optional(cipherTypeSchema),
        favorite: t.Optional(t.String()),
        trash: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
      detail: { summary: "List encrypted vault ciphers for the authenticated user", tags: ["Ciphers"] },
    },
    async ({ auth, query, status }) => {
      const user = auth.user!
      const pagination = parsePaginationQuery(query.limit, query.offset)
      if (!pagination.ok) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "invalid-pagination", "Bad Request", pagination.detail))
      }

      const filterType = query.type
      const filterFav = query.favorite === "true" ? true : query.favorite === "false" ? false : undefined
      const filterTrash = query.trash === "true" ? true : query.trash === "false" ? false : undefined

      let dbQuery = db.orm.vault_ciphers.where({
        userId: user.id,
        ...(filterType !== undefined ? { type: filterType } : {}),
        ...(filterFav !== undefined ? { favorite: filterFav } : {}),
      })
      if (filterTrash === true) {
        dbQuery = dbQuery.where(MongoFieldFilter.neq("deletedAt", null))
      } else if (filterTrash === false) {
        dbQuery = dbQuery.where(MongoFieldFilter.isNull("deletedAt"))
      }

      const rows = await dbQuery
        .orderBy({ updatedAt: -1, id: 1 })
        .offset(pagination.offset)
        .limit(pagination.limit + 1)
        .all()

      const hasMore = rows.length > pagination.limit
      const page = hasMore ? rows.slice(0, pagination.limit) : rows

      return {
        success: true,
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
    "/batch",
    {
      requireAuth: true,
      body: t.Object({
        ids: t.Array(t.String({ minLength: 1, maxLength: 128 }), {
          minItems: 1,
          maxItems: MAX_IMPORT_BATCH_SIZE,
        }),
        action: t.Union([
          t.Literal("trash"),
          t.Literal("delete"),
          t.Literal("restore"),
          t.Literal("favorite"),
        ]),
        favorite: t.Optional(t.Boolean()),
      }),
      detail: {
        summary: "Perform a batch operation (trash, permanent delete, restore, favorite) on owned ciphers in a single request",
        tags: ["Ciphers"],
      },
    },
    async ({ auth, body }) => {
      const user = auth.user!
      const requestedIds = [...new Set(body.ids)]
      const owned = await db.orm.vault_ciphers
        .where({ userId: user.id })
        .where(MongoFieldFilter.in("id", requestedIds))
        .all()
      const now = new Date()
      const updatedIds: string[] = []

      if (body.action === "delete") {
        await Promise.all(
          owned.map(async (row) => {
            await db.orm.vault_ciphers.where({ id: row.id, userId: user.id }).deleteFirst()
            updatedIds.push(row.id)
          })
        )
      } else if (body.action === "trash") {
        const targets = owned.filter((row) => row.deletedAt === null)
        await Promise.all(
          targets.map(async (row) => {
            await db.orm.vault_ciphers.where({ id: row.id, userId: user.id }).updateFirst({
              deletedAt: now,
              updatedAt: now,
            })
            updatedIds.push(row.id)
          })
        )
      } else if (body.action === "restore") {
        const targets = owned.filter((row) => row.deletedAt !== null)
        await Promise.all(
          targets.map(async (row) => {
            await db.orm.vault_ciphers.where({ id: row.id, userId: user.id }).updateFirst({
              deletedAt: null,
              updatedAt: now,
            })
            updatedIds.push(row.id)
          })
        )
      } else {
        const fav = body.favorite ?? true
        const targets = owned.filter((row) => row.deletedAt === null)
        await Promise.all(
          targets.map(async (row) => {
            await db.orm.vault_ciphers.where({ id: row.id, userId: user.id }).updateFirst({
              favorite: fav,
              updatedAt: now,
            })
            updatedIds.push(row.id)
          })
        )
      }

      return {
        success: true,
        action: body.action,
        count: updatedIds.length,
        ids: updatedIds,
      }
    }
  )
  .get(
    "/:cipherId",
    {
      requireAuth: true,
      params: t.Object({ cipherId: t.String({ minLength: 1, maxLength: 128 }) }),
      detail: { summary: "Get a single encrypted cipher owned by the user", tags: ["Ciphers"] },
    },
    async ({ auth, params, status }) => {
      const user = auth.user!
      const row = await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).first()
      if (!row) {
        return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
      }
      return { success: true, cipher: serializeCipher(row) }
    }
  )
  .post(
    "/",
    {
      requireAuth: true,
      body: t.Object({
        type: cipherTypeSchema,
        encryptedTitle: t.String({ minLength: 1 }),
        encryptedData: t.String({ minLength: 1 }),
        favorite: t.Optional(t.Boolean()),
        reprompt: t.Optional(repromptSchema),
        algorithm: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
        envelopeVersion: t.Optional(t.Integer({ minimum: 1, maximum: 10 })),
      }),
      detail: { summary: "Create a client-encrypted vault cipher", tags: ["Ciphers"] },
    },
    async ({ auth, body, status }) => {
      const user = auth.user!
      if (normalizeByteLength(body.encryptedTitle) > MAX_CIPHER_TITLE_BYTES) {
        return status(HTTP_PAYLOAD_TOO_LARGE, problemResponse(HTTP_PAYLOAD_TOO_LARGE, "payload-too-large", "Payload Too Large", "Encrypted title exceeds maximum size."))
      }
      if (normalizeByteLength(body.encryptedData) > MAX_CIPHER_DATA_BYTES) {
        return status(HTTP_PAYLOAD_TOO_LARGE, problemResponse(HTTP_PAYLOAD_TOO_LARGE, "payload-too-large", "Payload Too Large", "Encrypted payload exceeds maximum size."))
      }

      const existingCount = await countUserCiphers(user.id)
      if (existingCount >= MAX_CIPHERS_PER_USER) {
        return status(
          HTTP_FORBIDDEN,
          problemResponse(
            HTTP_FORBIDDEN,
            "quota-exceeded",
            "Forbidden",
            `Vault item quota exceeded (maximum ${MAX_CIPHERS_PER_USER} items).`
          )
        )
      }

      const now = new Date()
      const created = await db.orm.vault_ciphers.create({
        id: generateUuid(),
        userId: user.id,
        type: body.type,
        favorite: body.favorite ?? false,
        reprompt: body.reprompt ?? "NONE",
        encryptedTitle: body.encryptedTitle,
        encryptedData: body.encryptedData,
        algorithm: body.algorithm ?? DEFAULT_PQE_ALGORITHM,
        envelopeVersion: body.envelopeVersion ?? DEFAULT_ENVELOPE_VERSION,
        deletedAt: null,
        lastUsedAt: null,
        createdAt: now,
        updatedAt: now,
      })

      return status(HTTP_CREATED, {
        success: true,
        cipher: serializeCipher(created),
        message: "Vault item created",
      })
    }
  )
  .put(
    "/:cipherId",
    {
      requireAuth: true,
      params: t.Object({ cipherId: t.String({ minLength: 1, maxLength: 128 }) }),
      body: t.Object({
        type: t.Optional(cipherTypeSchema),
        encryptedTitle: t.Optional(t.String({ minLength: 1 })),
        encryptedData: t.Optional(t.String({ minLength: 1 })),
        favorite: t.Optional(t.Boolean()),
        reprompt: t.Optional(repromptSchema),
        algorithm: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
        envelopeVersion: t.Optional(t.Integer({ minimum: 1, maximum: 10 })),
      }),
      detail: { summary: "Overwrite a cipher (zero password history retention)", tags: ["Ciphers"] },
    },
    async ({ auth, params, body, status }) => {
      const user = auth.user!
      const existing = await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).first()
      if (!existing) {
        return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
      }
      if (existing.deletedAt !== null) {
        return status(HTTP_CONFLICT, problemResponse(HTTP_CONFLICT, "item-trashed", "Conflict", "Restore this item from Trash before editing it."))
      }
      if (body.encryptedTitle && normalizeByteLength(body.encryptedTitle) > MAX_CIPHER_TITLE_BYTES) {
        return status(HTTP_PAYLOAD_TOO_LARGE, problemResponse(HTTP_PAYLOAD_TOO_LARGE, "payload-too-large", "Payload Too Large", "Encrypted title exceeds maximum size."))
      }
      if (body.encryptedData && normalizeByteLength(body.encryptedData) > MAX_CIPHER_DATA_BYTES) {
        return status(HTTP_PAYLOAD_TOO_LARGE, problemResponse(HTTP_PAYLOAD_TOO_LARGE, "payload-too-large", "Payload Too Large", "Encrypted payload exceeds maximum size."))
      }

      const now = new Date()
      const updated = await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).updateFirst({
        ...(body.type !== undefined ? { type: body.type } : {}),
        ...(body.encryptedTitle !== undefined ? { encryptedTitle: body.encryptedTitle } : {}),
        ...(body.encryptedData !== undefined ? { encryptedData: body.encryptedData } : {}),
        ...(body.favorite !== undefined ? { favorite: body.favorite } : {}),
        ...(body.reprompt !== undefined ? { reprompt: body.reprompt } : {}),
        ...(body.algorithm !== undefined ? { algorithm: body.algorithm } : {}),
        ...(body.envelopeVersion !== undefined ? { envelopeVersion: body.envelopeVersion } : {}),
        updatedAt: now,
      })

      if (!updated) {
        return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
      }

      return {
        success: true,
        cipher: serializeCipher(updated),
        message: "Vault item updated",
      }
    }
  )
  .patch(
    "/:cipherId",
    {
      requireAuth: true,
      params: t.Object({ cipherId: t.String({ minLength: 1, maxLength: 128 }) }),
      body: t.Object({
        favorite: t.Optional(t.Boolean()),
        reprompt: t.Optional(repromptSchema),
        markUsed: t.Optional(t.Boolean()),
      }),
      detail: { summary: "Update cipher metadata (favorite, reprompt, lastUsedAt)", tags: ["Ciphers"] },
    },
    async ({ auth, params, body, status }) => {
      const user = auth.user!
      const existing = await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).first()
      if (!existing) {
        return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
      }
      if (existing.deletedAt !== null) {
        return status(HTTP_CONFLICT, problemResponse(HTTP_CONFLICT, "item-trashed", "Conflict", "Cannot update metadata of a trashed item."))
      }

      const now = new Date()
      const updated = await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).updateFirst({
        ...(body.favorite !== undefined ? { favorite: body.favorite } : {}),
        ...(body.reprompt !== undefined ? { reprompt: body.reprompt } : {}),
        ...(body.markUsed ? { lastUsedAt: now } : {}),
        updatedAt: body.favorite !== undefined || body.reprompt !== undefined ? now : existing.updatedAt,
      })

      if (!updated) {
        return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
      }

      return {
        success: true,
        cipher: serializeCipher(updated),
      }
    }
  )
  .post(
    "/:cipherId/restore",
    {
      requireAuth: true,
      params: t.Object({ cipherId: t.String({ minLength: 1, maxLength: 128 }) }),
      detail: { summary: "Restore a trashed cipher", tags: ["Ciphers"] },
    },
    async ({ auth, params, status }) => {
      const user = auth.user!
      const existing = await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).first()
      if (!existing) {
        return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
      }
      if (existing.deletedAt === null) {
        return status(HTTP_BAD_REQUEST, problemResponse(HTTP_BAD_REQUEST, "not-trashed", "Bad Request", "Vault item is not in Trash."))
      }

      await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).updateFirst({
        deletedAt: null,
        updatedAt: new Date(),
      })

      return {
        success: true,
        id: params.cipherId,
        message: "Vault item restored",
      }
    }
  )
  .delete(
    "/trash",
    {
      requireAuth: true,
      detail: { summary: "Permanently delete all trashed ciphers owned by the user", tags: ["Ciphers"] },
    },
    async ({ auth }) => {
      const user = auth.user!
      const count = await db.orm.vault_ciphers
        .where({ userId: user.id })
        .where(MongoFieldFilter.neq("deletedAt", null))
        .deleteAndCount()

      return {
        success: true,
        count,
        message: `Permanently deleted ${count} item(s)`,
      }
    }
  )
  .delete(
    "/:cipherId",
    {
      requireAuth: true,
      params: t.Object({ cipherId: t.String({ minLength: 1, maxLength: 128 }) }),
      query: t.Object({
        permanent: t.Optional(t.String()),
      }),
      detail: { summary: "Move a cipher to Trash or permanently delete it", tags: ["Ciphers"] },
    },
    async ({ auth, params, query, status }) => {
      const user = auth.user!
      const existing = await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).first()
      if (!existing) {
        return status(HTTP_NOT_FOUND, problemResponse(HTTP_NOT_FOUND, "not-found", "Not Found", "Vault item not found."))
      }

      const permanent = query.permanent === "true"
      if (permanent) {
        await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).deleteFirst()
        return {
          success: true,
          id: params.cipherId,
          permanent: true,
          message: "Vault item permanently deleted",
        }
      }

      if (existing.deletedAt !== null) {
        return status(HTTP_CONFLICT, problemResponse(HTTP_CONFLICT, "already-trashed", "Conflict", "Vault item is already in Trash."))
      }

      const now = new Date()
      await db.orm.vault_ciphers.where({ id: params.cipherId, userId: user.id }).updateFirst({
        deletedAt: now,
        updatedAt: now,
      })

      return {
        success: true,
        id: params.cipherId,
        permanent: false,
        message: "Vault item moved to Trash",
      }
    }
  )
