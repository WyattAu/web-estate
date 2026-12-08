# PATTERN_ADOPTION

The TS/SolidJS/Astro web estate: npm kits, wasm twins, golden
conformance fixtures, and consumer apps, governed by a registry audit.

| Pattern | Status  | Evidence                                                                                                                                                                      |
| ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T13     | adopted | packages are pure cores, apps are the shell: packages/money/src/index.ts:2 (exact BigInt arithmetic, no IO) consumed by apps/directory                                        |
| T23     | adopted | packages/crdt/src/index.ts:1 (RGA text CRDT with an explicit causal delivery contract)                                                                                        |
| P11     | adopted | packages/money/src/index.ts:3 (allocate uses largest remainder with euclidean floors over exact BigInt mantissas)                                                             |
| P72     | adopted | packages/envelope/src/index.ts:1 (uniform ApiResponse envelope, wire-compatible with the Rust crate) and packages/errcode/src/index.ts:1 (shared error code vocabulary)       |
| P57     | adopted | scripts/check-conformance.ts:1 (fixture integrity gate); conformance/envelope/cases.json and conformance/money/cases.json are the shared truth both languages must pass       |
| P65     | partial | conformance/envelope/cases.json (golden wire fixtures lock recorded cross-language behavior; suites are shared, not per-repo approval baselines)                              |
| P93     | adopted | packages/search/src/index.ts:23 (TS implementation is the reference and the always-present fallback; crates/search-wasm is an optional enhancement behind the same interface) |
| P48     | partial | scripts/estate-audit.ts:1 (registry audit: core status requires an exact consumer pin, version drift fails CI)                                                                |

Wasm is always optional behind a TS twin with the same interface
(estate.yml parity rules); no row is claimed for patterns the
scaffolded kits (flags, ws, otel) do not yet implement.
