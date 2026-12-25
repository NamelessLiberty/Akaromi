import { mock } from "bun:test"
import { resolve } from "node:path"
import type { AuthenticatedUser } from "../../src/plugins/auth"

export const USER_A: AuthenticatedUser = {
  id: "user-a-id",
  username: "alice",
  email: "alice@example.com",
  totpEnabled: false,
  emailMfaEnabled: false,
}

export const USER_B: AuthenticatedUser = {
  id: "user-b-id",
  username: "bob",
  email: "bob@example.com",
  totpEnabled: false,
  emailMfaEnabled: false,
}

export const TOKEN_A = "token-alice"
export const TOKEN_B = "token-bob"

type Row = Record<string, unknown>

interface FilterExprLike {
  kind: string
  field?: string
  op?: string
  value?: unknown
  exprs?: FilterExprLike[]
  expr?: FilterExprLike
}

function compareValues(a: unknown, b: unknown): number {
  const av = a instanceof Date ? a.getTime() : a
  const bv = b instanceof Date ? b.getTime() : b
  if (typeof av === "number" && typeof bv === "number") return av - bv
  if (typeof av === "string" && typeof bv === "string") return av < bv ? -1 : av > bv ? 1 : 0
  return 0
}

function matchesExpr(row: Row, filter: unknown): boolean {
  if (!filter || typeof filter !== "object") return true
  const expr = filter as FilterExprLike
  if (expr.kind === "field" && typeof expr.field === "string" && typeof expr.op === "string") {
    const val = row[expr.field] ?? null
    const target = expr.value
    switch (expr.op) {
      case "$eq":
        return val === target
      case "$ne":
        return val !== target
      case "$gt":
        return val !== null && target !== null && compareValues(val, target) > 0
      case "$gte":
        return val !== null && target !== null && compareValues(val, target) >= 0
      case "$lt":
        return val !== null && target !== null && compareValues(val, target) < 0
      case "$lte":
        return val !== null && target !== null && compareValues(val, target) <= 0
      case "$in":
        return Array.isArray(target) && target.includes(val)
      case "$nin":
        return Array.isArray(target) && !target.includes(val)
      default:
        return false
    }
  }
  if (expr.kind === "and" && Array.isArray(expr.exprs)) {
    return expr.exprs.every((e) => matchesExpr(row, e))
  }
  if (expr.kind === "or" && Array.isArray(expr.exprs)) {
    return expr.exprs.some((e) => matchesExpr(row, e))
  }
  if (expr.kind === "not" && expr.expr) {
    return !matchesExpr(row, expr.expr)
  }

  for (const [k, v] of Object.entries(filter as Row)) {
    if (v === undefined) continue
    const rowVal = row[k]
    if (v === null) {
      if (rowVal !== null && rowVal !== undefined) return false
    } else if (rowVal !== v) {
      return false
    }
  }
  return true
}

function projectRow(row: Row, fields?: string[]): Row {
  if (!fields || fields.length === 0) return { ...row }
  const out: Row = {}
  for (const f of fields) {
    if (f in row) out[f] = row[f]
  }
  return out
}

interface FieldOpLike {
  operator: string
  field: string
  value: unknown
}

function applyUpdatePatch(row: Row, patch: Row | ((u: Record<string, unknown>) => FieldOpLike[])): Row {
  const next = { ...row }
  if (typeof patch === "function") {
    const accessor = new Proxy(
      {},
      {
        get(_t, prop: string) {
          return {
            set(value: unknown): FieldOpLike {
              return { operator: "$set", field: prop, value }
            },
            unset(): FieldOpLike {
              return { operator: "$unset", field: prop, value: null }
            },
            inc(value: number): FieldOpLike {
              return { operator: "$inc", field: prop, value }
            },
          }
        },
      }
    )
    const ops = patch(accessor)
    for (const op of ops) {
      if (op.operator === "$set") next[op.field] = op.value
      else if (op.operator === "$unset") delete next[op.field]
      else if (op.operator === "$inc") {
        const cur = typeof next[op.field] === "number" ? (next[op.field] as number) : 0
        next[op.field] = cur + (op.value as number)
      }
    }
    return next
  }
  return { ...next, ...patch }
}

