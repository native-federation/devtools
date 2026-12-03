/**
 * Maps raw probe results to `SnapshotV1`.
 *
 * Every input is untrusted: it crossed the eval boundary out of the
 * inspected page, so on a hostile page it is attacker-shaped regardless
 * of what the probes intended to return. Everything is read defensively,
 * re-projected through the schema allowlist (which sanitizes every URL),
 * and reduced to the DTO shape — document import-map tags and web-storage
 * items are parsed here and their content rides the same allowlist
 * projection as the shim map; the raw text itself never reaches the
 * snapshot. Channel states follow the honest-state rules of the DTO:
 * missing evidence is an explicit state with a reason, never an invented
 * default, and an unrecognized shape yields `not-recognized` with no raw
 * data copied.
 */
import type {
  CacheStateV1,
  CoverageV1,
  ChannelStateV1,
  DocumentImportMapV1,
  EffectiveImportMapV1,
  ExposeV1,
  ExternalRemoteV1,
  ExternalScopesV1,
  ExternalV1,
  ExternalVersionV1,
  GenerationV1,
  ImportMapEntryV1,
  ImportMapScopeV1,
  ImportMapsV1,
  RemoteV1,
  RuntimeRepositoriesV1,
  RuntimeSourceV1,
  RuntimeStorageV1,
  ScopedExternalsV1,
  ScopedPackageV1,
  SnapshotGenerationV1,
  SnapshotV1,
} from 'devtools-bridge';
import {
  COLLECTOR_VERSION,
  DEFAULT_LIMITS,
  NO_ORCHESTRATOR_HOOK_REASON,
  SHIM_NOT_READ_WITHOUT_HOOK_REASON,
  UNREADABLE_ORCHESTRATOR_HOOK_REASON,
  type CollectorLimits,
} from './constants';
import { appendError, projectCollectionError, type CollectionError } from './errors';
import {
  createContext,
  dataValue,
  defineSafe,
  isObjectLike,
  isSafeDynamicKey,
  type SafeContext,
} from './safe';
import { sanitizeUrl } from './privacy';
import {
  EFFECTIVE_IMPORT_MAP_SCHEMA,
  projectRepository,
  projectSchema,
  REPOSITORY_SCHEMAS,
  type SchemaNode,
} from './runtime-schema';

export interface CaptureContext {
  /** ISO-8601 capture timestamp, supplied by the caller (no clock access here). */
  capturedAt: string;
}

/**
 * All four repository keys are created lazily: the orchestrator's storage
 * writes a key on its first commit only, so pages that never register such
 * an entry have no key at all — corpus-proven for every key except
 * `remotes` (`scoped-externals` absent in most lab scenarios,
 * `shared-externals` absent in the all-scoped scenario, `shared-chunks`
 * absent on non-dense builds). An explicitly absent repository is the
 * observation "zero entries" and maps to an empty projection; an
 * unreadable one still means `not-recognized`, and so does a global carrying
 * NONE of the four keys.
 */
const REPOSITORY_KEYS = [
  'remotes',
  'scoped-externals',
  'shared-externals',
  'shared-chunks',
] as const;

type RepositoryKey = (typeof REPOSITORY_KEYS)[number];

// The repositories keyed by remote name; shared-externals is keyed by share scope.
const REMOTE_KEYED: readonly RepositoryKey[] = ['remotes', 'shared-chunks', 'scoped-externals'];

interface RepositoryEvidence {
  keys: string[];
  partial: string[];
  keysObserved: number;
  unread: string[];
  unreadTruncated: boolean;
}

const NO_EVIDENCE: RepositoryEvidence = {
  keys: [],
  partial: [],
  keysObserved: 0,
  unread: [],
  unreadTruncated: false,
};
const MAX_UNREAD_FIELDS = 16;
const NAME_LIST: SchemaNode = { type: 'array', item: { type: 'string' } };

// Orchestrator 4.8+ bookkeeping, not a repository: it neither makes a holder
// recognizable nor makes it unreadable.
const CACHE_STATE_KEY = 'cache-state';

/**
 * `rawProbe` is the evaluated `PASSIVE_PROBE_SOURCE` result; `rawShimMap`
 * is the evaluated `SHIM_MAP_PROBE_SOURCE` result, or `null`/`undefined`
 * when the shim probe was not run (e.g. because the main probe reported no
 * readable `importShim`). `rawStorage` is the evaluated
 * `STORAGE_PROBE_SOURCE` result when `storageProbeIndicated` held.
 */
