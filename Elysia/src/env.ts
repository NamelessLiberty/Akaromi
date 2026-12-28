import { inAotBuild } from "elysia"
import {
    createEnv,
    envBool,
    envCustom,
    envNumber,
    envString,
    envUrl,
} from "@namelessliberty/shared/env"
import {
    parseDevPortRange,
    parseSeedsList,
    parseUdpPort,
} from "@namelessliberty/shared/discovery"
import { defaultsConfig } from "./libs/config/defaults.ts"

export const env = createEnv(
    {
        NODE_ENV: envString({
            choices: ["development", "production", "test"] as const,
            default: "development",
        }),
        BUN_ENV: envString({
            choices: ["development", "production", "test"] as const,
            optional: true,
        }),
        PORT: envNumber({
            key: "ELYSIA_PORT",
            default: defaultsConfig.elysia.port,
            int: true,
            min: 1,
            max: 65_535,
        }),
        NEXT_URL: envUrl({ default: `http://localhost:${defaultsConfig.next.port}` }),
        BASE_DOMAIN: envString({ default: "localhost" }),
        DATABASE_URL: envString({ optional: true }),
        REDIS_URL: envString({ optional: true }),
        INTERNAL_SERVICE_SECRET: envString({
            required: true,
            description: "Shared HMAC secret for peer discovery and proxying",
        }),
        S3_URL: envUrl({ optional: true }),
        S3_REGION: envString({ default: "us-east-1" }),
        S3_ACCESS_KEY: envString({ optional: true }),
        S3_SECRET_KEY: envString({ optional: true }),
        S3_BUCKET: envString({ default: `${defaultsConfig.id}-assets` }),
        DISCOVERY_URL: envUrl({ optional: true }),
        DISCOVERY_DNS: envString({ optional: true }),
        DISCOVERY_SEEDS: envCustom({
            parse: parseSeedsList,
            default: [] as string[],
        }),
        DISCOVERY_DEV_PORTS: envCustom({
            parse: parseDevPortRange,
            optional: true,
        }),
        DISCOVERY_UDP_PORT: envCustom({
            parse: parseUdpPort,
            optional: true,
        }),
        DISCOVERY_AUTO_SYNC_TYPES: envBool({ default: false }),
        XPOSEDORNOT_API_URL: envUrl({ default: "https://api.xposedornot.com" }),
        OTEL_EXPORTER_OTLP_ENDPOINT: envUrl({ optional: true }),
    },
    {
        skipValidation: inAotBuild(),
        extend: (e) => ({
            ELYSIA_URL: envUrl({ default: `http://localhost:${e.PORT}` }),
            OIDC_ISSUER: envUrl({
                default:
                    e.NODE_ENV === "production" && e.BASE_DOMAIN !== "localhost"
                        ? `https://eleuthia.${e.BASE_DOMAIN}`
                        : "http://localhost:11000",
            }),
            MODE: envString({ default: e.BUN_ENV ?? e.NODE_ENV }),
        }),
    },
)

export type Env = typeof env
