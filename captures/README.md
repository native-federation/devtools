# Capture corpus (checked-in subset)

Raw runtime captures. Two corpora live here:

- the **lab lossless scenario corpus** (`<scenario>/` directories +
  `manifest.json`) — the V2 shape-validation ground truth, and
- the **frankenstein-live captures** (`frankenstein-live/`) — lossless
  phase captures of the publicly deployed frankenstein meeting room
  (real released-orchestrator evidence for shape-validation rows
  12–16).

Both feed the checked-in SnapshotV1 fixtures via
`scripts/derive-fixtures.mjs` (see the versioning map and data flow at
the end of this file). The legacy allowlist-projected frankenstein
capture (`frankenstein/`, envelope `frankenstein-runtime-capture/1`)
was retired in V2 task 5 — the lossless frankenstein-live corpus
supersedes it as evidence, and no tool in this repository reads that
envelope anymore.

## Lab lossless scenario corpus (V2)

One capture per scenario of the playground scenario catalog (separate
repository, `nf/playground`, branch `lab/v2-scenarios` — see
`captures/manifest.json` for the exact commits). Envelope
`lab-lossless-capture/1`: the full `__NATIVE_FEDERATION__` registry
namespace cloned **losslessly** (no allowlist, no caps), the DOM
import-map tag inventory, and the effective `importShim.getImportMap()`
copy including SRI integrity hash values. Captures from orchestrator
v4.7 on can also carry an `orchestratorGlobal` channel: the
`__NF_ORCHESTRATOR__` storage descriptor with its exposed `version`
(`get` recorded as `hasGet`, never called). Older pages record it as
`{ present: false }`, and captures from before the channel existed don't
have it at all.

Legacy hook: the collector reads no registry without the descriptor, so
the test pipeline (`buildCapturePage` in
`projects/collector/src/testing/fixture-pages.ts`) gives a capture without
the channel a version-less descriptor naming the default global. The raw
files stay untouched; their fixtures carry `orchestratorVersion: null`.
A capture that recorded the channel as `{ present: false }` gets none.

Produced by evaluating `scripts/lab-capture-dump.js` unchanged in the
served scenario page (chrome-devtools MCP session; the probe is one
async function expression and works identically from any headless CDP
driver). Regeneration:

1. playground checkout: `node run-scenario.mjs <scenario>` (serves on
   `http://localhost:4300/`),
2. evaluate `scripts/lab-capture-dump.js` in the page, save the result
   as `captures/<scenario>/<runstamp>.json` (pretty-printed, 2 spaces),
3. `node scripts/build-lab-manifest.mjs` — rewrites `manifest.json`
   (per-file sha256, commits, probe hash),
4. `node scripts/validate-lab-corpus.mjs` — checks hashes, scenario
   set, envelope structure, and per-scenario losslessness evidence.

A re-capture of the same scenario is semantically identical to the
committed file modulo `capturedAt`/`observedAt` timestamps (verified
A→A including a full rebuild).

The captures are lab data of this project's own scenario runner
(vanilla lab elements, `@nf-lab/conflict-lib` version levers). The
lab-data-only policy below applies; SRI hashes may stay.

Probe revision note: the 10 lab captures of run `20260811T095850Z` were
produced with the probe at revision `38c180aeab83…` (sha256), before the
Task-3 fallback branch for pages without `__NF_SCENARIO_READY__` was
added. The fallback branch is unreachable when the runner defines the
ready promise, so lab behavior is unchanged — verified A→A on
`clean-skip` with the current probe (semantically identical modulo
timestamps). The manifest pins the *current* probe (regeneration
contract); the validator additionally rejects any lab capture carrying
fallback-mode scenario keys.

## nf-lab scenario corpus (share-pools)

Nine scenarios witnessing explicit pool tags and the dense remoteEntry
formats, listed in `captures/manifest-nf-lab.json` (own manifest: a
different playground commit and collector than the V2 corpus). Recaptured
on orchestrator **v4.8.0** (core 4.8.1; first recorded on 4.7.0), so the
records carry `poolName`/`poolWinner`/`servingBuild`/`poolCause`, the
`cache-state` key and the `orchestratorGlobal` channel, and the probe stamps
the exposed version (`4.8.0`) as `orchestratorCommit`. Same envelope and serving
origin as the V2 corpus; scenario ids are unique across both corpora
because they share the `captures/` root. The corpus table lives in
`scripts/lab-corpora.mjs`.

The V2 corpus cannot be re-captured (its runner is gone) and stays the
pre-4.7 coverage (orchestrator v4.6.0, `8e5e0b3`). Its manifest pins
`scripts/lab-capture-dump-v1.js`, a byte-identical copy of the probe that
produced it; the validator hashes whichever probe file a manifest names.

