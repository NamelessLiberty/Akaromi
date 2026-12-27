import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

interface InfisicalConfig {
  env?: string
  path?: string
  projectId?: string
}

interface AppConfig {
  infisical?: InfisicalConfig
}

const action = process.argv[2]
if (action !== "get" && action !== "push") {
  console.error("Usage: bun scripts/infisical.ts <get|push>")
  process.exit(1)
}

const rootDir = resolve(import.meta.dir, "..")
const configPath = resolve(rootDir, "akaromi.json")
const envFilePath = resolve(rootDir, "Elysia", ".env")

const config = JSON.parse(readFileSync(configPath, "utf-8")) as AppConfig
const infisicalEnv = config.infisical?.env ?? "dev"
const infisicalPath = config.infisical?.path ?? "/akaromi"
const projectFlag = config.infisical?.projectId ? ["--projectId", config.infisical.projectId] : []

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

if (action === "get") {
  const proc = Bun.spawnSync(["infisical", "export", "--env", infisicalEnv, "--path", infisicalPath, "--format", "dotenv", ...projectFlag], { cwd: rootDir, stdout: "pipe", stderr: "inherit" })
  if (proc.exitCode !== 0) {
    process.exit(proc.exitCode)
  }
  const tmpFilePath = envFilePath + ".tmp." + process.pid
  try {
    writeFileSync(tmpFilePath, proc.stdout, { mode: 0o600 })
    chmodSync(tmpFilePath, 0o600)
    renameSync(tmpFilePath, envFilePath)
    chmodSync(envFilePath, 0o600)
  } catch (err) {
    rmSync(tmpFilePath, { force: true })
    throw err
  }
  console.log("Saved Infisical (" + infisicalEnv + ":" + infisicalPath + ") to " + envFilePath)

  const updateProc = Bun.spawnSync(["bun", "scripts/update-env.ts"], {
    cwd: rootDir,
    stdout: "inherit",
    stderr: "inherit",
  })
  process.exit(updateProc.exitCode)
} else {
  if (!existsSync(envFilePath)) {
    console.error("Missing env file: " + envFilePath)
    process.exit(1)
  }
  let validCount = 0
  const lines = readFileSync(envFilePath, "utf-8").split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith("#") || line.startsWith("//")) continue
    if (line.startsWith("-")) {
      console.error("Invalid env entry (starts with '-') at line " + (i + 1) + " in " + envFilePath)
      process.exit(1)
    }
    const eqIdx = line.indexOf("=")
    if (eqIdx <= 0) {
      console.error("Invalid env entry (missing '=') at line " + (i + 1) + " in " + envFilePath)
      process.exit(1)
    }
    const key = line.slice(0, eqIdx).trim()
    if (!ENV_KEY_RE.test(key)) {
      console.error("Invalid env key at line " + (i + 1) + " in " + envFilePath)
      process.exit(1)
    }
    validCount++
  }
  if (validCount === 0) {
    console.log("No env vars found in " + envFilePath)
    process.exit(0)
  }
  const proc = Bun.spawnSync(["infisical", "secrets", "set", "--env", infisicalEnv, "--path", infisicalPath, ...projectFlag, "--file", envFilePath], { cwd: rootDir, stdout: "inherit", stderr: "inherit" })
  process.exit(proc.exitCode)
}