export function mapProbeResult(
  rawProbe: unknown,
  rawShimMap: unknown,
  context: CaptureContext,
  rawStorage?: unknown,
): SnapshotV1 {
  const limits = DEFAULT_LIMITS;
  const errors: CollectionError[] = [];

  if (!isObjectLike(rawProbe) || dataValue(rawProbe, 'schemaVersion') !== 'passive-probe/9') {
    appendError(errors, limits, 'mapper', 'probe-result-invalid');
    const reason = 'probe result unavailable';
    return {
      schemaVersion: 1,
      capture: emptyCapture(context),
      channels: {
        nativeFederationGlobals: { state: 'unavailable', reason },
        domImportMaps: { state: 'unavailable', reason },
        importShim: { state: 'unavailable', reason },
      },
      runtime: null,
      importMaps: null,
      errors,
    };
  }

  carryErrors(dataValue(rawProbe, 'errors'), errors, limits);

  const pageUrl = mapPageUrl(dataValue(rawProbe, 'page'), errors, limits);
  const baseUrl = mapBaseUrl(dataValue(rawProbe, 'page'));
  const globals = dataValue(rawProbe, 'globals');

  const { nfChannel, runtime, runtimeSource } = mapRuntime(globals, rawStorage, errors, limits);
  const { domChannel, documentMaps } = mapDocumentMaps(
    dataValue(rawProbe, 'importMaps'),
    errors,
    limits,
  );
  const { shimChannel, effective } = mapEffective(
    dataValue(globals, 'importShim'),
    hookPresent(globals),
    rawShimMap,
    errors,
    limits,
  );

  const importMaps: ImportMapsV1 | null =
    domChannel.state === 'available' || shimChannel.state === 'available'
      ? { documentMaps, effective }
      : null;

  return {
    schemaVersion: 1,
    capture: {
      pageUrl,
      ...(baseUrl !== null ? { baseUrl } : {}),
      capturedAt: context.capturedAt,
      mode: 'passive',
      collectorVersion: COLLECTOR_VERSION,
    },
    channels: {
      nativeFederationGlobals: nfChannel,
      domImportMaps: domChannel,
      importShim: shimChannel,
    },
    ...(runtimeSource ? { runtimeSource } : {}),
    runtime,
    importMaps,
    errors,
  };
}

function emptyCapture(context: CaptureContext): SnapshotV1['capture'] {
  return {
    pageUrl: '',
    capturedAt: context.capturedAt,
    mode: 'passive',
    collectorVersion: COLLECTOR_VERSION,
  };
}

function carryErrors(value: unknown, errors: CollectionError[], limits: CollectorLimits): void {
  if (!Array.isArray(value)) {
    return;
  }
  for (const entry of value.slice(0, limits.maxErrors)) {
    if (errors.length >= limits.maxErrors) {
      break;
    }
    errors.push(projectCollectionError(entry));
  }
}

function mapPageUrl(page: unknown, errors: CollectionError[], limits: CollectorLimits): string {
  const origin = dataValue(page, 'origin');
  const path = dataValue(page, 'path');
  if (typeof origin === 'string' && typeof path === 'string') {
    const sanitized = sanitizeUrl(origin + path);
    if (sanitized !== null) {
      return sanitized;
    }
  }
  appendError(errors, limits, 'mapper', 'page-url-unavailable');
  return '';
}

// A real document.baseURI is always absolute; a relative one means a shadowed getter.
function mapBaseUrl(page: unknown): string | null {
  const sanitized = sanitizeUrl(dataValue(page, 'baseUri'));
  return sanitized !== null && /^https?:\/\//iu.test(sanitized) ? sanitized : null;
}

/** Bounds a page-derived string before it is interpolated into a reason. */
function boundedReasonToken(value: unknown): string {
  return String(value).slice(0, 64);
}

// --- runtime repositories -------------------------------------------------

type RuntimeResult = {
  nfChannel: ChannelStateV1;
  runtime: RuntimeRepositoriesV1 | null;
  runtimeSource?: RuntimeSourceV1;
};

interface ProbeSource {
  type: unknown;
  namespace: string;
}

interface DescriptorEntry {
  namespace: string;
  type: unknown;
  version: string | null;
}

type WebStorage = 'localStorage' | 'sessionStorage';

const WEB_STORAGES: readonly WebStorage[] = ['localStorage', 'sessionStorage'];

function readDescriptorEntries(
  orchestrator: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): DescriptorEntry[] {
  const entries = dataValue(orchestrator, 'entries');
  if (!Array.isArray(entries)) {
    return [];
  }
  const output: DescriptorEntry[] = [];
  for (const entry of entries) {
    const namespace = dataValue(entry, 'namespace');
    if (typeof namespace === 'string') {
      output.push({
        namespace,
        type: dataValue(entry, 'type'),
        version: versionToken(dataValue(entry, 'version'), errors, limits),
      });
    }
  }
  return output;
}

// A version token or nothing: anything else a page put there is dropped, never carried as text.
const VERSION_TOKEN = /^[0-9A-Za-z.+-]{1,64}$/;

function versionToken(
  version: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): string | null {
  if (version === undefined || version === null) return null;
  if (typeof version === 'string' && VERSION_TOKEN.test(version)) return version;
  appendError(errors, limits, 'mapper', 'orchestrator-version-invalid');
  return null;
}

