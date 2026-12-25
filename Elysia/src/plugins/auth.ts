import { Elysia } from "elysia"
import { HTTP_FORBIDDEN, HTTP_UNAUTHORIZED } from "../constants"
import { env } from "../env/env"
import { eleuthiaServer } from "../utils/eleuthia-eden"
import {
  getRequestTokenWithSource,
  problemResponse,
  safeSecretEqual,
  verifyCsrfHeaders,
} from "../utils/security"
import type { RequestAuthSource } from "../utils/security"

const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

export interface AuthenticatedUser {
  id: string
  username: string
  email: string | null
  totpEnabled: boolean
  emailMfaEnabled: boolean
}

export interface AkaromiAuthState {
  valid: boolean
  user: AuthenticatedUser | null
  token: string | null
  sessionId: string | null
  source?: RequestAuthSource | null
}

/**
 * Verifies the incoming session token/cookie with Eleuthia.
 * STRICT: Zero-knowledge vault routes NEVER allow service-secret bypass.
 */
async function verifyWithEleuthia(token: string): Promise<AkaromiAuthState> {
  const { data, error } = await eleuthiaServer.eleuthia.auth.verify.post(
    { token, appId: "akaromi" },
    {
      headers: {
        "x-service-secret": env.INTERNAL_SERVICE_SECRET,
      },
    }
  )

  if (error || !data) {
    return { valid: false, user: null, token: null, sessionId: null }
  }

  const parsed = data as {
    valid?: boolean
    user?: AuthenticatedUser | null
    sessionId?: string | null
  }

  if (!parsed.valid || !parsed.user || typeof parsed.user.id !== "string" || !parsed.user.id) {
    return { valid: false, user: null, token: null, sessionId: null }
  }

  return {
    valid: true,
    user: parsed.user,
    token,
    sessionId: parsed.sessionId ?? null,
  }
}

export function isValidInternalService(headers: Headers): boolean {
  const provided = headers.get("x-service-secret")
  if (!provided || !env.INTERNAL_SERVICE_SECRET) return false
  return safeSecretEqual(provided, env.INTERNAL_SERVICE_SECRET)
}

export function createAkaromiAuthPlugin(verifier: (token: string) => Promise<AkaromiAuthState> = verifyWithEleuthia) {
  return new Elysia({ name: "akaromi-auth-plugin" })
    .derive("global", async ({ request }) => {
      let token: string | null = null
      let source: RequestAuthSource | null = null
      try {
        const extracted = getRequestTokenWithSource(request.headers)
        token = extracted.token
        source = extracted.source
      } catch {
        return {
          auth: { valid: false, user: null, token: null, sessionId: null, source: null } as AkaromiAuthState,
        }
      }
      if (!token) {
        return {
          auth: { valid: false, user: null, token: null, sessionId: null, source: null } as AkaromiAuthState,
        }
      }
      try {
        const auth = await verifier(token)
        return { auth: { ...auth, source } }
      } catch {
        return {
          auth: { valid: false, user: null, token: null, sessionId: null, source: null } as AkaromiAuthState,
        }
      }
    })
    .macro({
      requireAuth(enabled: boolean) {
        if (!enabled) return
        return {
          beforeHandle({
            auth,
            request,
            status,
          }: {
            auth?: AkaromiAuthState
            request: Request
            status: (code: number, body: unknown) => unknown
          }) {
            if (!auth?.valid || !auth.user) {
              return status(
                HTTP_UNAUTHORIZED,
                problemResponse(HTTP_UNAUTHORIZED, "unauthorized", "Unauthorized", "Authentication required to access vault resources.")
              )
            }
            if (auth.source === "cookie" && !SAFE_HTTP_METHODS.has(request.method.toUpperCase())) {
              const csrf = verifyCsrfHeaders(request.headers)
              if (!csrf.ok) {
                return status(
                  HTTP_FORBIDDEN,
                  problemResponse(HTTP_FORBIDDEN, "csrf-forbidden", "Forbidden", csrf.reason ?? "Cross-site request blocked.")
                )
              }
            }
          },
        }
      },
    })
}

export const akaromiAuthPlugin = createAkaromiAuthPlugin()
