import { existsSync, mkdirSync } from "node:fs"
import { resolve } from "node:path"
import sharp from "sharp"

const rootDir = resolve(import.meta.dir, "..")
const sourceLogo = resolve(rootDir, "../../Next/public/logo.png")
const outDir = resolve(rootDir, "public/icons")
const sizes = [16, 32, 48, 96, 128, 256, 512] as const

if (!existsSync(sourceLogo)) {
  console.error(`Source logo not found: ${sourceLogo}`)
  process.exit(1)
}

mkdirSync(outDir, { recursive: true })

for (const size of sizes) {
  const dest = resolve(outDir, `icon-${size}.png`)
  await sharp(sourceLogo)
    .resize(size, size, {
      fit: "contain",
      kernel: sharp.kernel.lanczos3,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toFile(dest)
  console.log(`Generated ${dest} (${size}x${size})`)
}
