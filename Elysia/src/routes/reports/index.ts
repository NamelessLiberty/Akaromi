import { Elysia, inAotBuild, t } from "elysia"
import { env } from "../../env.ts"
import { redis } from "../../libs/redis/index.ts"
import { sessionPlugin } from "../../libs/session.ts"
import { sha256Hex } from "../../libs/security.ts"

const CACHE_TTL_SECONDS = 3600 // 1 hour

export interface BreachDetail {
    breach: string
    domain: string | null
    breachDate: string | null
    exposedRecords: number | null
    exposedData: string[]
    industry: string | null
    risk: string | null
    description: string | null
}

export interface EmailBreachReport {
    email: string
    checkedAt: string
    breached: boolean
    totalBreaches: number
    riskScore: number | null
    riskLabel: string | null
    breaches: BreachDetail[]
    source: "xposedornot"
}

function parseXposedOrNotAnalytics(email: string, raw: unknown): EmailBreachReport {
    const checkedAt = new Date().toISOString()
    if (!raw || typeof raw !== "object") {
        return {
            email,
            checkedAt,
            breached: false,
            totalBreaches: 0,
            riskScore: null,
            riskLabel: null,
            breaches: [],
            source: "xposedornot",
        }
    }

    const doc = raw as {
        ExposedBreaches?: { breaches_details?: Array<Record<string, unknown>> } | null
        BreachMetrics?: {
            risk?: Array<{ risk_score?: number; risk_label?: string }>
        } | null
        Error?: string
    }

    const details = Array.isArray(doc.ExposedBreaches?.breaches_details)
        ? doc.ExposedBreaches!.breaches_details!
        : []

    const breaches: BreachDetail[] = details.map((d) => {
        const exposedRaw = d.xposed_data
        const exposedData =
            typeof exposedRaw === "string"
                ? exposedRaw
                      .split(/[;,]/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                : Array.isArray(exposedRaw)
                  ? exposedRaw.map((s) => String(s)).filter(Boolean)
                  : []
        return {
            breach: String(d.breach ?? "Unknown Breach"),
            domain: typeof d.domain === "string" && d.domain ? d.domain : null,
            breachDate: typeof d.xposed_date === "string" && d.xposed_date ? d.xposed_date : null,
            exposedRecords:
                typeof d.xposed_records === "number" && Number.isFinite(d.xposed_records)
                    ? d.xposed_records
                    : null,
            exposedData,
            industry: typeof d.industry === "string" && d.industry ? d.industry : null,
            risk: typeof d.password_risk === "string" && d.password_risk ? d.password_risk : null,
            description: typeof d.details === "string" && d.details ? d.details : null,
        }
    })

    const riskEntry = doc.BreachMetrics?.risk?.[0]
    return {
        email,
        checkedAt,
        breached: breaches.length > 0,
        totalBreaches: breaches.length,
        riskScore: typeof riskEntry?.risk_score === "number" ? riskEntry.risk_score : null,
        riskLabel: typeof riskEntry?.risk_label === "string" ? riskEntry.risk_label : null,
        breaches,
        source: "xposedornot",
    }
}

export const reportRoutes = new Elysia({
    name: "akaromi-report-routes",
    prefix: "/reports",
})
    .use(sessionPlugin)
    .post(
    "/breach-check",
    {
        body: t.Object({
            email: t.String({ minLength: 3, maxLength: 254 }),
        }),
        detail: { summary: "Check email exposure via XposedOrNot free API (cached by SHA-256)", tags: ["Reports"] },
    },
    async ({ user, body, status }) => {
        if (!user) return status(401, { error: "Unauthorized" })

        const email = body.email.trim().toLowerCase()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return status(400, { error: "Invalid email address" })
        }

        const cacheKey = `akaromi:xon:${sha256Hex(email)}`
        if (!inAotBuild() && redis) {
            try {
                const cached = await redis.get(cacheKey)
                if (cached) {
                    return { report: JSON.parse(cached) as EmailBreachReport, cached: true }
                }
            } catch {
                // Continue without cache
            }
        }

        const baseUrl = env.XPOSEDORNOT_API_URL.replace(/\/+$/, "")
        const url = `${baseUrl}/v1/breach-analytics?email=${encodeURIComponent(email)}`

        try {
            const res = await fetch(url, {
                headers: { accept: "application/json", "user-agent": "Akaromi/0.1" },
                signal: AbortSignal.timeout(10_000),
            })

            let report: EmailBreachReport
            if (res.status === 404) {
                report = {
                    email,
                    checkedAt: new Date().toISOString(),
                    breached: false,
                    totalBreaches: 0,
                    riskScore: 0,
                    riskLabel: "None",
                    breaches: [],
                    source: "xposedornot",
                }
            } else if (res.status === 429) {
                return status(429, {
                    error: "XposedOrNot rate limit reached. Please wait a minute and try again.",
                })
            } else if (!res.ok) {
                return status(502, {
                    error: `Breach check service returned HTTP ${res.status}`,
                })
            } else {
                const json = await res.json().catch(() => null)
                report = parseXposedOrNotAnalytics(email, json)
            }

            if (!inAotBuild() && redis) {
                try {
                    await redis.set(cacheKey, JSON.stringify(report))
                    await redis.expire(cacheKey, CACHE_TTL_SECONDS)
                } catch {
                    // Ignore cache write errors
                }
            }

            return { report, cached: false }
        } catch {
            return status(502, {
                error: "Could not reach XposedOrNot breach intelligence service.",
            })
        }
    },
)
