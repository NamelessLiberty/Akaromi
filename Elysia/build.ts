import { aot } from "elysia/plugin/aot/bun"

await Bun.build({
    entrypoints: ["src/index.ts"],
    compile: { outfile: "server", aot: true },
    minify: { whitespace: true, syntax: false },
    target: "bun",
    plugins: [aot("src/index.ts", { target: "bun", strip: false })],
})

process.exit(0)
