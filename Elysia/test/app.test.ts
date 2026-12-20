import { expect, test } from "bun:test"

Bun.env.ELYSIA_BUILD = "1"

const { app } = await import("../src/app")

test("GET /health returns ok", async () => {
  const response = await app.handle(new Request("http://localhost/health"))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({
    ok: true,
    service: "akaromi",
  })
})
