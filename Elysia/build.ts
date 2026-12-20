const bundleResult = await Bun.build({
  entrypoints: ["src/index.ts"],
  outdir: "dist",
  target: "bun",
  minify: {
    whitespace: true,
    syntax: true,
  },
})

if (!bundleResult.success) {
  console.error(bundleResult.logs)
  process.exit(1)
}

console.log("Built Elysia bundle to dist/index.js")

const binResult = Bun.spawnSync(["bun", "build", "--compile", "--target", "bun", "--minify-whitespace", "--minify-syntax", "--outfile", "dist/server", "dist/index.js"], { stdout: "inherit", stderr: "inherit" })

if (binResult.exitCode !== 0) {
  process.exit(binResult.exitCode)
}

console.log("Compiled bundle to binary at dist/server")
process.exit(0)