function createTable(options?: { uniqueField?: string }) {
  const rows: Row[] = []

  function makeQuery(state: {
    filters: unknown[]
    orderBySpec?: Record<string, 1 | -1>
    selectedFields?: string[]
    offsetVal?: number
    limitVal?: number
  }) {
    const matchRow = (r: Row) => state.filters.every((f) => matchesExpr(r, f))

    const queryApi = {
      where(filter: unknown) {
        return makeQuery({ ...state, filters: [...state.filters, filter] })
      },
      select(...fields: string[]) {
        return makeQuery({ ...state, selectedFields: [...(state.selectedFields ?? []), ...fields] })
      },
      orderBy(spec: Record<string, 1 | -1>) {
        return makeQuery({ ...state, orderBySpec: spec })
      },
      offset(n: number) {
        return makeQuery({ ...state, offsetVal: n })
      },
      limit(n: number) {
        return makeQuery({ ...state, limitVal: n })
      },
      async first(): Promise<Row | null> {
        const found = rows.find(matchRow)
        return found ? projectRow(found, state.selectedFields) : null
      },
      async all(): Promise<Row[]> {
        let matched = rows.filter(matchRow)
        if (state.orderBySpec) {
          const entries = Object.entries(state.orderBySpec)
          matched = [...matched].sort((a, b) => {
            for (const [field, dir] of entries) {
              const cmp = compareValues(a[field], b[field])
              if (cmp !== 0) return cmp * dir
            }
            return 0
          })
        }
        const start = state.offsetVal ?? 0
        if (start > 0) matched = matched.slice(start)
        if (state.limitVal !== undefined) matched = matched.slice(0, state.limitVal)
        return matched.map((r) => projectRow(r, state.selectedFields))
      },
      async updateFirst(patch: Row | ((u: Record<string, unknown>) => FieldOpLike[])): Promise<Row | null> {
        const idx = rows.findIndex(matchRow)
        if (idx === -1) return null
        rows[idx] = applyUpdatePatch(rows[idx]!, patch)
        return projectRow(rows[idx]!, state.selectedFields)
      },
      async deleteFirst(): Promise<Row | null> {
        const idx = rows.findIndex(matchRow)
        if (idx === -1) return null
        const [removed] = rows.splice(idx, 1)
        return removed ? projectRow(removed, state.selectedFields) : null
      },
      async deleteAndCount(): Promise<number> {
        let removed = 0
        for (let i = rows.length - 1; i >= 0; i--) {
          if (matchRow(rows[i]!)) {
            rows.splice(i, 1)
            removed++
          }
        }
        return removed
      },
      async upsert({ create, update }: { create: Row; update: Row }): Promise<Row> {
        const idx = rows.findIndex(matchRow)
        if (idx === -1) {
          const now = new Date()
          const record: Row = { createdAt: now, updatedAt: now, ...create }
          rows.push(record)
          return projectRow(record, state.selectedFields)
        }
        rows[idx] = { ...rows[idx], ...update }
        return projectRow(rows[idx]!, state.selectedFields)
      },
    }

    return queryApi
  }

  const api = {
    rows,
    reset() {
      rows.length = 0
    },
    where(filter: unknown) {
      return makeQuery({ filters: [filter] })
    },
    async create(data: Row): Promise<Row> {
      if (options?.uniqueField && rows.some((r) => r[options.uniqueField!] === data[options.uniqueField!])) {
        const err = new Error(`E11000 duplicate key error on ${options.uniqueField}`) as Error & { code?: number }
        err.code = 11000
        throw err
      }
      const record: Row = { ...data }
      rows.push(record)
      return { ...record }
    },
  }

  return api
}

export const mockDb = {
  config: createTable(),
  vault_ciphers: createTable(),
  pin_lockouts: createTable({ uniqueField: "userId" }),
  passkey_challenges: createTable(),
  user_settings: createTable({ uniqueField: "userId" }),
  reset() {
    this.config.reset()
    this.vault_ciphers.reset()
    this.pin_lockouts.reset()
    this.passkey_challenges.reset()
    this.user_settings.reset()
  },
}