| Scenario | Witnesses |
|---|---|
| `pool-tag-coherent` | tagged family already served whole by one build — pooling writes nothing |
| `pool-tag-islanded` | mfe1's build wins; mfe2 (strict on ui-dom) runs the whole family itself, `poolCause: incompatible` |
| `pool-tag-anchored` | subpool: the host ships no ui-dom, so mfe1, mfe2 and the untagged mfe3 run on mfe1's build (`servedBy: mfe1`, the owner naming itself) |
| `pool-tag-orphan` | a tag that joins nothing — no pool forms |
| `pool-showcase` | four independent pools on one page: a subpool on admin's build, a version conflict isolating dashboard, one build under two tags, orphan tag |
| `pool-portfolio` | one family across the host and eleven remotes: the host's build, a subpool on contacts' build, one isolated remote strict on two packages |
| `dense-chunking-only` | `bundle` + a `browser-shared` chunk list, flat entries |
| `dense-externals-only` | one registration with a two-entry `entries` map, no bundle |
| `dense-both` | both |

Source: `native-federation/playground`, branch `lab/grouping-and-pooling`,
directory `lab/` (esbuild adapter, core 4.7.0, fake `@nf-lab/*` packages;
see its README). Captured headlessly (Playwright Chromium over CDP,
es-module-shims in shim mode). Regeneration, from the playground `lab/`:

1. `node capture-all.mjs ../../devtools/captures <runstamp>`,
2. `node scripts/build-lab-manifest.mjs --corpus nf-lab --playground ../angular-examples`,
3. `node scripts/validate-lab-corpus.mjs` (validates both corpora),
4. `node scripts/derive-fixtures.mjs`.

## nf-lab verdicts corpus (packages-verdicts)

Four scenarios witnessing the Packages tab's version verdicts, listed in
`captures/manifest-nf-lab-verdicts.json`. Same lab, runner, probe and
orchestrator as the nf-lab corpus (recaptured together on v4.8.0); first
recorded from a newer playground commit, so it keeps its own manifest. All four share the fake `@nf-lab/kit`
(1.2.0, 1.3.0, 1.4.0 and 2.0.0 with different secondary entrypoints).

| Scenario | Witnesses |
|---|---|
| `out-of-range-nonstrict` | host shares 2.0.0; a non-strict `^1.0.0` stored as a plain `skip`, a strict one `scope` |
| `fallback-uncovered` | the shared 1.4.0 lacks the secondaries mfe1 and mfe2 import; both run kit from their own build (`scope`, no cause) and the global map serves no kit secondary — the witness that 4.8 borrows no entrypoint (recorded as `torn-many` on 4.7) |
| `merged-entrypoints` | host and mfe1 both ship 1.2.0; mfe1's copy adds secondaries, so on 4.8 it runs its own copy (`scope`) — nothing is merged |
| `multi-scope` | one package in `__GLOBAL__`, `team-a` and `strict`, each with its own election |

Regeneration, from the playground `lab/`:

1. `node run-scenario.mjs <scenario> --capture ../../devtools/captures/<scenario>/<runstamp>.json` for each of the four,
2. `node scripts/build-lab-manifest.mjs --corpus nf-lab-verdicts --playground <playground>`,
3. `node scripts/validate-lab-corpus.mjs`,
4. `node scripts/derive-fixtures.mjs`.

## nf-lab placements corpus (pools-v48)

Five scenarios witnessing why orchestrator 4.8 places a remote off the
global map, listed in `captures/manifest-nf-lab-placements.json`. The first
four were recorded with the 4.8 recapture of the two corpora above (same
playground commit and probe); `strict-uncovered` was added later from a newer
playground commit, and its runstamp is the manifest's runId.

| Scenario | Witnesses |
|---|---|
| `pool-uncovered-gap` | the host wins with no secondaries; mfe1 imports `@nf-lab/ui-core/testing`, so it runs its own build (`poolCause: uncovered`, gap only logged); mfe2 runs globally |
| `pool-incompatible-nonstrict` | the host wins at 2.0.0; mfe1's non-strict `^1.0.0` rejects it (`poolCause: incompatible`); mfe2's wider range runs globally |
| `pool-unshipped` | mfe1 extends the host's build with ui-dom 2.0.0 (`servingBuild: mfe1`); mfe2 accepts every global tag, but no single build ships the combination (`poolCause: uncovered`) |
| `own-tag-out-of-range` | the host's `^2.0.0` excludes its own 1.2.0, which is still shared (the orchestrator always accepts a copy's own tag) |
| `strict-uncovered` | `strict` kit 1.2.0 is one `share` row led by the host; mfe1 ships secondaries the host's build lacks, so the map runs its whole kit from its own build (orchestrator#113); nothing of it is stored. mfe3 ships 1.3.0 beside it |

