import { afterEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { readFile, unlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Elysia, t } from "elysia"
import { openapi } from "@elysia/openapi"
import { rateLimit } from "elysia-nazli"
import { csrfPlugin } from "@namelessliberty/shared/csrf"
import {
    createDiscovery,
    generateDiscoveryTypes,
    HEADER_CLIENT_IP,
    HEADER_MODE,
    HEADER_SIGNATURE,
    HEADER_SOURCE_APP,
    HEADER_TARGET_APP,
} from "@namelessliberty/shared/discovery"

const SECRET = "test-internal-service-secret-at-least-32-chars"

type TestInstance = {
    app: { stop: (closeActive?: boolean) => Promise<unknown>; server: { port: number } | null }
    discovery: ReturnType<typeof createDiscovery>
    url: string
    port: number
}

const activeInstances: TestInstance[] = []
const tempFiles: string[] = []

async function stopAll() {
    while (activeInstances.length > 0) {
        const inst = activeInstances.pop()!
        try {
            await inst.app.stop(true)
        } catch {
            // Ignore shutdown errors in test cleanup
        }
    }
    while (tempFiles.length > 0) {
        const f = tempFiles.pop()!
        try {
            if (existsSync(f)) await unlink(f)
        } catch {
            // Ignore temp cleanup errors
        }
    }
}

afterEach(async () => {
    await stopAll()
})

async function pickFreePort(): Promise<number> {
    const server = Bun.serve({
        port: 0,
        fetch: () => new Response("ok"),
    })
    const port = server.port!
    server.stop(true)
    return port
}

async function createTestApp(config: {
    id: string
    name: string
    instanceId?: string
    seeds?: string[]
    rateLimitMax?: number
    withOpenApi?: boolean
    isAllowedOrigin?: (req: Request) => boolean
    defaultTimeoutMs?: number
    extend?: (app: Elysia<any, any, any, any, any, any, any, any>, discovery: ReturnType<typeof createDiscovery>) => any
}): Promise<TestInstance> {
    const port = await pickFreePort()
    const url = `http://127.0.0.1:${port}`
    const discovery = createDiscovery({
        app: {
            id: config.id,
            name: config.name,
            version: "1.0.0",
            url,
        },
        port,
        internalUrl: url,
        secret: SECRET,
        redis: null,
        seeds: config.seeds ?? [],
        devPortRange: false,
        udpPort: false,
        mode: "testing",
        instanceId: config.instanceId ?? `${config.id}-${port}`,
        isAllowedOrigin: config.isAllowedOrigin,
        defaultTimeoutMs: config.defaultTimeoutMs ?? 3_000,
        heartbeatIntervalMs: 5_000,
        instanceTtlMs: 30_000,
    })

    let app: any = new Elysia({ name: config.id })
    if (config.isAllowedOrigin) {
        app = app.use(
            csrfPlugin({
                isAllowedOrigin: config.isAllowedOrigin,
                isTrustedRequest: discovery.isTrustedPeerRequest,
            }),
        )
    }
    app = app.use(discovery.plugin)
    if (config.rateLimitMax !== undefined) {
        app = app.use(
            rateLimit({
                window: "1m",
                limit: config.rateLimitMax,
                skip: discovery.shouldSkipRateLimit,
                keyGenerator: discovery.rateLimitKeyGenerator,
            }),
        )
    }
    if (config.extend) {
        app = config.extend(app, discovery)
    }
    if (config.withOpenApi) {
        app = app.use(openapi({ provider: "scalar" }))
    }

    app.listen({ hostname: "127.0.0.1", port })
    await Bun.sleep(60)
    const inst: TestInstance = { app, discovery, url, port }
    activeInstances.push(inst)
    return inst
}

async function waitForApp(inst: TestInstance, appId: string, timeoutMs = 3_000): Promise<void> {
    const ok = await inst.discovery.appClient.ensureAvailable(appId, timeoutMs)
    if (!ok) {
        throw new Error(`Timed out waiting for '${appId}' on '${inst.discovery.registry.getSelf()?.appId}'`)
    }
}

describe("discovery plugin", () => {
    test("fails fast when INTERNAL_SERVICE_SECRET is empty", () => {
        expect(() =>
            createDiscovery({
                app: { id: "eleuthia", name: "Eleuthia", url: "http://127.0.0.1:11005" },
                port: 11005,
                secret: "",
                redis: null,
                devPortRange: false,
                udpPort: false,
            }),
        ).toThrow(/INTERNAL_SERVICE_SECRET/)
    })

    test("discovers multiple apps and pods without Redis and sanitizes /apps", async () => {
        const eleuthia = await createTestApp({ id: "eleuthia", name: "Eleuthia" })
        const minerva1 = await createTestApp({
            id: "minerva",
            name: "Minerva",
            instanceId: "minerva-pod-1",
            seeds: [eleuthia.url],
        })
        const minerva2 = await createTestApp({
            id: "minerva",
            name: "Minerva",
            instanceId: "minerva-pod-2",
            seeds: [eleuthia.url],
        })
        const borealis = await createTestApp({
            id: "borealis",
            name: "Borealis",
            seeds: [eleuthia.url],
        })

        await waitForApp(eleuthia, "minerva")
        await waitForApp(eleuthia, "borealis")
        await waitForApp(minerva1, "borealis")
        await waitForApp(borealis, "minerva")

        expect(eleuthia.discovery.registry.getPods("minerva").length).toBe(2)
        expect(minerva2.discovery.registry.hasAvailablePod("eleuthia")).toBe(true)

        const appsRes = await fetch(`${eleuthia.url}/apps`)
        expect(appsRes.status).toBe(200)
        const payload = (await appsRes.json()) as {
            apps: Array<Record<string, unknown>>
            mode: string
        }
        expect(payload.mode).toBe("testing")
        expect(payload.apps.map((a) => a.id)).toEqual(["borealis", "eleuthia", "minerva"])
        for (const entry of payload.apps) {
            expect("internalUrl" in entry).toBe(false)
            expect("instanceId" in entry).toBe(false)
        }
    })

    test("routes duplicate unprefixed paths strictly via x-target-app header", async () => {
        const eleuthia = await createTestApp({
            id: "eleuthia",
            name: "Eleuthia",
            extend: (app) =>
                app.post(
                    "/auth/login",
                    {
                        body: t.Object({ email: t.String() }),
                    },
                    ({ body, cookie, set }: any) => {
                        set.headers["set-cookie"] = "nl_session=tok123; Path=/; HttpOnly; SameSite=Lax"
                        return {
                            app: "eleuthia",
                            email: body?.email ?? null,
                            incomingCookie: cookie?.theme?.value ?? null,
                        }
                    },
                ),
        })

        const minerva = await createTestApp({
            id: "minerva",
            name: "Minerva",
            seeds: [eleuthia.url],
            extend: (app) =>
                app.get("/search", () => ({ app: "minerva", results: ["doc-1"] })),
        })

        await createTestApp({
            id: "borealis",
            name: "Borealis",
            seeds: [eleuthia.url, minerva.url],
            extend: (app) =>
                app.get("/search", () => ({ app: "borealis", results: ["track-9"] })),
        })

        await waitForApp(minerva, "borealis")
        await waitForApp(minerva, "eleuthia")

        // No header -> local minerva
        const localRes = await fetch(`${minerva.url}/search`)
        expect(await localRes.json()).toEqual({ app: "minerva", results: ["doc-1"] })

        // Self-targeted header -> local minerva (zero proxy hop)
        const selfRes = await fetch(`${minerva.url}/search`, {
            headers: { [HEADER_TARGET_APP]: "minerva" },
        })
        expect(await selfRes.json()).toEqual({ app: "minerva", results: ["doc-1"] })

        // Query param must NOT trigger proxying (header-only rule)
        const queryRes = await fetch(`${minerva.url}/search?x-target-app=borealis`)
        expect(await queryRes.json()).toEqual({ app: "minerva", results: ["doc-1"] })

        // x-target-app: borealis -> proxies to borealis
        const proxyRes = await fetch(`${minerva.url}/search`, {
            headers: { [HEADER_TARGET_APP]: "Borealis" },
        })
        expect(await proxyRes.json()).toEqual({ app: "borealis", results: ["track-9"] })

        // POST /auth/login proxied through minerva to eleuthia with Cookie & Set-Cookie
        const loginRes = await fetch(`${minerva.url}/auth/login`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                cookie: "theme=dark",
                [HEADER_TARGET_APP]: "eleuthia",
            },
            body: JSON.stringify({ email: "alice@example.com" }),
        })
        expect(loginRes.status).toBe(200)
        expect(loginRes.headers.getSetCookie().some((c) => c.startsWith("nl_session=tok123"))).toBe(true)
        expect(await loginRes.json()).toEqual({
            app: "eleuthia",
            email: "alice@example.com",
            incomingCookie: "dark",
        })
    })

    test("appClient aggregates optional peer data on /user/:id and never crashes when unavailable", async () => {
        const eleuthia = await createTestApp({
            id: "eleuthia",
            name: "Eleuthia",
            defaultTimeoutMs: 150,
            extend: (app, discovery) =>
                app.get("/user/:id", async ({ params }: any) => {
                    const minervaRes = await discovery
                        .appClient("minerva")
                        .users({ id: params.id })
                        .extra.get()
                    const missingRes = await discovery.appClient("nonexistent").items.get()
                    return {
                        id: params.id,
                        name: "Alice",
                        minerva: minervaRes.data,
                        minervaError: minervaRes.error ? minervaRes.error.value : null,
                        missingStatus: missingRes.error?.status ?? null,
                        missingCode: (missingRes.error?.value as { code?: string } | null)?.code ?? null,
                    }
                }),
        })

        // Before minerva exists -> 0ms APP_UNAVAILABLE, route still returns 200
        const beforeStart = performance.now()
        const r1 = await fetch(`${eleuthia.url}/user/42`)
        const elapsed = performance.now() - beforeStart
        expect(r1.status).toBe(200)
        expect(elapsed).toBeLessThan(200)
        const d1 = (await r1.json()) as any
        expect(d1.id).toBe("42")
        expect(d1.minerva).toBeNull()
        expect(d1.minervaError.code).toBe("APP_UNAVAILABLE")
        expect(d1.missingStatus).toBe(503)
        expect(d1.missingCode).toBe("APP_UNAVAILABLE")

        // Bring minerva online -> /user/42 enriches automatically
        const minerva = await createTestApp({
            id: "minerva",
            name: "Minerva",
            seeds: [eleuthia.url],
            extend: (app) =>
                app.get("/users/:id/extra", ({ params }: any) => ({
                    collectionsCount: 12,
                    userId: params.id,
                })),
        })
        await waitForApp(eleuthia, "minerva")

        const r2 = await fetch(`${eleuthia.url}/user/42`)
        expect(r2.status).toBe(200)
        const d2 = (await r2.json()) as any
        expect(d2.minerva).toEqual({ collectionsCount: 12, userId: "42" })
        expect(d2.minervaError).toBeNull()

        // Stop minerva cleanly -> leave broadcast evicts it, /user/42 continues with null
        await minerva.app.stop(true)
        const idx = activeInstances.indexOf(minerva)
        if (idx >= 0) activeInstances.splice(idx, 1)

        const r3 = await fetch(`${eleuthia.url}/user/42`)
        expect(r3.status).toBe(200)
        const d3 = (await r3.json()) as any
        expect(d3.minerva).toBeNull()
        expect(d3.minervaError.code).toBe("APP_UNAVAILABLE")

        // Timeout case -> returns 504 APP_TIMEOUT without throwing
        const slow = await createTestApp({
            id: "slow",
            name: "Slow",
            seeds: [eleuthia.url],
            extend: (app) =>
                app.get("/hang", async () => {
                    await Bun.sleep(500)
                    return { ok: true }
                }),
        })
        await waitForApp(eleuthia, "slow")
        const timeoutRes = await eleuthia.discovery.appClient.fetch("slow", "/hang", {
            timeoutMs: 80,
        })
        expect(timeoutRes.ok).toBe(false)
        expect(timeoutRes.available).toBe(true)
        expect(timeoutRes.status).toBe(504)
        expect((timeoutRes.error as { code?: string })?.code).toBe("APP_TIMEOUT")
        expect(slow.port).toBeGreaterThan(0)
    })

    test("round-robins across pods and fails over when a pod stops", async () => {
        const eleuthia = await createTestApp({ id: "eleuthia", name: "Eleuthia" })
        const p1 = await createTestApp({
            id: "minerva",
            name: "Minerva",
            instanceId: "pod-1",
            seeds: [eleuthia.url],
            extend: (app) => app.get("/who", () => ({ pod: "pod-1" })),
        })
        await createTestApp({
            id: "minerva",
            name: "Minerva",
            instanceId: "pod-2",
            seeds: [eleuthia.url],
            extend: (app) => app.get("/who", () => ({ pod: "pod-2" })),
        })
        await waitForApp(eleuthia, "minerva")
        // Ensure both pods registered
        for (let i = 0; i < 20 && eleuthia.discovery.registry.getPods("minerva").length < 2; i++) {
            await Bun.sleep(25)
        }
        expect(eleuthia.discovery.registry.getPods("minerva").length).toBe(2)

        const seen = new Set<string>()
        for (let i = 0; i < 4; i++) {
            const res = await eleuthia.discovery.appClient.fetch<{ pod: string }>("minerva", "/who")
            expect(res.ok).toBe(true)
            seen.add(res.data!.pod)
        }
        expect(seen).toEqual(new Set(["pod-1", "pod-2"]))

        // Force stop pod-1 without graceful leave -> failover retries on pod-2
        p1.app.server && (p1.app as any).stop?.(true)
        const after = await eleuthia.discovery.appClient.fetch<{ pod: string }>("minerva", "/who")
        expect(after.ok).toBe(true)
        expect(after.data?.pod).toBe("pod-2")
    })

    test("direct appClient bypasses rate limits while proxy enforces per-client-IP limits and rejects forged headers", async () => {
        const eleuthia = await createTestApp({
            id: "eleuthia",
            name: "Eleuthia",
            rateLimitMax: 2,
            isAllowedOrigin: (req) => req.headers.get("origin") === "http://localhost:10008",
            extend: (app) =>
                app
                    .get("/data", () => ({ ok: true }))
                    .post("/mutate", () => ({ mutated: true })),
        })
        const minerva = await createTestApp({
            id: "minerva",
            name: "Minerva",
            seeds: [eleuthia.url],
            isAllowedOrigin: (req) => req.headers.get("origin") === "http://localhost:10008",
        })
        await waitForApp(minerva, "eleuthia")

        // Direct appClient calls skip rate-limits completely (10 > limit 2)
        for (let i = 0; i < 10; i++) {
            const res = await minerva.discovery.appClient.fetch("eleuthia", "/data")
            expect(res.status).toBe(200)
        }

        // Browser-proxied calls ARE rate-limited on the target (limit = 2)
        const pr1 = await fetch(`${minerva.url}/data`, {
            headers: { [HEADER_TARGET_APP]: "eleuthia" },
        })
        const pr2 = await fetch(`${minerva.url}/data`, {
            headers: { [HEADER_TARGET_APP]: "eleuthia" },
        })
        const pr3 = await fetch(`${minerva.url}/data`, {
            headers: { [HEADER_TARGET_APP]: "eleuthia" },
        })
        expect(pr1.status).toBe(200)
        expect(pr2.status).toBe(200)
        expect(pr3.status).toBe(429)

        // Forged x-nl-* headers must NOT bypass CSRF or rate-limits
        const forgedCsrf = await fetch(`${eleuthia.url}/mutate`, {
            method: "POST",
            headers: {
                cookie: "session=abc",
                origin: "https://evil.example",
                [HEADER_SOURCE_APP]: "minerva",
                [HEADER_MODE]: "direct",
                [HEADER_SIGNATURE]: "deadbeef",
                [HEADER_CLIENT_IP]: "1.2.3.4",
            },
        })
        // Either rate-limited (429) or CSRF-rejected (403) — never allowed (200)
        expect([403, 429]).toContain(forgedCsrf.status)

        // Forged x-nl-* header with fresh CSRF check on a separate non-rate-limited app
        const eleuthiaCsrf = await createTestApp({
            id: "eleuthia-csrf",
            name: "Eleuthia CSRF",
            isAllowedOrigin: (req) => req.headers.get("origin") === "http://localhost:10008",
            extend: (app) => app.post("/mutate", () => ({ mutated: true })),
        })
        const forgedOnlyCsrf = await fetch(`${eleuthiaCsrf.url}/mutate`, {
            method: "POST",
            headers: {
                cookie: "session=abc",
                origin: "https://evil.example",
                [HEADER_SOURCE_APP]: "minerva",
                [HEADER_MODE]: "direct",
                [HEADER_SIGNATURE]: "deadbeef",
                [HEADER_CLIENT_IP]: "1.2.3.4",
            },
        })
        expect(forgedOnlyCsrf.status).toBe(403)
    })

    test("proxies duplicate WebSocket paths via x-target-app header and blocks direct /_discovery/ws-proxy/*", async () => {
        const minerva = await createTestApp({
            id: "minerva",
            name: "Minerva",
            extend: (app) =>
                app.ws("/stream", {
                    message(ws: any, msg: any) {
                        ws.send(`minerva:${String(msg)}`)
                    },
                }),
        })
        await createTestApp({
            id: "borealis",
            name: "Borealis",
            seeds: [minerva.url],
            extend: (app) =>
                app.ws("/stream", {
                    message(ws: any, msg: any) {
                        ws.send(`borealis:${String(msg)}`)
                    },
                }),
        })
        await waitForApp(minerva, "borealis")

        // Local WS
        const wsLocal = new WebSocket(`ws://127.0.0.1:${minerva.port}/stream`)
        const localMsg = await new Promise<string>((resolve, reject) => {
            wsLocal.onopen = () => wsLocal.send("hello")
            wsLocal.onmessage = (e) => resolve(String(e.data))
            wsLocal.onerror = reject
        })
        wsLocal.close()
        expect(localMsg).toBe("minerva:hello")

        // Proxied WS to borealis via x-target-app header
        const WsCtor = WebSocket as unknown as new (
            url: string,
            opts: { headers: Record<string, string> },
        ) => WebSocket
        const wsProxy = new WsCtor(`ws://127.0.0.1:${minerva.port}/stream`, {
            headers: { [HEADER_TARGET_APP]: "borealis" },
        })
        const proxyMsg = await new Promise<string>((resolve, reject) => {
            wsProxy.onopen = () => wsProxy.send("world")
            wsProxy.onmessage = (e) => resolve(String(e.data))
            wsProxy.onerror = reject
        })
        wsProxy.close()
        expect(proxyMsg).toBe("borealis:world")

        // Direct hit to internal WS proxy route without token must be rejected
        const directRes = await fetch(`${minerva.url}/_discovery/ws-proxy/fake-token`)
        expect(directRes.status).toBe(404)
    })

    test("broadcast and P2P event emit/on work without Redis", async () => {
        const received: string[] = []
        const eleuthia = await createTestApp({ id: "eleuthia", name: "Eleuthia" })
        const m1 = await createTestApp({
            id: "minerva",
            name: "Minerva",
            instanceId: "m-1",
            seeds: [eleuthia.url],
            extend: (app, discovery) => {
                discovery.appClient.on<{ userId: string }>("user.updated", (p) => {
                    received.push(`m-1:${p.userId}`)
                })
                return app.post("/cache/flush", () => ({ flushed: "m-1" }))
            },
        })
        const m2 = await createTestApp({
            id: "minerva",
            name: "Minerva",
            instanceId: "m-2",
            seeds: [eleuthia.url],
            extend: (app, discovery) => {
                discovery.appClient.on<{ userId: string }>("user.updated", (p) => {
                    received.push(`m-2:${p.userId}`)
                })
                return app.post("/cache/flush", () => ({ flushed: "m-2" }))
            },
        })
        await waitForApp(eleuthia, "minerva")
        for (let i = 0; i < 20 && eleuthia.discovery.registry.getPods("minerva").length < 2; i++) {
            await Bun.sleep(25)
        }
        expect(m1.port).toBeGreaterThan(0)
        expect(m2.port).toBeGreaterThan(0)

        const results = await eleuthia.discovery.appClient.broadcast<{ flushed: string }>(
            "minerva",
            "/cache/flush",
            { method: "POST" },
        )
        expect(results.length).toBe(2)
        expect(results.every((r) => r.ok)).toBe(true)
        expect(new Set(results.map((r) => r.data?.flushed))).toEqual(new Set(["m-1", "m-2"]))

        await eleuthia.discovery.appClient.emit("user.updated", { userId: "u-7" })
        expect(received.sort()).toEqual(["m-1:u-7", "m-2:u-7"])
    })

    test("generates Eden Treaty .d.ts from live OpenAPI /openapi/json and preserves offline blocks", async () => {
        const minerva = await createTestApp({
            id: "minerva",
            name: "Minerva",
            withOpenApi: true,
            extend: (app) =>
                app.get(
                    "/users/:id/extra",
                    {
                        params: t.Object({ id: t.String() }),
                        response: {
                            200: t.Object({
                                userId: t.String(),
                                score: t.Number(),
                            }),
                        },
                    },
                    ({ params }: any) => ({ userId: params.id, score: 99 }),
                ),
        })

        const outPath = join(tmpdir(), `nl-discovery-gen-${Date.now()}.d.ts`)
        tempFiles.push(outPath)

        const r1 = await generateDiscoveryTypes(
            [{ appId: "minerva", openApiUrl: `${minerva.url}/openapi/json` }],
            { outputPath: outPath },
        )
        expect(r1.syncedApps).toEqual(["minerva"])
        expect(r1.changed).toBe(true)

        const content1 = await readFile(outPath, "utf8")
        expect(content1).toContain("minerva:")
        expect(content1).toContain('":id":')
        expect(content1).toContain("score: number")
        expect(content1).not.toContain("/_discovery")

        // Second run with no changes reports changed: false
        const r2 = await generateDiscoveryTypes(
            [{ appId: "minerva", openApiUrl: `${minerva.url}/openapi/json` }],
            { outputPath: outPath },
        )
        expect(r2.changed).toBe(false)

        // Syncing a failing app must preserve existing minerva block
        const r3 = await generateDiscoveryTypes(
            [{ appId: "borealis", openApiUrl: "http://127.0.0.1:1/openapi/json" }],
            { outputPath: outPath, timeoutMs: 150 },
        )
        expect(r3.failedApps.borealis).toBeDefined()
        const content3 = await readFile(outPath, "utf8")
        expect(content3).toContain("minerva:")
    })

    test("disposes previous discovery instance and reuses instanceId on hot reload", async () => {
        const port = await pickFreePort()
        const url = `http://127.0.0.1:${port}`
        const first = createDiscovery({
            app: { id: "eleuthia-hot", name: "Eleuthia", url },
            port,
            internalUrl: url,
            secret: SECRET,
            redis: null,
            devPortRange: false,
            udpPort: false,
        })
        const firstId = first.registry.getSelf()!.instanceId

        const second = createDiscovery({
            app: { id: "eleuthia-hot", name: "Eleuthia", url },
            port,
            internalUrl: url,
            secret: SECRET,
            redis: null,
            devPortRange: false,
            udpPort: false,
        })
        const secondId = second.registry.getSelf()!.instanceId

        expect(secondId).toBe(firstId)
        await second.stop()
    })
})
