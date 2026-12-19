# Akaromi

Self hosted end-to-end encrypted password manager

## Structure

- `Next/` — Next.js frontend (port `10000`)
- `Elysia/` — Elysia v2 API backend (port `11000`)
- `Lib/` — Shared client types and components (`@NamelessLiberty/akaromi-lib`)
- `akaromi.json` — App configuration (ports, enabled targets, version, Infisical settings)

## Configuration

1. **App config (`akaromi.json`):**
   - Enable/disable `next` and `elysia` targets and adjust ports (`10000` / `11000`).
   - Configure `infisical.env`, `infisical.path` (`/akaromi`), and `infisical.projectId`.
2. **Environment variables (`.env.akaromi`):**
   - Pull from Infisical (also regenerates `Elysia/src/env/env.ts` and `env.d.ts`):
     ```bash
     bun run infisical-get
     ```
   - Or create `.env.akaromi` manually (at minimum `RATE_LIMIT_SECRET`) and run:
     ```bash
     bun run update-env
     ```
   - Push local changes back to Infisical:
     ```bash
     bun run infisical-push
     ```
3. **CI/CD (`.woodpecker.yml`):**
   - Configure repository secrets in Woodpecker: `infisical_token`, `elysia_url`, `next_url`.

## Starting & Building

- **Development (runs enabled targets with `.env.akaromi` injected):**
  ```bash
  bun dev
  ```
- **Build (Next.js + Elysia AOT binary):**
  ```bash
  bun build
  ```
- **Start production build:**
  ```bash
  bun start
  ```
- **Docker Compose:**
  ```bash
  docker compose up -d --build
  ```
- **Tests & Typecheck:**
  ```bash
  bun test
  bun check-types
  ```
- **Version Bump:**
  ```bash
  bun bump <major|minor|hotfix>
  ```
