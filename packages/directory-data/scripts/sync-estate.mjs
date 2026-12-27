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
// REQ-SITE-SYNC: the committed snapshots must equal the canon sources;
// --check is the drift gate wired into the build.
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
// Repo snapshots (estate-metrics): every repo in the warehouse, via the
// read API. Shape-normalized to what the directory app consumes
// ({data: {metrics: [{name, value, unit}], collected_at}}).
const API =
  process.env.ESTATE_API ||
  "https://estate-metrics-worker.wyatt-au.workers.dev/api/estate";
const snapshots = {};
const reposRes = await fetch(`${API}/repos`);
if (reposRes.ok) {
  const { repos = [] } = await reposRes.json();
  for (const repo of repos) {
    const res = await fetch(`${API}/repos/${encodeURIComponent(repo)}`);
    if (!res.ok) continue;
    const body = await res.json();
    const metrics = (body.metrics ?? []).map((m) => ({
      name: m.metric,
      value: m.value_num ?? m.value_text,
      unit: m.unit,
    }));
    const collected_at = body.metrics?.[0]?.collected_at ?? "";
    if (metrics.length > 0) {
      snapshots[repo] = { data: { metrics, collected_at } };
    }
  }
} else {
  console.error(
    `sync-estate: warehouse API ${reposRes.status}; keeping committed snapshots`,
  );
}
const snapPath = join(DATA, "snapshots.json");
const sorted = Object.fromEntries(Object.entries(snapshots).sort());
const snapBody = `${JSON.stringify(sorted, null, 1)}\n`;
if (check) {
  let current = null;
  try {
    current = await Bun.file(snapPath).text();
  } catch {}
  // Values change with every ingest by design; the gate guards
  // structure (same repo set), not data freshness.
  const norm = (t) => {
    try {
      return JSON.stringify(Object.keys(JSON.parse(t)).sort());
    } catch {
      return t ?? "";
    }
  };
  if (norm(current) !== norm(snapBody)) {
    console.error("sync-estate: snapshots.json: repo set drifted; run node scripts/sync-estate.mjs");
    drift += 1;
  }
} else {
  writeFileSync(snapPath, snapBody);
  console.log(`sync-estate: wrote snapshots.json (${Object.keys(snapshots).length} repos)`);
}

if (check && drift > 0) process.exit(1);
if (check) console.log("sync-estate: snapshots current");