/**
 * Gate for `SHIM_MAP_PROBE_SOURCE` (the one sanctioned page-code call), shared by the bridge and
 * the capture pipeline: the passive probe saw `importShim` as a data property and the hook.
 */
export function shimProbeIndicated(rawProbe: unknown): boolean {
  const globals = dataValue(rawProbe, 'globals');
  const summary = dataValue(globals, 'importShim');
  return (
    hookPresent(globals) &&
    dataValue(summary, 'present') === true &&
    dataValue(summary, 'descriptor') === 'data'
  );
}

// Exactly the condition that disables the panel: an unreadable hook still counts as present.
function hookPresent(globals: unknown): boolean {
  return dataValue(dataValue(globals, 'orchestrator'), 'present') === true;
}

/**
 * Gate for `STORAGE_PROBE_SOURCE`, shared by the bridge and the capture
 * pipeline: the descriptor names a web storage.
 */
export function storageProbeIndicated(rawProbe: unknown): boolean {
  const source = readProbeSource(dataValue(dataValue(rawProbe, 'globals'), 'nativeFederation'));
  return source !== null && isWebStorage(source.type);
}

function isWebStorage(type: unknown): type is WebStorage {
  return type === 'localStorage' || type === 'sessionStorage';
}

function readProbeSource(summary: unknown): ProbeSource | null {
  const source = dataValue(summary, 'source');
  const namespace = dataValue(source, 'namespace');
  return typeof namespace === 'string' ? { type: dataValue(source, 'type'), namespace } : null;
}

function mapRuntime(
  globals: unknown,
  rawStorage: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): RuntimeResult {
  const summary = dataValue(globals, 'nativeFederation');
  const source = readProbeSource(summary);
  if (source === null) {
    // A hook that is there but unreadable (accessor, no entry yet) must not read as "no hook".
    return {
      nfChannel: hookPresent(globals)
        ? { state: 'not-recognized', reason: UNREADABLE_ORCHESTRATOR_HOOK_REASON }
        : { state: 'unavailable', reason: NO_ORCHESTRATOR_HOOK_REASON },
      runtime: null,
    };
  }
  const entries = readDescriptorEntries(dataValue(globals, 'orchestrator'), errors, limits);
  const describe = (storage: RuntimeStorageV1): RuntimeSourceV1 => ({
    storage,
    namespace: source.namespace,
    orchestratorVersion:
      entries.find((entry) => entry.namespace === source.namespace)?.version ?? null,
    otherNamespaces: entries
      .map((entry) => entry.namespace)
      .filter((namespace) => namespace !== source.namespace),
  });

  const storage = readStorageProbe(rawStorage, source, errors, limits);

  if (source.type === 'globalThis') {
    return {
      ...mapGlobalRuntime(summary, source.namespace, errors, limits),
      runtimeSource: describe('globalThis'),
    };
  }
  if (isWebStorage(source.type)) {
    return {
      ...(storage === null
        ? {
            nfChannel: { state: 'unavailable', reason: 'storage probe result unavailable' },
            runtime: null,
          }
        : mapWebStorage(storage[source.type], source.type, errors, limits)),
      runtimeSource: describe(source.type),
    };
  }
  if (source.type === 'custom') {
    appendError(errors, limits, 'mapper', 'custom-storage-unsupported');
    return {
      nfChannel: {
        state: 'unavailable',
        reason: `custom storage adapters are not supported (namespace '${boundedReasonToken(source.namespace)}')`,
      },
      runtime: null,
      runtimeSource: describe('custom'),
    };
  }
  return {
    nfChannel: {
      state: 'not-recognized',
      reason: `orchestrator reports unknown storage type '${boundedReasonToken(source.type)}'`,
    },
    runtime: null,
  };
}

type StorageProbeStores = Partial<Record<WebStorage, unknown>>;

/**
 * Validates the storage probe result against the passive probe's source:
 * both probes choose independently, so a page that changed its descriptor
 * between the two evals must not have one namespace's data reported as
 * another's.
 */
function readStorageProbe(
  rawStorage: unknown,
  source: ProbeSource,
  errors: CollectionError[],
  limits: CollectorLimits,
): StorageProbeStores | null {
  if (rawStorage === null || rawStorage === undefined) {
    return null;
  }
  if (!isObjectLike(rawStorage) || dataValue(rawStorage, 'schemaVersion') !== 'storage-probe/3') {
    appendError(errors, limits, 'mapper', 'storage-probe-result-invalid');
    return null;
  }
  carryErrors(dataValue(rawStorage, 'errors'), errors, limits);
  const probed = dataValue(rawStorage, 'source');
  if (
    dataValue(probed, 'namespace') !== source.namespace ||
    dataValue(probed, 'type') !== source.type
  ) {
    appendError(errors, limits, 'mapper', 'storage-source-mismatch');
    return null;
  }
  const storages = dataValue(rawStorage, 'storages');
  const output: StorageProbeStores = {};
  for (const name of WEB_STORAGES) {
    output[name] = dataValue(storages, name);
  }
  return output;
}

