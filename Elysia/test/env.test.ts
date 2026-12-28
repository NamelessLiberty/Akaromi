import { describe, expect, test } from "bun:test"
import {
    createEnv,
    envBool,
    envCustom,
    envList,
    envNumber,
    envString,
    envUrl,
} from "@namelessliberty/shared/env"

describe("createEnv", () => {
    test("applies defaults, key remapping, and parses typed values", () => {
        const env = createEnv(
            {
                PORT: envNumber({ key: "ELYSIA_PORT", default: 11005, int: true, min: 1, max: 65_535 }),
                URL: envUrl({ default: "http://localhost:11005" }),
                DEBUG: envBool({ default: false }),
                OPTIONAL: envString({ optional: true }),
                MODE: envString({ choices: ["dev", "prod"] as const, default: "dev" }),
                TAGS: envList({ default: ["a"] }),
                SECRET: envString({ required: true, minLength: 8 }),
                DOUBLE: envCustom({ parse: (raw) => Number(raw) * 2, default: 0 }),
            },
            {
                source: {
                    ELYSIA_PORT: "12000",
                    DEBUG: "yes",
                    MODE: "prod",
                    TAGS: "one, two, , three",
                    SECRET: "super-secret-value",
                    DOUBLE: "21",
                },
            },
        )

        expect(env.PORT).toBe(12000)
        expect(env.URL).toBe("http://localhost:11005")
        expect(env.DEBUG).toBe(true)
        expect(env.OPTIONAL).toBeUndefined()
        expect(env.MODE).toBe("prod")
        expect(env.TAGS).toEqual(["one", "two", "three"])
        expect(env.SECRET).toBe("super-secret-value")
        expect(env.DOUBLE).toBe(42)
        expect(Object.isFrozen(env)).toBe(true)
    })

    test("aggregates all missing and invalid fields into a single error", () => {
        expect(() =>
            createEnv(
                {
                    SECRET: envString({ required: true }),
                    PORT: envNumber({ int: true, min: 1, max: 65_535 }),
                    API_URL: envUrl({ required: true }),
                    FLAG: envBool({ default: false }),
                    MODE: envString({ choices: ["dev", "prod"] as const }),
                },
                {
                    source: {
                        PORT: "99999",
                        FLAG: "maybe",
                        MODE: "staging",
                    },
                },
            ),
        ).toThrow(/SECRET: is required[\s\S]*PORT: must be <= 65535[\s\S]*API_URL: is required[\s\S]*FLAG: expected boolean[\s\S]*MODE: must be one of: dev, prod/)
    })

    test("skips validation errors when skipValidation is true (e.g. AOT build)", () => {
        const env = createEnv(
            {
                SECRET: envString({ required: true }),
                PORT: envNumber({ default: 11005 }),
            },
            {
                source: {},
                skipValidation: true,
            },
        )
        expect(env.SECRET).toBeUndefined()
        expect(env.PORT).toBe(11005)
    })

    test("reuses declared env values in extend() defaults and derived fields", () => {
        const env = createEnv(
            {
                NODE_ENV: envString({
                    choices: ["development", "production", "test"] as const,
                    default: "development",
                }),
                PORT: envNumber({ key: "ELYSIA_PORT", default: 11005, int: true }),
            },
            {
                source: { ELYSIA_PORT: "14567" },
                extend: (e) => ({
                    ELYSIA_URL: envUrl({ default: `http://localhost:${e.PORT}` }),
                    IS_DEV: e.NODE_ENV === "development",
                }),
            },
        )

        expect(env.PORT).toBe(14567)
        expect(env.ELYSIA_URL).toBe("http://localhost:14567")
        expect(env.IS_DEV).toBe(true)

        // Explicit ELYSIA_URL overrides the derived default
        const overridden = createEnv(
            {
                PORT: envNumber({ key: "ELYSIA_PORT", default: 11005, int: true }),
            },
            {
                source: { ELYSIA_PORT: "14567", ELYSIA_URL: "https://api.example.com" },
                extend: (e) => ({
                    ELYSIA_URL: envUrl({ default: `http://localhost:${e.PORT}` }),
                }),
            },
        )
        expect(overridden.ELYSIA_URL).toBe("https://api.example.com")
    })

    test("aggregates errors across both base schema and extend() fields", () => {
        expect(() =>
            createEnv(
                {
                    SECRET: envString({ required: true }),
                    PORT: envNumber({ default: 11005 }),
                },
                {
                    source: { ELYSIA_URL: "not-a-url" },
                    extend: (e) => ({
                        ELYSIA_URL: envUrl({ default: `http://localhost:${e.PORT}` }),
                    }),
                },
            ),
        ).toThrow(/SECRET: is required[\s\S]*ELYSIA_URL: expected a valid URL/)
    })
})