export interface EleuthiaMockState {
  verifyBehavior: "default" | "throw" | "invalid"
  pqeGetResult: { data: unknown; error: unknown }
  pqeGetThrow: boolean
  pqePutResult: { data: unknown; error: unknown }
  pqePutThrow: boolean
  pqePutCalls: Array<{ body: unknown; headers: unknown }>
  logoutResult: { data: unknown; error: unknown }
  logoutThrow: boolean
  logoutCalls: Array<{ headers: unknown }>
  loginValidPasswords: Record<string, string>
  loginCalls: Array<{ body: unknown }>
  verifyCalls: Array<{ body: unknown; headers: unknown }>
}

export const mockEleuthia: EleuthiaMockState = {
  verifyBehavior: "default",
  pqeGetResult: {
    data: {
      pqePublicKey: "pub-key-alice",
      pqeEncryptedPrivateKey: JSON.stringify({ salt: "s", iv: "i", wrapped: "w" }),
      pqeKeyVersion: 2,
    },
    error: null,
  },
  pqeGetThrow: false,
  pqePutResult: { data: { success: true }, error: null },
  pqePutThrow: false,
  pqePutCalls: [],
  logoutResult: { data: { ok: true }, error: null },
  logoutThrow: false,
  logoutCalls: [],
  loginValidPasswords: {
    alice: "alice-master-pass",
    bob: "bob-master-pass",
  },
  loginCalls: [],
  verifyCalls: [],
}

export function resetEleuthiaMock() {
  mockEleuthia.verifyBehavior = "default"
  mockEleuthia.pqeGetResult = {
    data: {
      pqePublicKey: "pub-key-alice",
      pqeEncryptedPrivateKey: JSON.stringify({ salt: "s", iv: "i", wrapped: "w" }),
      pqeKeyVersion: 2,
    },
    error: null,
  }
  mockEleuthia.pqeGetThrow = false
  mockEleuthia.pqePutResult = { data: { success: true }, error: null }
  mockEleuthia.pqePutThrow = false
  mockEleuthia.pqePutCalls.length = 0
  mockEleuthia.logoutResult = { data: { ok: true }, error: null }
  mockEleuthia.logoutThrow = false
  mockEleuthia.logoutCalls.length = 0
  mockEleuthia.loginValidPasswords = {
    alice: "alice-master-pass",
    bob: "bob-master-pass",
  }
  mockEleuthia.loginCalls.length = 0
  mockEleuthia.verifyCalls.length = 0
}

export function resetAllMocks() {
  mockDb.reset()
  resetEleuthiaMock()
}

Bun.env.ELYSIA_BUILD = "1"
Bun.env.APP_URL ??= "http://localhost:10000"
Bun.env.BASE_DOMAIN ??= "localhost"
Bun.env.BUN_ENV ??= "test"
Bun.env.DATABASE_URL ??= "mongodb://localhost:27017/akaromi_test"
Bun.env.ELEUTHIA_URL ??= "http://localhost:11001"
Bun.env.ENCRYPTION_KEY ??= "test-encryption-key-placeholder"
Bun.env.INTERNAL_SERVICE_SECRET ??= "test-internal-service-secret"
Bun.env.MONGO_DB ??= "akaromi_test"
Bun.env.MONGO_HOST ??= "localhost"
Bun.env.MONGO_PASS ??= "test"
Bun.env.MONGO_PORT ??= "27017"
Bun.env.MONGO_USER ??= "test"
Bun.env.NEXT_TELEMETRY_DISABLED ??= "1"
Bun.env.RATE_LIMIT_SECRET ??= "test-rate-limit-secret"
Bun.env.REDIS_DB ??= "0"
Bun.env.REDIS_HOST ??= "localhost"
Bun.env.REDIS_PORT ??= "6379"
Bun.env.REDIS_URL ??= "redis://localhost:6379"
Bun.env.S3_ACCESS_KEY ??= "test"
Bun.env.S3_REGION ??= "us-east-1"
Bun.env.S3_SECRET_KEY ??= "test"
Bun.env.S3_URL ??= "http://localhost:9000"

const dbModulePath = resolve(import.meta.dir, "../../src/prisma/db.ts")
const eleuthiaEdenPath = resolve(import.meta.dir, "../../src/utils/eleuthia-eden.ts")