function mapWebStorage(
  store: unknown,
  name: WebStorage,
  errors: CollectionError[],
  limits: CollectorLimits,
): RuntimeResult {
  if (dataValue(store, 'available') !== true) {
    return {
      nfChannel: { state: 'unavailable', reason: `${name} is not accessible` },
      runtime: null,
    };
  }
  const items = dataValue(store, 'items');
  const repositories: Record<string, unknown> = {};
  for (const key of [...REPOSITORY_KEYS, CACHE_STATE_KEY]) {
    const item = dataValue(items, key);
    if (dataValue(item, 'present') === false) {
      repositories[key] = { present: false };
      continue;
    }
    const text = dataValue(item, 'text');
    if (typeof text !== 'string') {
      continue;
    }
    try {
      repositories[key] = { present: true, descriptor: 'data', value: JSON.parse(text) };
    } catch {
      appendError(errors, limits, 'mapper', 'storage-json-invalid', { path: `${name}.${key}` });
    }
  }
  // Orchestrator 4.9+ stores a null cache-state after a failed write (in localStorage possibly by
  // another tab); with nothing else stored, nothing was saved, which is not an empty registry.
  const cacheState = repositories[CACHE_STATE_KEY];
  if (
    dataValue(cacheState, 'present') === true &&
    dataValue(cacheState, 'value') === null &&
    REPOSITORY_KEYS.every((key) => dataValue(repositories[key], 'present') !== true)
  ) {
    return {
      nfChannel: {
        state: 'unavailable',
        reason: `${name} holds no Native Federation state: the orchestrator could not save to it`,
      },
      runtime: null,
    };
  }
  return mapRepositories(repositories, name, errors, limits);
}

function mapGlobalRuntime(
  summary: unknown,
  namespace: string,
  errors: CollectionError[],
  limits: CollectorLimits,
): RuntimeResult {
  if (!isObjectLike(summary) || dataValue(summary, 'present') !== true) {
    return {
      nfChannel: {
        state: 'unavailable',
        reason: `window.${boundedReasonToken(namespace)} is not defined`,
      },
      runtime: null,
    };
  }
  if (dataValue(summary, 'descriptor') !== 'data') {
    return {
      nfChannel: {
        state: 'not-recognized',
        reason: 'global is accessor-backed; passive read skipped',
      },
      runtime: null,
    };
  }
  const valueType = dataValue(summary, 'valueType');
  if (valueType !== 'object') {
    return {
      nfChannel: {
        state: 'not-recognized',
        reason: `global has type '${boundedReasonToken(valueType)}' instead of object`,
      },
      runtime: null,
    };
  }
  return mapRepositories(dataValue(summary, 'repositories'), 'global', errors, limits);
}

/**
 * `repositories` maps each key to `{ present, descriptor, value }`, the
 * shape the passive probe emits and the storage mapping rebuilds.
 */
function mapRepositories(
  repositories: unknown,
  holder: string,
  errors: CollectionError[],
  limits: CollectorLimits,
): RuntimeResult {
  const projected: Partial<Record<RepositoryKey, unknown>> = {};
  const evidence: Partial<Record<RepositoryKey, RepositoryEvidence>> = {};
  const unreadable: string[] = [];
  let presentKeys = 0;
  for (const key of REPOSITORY_KEYS) {
    const repository = dataValue(repositories, key);
    if (isObjectLike(repository) && dataValue(repository, 'present') === false) {
      // Lazily-absent key: the observation "zero entries".
      projected[key] = {};
      evidence[key] = NO_EVIDENCE;
      continue;
    }
    const readable =
      isObjectLike(repository) &&
      dataValue(repository, 'present') === true &&
      dataValue(repository, 'descriptor') === 'data'
        ? dataValue(repository, 'value')
        : undefined;
    if (readable === undefined) {
      unreadable.push(key);
      continue;
    }
    const projection = projectRepository(
      readable,
      REPOSITORY_SCHEMAS[key],
      createContext(limits, errors, 'mapper', `repository.${key}`),
    );
    if (projection === undefined) {
      unreadable.push(key);
    } else {
      projected[key] = projection.value;
      const host: RepositoryEvidence = {
        keys: projection.keys,
        partial: projection.partial,
        keysObserved: projection.keysObserved,
        unread: projection.unread.names,
        unreadTruncated: projection.unread.truncated,
      };
      evidence[key] = mergeEvidence(host, probeEvidence(repository, errors, limits));
      presentKeys += 1;
    }
  }
  if (unreadable.length > 0) {
    return {
      nfChannel: {
        state: 'not-recognized',
        reason: `${holder} present but repositories unreadable: ${unreadable.join(', ')}`,
      },
      runtime: null,
    };
  }
  if (presentKeys === 0) {
    return {
      nfChannel: {
        state: 'not-recognized',
        reason:
          'the orchestrator holds no remotes or externals yet: initFederation is still running, failed, or had nothing to register',
      },
      runtime: null,
    };
  }

  const sharedExternals = toExternalScopes(
    projected['shared-externals'] as ScopeMap<ProjectedExternal>,
    errors,
    limits,
  );
  const cacheState = toCacheState(dataValue(repositories, CACHE_STATE_KEY), errors, limits);
  return {
    nfChannel: { state: 'available' },
    runtime: {
      remotes: toRemotes(projected['remotes'] as Record<string, ProjectedRemote>, errors, limits),
      scopedExternals: toScopedExternals(
        projected['scoped-externals'] as ScopeMap<ProjectedScopedPackage>,
        errors,
        limits,
      ),
      sharedExternals,
      sharedChunks: projected['shared-chunks'] as ScopeMap<string[]>,
      generation: deriveGeneration(sharedExternals),
      ...(cacheState.kind === 'absent'
        ? {}
        : { cacheState: cacheState.kind === 'save-failed' ? null : cacheState.value }),
      remoteNames: collectRemoteNames(evidence),
      coverage: projectCoverage(evidence),
    },
  };
}

