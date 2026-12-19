import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

interface InfisicalConfig {
  env?: string;
  path?: string;
  projectId?: string;
}

interface AppConfig {
  infisical?: InfisicalConfig;
}

const action = process.argv[2];
if (action !== "get" && action !== "push") {
  console.error("Usage: bun scripts/infisical.ts <get|push>");
  process.exit(1);
}

const rootDir = resolve(import.meta.dir, "..");
const configPath = resolve(rootDir, "akaromi.json");
const envFilePath = resolve(rootDir, ".env.akaromi");

const config = JSON.parse(readFileSync(configPath, "utf-8")) as AppConfig;
const infisicalEnv = config.infisical?.env ?? "dev";
const infisicalPath = config.infisical?.path ?? "/akaromi";
const projectFlag = config.infisical?.projectId
  ? ["--projectId", config.infisical.projectId]
  : [];

if (action === "get") {
  const proc = Bun.spawnSync(
    [
      "infisical",
      "export",
      "--env",
      infisicalEnv,
      "--path",
      infisicalPath,
      "--format",
      "dotenv",
      ...projectFlag,
    ],
    { cwd: rootDir, stdout: "pipe", stderr: "inherit" },
  );
  if (proc.exitCode !== 0) {
    process.exit(proc.exitCode);
  }
  writeFileSync(envFilePath, proc.stdout);
  console.log(
    "Saved Infisical (" +
      infisicalEnv +
      ":" +
      infisicalPath +
      ") to " +
      envFilePath,
  );

  const updateProc = Bun.spawnSync(["bun", "scripts/update-env.ts"], {
    cwd: rootDir,
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exit(updateProc.exitCode);
} else {
  if (!existsSync(envFilePath)) {
    console.error("Missing env file: " + envFilePath);
    process.exit(1);
  }
  const pairs: string[] = [];
  for (const rawLine of readFileSync(envFilePath, "utf-8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    pairs.push(line);
  }
  if (pairs.length === 0) {
    console.log("No env vars found in " + envFilePath);
    process.exit(0);
  }
  const proc = Bun.spawnSync(
    [
      "infisical",
      "secrets",
      "set",
      "--env",
      infisicalEnv,
      "--path",
      infisicalPath,
      ...projectFlag,
      ...pairs,
    ],
    { cwd: rootDir, stdout: "inherit", stderr: "inherit" },
  );
  process.exit(proc.exitCode);
}