mock.module(dbModulePath, () => ({
  contract: {},
  db: {
    orm: {
      config: mockDb.config,
      vault_ciphers: mockDb.vault_ciphers,
      pin_lockouts: mockDb.pin_lockouts,
      passkey_challenges: mockDb.passkey_challenges,
      user_settings: mockDb.user_settings,
    },
    raw: {
      collection(name: keyof typeof mockDb) {
        return {
          aggregate(pipeline: Array<Record<string, unknown>>) {
            return {
              build() {
                return { collection: name, pipeline }
              },
            }
          },
        }
      },
    },
    async runtime() {
      return {
        async *query(plan: { collection: keyof typeof mockDb; pipeline: Array<Record<string, unknown>> }) {
          const table = mockDb[plan.collection]
          if (!table || typeof table === "function") return
          let items = [...table.rows]
          for (const stage of plan.pipeline) {
            if ("$match" in stage && stage.$match && typeof stage.$match === "object") {
              const matchObj = stage.$match as Record<string, unknown>
              items = items.filter((row) => matchesExpr(row, matchObj))
            } else if ("$count" in stage && typeof stage.$count === "string") {
              if (items.length === 0) return
              yield { [stage.$count]: items.length }
              return
            }
          }
          for (const item of items) yield item
        },
      }
    },
  },
}))

mock.module(eleuthiaEdenPath, () => ({
  eleuthiaServer: {
    eleuthia: {
      auth: {
        verify: {
          async post(body: { token?: string; appId?: string }, opts?: { headers?: Record<string, string> }) {
            mockEleuthia.verifyCalls.push({ body, headers: opts?.headers })
            if (mockEleuthia.verifyBehavior === "throw") {
              throw new Error("Eleuthia unreachable")
            }
            if (mockEleuthia.verifyBehavior === "invalid") {
              return { data: { valid: false, user: null }, error: null }
            }
            if (body.token === TOKEN_A) {
              return { data: { valid: true, user: USER_A, sessionId: "sess-a" }, error: null }
            }
            if (body.token === TOKEN_B) {
              return { data: { valid: true, user: USER_B, sessionId: "sess-b" }, error: null }
            }
            return { data: { valid: false, user: null }, error: null }
          },
        },
        login: {
          async post(body: { username?: string; password?: string }) {
            mockEleuthia.loginCalls.push({ body })
            const expected = body.username ? mockEleuthia.loginValidPasswords[body.username] : undefined
            if (expected && body.password === expected) {
              return { data: { accessToken: `verify-tok-${body.username}` }, error: null }
            }
            return { data: null, error: { status: 401, value: { error: "Invalid credentials" } } }
          },
        },
        logout: {
          async post(_body: unknown, opts?: { headers?: Record<string, string> }) {
            mockEleuthia.logoutCalls.push({ headers: opts?.headers })
            if (mockEleuthia.logoutThrow) {
              throw new Error("Eleuthia unreachable")
            }
            return mockEleuthia.logoutResult
          },
        },
      },
      encryption: {
        "pqe-key": {
          async get() {
            if (mockEleuthia.pqeGetThrow) {
              throw new Error("Eleuthia unreachable")
            }
            return mockEleuthia.pqeGetResult
          },
          async put(body: unknown, opts?: { headers?: Record<string, string> }) {
            mockEleuthia.pqePutCalls.push({ body, headers: opts?.headers })
            if (mockEleuthia.pqePutThrow) {
              throw new Error("Eleuthia unreachable")
            }
            return mockEleuthia.pqePutResult
          },
        },
      },
    },
  },
}))

const appMod = await import("../../src/app")
export const app = appMod.app

let ipCounter = 1
function nextTestIp(): string {
  const n = ipCounter++
  const o2 = (n >> 16) & 255
  const o3 = (n >> 8) & 255
  const o4 = n & 255
  return `10.${o2}.${o3}.${o4}`
}

export interface RequestOptions {
  method?: string
  token?: string | null
  cookie?: string
  body?: unknown
  headers?: Record<string, string>
}

export async function req(path: string, opts: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {
    "x-forwarded-for": nextTestIp(),
    ...(opts.headers ?? {}),
  }
  if (opts.token) {
    headers.authorization = `Bearer ${opts.token}`
  }
  if (opts.cookie) {
    headers.cookie = opts.cookie
  }
  const hasBody = opts.body !== undefined
  if (hasBody && !headers["content-type"]) {
    headers["content-type"] = "application/json"
  }
  return app.handle(
    new Request(`http://localhost${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: hasBody ? JSON.stringify(opts.body) : undefined,
    })
  )
}