// What the in-page probe saw before its own caps; untrusted, so re-projected. Storage items carry none.
function probeEvidence(
  repository: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): RepositoryEvidence {
  const context = createContext(limits, errors, 'mapper', 'repository.evidence');
  const keysObserved = dataValue(repository, 'keysObserved');
  return {
    keys: nameList(dataValue(repository, 'keys'), context),
    partial: nameList(dataValue(repository, 'partial'), context),
    keysObserved: Number.isSafeInteger(keysObserved) ? Math.max(0, keysObserved as number) : 0,
    unread: nameList(dataValue(repository, 'unread'), context)
      .filter((name) => name.length <= 64)
      .slice(0, MAX_UNREAD_FIELDS),
    unreadTruncated: dataValue(repository, 'unreadTruncated') === true,
  };
}

function nameList(value: unknown, context: SafeContext): string[] {
  const projected = projectSchema(value, NAME_LIST, context);
  return Array.isArray(projected) ? projected.filter(isSafeDynamicKey) : [];
}

function mergeEvidence(host: RepositoryEvidence, probe: RepositoryEvidence): RepositoryEvidence {
  return {
    keys: union(host.keys, probe.keys),
    partial: union(host.partial, probe.partial),
    keysObserved: Math.max(host.keysObserved, probe.keysObserved),
    unread: union(host.unread, probe.unread).slice(0, MAX_UNREAD_FIELDS),
    unreadTruncated: host.unreadTruncated || probe.unreadTruncated,
  };
}

function union(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a, ...b])].sort();
}

function collectRemoteNames(
  evidence: Partial<Record<RepositoryKey, RepositoryEvidence>>,
): string[] {
  return REMOTE_KEYED.reduce<string[]>((names, key) => union(names, evidence[key]?.keys ?? []), []);
}

function projectCoverage(evidence: Partial<Record<RepositoryKey, RepositoryEvidence>>): CoverageV1 {
  const coverage: CoverageV1 = {};
  for (const key of REPOSITORY_KEYS) {
    const { keys, partial, keysObserved, unread, unreadTruncated } = evidence[key] ?? NO_EVIDENCE;
    const unlisted = Math.max(0, keysObserved - keys.length);
    if (partial.length > 0 || unlisted > 0 || unread.length > 0 || unreadTruncated) {
      coverage[key] = {
        partial,
        ...(unlisted > 0 ? { unlisted } : {}),
        ...(unread.length > 0 ? { unread } : {}),
        ...(unreadTruncated ? { unreadTruncated: true as const } : {}),
      };
    }
  }
  return coverage;
}

// What projectSchema leaves of a repository: only schema fields, each of its schema type (URLs
// sanitized, integrity values valid SRI). The mapper keeps only checks across fields.
interface ProjectedRemote {
  scopeUrl?: string;
  exposes?: { file?: string; moduleName?: string }[];
  integrity?: Record<string, string>;
}

interface ProjectedParticipant {
  bundle?: string;
  cached?: boolean;
  dense?: boolean;
  entries?: Record<string, string>;
  file?: string;
  name?: string;
  pool?: string;
  poolCause?: string;
  requiredVersion?: string;
  servedBy?: string;
  strictVersion?: boolean;
}

interface ProjectedVersion {
  action?: string;
  host?: boolean;
  remotes?: ProjectedParticipant[];
  tag?: string;
}

interface ProjectedExternal {
  dirty?: boolean;
  poolName?: string;
  poolWinner?: string;
  servingBuild?: string;
  versions?: ProjectedVersion[];
}

interface ProjectedScopedPackage {
  bundle?: string;
  entries?: Record<string, string>;
  tag?: string;
}

type ScopeMap<T> = Record<string, Record<string, T>>;

