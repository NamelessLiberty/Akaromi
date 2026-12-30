import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

type BumpKind = "major" | "minor" | "hotfix"

const kind = process.argv[2] as BumpKind | undefined
if (kind !== "major" && kind !== "minor" && kind !== "hotfix") {
  console.error("Usage: bun scripts/bump.ts <major|minor|hotfix>")
  process.exit(1)
}

const rootDir = resolve(import.meta.dir, "..")
const configPath = resolve(rootDir, "akaromi.json")

function bumpVersion(current: string, bump: BumpKind): string {
  const [maj = 0, min = 0, pat = 0] = current.split(".").map((n) => Number(n) || 0)
  if (bump === "major") return [maj + 1, 0, 0].join(".")
  if (bump === "minor") return [maj, min + 1, 0].join(".")
  return [maj, min, pat + 1].join(".")
}

const cfg = JSON.parse(readFileSync(configPath, "utf-8")) as {
  version?: string
}
const nextVersion = bumpVersion(cfg.version ?? "0.1.0", kind)
cfg.version = nextVersion
writeFileSync(configPath, JSON.stringify(cfg, null, 2) + "\n", "utf-8")

const pkgFiles = [
  resolve(rootDir, "package.json"),
  resolve(rootDir, "Next/package.json"),
  resolve(rootDir, "Elysia/package.json"),
  resolve(rootDir, "Lib/package.json"),
  resolve(rootDir, "Extensions/Browser/package.json"),
]

for (const pkgPath of pkgFiles) {
  if (!existsSync(pkgPath)) continue
  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
    version?: string
  }
  pkg.version = nextVersion
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf-8")
}

console.log("Bumped Akaromi to " + nextVersion)
