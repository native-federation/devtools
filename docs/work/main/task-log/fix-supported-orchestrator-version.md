# fix: block the panel for orchestrators newer than v4

### Task
The devtools reads the orchestrator registry as v4 lays it out. Mark anything
newer as "too new for this devtools" instead of rendering views that may
misread it.

### Status
DONE

### Decisions
- **Orchestrator only.** The orchestrator version comes from the
  `__NF_ORCHESTRATOR__` descriptor (4.7+, already captured as
  `runtimeSource.orchestratorVersion`). Supported: a major ≤ 4, or no version
  (no descriptor: orchestrator < 4.7). Anything else, including a token
  without a readable major, is too new.
- **Remote `$version` not checked yet.** `remoteEntry.json` carries
  `$version` (`v4`, absent before v4; native-federation-core next writes
  `v5`), but orchestrator 4.x does not store it in the registry and the panel
  makes no network requests (PRIVACY.md). Revisit once a v5 orchestrator
  stores it.
- **Block, not warn.** The view tabs, remote filter and router outlet give
  way to a notice; Refresh, Export JSON and the status line (with the version
  badge) stay so a snapshot can still be exported for a report.

### Files
- `projects/devtools-ui/src/app/shared/supported-orchestrator.ts` (+ spec)
- `projects/devtools-ui/src/app/shared/honest-state/unsupported-orchestrator.ts`
- `projects/devtools-ui/src/app/app.ts`, `app.html`, `app.spec.ts`
- `README.md` (Requirements)

### Verification
`npm test` (all suites), `npm run build:extension`, `npm run check:panel-bundle`.