type CacheState =
  { kind: 'absent' } | { kind: 'save-failed' } | { kind: 'stored'; value: CacheStateV1 };

function toCacheState(
  repository: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): CacheState {
  if (dataValue(repository, 'present') !== true || dataValue(repository, 'descriptor') !== 'data') {
    return { kind: 'absent' };
  }
  const value = dataValue(repository, 'value');
  // Orchestrator 4.9+ stores null after its first failed write; later writes stay in memory.
  if (value === null) {
    return { kind: 'save-failed' };
  }
  const projected = projectSchema(
    value,
    REPOSITORY_SCHEMAS[CACHE_STATE_KEY],
    createContext(limits, errors, 'mapper', `repository.${CACHE_STATE_KEY}`),
  ) as { version?: string; undecidedScopes?: string[] } | undefined;
  if (projected?.version === undefined) {
    appendError(errors, limits, 'mapper', 'cache-state-incomplete', {
      path: `repository.${CACHE_STATE_KEY}`,
    });
    return { kind: 'absent' };
  }
  return {
    kind: 'stored',
    value: {
      version: projected.version,
      undecidedScopes: (projected.undecidedScopes ?? []).flatMap((scope) => {
        const sanitized = sanitizeMaybeUrl(scope);
        return sanitized === null ? [] : [sanitized];
      }),
    },
  };
}

function toRemotes(
  remotes: Record<string, ProjectedRemote>,
  errors: CollectionError[],
  limits: CollectorLimits,
): Record<string, RemoteV1> {
  const output: Record<string, RemoteV1> = {};
  for (const [name, remote] of Object.entries(remotes)) {
    if (remote.scopeUrl === undefined) {
      appendError(errors, limits, 'mapper', 'remote-incomplete', { path: `remotes.${name}` });
      continue;
    }
    const exposes: ExposeV1[] = [];
    for (const { file, moduleName } of remote.exposes ?? []) {
      if (file !== undefined && moduleName !== undefined) {
        exposes.push({ moduleName, file });
      } else {
        appendError(errors, limits, 'mapper', 'expose-incomplete', { path: `remotes.${name}` });
      }
    }
    output[name] = { scopeUrl: remote.scopeUrl, exposes, integrity: remote.integrity ?? {} };
  }
  return output;
}

function toExternalScopes(
  scopes: ScopeMap<ProjectedExternal>,
  errors: CollectionError[],
  limits: CollectorLimits,
): ExternalScopesV1 {
  const output: ExternalScopesV1 = {};
  for (const [scopeKey, packages] of Object.entries(scopes)) {
    const scope = sanitizeMaybeUrl(scopeKey);
    if (scope === null) {
      appendError(errors, limits, 'mapper', 'scope-key-dropped', { path: 'shared-externals' });
      continue;
    }
    const scopeOutput: Record<string, ExternalV1> = {};
    for (const [pkg, external] of Object.entries(packages)) {
      const { poolName, poolWinner, servingBuild } = external;
      scopeOutput[pkg] = {
        dirty: external.dirty === true,
        ...(poolName !== undefined ? { poolName } : {}),
        ...(poolWinner !== undefined ? { poolWinner } : {}),
        ...(servingBuild !== undefined ? { servingBuild } : {}),
        versions: toExternalVersions(
          external.versions ?? [],
          errors,
          limits,
          `shared-externals.${pkg}`,
        ),
      };
    }
    output[scope] = scopeOutput;
  }
  return output;
}

function toScopedExternals(
  scopes: ScopeMap<ProjectedScopedPackage>,
  errors: CollectionError[],
  limits: CollectorLimits,
): ScopedExternalsV1 {
  const output: ScopedExternalsV1 = {};
  for (const [scopeKey, packages] of Object.entries(scopes)) {
    const scope = sanitizeMaybeUrl(scopeKey);
    if (scope === null) {
      appendError(errors, limits, 'mapper', 'scope-key-dropped', { path: 'scoped-externals' });
      continue;
    }
    const scopeOutput: Record<string, ScopedPackageV1> = {};
    for (const [pkg, scoped] of Object.entries(packages)) {
      if (scoped.tag === undefined) {
        appendError(errors, limits, 'mapper', 'scoped-package-incomplete', {
          path: `scoped-externals.${pkg}`,
        });
        continue;
      }
      scopeOutput[pkg] = {
        tag: scoped.tag,
        bundle: scoped.bundle ?? null,
        entries: scoped.entries ?? {},
      };
    }
    output[scope] = scopeOutput;
  }
  return output;
}

function toExternalVersions(
  versions: ProjectedVersion[],
  errors: CollectionError[],
  limits: CollectorLimits,
  path: string,
): ExternalVersionV1[] {
  const output: ExternalVersionV1[] = [];
  for (const version of versions) {
    if (version.tag === undefined || version.action === undefined) {
      appendError(errors, limits, 'mapper', 'external-version-incomplete', { path });
      continue;
    }
    output.push({
      tag: version.tag,
      action: version.action,
      host: version.host === true,
      remotes: toExternalRemotes(version.remotes ?? [], errors, limits, path),
    });
  }
  return output;
}

