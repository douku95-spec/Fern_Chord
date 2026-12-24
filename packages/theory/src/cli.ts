import { readFileSync } from "node:fs";
import type { DeriveOptions, Evidence } from "./contract.ts";
import { deriveChart } from "./chart.ts";

const USAGE = "Usage: node packages/theory/src/cli.ts derive <evidence.json> [--vocals] [--source auto|notes|sketch]";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);
if (command !== "derive") fail(USAGE);

const options: DeriveOptions = {};
let file: string | undefined;
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i]!;
  if (arg === "--vocals") options.includeVocals = true;
  else if (arg === "--source") {
    const value = rest[++i];
    if (value !== "auto" && value !== "notes" && value !== "sketch") fail(`--source must be auto, notes or sketch.\n${USAGE}`);
    options.source = value;
  } else if (arg.startsWith("--") || file) fail(`Unexpected argument "${arg}".\n${USAGE}`);
  else file = arg;
}
if (!file) fail(USAGE);

let evidence: Evidence;
try {
  evidence = JSON.parse(readFileSync(file, "utf8")) as Evidence;
} catch (error) {
  fail(`Cannot read ${file}: ${(error as Error).message}`);
}
if (evidence.schemaVersion !== 1) fail(`${file} is not a version 1 evidence file.`);

try {
  process.stdout.write(JSON.stringify(deriveChart(evidence, options)) + "\n");
} catch (error) {
  fail((error as Error).message);
}
