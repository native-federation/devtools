<div align="center">

<img src="docs/assets/readme/native-federation-logo.png" alt="Native Federation logo" width="110">

# Native Federation DevTools

**See what your micro frontends actually negotiated.**

A read-only Chrome and Firefox DevTools panel for [Native Federation](https://native-federation.com) applications running the **v4 Orchestrator**.

![License: MIT](https://img.shields.io/badge/license-MIT-blue)
[![Latest release](https://img.shields.io/github/v/release/native-federation/devtools?include_prereleases&label=release)](https://github.com/native-federation/devtools/releases)
![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-coming_soon-orange)
![Manifest V3](https://img.shields.io/badge/manifest-v3-informational)
![Requires Orchestrator 4.7 – 4.x](https://img.shields.io/badge/requires-orchestrator_4.7_--_4.x-important)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-graph-dark.png">
  <img src="docs/assets/readme/hero-graph-light.png" alt="The Graph tab: remotes, the dependency copies they resolve to, and the chunk files those copies load">
</picture>

</div>

> *Which version of `@angular/core` won? Who provided it? Why did that remote
> end up with its own copy?*

The negotiation happens once at startup — then it disappears into the import
map. Native Federation DevTools reads it back out of the running page and
explains it: every shared package, every remote, every chunk. Evidence, not
guesses.

## What you get

- 📦 **Packages** — the negotiation, per package and share scope: every
  version, the resolver's verdict for each remote, and a deep dive into who
  ships it, its entrypoints and its files. Out-of-range remotes, own copies
  and subpools are called out with the reason, not averaged away.
- 🛰️ **Remotes** — each participant from its own point of view: where every
  package it declares runs from — its own build, another remote's, a subpool —
  and why, plus which other remotes run its builds.
- 🕸️ **Graph** — remotes, dependency copies, and build files as one
  traceable picture. Hover to trace, click remotes to show or hide them in
  every tab, select dependencies to see only their build files, group the
  dependency column by provider, share scope, pool, or build.
- 🗺️ **Import Map** — the effective map, row by row, each entry attributed
  to its package, its provider, and the chunk bundle that serves it.
- 🧩 **Pools** — one matrix per explicit pool tag: which remotes run on the
  global map, in a subpool, or on their own build, and why — every range
  rejection and every entrypoint the global map lacks. Appears only when the
  capture carries pool tags.
- 🎚️ **Remote filter** — the `Remotes: k of N shown` button hides remotes in
  every tab at once, and marks each remote whose data the capture could not
  read in full.
- 📤 **Export JSON** — freeze the entire snapshot to a file. Doubles as a
  reproducible bug report.
- 🔒 **Read-only, zero permissions** — no host permissions, no content
  scripts. The panel inspects; it never mutates the page. Enforced by tests,
  not by convention.

In progress: **Diagnostics** (registry↔map lint) and global search.

## Hover to trace

One hover answers *"who shares this — and which files does it load?"*

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hover-trace-dark.gif">
  <img src="docs/assets/readme/hover-trace-light.gif" alt="Hovering nodes in the Graph tab: the trace lights up the hovered node's remotes, dependency copies, and chunk files while everything else dims">
</picture>

Dashed nodes are isolated copies, dotted edges are served by another remote —
the sharing story is visible at a glance.

## Every negotiation, explained

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/packages-dark.png">
  <img src="docs/assets/readme/packages-light.png" alt="The Packages tab: @angular/core 22.0.8 shared from the host, its deep dive open: served from the host, shipped by and used by all four remotes, its six entrypoints and its files with SRI">
</picture>

Four remotes ship `@angular/core` 22.0.8: the host's build is shared, the
other three resolve to it, and every entrypoint and file is accounted for, SRI
included. The compatibility matrix shows which declared range accepts which
version, and a remote whose range rejects the shared version is flagged even
when it isn't strict — the orchestrator stores a plain skip for it.

## Every remote, from its own point of view

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/remotes-dark.png">
  <img src="docs/assets/readme/remotes-light.png" alt="The Remotes tab on pool-showcase: dashboard runs two chart packages on its own build because its strict ^2.0.0 range rejects the global 1.1.0, and two form packages from checkout's build">
</picture>

One row per package: the version this remote runs, whose build it comes from,
and — only when it is off the norm — a short reason, explained on hover. Open a
row for its declared range, pool, entrypoints, and the remotes it serves. A
warning flags flat externals or flat chunking when the capture proves them; the
list marks only what is out of range or resolves nowhere.

## Why a remote left the pool

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/pools-dark.png">
  <img src="docs/assets/readme/pools-light.png" alt="The Pools tab: pool acme with the global map selected. Six remotes run the host's build, five share a subpool on contacts' build, and legacy runs its own build. The warning under the matrix lists legacy's version conflicts with the global 18.2.0 and the two packages the global map lacks, for contacts' subpool and legacy">
</picture>

The host's build serves the global map, but it ships neither `acme-animations`
nor `acme-forms`, so five remotes share a subpool on contacts' build instead.
`legacy` runs the whole family from its own build: its ranges reject the global
versions. Select a pool — click its label or any of its remotes — and the
warning lists what keeps remotes off it, one line per problem, a subpool shown
once as its owner; hover a remote's cause for all its reasons. Select a subpool
or own build to see which remotes would fit that build instead. Reasons are
recomputed from the stored records with the orchestrator's own rules and
checked against the cause it stored.

## Requirements

> **Requires Orchestrator 4.7 – 4.x.** The panel reads the registry that
> [`@softarc/native-federation-orchestrator`](https://github.com/native-federation/orchestrator)
> keeps in the page, and finds it only through the storage hook the
> orchestrator publishes since 4.7 (`window.__NF_ORCHESTRATOR__`). On a page
> without that hook — an older orchestrator, the classic **v3 runtime**
> (`@softarc/native-federation-runtime`), or no Native Federation at all — the
> panel shows *DevTools are disabled*. Newer orchestrators also publish no hook
> when the host turns it off with `devtools.enable: false`.
>
> Orchestrators **newer than v4** are not supported either: when the hook
> reports a version above 4.x, the panel shows *too new for this devtools*
> instead of its views.
>
> The hook may point at the default `window.__NATIVE_FEDERATION__`, a custom
> `storageNamespace`, or `localStorage` / `sessionStorage` storage. **Custom
> storage adapters are not supported.**

## What the panel cannot see

The panel reads what the page holds when you capture: the orchestrator's
registry and the import-map tags. Some failures leave no trace there.

- **A failed import** looks healthy. A package that imports a specifier nobody
  shares (*Unable to resolve specifier*) shows no problem: the registry records
  packages, not their imports. Read the console.
- **A remote whose remoteEntry failed to load** is missing from Remotes: the
  entry never reached the registry, so the panel cannot know it exists. With
  web storage, it may instead show the entry an earlier page left there.
- **es-module-shims' live map** is not shown. The panel shows the import-map
  tags; it reads the shim's map only to recover the base, so a page whose tags
  and loader disagree still looks healthy.
- **A native map's parse-time base** can be wrong: with no `<base>` and an SPA
  navigation before the capture, or a `<base>` added after the import-map
  script, relative targets resolve against the wrong directory.
- **A failed init** shows what storage holds: the registry an earlier page left
  in `localStorage` / `sessionStorage`, as if it were current, or an empty one
  after `clearStorage`.
- **A rewritten remoteEntry** shows as rewritten: with
  `devtools.transformRemoteEntryFn` (orchestrator 4.10.2+) the registry holds
  the transformed entry, not the file the remote serves.
- **A core 5 remote under a 4.x orchestrator** looks healthy but fails to
  load: core 5 needs orchestrator 5, and the registry holds none of its chunks.
- **NF 3.5.0 chunks dropped by `skipInvalidExternalVersions`** do not show:
  the orchestrator never stored them.

## Install

🛒 **Chrome Web Store: coming soon** — the extension will be published under
the official Native Federation presence. Until then, install it from a GitHub
release. No build toolchain needed — it takes about a minute.

### From a release

1. Download `native-federation-devtools-<version>.zip` from the
   [releases page](https://github.com/native-federation/devtools/releases)
   and unzip it into a folder of its own (the zip has no top-level folder).
   Keep that folder — Chrome loads the extension from it.
2. Open `chrome://extensions` in Chrome — type it into the address bar.
3. Turn on **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the unzipped folder.
5. Open Chrome DevTools (`F12`, or `Ctrl+Shift+I` / `⌥⌘I`) on an application
   that runs the v4 Orchestrator. The panel appears as a new
   **Native Federation** tab — if DevTools was already open, close and reopen
   it once.

Unpacked extensions do not update themselves. To upgrade, unzip the new
release into the same folder and click the ↻ reload icon on the extension's
card in `chrome://extensions`. Automatic updates come with the Web Store.

### Firefox

Firefox 140 or later. Until the add-on is signed on addons.mozilla.org,
Firefox loads it as a temporary add-on, which is removed when Firefox
restarts. Build it from source (`npm run build:extension`), then open
`about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select
`dist/extension-firefox/manifest.json`. Or run `npm run start:firefox`, which
starts a separate Firefox profile with the add-on loaded and DevTools open.

### From source

Contributors can build the extension themselves — see
[Development & Architecture](docs/DEVELOPMENT.md#install-development-build).

## Native Federation ecosystem

| Project | What it is |
| --- | --- |
| [native-federation.com](https://native-federation.com) | Project home — docs, guides, team, resources |
| [orchestrator](https://github.com/native-federation/orchestrator) | Runtime micro frontend orchestrator (v4) — the runtime this panel reads |
| **devtools** (this repo) | Chrome and Firefox DevTools panel for inspecting running federations |

## Documentation

- [Development & Architecture](docs/DEVELOPMENT.md) — build, run, test,
  repository layout, and the design constraints behind the tool
- [Resolution data model](docs/resolution-data-model.md) — how a captured
  snapshot becomes the model behind the views

## About

Developed and maintained by [Lutz Leonhardt](https://lutzleonhardt.de) as
part of the official Native Federation project.

Built in an agentic workflow with Claude Code and Codex as pair programmers —
architecture, review, and verification stay with the maintainer.

Licensed under [MIT](LICENSE).