function toExternalRemotes(
  participants: ProjectedParticipant[],
  errors: CollectionError[],
  limits: CollectorLimits,
  path: string,
): ExternalRemoteV1[] {
  const output: ExternalRemoteV1[] = [];
  for (const participant of participants) {
    const { name, requiredVersion, bundle, pool, servedBy, poolCause } = participant;
    if (name === undefined || requiredVersion === undefined) {
      appendError(errors, limits, 'mapper', 'external-remote-incomplete', { path });
      continue;
    }
    // The served-files spelling discriminates the registry-format generation: v4 records a single
    // `file`, v4.5 (and later) an `entries` map. Both or neither is recorded and dropped.
    const file = participant.file ?? null;
    const entries = participant.entries ?? null;
    if ((file !== null) === (entries !== null)) {
      appendError(errors, limits, 'mapper', 'participant-spelling-invalid', {
        path,
        participant: name,
        spelling: file !== null ? 'both' : 'neither',
      });
      continue;
    }
    output.push({
      name,
      requiredVersion,
      strictVersion: participant.strictVersion === true,
      file,
      entries,
      cached: participant.cached === true,
      ...(participant.dense === true ? { dense: true as const } : {}),
      bundle: bundle ?? null,
      ...(pool !== undefined ? { pool } : {}),
      ...(servedBy !== undefined ? { servedBy } : {}),
      ...(poolCause !== undefined ? { poolCause } : {}),
      servedFiles:
        entries !== null
          ? Object.entries(entries).map(([entry, entryFile]) => ({ entry, file: entryFile }))
          : [{ entry: null, file: file as string }],
      generation: entries !== null ? 'v4.5' : 'v4',
    });
  }
  return output;
}

/**
 * Aggregates the per-participant generation discriminators: 'mixed' when
 * both spellings occur, 'unknown' when no participant was observed (the
 * spelling evidence is absent — e.g. an all-scoped page).
 */
function deriveGeneration(sharedExternals: ExternalScopesV1): SnapshotGenerationV1 {
  const seen = new Set<GenerationV1>();
  for (const packages of Object.values(sharedExternals)) {
    for (const external of Object.values(packages)) {
      for (const version of external.versions) {
        for (const remote of version.remotes) {
          seen.add(remote.generation);
        }
      }
    }
  }
  if (seen.size === 0) {
    return 'unknown';
  }
  if (seen.size > 1) {
    return 'mixed';
  }
  return seen.has('v4.5') ? 'v4.5' : 'v4';
}

// --- import maps ----------------------------------------------------------

function mapDocumentMaps(
  value: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): { domChannel: ChannelStateV1; documentMaps: DocumentImportMapV1[] } {
  if (!Array.isArray(value)) {
    return {
      domChannel: {
        state: 'unavailable',
        reason: 'DOM import-map inventory could not be read',
      },
      documentMaps: [],
    };
  }
  const documentMaps: DocumentImportMapV1[] = [];
  for (const entry of value.slice(0, limits.maxImportMaps)) {
    if (!isObjectLike(entry)) {
      continue;
    }
    const kindRaw = dataValue(entry, 'type');
    const kind = typeof kindRaw === 'string' ? kindRaw.slice(0, 64) : 'unknown';
    const text = dataValue(entry, 'text');
    let parsed = false;
    let importCount = 0;
    let scopeCount = 0;
    let content: MapContent = { imports: [], scopes: [], integrity: {} };
    if (typeof text === 'string') {
      try {
        const parsedMap: unknown = JSON.parse(text);
        if (isObjectLike(parsedMap) && !Array.isArray(parsedMap)) {
          parsed = true;
          const imports = dataValue(parsedMap, 'imports');
          const scopes = dataValue(parsedMap, 'scopes');
          importCount = isObjectLike(imports) ? Object.keys(imports).length : 0;
          scopeCount = isObjectLike(scopes) ? Object.keys(scopes).length : 0;
          const path = `documentMaps[${documentMaps.length}]`;
          const projection = projectSchema(
            parsedMap,
            EFFECTIVE_IMPORT_MAP_SCHEMA,
            createContext(limits, errors, 'mapper', path),
          );
          content = toMapContent(projection, errors, limits, path);
        }
      } catch {
        // parsed stays false — the DTO records the parse failure as data.
      }
    }
    documentMaps.push({ kind, parsed, importCount, scopeCount, ...content });
  }
  return { domChannel: { state: 'available' }, documentMaps };
}

