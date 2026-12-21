// Refresh the committed estate data snapshots from the canon, or check
// them for drift.
//
//   node scripts/sync-estate.mjs          # write snapshots
//   node scripts/sync-estate.mjs --check  # exit 1 when stale (CI gate)
//
// Sources (EP-2 published raw URLs):
//   estate-registries/graph/estate.meta.graph.json -> src/data/estate.meta.graph.json
//   estate-registries/docs/index.json              -> src/data/estate.docs.index.json

import { writeFileSync } from "node:fs";
import { join } from "node:path";

const RAW = "https://raw.githubusercontent.com/WyattAu/estate-registries/master";
const DATA = join(import.meta.dir, "..", "src", "data");
const check = process.argv.includes("--check");

const targets = [
  ["graph/estate.meta.graph.json", "estate.meta.graph.json"],
  ["docs/index.json", "estate.docs.index.json"],
];

let drift = 0;
for (const [remote, local] of targets) {
  const res = await fetch(`${RAW}/${remote}`);
  if (!res.ok) {
    console.error(`sync-estate: ${remote}: HTTP ${res.status}`);
    process.exit(1);
  }
  const body = await res.text();
  const path = join(DATA, local);
  let current = null;
  try {
    current = await Bun.file(path).text();
  } catch {}
  if (check) {
    // The docs index carries updated_at, which changes on every canon
    // build: compare everything else.
    const norm = (t) => t.replace(/"updated_at":"[^"]*"/, '"updated_at":"X"');
    if (current === null || norm(current) !== norm(body)) {
      console.error(`sync-estate: ${local}: stale; run node scripts/sync-estate.mjs`);
      drift += 1;
    }
  } else {
    writeFileSync(path, body);
    console.log(`sync-estate: wrote ${local} (${body.length} bytes)`);
  }
}
if (check && drift > 0) process.exit(1);
if (check) console.log("sync-estate: snapshots current");
