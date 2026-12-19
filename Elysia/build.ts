import { aot } from "elysia/plugin/aot/bun";

const aotResult = await Bun.build({
  entrypoints: ["src/index.ts"],
  outdir: "dist",
  target: "bun",
  minify: {
    whitespace: true,
    syntax: true,
  },
  plugins: [aot("src/index.ts", { target: "bun" })],
});

if (!aotResult.success) {
  console.error(aotResult.logs);
  process.exit(1);
}

console.log("Built Elysia AOT bundle to dist/index.js");

const binResult = Bun.spawnSync(
  [
    "bun",
    "build",
    "--compile",
    "--target",
    "bun",
    "--minify-whitespace",
    "--minify-syntax",
    "--outfile",
    "dist/server",
    "dist/index.js",
  ],
  { stdout: "inherit", stderr: "inherit" },
);

if (binResult.exitCode !== 0) {
  process.exit(binResult.exitCode);
}

console.log("Compiled AOT bundle to binary at dist/server");
process.exit(0);
