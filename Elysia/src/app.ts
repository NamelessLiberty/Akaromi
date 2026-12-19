import { Elysia, t } from "elysia";
import { compress } from "@elysia/compress";
import { cors } from "@elysia/cors";
import { fromTypes, openapi } from "@elysia/openapi";
import { serverTiming } from "@elysia/server-timing";
import { elysiaLogger } from "@logtape/elysia";
import { hmac, ip, rateLimit } from "elysia-nazli";
import appConfig from "../../akaromi.json";
import { env } from "./env/env";

export const app = new Elysia({ name: "akaromi-api" })
  .use(cors())
  .use(
    elysiaLogger({
      category: ["akaromi", "http"],
      format: (ctx, responseTime) => {
        const status = Number(ctx.set.status ?? 200);
        const color =
          status >= 500
            ? "\x1b[31m"
            : status >= 400
              ? "\x1b[33m"
              : status >= 300
                ? "\x1b[36m"
                : "\x1b[32m";
        return (
          ctx.request.method +
          " " +
          ctx.path +
          " " +
          color +
          status +
          "\x1b[0m - " +
          responseTime.toFixed(2) +
          "ms"
        );
      },
    }),
  )
  .use(
    openapi({
      provider: "scalar",
      scalar: {
        darkMode: true,
      },
      documentation: {
        info: {
          title: "Akaromi Elysia Api",
          version: appConfig.version,
          description: "Self hosted end-to-end encrypted password manager",
        },
      },
      references: fromTypes("src/index.ts"),
    }),
  )
  .use(serverTiming())
  .use(compress())
  .use(
    rateLimit({
      algorithm: "gcra",
      limit: 150,
      window: "1m",
      key: hmac("rl", ip(), {
        secret: env.RATE_LIMIT_SECRET,
      }),
    }),
  )
  .get(
    "/health",
    {
      response: t.Object({
        ok: t.Boolean(),
        service: t.String(),
      }),
    },
    () => ({
      ok: true,
      service: "akaromi",
    }),
  );

export type App = typeof app;
