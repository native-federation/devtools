# feat: require the __NF_ORCHESTRATOR__ hook; the panel is disabled without it

### Task
Enable the panel only when the page publishes `window.__NF_ORCHESTRATOR__`
(orchestrator 4.7+). Without it, show "DevTools are disabled" and drop the
code that searched for the registry without the hook.

### Status
DONE

### Changes
- **Probes:** the passive probe reads no registry without a descriptor
  (`source: null`); the storage probe reads no storage. Removed: the default
  `__NATIVE_FEDERATION__` fallback and the localStorage → sessionStorage
  search, with its `storage-ambiguous` error. Bumped `passive-probe/7`,
  `storage-probe/3`, `nf-devtools-collector/7`.
- **Snapshot:** `RuntimeSourceV1.discovery` is gone (always the descriptor).
  A hookless page gets `nativeFederationGlobals` unavailable with
  `NO_ORCHESTRATOR_HOOK_REASON` (collector `constants.ts`, re-exported by
  devtools-bridge) and no `runtimeSource`. A hook that is present but lists no
  readable entry (accessor, empty `storage` during init) is `not-recognized`
  with its own reason, so the panel keeps its views instead of claiming the
  hook is missing.
- **UI:** `panelBlock` decides disabled (that reason) or too new (the PR #17
  check). Disabled hides the tabs, remote filter and status strip; Refresh,
  Export JSON and the capture identity stay. Other unreadable registries
  (unknown storage type, failed capture) keep the views and their reasons.
  The status strip's "stale" web-storage badge is removed.

### Test corpus
12 lab captures (13 files) predate orchestrator 4.7 and the lab's
`orchestratorGlobal` channel, among them the default `frankenstein-live`.
`buildCapturePage` gives a capture without that channel a version-less hook
naming the default global; the raw captures are untouched and their fixtures
change only in `collectorVersion` and the dropped `discovery`. `makeBarePage`
publishes the same hook by default (`{ hook: false }` opts out). Removed: the
`synthetic-legacy-session-storage` fixture. `synthetic-not-recognized` gained
a runtime source (a not-recognized registry implies a hook) and
`synthetic-empty-page` now carries the no-hook reason.

### Verification
`npm test` (all suites), `node scripts/derive-fixtures.mjs` (no drift),
`npm run build:extension`, `npm run check:panel-bundle`.
