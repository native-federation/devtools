# Development & Architecture

Technical companion to the [README](../README.md): what the views show in
detail, the design constraints the code enforces, and how to build, run, and
test the extension.

**Status:** pre-release, under active development. The Packages, Remotes,
Import Map, Graph, and Pools tabs are implemented.

## What it shows

**Packages** — one row per package; per share scope the elected version and
every registered version with its status (shared, scoped, subpool, skipped)
and the resolver's verdict per declaration (provides, same version, reuses
shared, subpool, own copy, out of range). An own copy or subpool says why, as a
short cause with the full reason in its tooltip: in a pool, the pool's reason;
otherwise what the package's serving build does not serve (a strict range it
rejects, entrypoints it lacks, a second version). In the `strict` scope the
serving build of each tag is derived (orchestrator 4.8 stores none), and a
shipper counts as running its own copy only when the import map shows it.
Explanations use the same tooltip as the Pools tab.
Filters for multiple versions, out of range and isolated
packages. Filter and scope counts read `packages · entries` when the two differ: packages are the
list's top-level rows, entries the registry records (flat secondaries included); a scope chip counts
within its scope, so the chips need not add up to All. A range check per scope (a copy's own version always passes); a
per-version deep dive with whose build it is served from, who ships it (range and verdict in each chip's
tooltip), who uses it, entrypoints (marked where
the serving build or global map lacks them, each linking to the Import Map) and
files (grouped per build when a version has several), SRI coverage and a note
when a bundle registers no chunk list. A shipper its pool placed off the map links
to its row in the Pools tab. The range-check matrix ("Compatibility")
always shows under the versions table, also with one version or in the strict
scope. Declarations that resolve nowhere and registry/map
divergences show under the versions only when there are any.
Orchestrator 4.8 borrows no entrypoint from another build, so the devtool shows
no torn entrypoints; older pages render without them.

**Remotes** — the same data from each participant's point of view, read from
the declaration verdicts Packages uses: one Runs row per record the remote
registered, as the registry holds it (a flat secondary, or a second record of
the same package, gets its own row), with the tag it runs, whose build
(`self`, a remote, `own copy`, `subpool of`, `out of range`, `not mapped`) and
the reason when off the norm; the tally counts these rows. A row this remote
serves says which other remotes run it (`serves 2`, the names in the opened row).
The remoteEntry.json URL (derived from the scope URL, as the orchestrator does)
and exposes share one meta line. Instead of capabilities, a warning flags flat
externals (a secondary entrypoint registered as its own external) or flat
chunking (its chunks registered as `@nf-internal/` externals, scoped or shared)
— only what the capture proves. The list marks only out-of-range and
unresolved declarations. Private
registrations, claim-less bindings and chunks show only when the capture has
them.

**Graph** — remotes, dependencies, and build files as one traceable picture:
tick remotes to show or hide them (the app-wide remote filter), hover to trace a
resolution path (a dependency's tooltip lists all its entrypoints, ↗ opens it
in Packages), select dependencies to narrow the build files to theirs — every
line is then drawn, white into a selected dependency, grey elsewhere — or
expand a build for its files. The dependency column groups by provider
(default), share scope, pool, or build; dashed nodes mark isolated copies (why
they run their own build is in Remotes and Packages), dotted edges are served
by another remote (the tooltip names it). Tooltips use the same popup as Pools
and Packages.

**Import Map** — the raw evidence view: sectioned tables in map order with
owner-consensus headers, each row attributed to its package, provider, and
chunk bundle — with honest outcomes where attribution cannot be proven.

**Pools** — one card per explicit pool tag (`pool` on a shared external): how
much of what the remotes import the global map serves, then a matrix of every
remote's copy of every member, banded by the pool it runs in — the global map
(the stored winner, plus packages it takes from other builds), a subpool on
another remote's build, or its own build — and one verdict per card. Each
remote off the global map carries a cause chip (`version conflict`, `not
covered`, `unexplained`) whose tooltip lists every reason: every range
rejection (strict or not, own version exempt), every entrypoint the global map
lacks, a combination no single build ships, and for an own build why no
subpool's build serves it either. Nothing is selected by default; a band label
or a row selects that pool. Then a warning under the matrix lists one line per
problem, remotes first, a subpool collapsed to its owner — and selecting a
subpool or own build judges every remote against that build (the
orchestrator's `serves` check, never a re-run of the election), next to where
each actually runs. Membership is rebuilt from the stored tags as the
orchestrator that stored them forms it; placement is read off the rows pooling
wrote back (`servedBy`, `scope`), the reason is recomputed with the
orchestrator 4.8–4.10 rules and checked against the stored `poolCause`; a
contradiction reads as unexplained, never guessed. A pool is pending while a
member is `dirty` or a runtime load left its scope undecided (`cache-state`).
Pool chips in Packages and Remotes open the card on that remote's row. The tab
appears only when the capture carries a pool tag.

**Remote filter and coverage** — the shell's `Remotes: k of N shown` picker
lists every remote name the capture holds and hides the unticked ones in every
tab; a refresh keeps the hidden names the new capture still lists. Names are
the top-level keys of `remotes`, `shared-chunks` and `scoped-externals`, read
before any value, so a remote is listed even when the entry budget cut its data
or its registration was unreadable (up to 4096 per repository; beyond that, or
for an unsafe key, the picker says how many keys one repository could not
list). Coverage says what was not captured: a
remote is `incomplete` when any of its data raised a collection error,
`not registered` when only its name survived, and a cut share scope of
`shared-externals` is named in the capture-status strip. Coverage is counted
separately from the error list, so the 128-error cap cannot hide a loss.
A null `cache-state` (orchestrator 4.9+, written after a failed save, in
localStorage possibly by another tab) adds a note to the same strip badge
that the orchestrator could not save to its storage and the panel shows only
what was saved; it is not called a capture loss.
Narrowing collection to the selected remotes is deliberately not built: the
budget fits about 100 remotes, and shared-externals is keyed by scope, not
remote. If needed, the panel would pass the names into the probe as a JSON
literal it builds itself (`(${SOURCE})(${JSON.stringify(names)})`, names
checked with `isSafeKey`), so the page still contributes no text.

Any snapshot can be exported as JSON, which doubles as a reproducible bug
report.

In progress: **Diagnostics** (registry↔map lint) and global search. Neither has
a view or data layer yet; Diagnostics will be built on the resolution projection
the other tabs read.

## Design constraints

**Read-only by construction.** The extension inspects without invoking getters
or triggering side effects, apart from two sanctioned, isolated exceptions
(the shim's `getImportMap()` call and the native web-storage getter, see
[Probes](#probes)) — it never mutates the application it is pointed at. This
is enforced by tests in `guards/` and the collector's probe-source specs, not
by convention.

**Explicit about what it cannot know.** Where the runtime data proves
resolution but not intent, the UI says so instead of inferring. Missing chunk
evidence is stated rather than silently omitted.

**No permissions.** The manifest requests none — no host permissions, no
content scripts. The panel talks to the inspected page through the DevTools
API only.

## Resolution data model

One captured `SnapshotV1` becomes one `FederationModel`: a probe observes
what the page really declared, ingest orders it into canonical evidence,
pure derivations compute which package lands where for which consumer — and
why — and one raw-free projection publishes the result to the views.

The maintained model documentation — the big picture plus five class-diagram
views (registry evidence, effective resolution, declaration claims, resolved
copies, canonical projection) — lives in
[resolution-data-model.md](resolution-data-model.md).

## Install (development build)

```bash
npm install
npm run build:extension
```

This assembles `dist/extension/` for Chrome and `dist/extension-firefox/` for
Firefox; the two differ only in the manifest (the Firefox one adds
`browser_specific_settings.gecko`).

Then in Chrome: `chrome://extensions` → enable **Developer mode** → **Load
unpacked** → select `dist/extension/`. Open DevTools on any Native
Federation application; the panel appears as a new tab.

In Firefox: `npm run start:firefox` starts a fresh profile with the add-on
loaded and DevTools open (`web-ext run`), or load
`dist/extension-firefox/manifest.json` via `about:debugging` → **Load Temporary
Add-on…**. `npm run lint:firefox` runs the addons.mozilla.org linter; its one
warning, about Firefox for Android, does not apply — Android has no DevTools.

## Development

```bash
npm start        # dev panel in the browser, with fixtures
npm test         # UI, bridge, collector, and guard suites
```

The dev panel can replay captured scenarios without a running application via
`?fixture=<id>` — strict share scopes, split versions across remotes, scope
isolation, dynamic initialization, explicit pool tags (coherent, islanded,
anchored, orphan, a four-pool showcase, a twelve-remote portfolio) and the 4.8
placement reasons (uncovered gap, non-strict rejection, unshipped combination,
own-version range, a strict tag its serving build does not cover), the dense
remoteEntry formats, a live capture of a deployed Angular/React host, and
synthetic storage-discovery states (web storage, custom namespace, custom
adapter).

## Probes

The collector evaluates up to three fixed expressions in the inspected page,
each one a single template literal with no page-derived text:

| Source | Runs | Reads |
| --- | --- | --- |
| `passive-probe.ts` | always | page metadata, the orchestrator storage descriptor (`__NF_ORCHESTRATOR__`), the globalThis registry it points at, DOM import maps; data properties only, no getters or page-defined functions |
| `shim-map-probe.ts` | `importShim` is a data property and the descriptor is present | `importShim.getImportMap()`, the one sanctioned page-function call |
| `storage-probe.ts` | the descriptor names web storage | the five `<namespace>.<key>` items (the four repositories and `cache-state`) from `localStorage` / `sessionStorage`, as named own properties (never `getItem`) |

The page metadata reads the platform accessors on `document`/`location`
(`baseURI`, `origin`, `pathname`) directly, each bounded and
contained; a throwing `baseURI` costs only the base. The probe also calls the
browser's DOM methods (`querySelectorAll`, `getAttribute`, `textContent`) and
the page's built-ins (`Object.keys`, …), which a page can replace.

Without the descriptor the extension reads only the page URL and base URI, the
import-map tags in the DOM, and whether an `importShim` global exists; it reads
no registry, calls no page-defined function, and the panel shows itself
disabled. The gates for the shim and storage probes (`shimProbeIndicated`,
`storageProbeIndicated`) are shared by the bridge and the fixture pipeline.
Custom storage adapters are reported as unsupported; the descriptor's `get` is
never called. Background and design:
[`work/storage-discovery/plan.md`](work/storage-discovery/plan.md).

## Repository layout

| Path | Contents |
| --- | --- |
| `extension/` | MV3 manifest and DevTools page (Chrome and Firefox) |
| `projects/` | collector, bridge, and UI libraries |
| `captures/` | raw runtime captures and the corpus manifests (one per lab corpus) |
| `guards/` | invariant tests, including the privacy scan |
| `docs/` | specs and validation reports |
| `scripts/` | capture, fixture derivation, and build tooling |

Captures are lab data of this project's own scenario runner and its own
deployed demo application only — never third-party pages. See
[`captures/README.md`](../captures/README.md) for the corpus policy,
provenance, and regeneration steps.

The product boundary is defined in
[`specs/native-federation-devtools.md`](specs/native-federation-devtools.md).