function mapEffective(
  summary: unknown,
  hooked: boolean,
  rawShimMap: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): { shimChannel: ChannelStateV1; effective: EffectiveImportMapV1 | null } {
  if (!isObjectLike(summary) || dataValue(summary, 'present') !== true) {
    return {
      shimChannel: { state: 'unavailable', reason: 'window.importShim is not present' },
      effective: null,
    };
  }
  if (dataValue(summary, 'descriptor') !== 'data') {
    return {
      shimChannel: {
        state: 'not-recognized',
        reason: 'importShim is accessor-backed; passive read skipped',
      },
      effective: null,
    };
  }
  if (!hooked) {
    return {
      shimChannel: { state: 'unavailable', reason: SHIM_NOT_READ_WITHOUT_HOOK_REASON },
      effective: null,
    };
  }

  if (!isObjectLike(rawShimMap) || dataValue(rawShimMap, 'schemaVersion') !== 'shim-map-probe/1') {
    if (rawShimMap !== null && rawShimMap !== undefined) {
      appendError(errors, limits, 'mapper', 'shim-result-invalid');
    }
    return {
      shimChannel: {
        state: 'not-recognized',
        reason: 'importShim present but the shim map probe returned no result',
      },
      effective: null,
    };
  }

  carryErrors(dataValue(rawShimMap, 'errors'), errors, limits);

  const rawMap = dataValue(rawShimMap, 'map');
  if (!isObjectLike(rawMap)) {
    return {
      shimChannel: {
        state: 'not-recognized',
        reason: 'importShim present but the effective map could not be read',
      },
      effective: null,
    };
  }

  const projection = projectSchema(
    rawMap,
    EFFECTIVE_IMPORT_MAP_SCHEMA,
    createContext(limits, errors, 'mapper', 'effectiveImportMap'),
  );
  return {
    shimChannel: { state: 'available' },
    effective: toEffective(projection, errors, limits),
  };
}

function toEffective(
  value: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
): EffectiveImportMapV1 {
  const content = toMapContent(value, errors, limits, 'effectiveImportMap');
  // The shim map's SRI hash values are dropped here — presence only; the
  // per-tag document-map integrity keeps them by policy.
  return {
    imports: content.imports,
    scopes: content.scopes,
    integrityFor: Object.keys(content.integrity),
  };
}

interface MapContent {
  imports: ImportMapEntryV1[];
  scopes: ImportMapScopeV1[];
  integrity: Record<string, string>;
}

/**
 * Converts an allowlist-projected import map (shim map or parsed document
 * tag) to the DTO shape. The integrity projection keys are already
 * sanitized URLs and the values validated SRI hashes.
 */
function toMapContent(
  value: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
  path: string,
): MapContent {
  const imports = toEntries(dataValue(value, 'imports'), errors, limits, `${path}.imports`);
  const scopes: ImportMapScopeV1[] = [];
  const scopesRaw = dataValue(value, 'scopes');
  if (isObjectLike(scopesRaw)) {
    for (const [scopeKey, scopeImports] of Object.entries(scopesRaw)) {
      const scope = sanitizeMaybeUrl(scopeKey);
      if (scope === null) {
        appendError(errors, limits, 'mapper', 'scope-key-dropped', {
          path: `${path}.scopes`,
        });
        continue;
      }
      scopes.push({
        scope,
        imports: toEntries(scopeImports, errors, limits, `${path}.scopes`),
      });
    }
  }
  const integrityRaw = dataValue(value, 'integrity');
  const integrity: Record<string, string> = {};
  if (isObjectLike(integrityRaw)) {
    for (const [urlKey, hash] of Object.entries(integrityRaw)) {
      if (typeof hash === 'string') {
        defineSafe(integrity, urlKey, hash);
      }
    }
  }
  return { imports, scopes, integrity };
}

function toEntries(
  value: unknown,
  errors: CollectionError[],
  limits: CollectorLimits,
  path: string,
): ImportMapEntryV1[] {
  const entries: ImportMapEntryV1[] = [];
  if (!isObjectLike(value)) {
    return entries;
  }
  for (const [specifierKey, target] of Object.entries(value)) {
    if (typeof target !== 'string') {
      continue;
    }
    const specifier = sanitizeMaybeUrl(specifierKey);
    if (specifier === null) {
      appendError(errors, limits, 'mapper', 'specifier-dropped', { path });
      continue;
    }
    entries.push({ specifier, target });
  }
  return entries;
}

/**
 * Map keys can be bare specifiers or URLs. URL-shaped keys — absolute,
 * protocol-relative, or path-relative (`/`, `./`, `../`) — are sanitized
 * like every other URL (userinfo, query, and fragment stripped). Bare
 * specifiers pass through untouched: `foo?x` is a legal specifier name,
 * not a URL, so nothing may be stripped there. Returns null when a
 * URL-shaped key cannot be sanitized — the caller drops the entry.
 */
function sanitizeMaybeUrl(key: string): string | null {
  if (
    /^https?:\/\//i.test(key) ||
    key.startsWith('/') ||
    key.startsWith('./') ||
    key.startsWith('../')
  ) {
    return sanitizeUrl(key);
  }
  return key;
}
