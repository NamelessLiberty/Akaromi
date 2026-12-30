import { existsSync } from "node:fs"
import { resolve } from "node:path"

const rootDir = resolve(import.meta.dir, "..")
const mv3Dist = resolve(rootDir, ".output/safari-mv3")
const mv2Dist = resolve(rootDir, ".output/safari-mv2")
const safariDist = existsSync(mv3Dist) ? mv3Dist : mv2Dist
const outDir = resolve(rootDir, ".output/safari-xcode")
const bundleId = "com.namelessliberty.akaromi.extension"

if (!existsSync(safariDist)) {
  console.error(
    `Safari Web Extension bundle not found at ${safariDist}.\nRun "bun run build:safari" first.`,
  )
  process.exit(1)
}

if (process.platform !== "darwin") {
  console.log(`Safari Web Extension bundle is ready at:\n  ${safariDist}\n`)
  console.log("To wrap it as a native Safari Xcode project on macOS, run:")
  console.log(
    `  xcrun safari-web-extension-converter "${safariDist}" --project-location "${outDir}" --bundle-identifier "${bundleId}" --app-name "Akaromi"`,
  )
  process.exit(0)
}

const proc = Bun.spawn(
  [
    "xcrun",
    "safari-web-extension-converter",
    safariDist,
    "--project-location",
    outDir,
    "--bundle-identifier",
    bundleId,
    "--app-name",
    "Akaromi",
    "--no-open",
  ],
  { stdout: "inherit", stderr: "inherit", stdin: "inherit" },
)

const exitCode = await proc.exited
if (exitCode !== 0) {
  process.exit(exitCode)
}
console.log(`\nXcode project created at ${outDir}`)
