import { fileURLToPath } from "node:url"
import {
    applySignedPeerHeaders,
    generateDiscoveryTypes,
    normalizeAppId,
    parseDevPortRange,
    parseSeedsList,
    resolveInternalPodUrl,
    type PodInstanceRecord,
} from "@namelessliberty/shared/discovery"
import { defaultsConfig } from "../libs/config/defaults.ts"

const outputPath = fileURLToPath(new URL("../libs/discovery.gen.d.ts", import.meta.url))

function parseCliUrlArgs(args: string[]): Record<string, string> {
    const apps: Record<string, string> = {}
    for (let i = 0; i < args.length; i++) {
        if (args[i] === "--url" && args[i + 1]) {
            const pair = args[i + 1]!
            const eq = pair.indexOf("=")
            if (eq > 0) {
                const appId = normalizeAppId(pair.slice(0, eq))
                const url = pair.slice(eq + 1).trim()
                if (appId && url) apps[appId] = url
            }
            i++
        }
    }
    return apps
}

async function discoverLivePeerSpecs(): Promise<
    Array<{ appId: string; openApiUrl: string; headers?: Record<string, string> }>
> {
    const secret = Bun.env.INTERNAL_SERVICE_SECRET?.trim() ?? ""
    if (!secret) {
        console.warn(
            "[discovery:types] INTERNAL_SERVICE_SECRET is not set; pass explicit --url appId=http://.../openapi/json flags.",
        )
        return []
    }

    const selfPort = Number(Bun.env.ELYSIA_PORT ?? 11000)
    const selfUrl = resolveInternalPodUrl({
        explicitUrl: Bun.env.DISCOVERY_URL?.trim() || undefined,
        port: selfPort,
    })
    const candidates = new Set<string>(parseSeedsList(Bun.env.DISCOVERY_SEEDS))
    const range = parseDevPortRange(Bun.env.DISCOVERY_DEV_PORTS) ?? [11000, 11030]
    if (range) {
        for (let port = range[0]; port <= range[1]; port++) {
            candidates.add(`http://127.0.0.1:${port}`)
        }
    }

    const discovered = new Map<
        string,
        { appId: string; openApiUrl: string; headers?: Record<string, string> }
    >()
    const instanceId = crypto.randomUUID()

    await Promise.allSettled(
        [...candidates].map(async (baseUrl) => {
            if (baseUrl === selfUrl) return
            const path = "/_discovery/state"
            const headers = new Headers()
            applySignedPeerHeaders(headers, {
                secret,
                method: "GET",
                pathAndQuery: path,
                sourceApp: `${defaultsConfig.id}-cli`,
                sourceInstance: instanceId,
                mode: "direct",
                hop: 1,
            })
            const res = await fetch(`${baseUrl}${path}`, {
                headers,
                signal: AbortSignal.timeout(400),
            })
            if (!res.ok) return
            const data = (await res.json()) as { self?: PodInstanceRecord; pods?: PodInstanceRecord[] }
            const records = [
                ...(data.self ? [data.self] : []),
                ...(Array.isArray(data.pods) ? data.pods : []),
            ]
            for (const rec of records) {
                if (!rec.appId || rec.appId === defaultsConfig.id || discovered.has(rec.appId)) continue
                const specPath = rec.openApiSpecPath ?? "/openapi/json"
                const specHeaders = new Headers()
                applySignedPeerHeaders(specHeaders, {
                    secret,
                    method: "GET",
                    pathAndQuery: specPath,
                    sourceApp: `${defaultsConfig.id}-cli`,
                    sourceInstance: instanceId,
                    mode: "direct",
                    hop: 1,
                })
                const headerRecord: Record<string, string> = {}
                specHeaders.forEach((v, k) => {
                    headerRecord[k] = v
                })
                discovered.set(rec.appId, {
                    appId: rec.appId,
                    openApiUrl: `${rec.internalUrl.replace(/\/+$/, "")}${specPath}`,
                    headers: headerRecord,
                })
            }
        }),
    )

    return [...discovered.values()]
}

const explicitApps = parseCliUrlArgs(process.argv.slice(2))
const targets =
    Object.keys(explicitApps).length > 0
        ? Object.entries(explicitApps).map(([appId, openApiUrl]) => ({ appId, openApiUrl }))
        : await discoverLivePeerSpecs()

if (targets.length === 0) {
    console.log("[discovery:types] No peers found. Leaving existing discovery.gen.d.ts untouched.")
    process.exit(0)
}

const result = await generateDiscoveryTypes(targets, { outputPath })
console.log(
    JSON.stringify(
        {
            outputPath: result.outputPath,
            syncedApps: result.syncedApps,
            skippedApps: result.skippedApps,
            failedApps: result.failedApps,
            changed: result.changed,
        },
        null,
        2,
    ),
)
