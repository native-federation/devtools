### Task

Package release 0.4.0: bump the manifest version and build the upload
artefacts for Firefox Add-ons (AMO) and the Chrome Web Store.

### Status

DONE

No independent review performed; the only source change is the version
field. Tag, GitHub release and the store/AMO uploads are the maintainer's
steps after this commit.

### Root Cause

Not a bug. Both stores reject an upload whose version is not strictly higher
than the previous one, and the manifest version is shared by the Chrome and
Firefox builds. `0.3.0` is the last packaged version; since then the panel
gained one entry budget per repository with raised limits and a per-repository
string budget (#14), the Pools reading of split records (#13), and the
app-wide remote filter with per-remote capture coverage (#15), so the next
version is a minor bump, `0.4.0`.

### Files Modified

- `extension/manifest.json` (modified) — `version` `0.3.0` → `0.4.0`; nothing
  else changes (still no permissions, host permissions, content scripts or
  background).

Build artefacts, not part of the commit (`/dist` is gitignored):

- `dist/native-federation-devtools-v0.4.0.zip` — Chrome, `manifest.json` at
  the root.
- `dist/amo/native_federation_devtools-0.4.0.zip` — Firefox, built with
  `web-ext build -s dist/extension-firefox`.
- `dist/amo/source.zip` — source archive for AMO review: `git archive` of this
  commit.
- `dist/amo/SUBMISSION.md` — reviewer notes, version updated to 0.4.0.

### Files Read (Context Only)

- `docs/work/main/task-log/chore-release-0-3-0.md`, `extension/manifest.json`

### Key Decisions

- **`0.4.0`, not `0.0.4`:** a lower version than the released `0.3.0` would
  be rejected by both stores, which share the manifest version.

### Review Focus

- **Behavior claims:** both zips carry `"version": "0.4.0"`; the Firefox one
  keeps the add-on id `devtools@native-federation.com`.
- **Plan deviations:** No plan (fix lane).
- **Assumptions / choices:** the version number; `0.3.0` is assumed to be the
  last version uploaded to both stores.
- **Scope notes:** None.
- **Read next:** `extension/manifest.json` — the one changed line.

### Open Issues

None.

### Context for Next Task

- After this commit: `git tag -a v0.4.0` with release notes (remote filter and
  capture coverage, per-repository entry and string budgets, scrollable list
  tips, Pools split records), push the tag, attach the Chrome zip as the
  GitHub release asset, upload it to the Chrome store dashboard.
- AMO: submit `dist/amo/native_federation_devtools-0.4.0.zip` with
  `dist/amo/source.zip` per `dist/amo/SUBMISSION.md`; untick Firefox for
  Android.

### Sessions

- claude-code 507a4c19-7eb3-4ead-85f9-c2a019cb0980 (2026-12-02)