## nf-lab declared corpus (packages-v49)

One scenario witnessing orchestrator 4.9's declared packages, listed in
`captures/manifest-nf-lab-declared.json`. Recorded on orchestrator **v4.9.0**
(core 4.9.0) from a newer playground commit, so the records carry `dense: true`.

| Scenario | Witnesses |
|---|---|
| `declared-packages` | `@nf-lab/ws`, `@nf-lab/ws/table` (with `/sort`) and `@nf-lab/ws/dialog` are workspace libs each declared with `mappingsFromWorkspace().package()` and published dense: three packages under one npm name. Base and table run from the host's build for both; mfe1's strict dialog 2.0.0 rejects the host's 1.0.0 and runs its own build (`scope`). By npm name they would be one package `@nf-lab/ws` |

The playground lab moved to 4.9.0 with this corpus. The three corpora above
stay 4.8.0 captures: regenerate them from the playground commit their
manifests pin, not from the lab's head.

Regeneration (all three nf-lab corpora), from the playground `lab/`:

1. `node capture-all.mjs ../../devtools/captures <runstamp>` (delete the
   superseded runstamps and empty `*.console.log` files first/after),
2. `node scripts/build-lab-manifest.mjs --corpus <id> --playground <playground>` for
   `nf-lab`, `nf-lab-verdicts` and `nf-lab-placements`,
3. `node scripts/validate-lab-corpus.mjs`,
4. `node scripts/derive-fixtures.mjs`.

`nf-lab-declared` the same way from the lab's head:
`node run-scenario.mjs declared-packages --capture ../../devtools/captures/declared-packages/<runstamp>.json`,
then steps 2–4 with `--corpus nf-lab-declared`.

Coverage note (storage discovery): every scenario in every corpus keeps its
registry on the default `globalThis.__NATIVE_FEDERATION__`. The current lab probe
records the orchestrator storage descriptor (`__NF_ORCHESTRATOR__`,
orchestrator >= 4.7) as the `orchestratorGlobal` channel; the web-storage
variants (`localStorageEntry` / `sessionStorageEntry`, custom namespaces,
custom adapters) are witnessed only by hand-written `synthetic-*` fixtures.
`scripts/lab-capture-dump.js` does not capture the four `<namespace>.<key>`
storage items yet; extending the dump, teaching `buildCapturePage` to rebuild
storage, and capturing one real `localStorageEntry` scenario is the open
follow-up recorded in
`docs/work/storage-discovery/task-log/task-4-fixtures-panel-docs.md`.

## Frankenstein-live captures (V2, rows 12–16)

`frankenstein-live/<runstamp>-<phase>.json` — lossless phase captures
of <https://lutzleonhardt.de/frankenstein-meeting-room/>, this
project's own app, publicly deployed and listed among the official
Native Federation resources. Same envelope (`lab-lossless-capture/1`)
and probe as the lab corpus; the probe falls back to its settled-page
condition (`scenario.readySource: "page-settled"`, `scenario.phase`
label) because the live page has no scenario runner.

Phases: `01-initial` (post-init state after load) and
`02-post-interaction` (after selecting a meeting, which loads the
whiteboard and mermaid remote modules). The deployed app performs **no
dynamic post-init `initRemoteEntry`** — all three `remoteEntry.json`
fetches happen during startup, and the phase-identity check in the
validator proves the registry, DOM map tags, and effective shim map
stay byte-identical across the interaction.

Unlike lab scenarios these captures are **deployment-dependent, not
regenerable from checkouts** (XC-01 exempts them): the live app may be
redeployed at any time. Provenance lives in
`frankenstein-live/provenance.json` (capture URL + date, best-known
orchestrator version and how it was determined) and is embedded into
`manifest.json` by the builder; per-file sha256 pins the observed
state. To re-capture after a redeploy: delete the superseded phase
files, repeat the capture flow against the live URL (set
`__NF_SCENARIO_ID__`/`__NF_SCENARIO_PHASE__` in the page, evaluate the
probe, pretty-print), update `provenance.json`, rebuild the manifest,
re-run the validator — its live-evidence predicates intentionally fail
loudly if the deployed registry shapes changed, pointing at the shape
report.

This is our own application; the lab-data-only policy holds and SRI
hashes may stay.

## Versioning map

Every version stamp in the repository, what it versions, and when to
bump it:

