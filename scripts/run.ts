import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

interface TargetConfig {
  enabled: boolean
  port?: number
}

interface AppConfig {
  name: string
  version: string
  next?: TargetConfig
  elysia?: TargetConfig
}

const rootDir = resolve(import.meta.dir, "..")
const configPath = resolve(rootDir, "akaromi.json")
const envFilePath = resolve(rootDir, "Elysia", ".env")
const config = JSON.parse(readFileSync(configPath, "utf-8")) as AppConfig

const task = process.argv[2] ?? "dev"
const extraArgs = process.argv.slice(3)

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const BLOCKED_ENV_KEYS = new Set(["PATH", "NODE_OPTIONS", "BUN_OPTIONS", "ELYSIA_BUILD", "HOME", "SHELL", "IFS", "ENV", "BASH_ENV"])

function isBlockedEnvKey(key: string): boolean {
  const upper = key.toUpperCase()
  return BLOCKED_ENV_KEYS.has(upper) || upper.startsWith("LD_") || upper.startsWith("DYLD_")
}

function loadDotEnv(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {}
  const parsed: Record<string, string> = {}
  const lines = readFileSync(filePath, "utf-8").split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const eqIdx = line.indexOf("=")
    if (eqIdx <= 0) continue
    const key = line.slice(0, eqIdx).trim()
    if (!ENV_KEY_RE.test(key) || isBlockedEnvKey(key)) continue
    let val = line.slice(eqIdx + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    parsed[key] = val
  }
  return parsed
}

const targets: {
  name: string
  dir: string
  enabled: boolean
  port?: number
}[] = [
  {
    name: "Next",
    dir: resolve(rootDir, "Next"),
    enabled: config.next?.enabled === true,
    port: config.next?.port,
  },
  {
    name: "Elysia",
    dir: resolve(rootDir, "Elysia"),
    enabled: config.elysia?.enabled === true,
    port: config.elysia?.port,
  },
]

function hasScript(dir: string, script: string): boolean {
  const pkgPath = resolve(dir, "package.json")
  if (!existsSync(pkgPath)) return false
  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
    scripts?: Record<string, string>
  }
  return Boolean(pkg.scripts?.[script])
}

const runnable = targets.filter((t) => t.enabled && hasScript(t.dir, task))
if (runnable.length === 0) {
  console.log("No enabled targets with script: " + task)
  process.exit(0)
}

const shouldInjectEnv = task === "dev" || task === "build" || task === "start" || task === "test" || task.startsWith("db:")
const injectedEnv = shouldInjectEnv ? loadDotEnv(envFilePath) : {}

const procs = runnable.map((t) => {
  const args = ["bun", "run", task, ...extraArgs]
  if (t.name === "Next" && (task === "dev" || task === "start") && t.port) {
    args.push("-p", String(t.port))
  }
  const env: Record<string, string | undefined> = {
    ...injectedEnv,
    ...Bun.env,
  }
  return {
    name: t.name,
    proc: Bun.spawn(args, {
      cwd: t.dir,
      env,
      stdout: "inherit",
      stderr: "inherit",
      stdin: "inherit",
    }),
  }
})

const shutdown = () => procs.forEach(({ proc }) => proc.kill())
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)

const results = await Promise.all(procs.map(async ({ name, proc }) => ({ name, code: await proc.exited })))
const failed = results.filter((r) => r.code !== 0)
if (failed.length > 0) process.exit(1)