| Stamp | Kind | Meaning | Bump when |
| --- | --- | --- | --- |
| `lab-capture-dump/1` | producer version | `collector.probe` in capture envelopes: which lab probe produced the file | the probe's observable output changes (also re-pins `source.probe.sha256` in the manifest via the builder) |
| `lab-lossless-capture/1` | envelope id (wire contract) | structure of a capture file under `captures/` (lab and live) | the envelope structure changes — the validator and `scripts/derive-fixtures.mjs` gate on it |
| `lab-lossless-corpus/1` | envelope id (wire contract) | structure of `captures/manifest.json` | the manifest structure changes |
| `passive-probe/9` | probe↔mapper contract | result schema of the product's passive probe (since `/4`: orchestrator storage descriptor and the chosen runtime source; since `/5`: orchestrator 4.8 `cache-state`, `poolWinner`, `servingBuild`; since `/8`: `page.baseUri`; since `/9`: per-repository `unread` field names, no `page.readyState`); the mapper rejects other stamps | the probe/mapper schemas change — probe string and `runtime-schema.ts` are hand-synced and ship in lockstep |
| `shim-map-probe/1` | probe↔mapper contract | result schema of the shim map probe | its result schema changes |
| `storage-probe/3` | probe↔mapper contract | result schema of the storage probe (the five web-storage items, read by name; `/2` adds `cache-state`; `/3` drops `source.discovery`: without the descriptor it reads nothing); the mapper rejects other stamps and consumes it only when `storageProbeIndicated` holds | its result schema changes |
| `nf-devtools-collector/11` | producer version | `COLLECTOR_VERSION`, recorded as `SnapshotV1.capture.collectorVersion` (since `/8`: `capture.baseUrl` from `page.baseUri`; since `/9`: `cacheState` may be null (write failed, 4.9+); since `/10`: `coverage.<repository>.unread`, the record fields the collector does not read; since `/11`: on the web-storage path a record or share scope that is not an object leaves a `record-invalid` error and marks its top-level key partial, and a stored cache-state without a version leaves `cache-state-incomplete`; the in-page probe still drops non-object records silently on the globalThis path) | projection semantics change (bumped with `passive-probe/*`) |
| `SnapshotV1.schemaVersion: 1` | DTO wire contract | snapshot shape consumed by UI, export, and fixtures | only on a breaking DTO change — V2 grew it additively and kept `1` |
| v4.5 / v4 | observed registry-format generations | registry-format generations in the corpus, named by the release that introduced the format: v4.5 (`entries` map since v4.5.0, commit `a424249`; the lab scenarios run the released v4.6.0, commit `8e5e0b3`) vs. v4 (`file` string; frankenstein-live) | never bumped by us — a newly observed generation means new captures plus shape re-validation |

## Data flow

```
nf/playground (branch lab/v2-scenarios)          lutzleonhardt.de/frankenstein-meeting-room/
  run-scenario.mjs <scenario>                        (public deployment, fallback readiness)
        │  served scenario page                            │
        └────────────┬─────────────────────────────────────┘
                     ▼
        scripts/lab-capture-dump.js  (evaluated in the page)
                     │  writes lab-lossless-capture/1
                     ▼
        captures/<scenario>/<runstamp>.json
        captures/frankenstein-live/<runstamp>-<phase>.json  (+ provenance.json sidecar)
                     │
        scripts/build-lab-manifest.mjs   → captures/manifest.json  (lab-lossless-corpus/1)
        scripts/validate-lab-corpus.mjs  → reads manifest + every capture (hashes, envelope,
                     │                     losslessness + live-evidence predicates)
                     ▼
        scripts/derive-fixtures.mjs      → reads manifest + capture envelopes, runs the REAL
                     │                     collector pipeline (passive-probe/5, shim-map-probe/1,
                     │                     storage-probe/2 when indicated, mapper → nf-devtools-collector/5)
                     ▼
        projects/devtools-bridge/src/lib/fixtures/<id>.fixture.ts   (SnapshotV1, schemaVersion 1)
                     │
        FixtureSnapshotProvider (dev panel, ?fixture=<id>) · specs · guards
        (drift guard: projects/collector/src/lib/fixture-drift.spec.ts re-derives
         every fixture from its capture and compares)
```

## Policy

Only captures of this project's own lab applications may be checked in
here — never captures of real or third-party pages, regardless of how
harmless they look. The privacy guard (`guards/privacy-scan.spec.ts`)
scans every checked-in capture for URL userinfo/query/fragment and
forbidden key names. Captures may keep SRI integrity hashes; the fixture
projection is the minimal layer on top and drops them.
