/**
 * The fixed passive probe: page metadata, the orchestrator's storage
 * descriptor (`__NF_ORCHESTRATOR__`, orchestrator >= 4.7), the four
 * repositories of the globalThis namespace it points at (no descriptor, no
 * repositories read), DOM import-map inventory, and an `importShim`
 * presence summary. Web-storage namespaces are only reported here; their
 * items are read by storage-probe.ts. The descriptor's `get` is never read.
 * The repository schemas are the corpus-validated shapes
 * (ground truth: captures/ + docs/work/v2/shape-validation.md) and accept
 * both registry-format generations — participants carry `entries` (v4.5+)
 * or `file` (v4), scoped-externals has its own single-object schema,
 * remotes carry per-remote `integrity` maps whose SRI hash values are
 * collected by policy.
 *
 * Hand-sync discipline: these inline schemas are deliberately duplicated
 * in runtime-schema.ts (the host-side re-projection) — a change here needs
 * mirroring there; unread-fields.spec.ts pins both to the same fields.
 *
 * This is deliberately one fixed expression rather than a source builder —
 * the inspected page never contributes executable text to the eval call.
 * The DevTools `inspectedWindow.eval` API runs it in the inspected page's
 * main world with console-equivalent power; read-only behavior is enforced
 * by this fixed source plus the tests, not by the browser.
 *
 * The precise passivity guarantee (see also safe.ts): the probe reads data
 * properties only, never invokes getters or page-defined functions, and
 * never writes page state. Exceptions: the platform accessors on `location`
 * and `document` (`origin`, `pathname`, `baseURI`) are read directly,
 * bounded and contained; the import-map inventory calls the browser's DOM
 * methods (`querySelectorAll`, `getAttribute`, `textContent`); and every
 * call to a built-in (`Object.keys`, …) goes to the page's own, which a page
 * can replace. Proxies are transparent and undetectable; a proxied value
 * observes the descriptor reads and `Object.keys` calls through its traps. Against proxies the guarantee is
 * containment: every access is wrapped, a throwing trap becomes a
 * structured error entry, inline caps bound the copied data, and the
 * result is always a JSON-serializable value.
 *
 * `importShim.getImportMap()` is intentionally NOT called here — invoking
 * a page-provided function would break the "never executes page code"
 * property of this source. The one sanctioned call lives in its own fixed
 * source (shim-map-probe.ts) where it is gated, contained, and separately
 * tested.
 */
export const PASSIVE_PROBE_SOURCE = `(() => {
  "use strict";

  const limits = Object.freeze({
    maxArrayItems: 4096,
    maxEntries: 16384,
    maxErrors: 128,
    maxImportMaps: 32,
    maxImportMapTextLength: 1048576,
    maxImportMapTotalLength: 4194304,
    maxNamespaces: 8,
    maxObjectKeys: 4096,
    maxRepositoryChars: 4194304,
    maxStringLength: 4096
  });
  const errors = [];
  let retainedEntries = 0;
  let retainedChars = 0;
  // Counts every error, also those past maxErrors, so coverage cannot be crowded out of the error list.
  let issues = 0;
  // Map and Set come from the page's realm and may be replaced: any failure of a cache means no
  // cache, and the probe lists afresh.
  const newCache = (kind) => {
    try {
      return kind === "map" ? new Map() : new Set();
    } catch {
      return null;
    }
  };
  const cachedKeys = (value) => {
    try {
      const keys = listedKeys.get(value);
      return keys === null || Array.isArray(keys) ? keys : undefined;
    } catch {
      return undefined;
    }
  };
  const cacheKeys = (value, keys) => {
    try {
      listedKeys.set(value, keys);
    } catch {}
  };
  // True only when the record was already listed; a failing Set lists it again.
  const seenBefore = (value) => {
    try {
      if (unreadSeen.has(value) === true) return true;
      unreadSeen.add(value);
    } catch {}
    return false;
  };
  // Record fields the orchestrator wrote that the schemas do not name; distinct names, per repository.
  // A page can reuse one many-keyed object in every array slot, so each record is listed once and the
  // keys listed per repository stop at maxEntries, the probe's own per-repository entry budget.
  let unread = [];
  let unreadTruncated = false;
  let unreadSeen = newCache("set");
  let unreadScanned = 0;
  // A page can share one large map between thousands of records; its keys are listed once per
  // repository and reused, so the output and its errors stay what a fresh listing would give.
  let listedKeys = newCache("map");

  const addError = (stage, code, path, observed) => {
    issues += 1;
    if (errors.length >= limits.maxErrors) return;
    const detail = {};
    if (typeof path === "string") detail.path = path.slice(0, 512);
    if (typeof observed === "number" && Number.isFinite(observed)) detail.observed = observed;
    errors.push(Object.keys(detail).length > 0 ? { stage, code, detail } : { stage, code });
  };

  const isObjectLike = (value) => value !== null && (typeof value === "object" || typeof value === "function");
  const isSafeKey = (key) => {
    if (typeof key !== "string" || key.length === 0 || key.length > 512) return false;
    if (key === "__proto__" || key === "prototype" || key === "constructor") return false;
    for (let index = 0; index < key.length; index += 1) {
      const code = key.charCodeAt(index);
      if (code < 32 || code === 127) return false;
    }
    return true;
  };
  const defineSafe = (target, key, value) => {
    if (!isSafeKey(key)) return;
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true
    });
  };
  const boundedString = (value, path) => {
    if (typeof value !== "string") return null;
    if (value.length > limits.maxStringLength) addError("probe", "string-limit", path, value.length);
    const sliced = value.slice(0, limits.maxStringLength);
    // Bounds the eval transfer: one aliased page string can be referenced thousands of times.
    if (retainedChars + sliced.length > limits.maxRepositoryChars) {
      addError("probe", "string-budget-limit", path, value.length);
      return null;
    }
    retainedChars += sliced.length;
    return sliced;
  };
  const readData = (value, key, path) => {
    if (!isObjectLike(value)) return { status: "invalid" };
    try {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor) return { status: "missing" };
      if (!("value" in descriptor)) {
        addError("probe", "accessor-skipped", path);
        return { status: "accessor" };
      }
      return { status: "data", value: descriptor.value };
    } catch {
      addError("probe", "property-unavailable", path);
      return { status: "error" };
    }
  };
  const listKeys = (value, path) => {
    if (!isObjectLike(value)) return { keys: [], observed: 0 };
    let keys = cachedKeys(value);
    if (keys === undefined) {
      try {
        keys = Object.keys(value);
      } catch {
        keys = null;
      }
      cacheKeys(value, keys);
    }
    if (keys === null) {
      addError("probe", "keys-unavailable", path);
      return { keys: [], observed: 0 };
    }
    const remaining = Math.max(0, limits.maxEntries - retainedEntries);
    const maximum = Math.min(limits.maxObjectKeys, remaining);
    if (keys.length > maximum) addError("probe", "object-key-limit", path, keys.length);
    const output = [];
    let unsafe = 0;
    for (let index = 0; index < keys.length && output.length < maximum; index += 1) {
      if (isSafeKey(keys[index])) output.push(keys[index]);
      else unsafe += 1;
    }
    if (unsafe > 0) addError("probe", "unsafe-key", path, unsafe);
    retainedEntries += output.length;
    return { keys: output, observed: keys.length };
  };
  const ownKeys = (value, path) => listKeys(value, path).keys;
  const noteUnread = (value, fields) => {
    if (unreadTruncated || seenBefore(value)) return;
    let keys;
    try {
      keys = Object.keys(value);
    } catch {
      return;
    }
    for (let index = 0; index < keys.length; index += 1) {
      if (unread.length >= 16 || unreadScanned >= limits.maxEntries) {
        unreadTruncated = true;
        return;
      }
      unreadScanned += 1;
      const key = keys[index];
      if (key.length > 64 || Object.prototype.hasOwnProperty.call(fields, key) || !isSafeKey(key)) continue;
      if (unread.indexOf(key) === -1) unread.push(key);
    }
  };
  const arrayLength = (value, path) => {
    let array;
    try {
      array = Array.isArray(value);
    } catch {
      addError("probe", "array-unavailable", path);
      return null;
    }
    if (!array) return null;
    const length = readData(value, "length", path + ".length");
    if (length.status !== "data" || !Number.isSafeInteger(length.value) || length.value < 0) return null;
    const remaining = Math.max(0, limits.maxEntries - retainedEntries);
    const maximum = Math.min(limits.maxArrayItems, remaining);
    if (length.value > maximum) addError("probe", "array-item-limit", path, length.value);
    const retained = Math.min(length.value, maximum);
    retainedEntries += retained;
    return retained;
  };
  const scalar = (value, kind, path) => {
    if (kind === "string") return boundedString(value, path);
    if (kind === "boolean") return typeof value === "boolean" ? value : null;
    return null;
  };

  const schemas = {};
  schemas.string = { type: "scalar", kind: "string" };
  schemas.boolean = { type: "scalar", kind: "boolean" };
  schemas.fileEntries = { type: "map", value: schemas.string };
  schemas.remoteProvider = {
    type: "record",
    fields: {
      bundle: schemas.string,
      cached: schemas.boolean,
      dense: schemas.boolean,
      entries: schemas.fileEntries,
      file: schemas.string,
      name: schemas.string,
      pool: schemas.string,
      poolCause: schemas.string,
      requiredVersion: schemas.string,
      servedBy: schemas.string,
      strictVersion: schemas.boolean
    }
  };
  schemas.version = {
    type: "record",
    fields: {
      action: schemas.string,
      host: schemas.boolean,
      remotes: { type: "array", item: schemas.remoteProvider },
      tag: schemas.string
    }
  };
  schemas.external = {
    type: "record",
    fields: {
      dirty: schemas.boolean,
      poolName: schemas.string,
      poolWinner: schemas.string,
      servingBuild: schemas.string,
      versions: { type: "array", item: schemas.version }
    }
  };
  schemas.externalPackages = { type: "map", value: schemas.external };
  schemas.externalScopes = { type: "map", value: schemas.externalPackages };
  schemas.scopedPackage = {
    type: "record",
    fields: {
      bundle: schemas.string,
      entries: schemas.fileEntries,
      tag: schemas.string
    }
  };
  schemas.scopedScopes = { type: "map", value: { type: "map", value: schemas.scopedPackage } };
  schemas.expose = { type: "record", fields: { file: schemas.string, moduleName: schemas.string } };
  schemas.remote = {
    type: "record",
    fields: {
      exposes: { type: "array", item: schemas.expose },
      integrity: { type: "map", value: schemas.string },
      scopeUrl: schemas.string
    }
  };
  schemas.remotes = { type: "map", value: schemas.remote };
  schemas.chunks = { type: "map", value: { type: "map", value: { type: "array", item: schemas.string } } };
  schemas.cacheState = {
    type: "record",
    fields: { undecidedScopes: { type: "array", item: schemas.string }, version: schemas.string }
  };

  const project = (value, schema, path, depth) => {
    if (depth > 12 || !schema) {
      addError("probe", "depth-limit", path);
      return undefined;
    }
    if (schema.type === "scalar") {
      const projected = scalar(value, schema.kind, path);
      return projected === null ? undefined : projected;
    }
    if (schema.type === "array") {
      const length = arrayLength(value, path);
      if (length === null) return undefined;
      const output = [];
      for (let index = 0; index < length; index += 1) {
        const item = readData(value, String(index), path + "[" + index + "]");
        if (item.status !== "data") continue;
        const projected = project(item.value, schema.item, path + "[" + index + "]", depth + 1);
        if (projected !== undefined) output.push(projected);
      }
      return output;
    }
    if (schema.type === "record") {
      if (!isObjectLike(value)) return undefined;
      const output = {};
      const fields = Object.keys(schema.fields);
      for (let index = 0; index < fields.length; index += 1) {
        const key = fields[index];
        const item = readData(value, key, path + "." + key);
        if (item.status !== "data") continue;
        const projected = project(item.value, schema.fields[key], path + "." + key, depth + 1);
        if (projected !== undefined) output[key] = projected;
      }
      noteUnread(value, schema.fields);
      return output;
    }
    if (schema.type === "map") {
      if (!isObjectLike(value)) return undefined;
      const output = {};
      const keys = ownKeys(value, path);
      for (let index = 0; index < keys.length; index += 1) {
        const key = keys[index];
        // Depth-0 keys are remote and scope names, already bounded by the key caps.
        if (depth > 0) {
          if (retainedChars + key.length > limits.maxRepositoryChars) {
            addError("probe", "string-budget-limit", path + ".entry", key.length);
            continue;
          }
          retainedChars += key.length;
        }
        const item = readData(value, key, path + ".entry");
        if (item.status !== "data") continue;
        const projected = project(item.value, schema.value, path + ".entry", depth + 1);
        if (projected !== undefined) defineSafe(output, key.slice(0, limits.maxStringLength), projected);
      }
      return output;
    }
    return undefined;
  };

  // A repository's top-level keys (remote names, or share scopes) are listed before any value is read,
  // so they survive every later limit; a key whose subtree raised an issue is reported as partial.
  const projectRepository = (value, schema, path) => {
    if (!isObjectLike(value)) return undefined;
    const listed = listKeys(value, path);
    const output = {};
    const partial = [];
    for (let index = 0; index < listed.keys.length; index += 1) {
      const key = listed.keys[index];
      const before = issues;
      const item = readData(value, key, path + ".entry");
      const projected = item.status === "data" ? project(item.value, schema.value, path + ".entry", 1) : undefined;
      if (projected !== undefined) defineSafe(output, key.slice(0, limits.maxStringLength), projected);
      if (issues > before) partial.push(key);
    }
    return { value: output, keys: listed.keys, partial, keysObserved: listed.observed };
  };

  const descriptorSummary = (name) => {
    const result = readData(globalThis, name, "globalThis." + name);
    if (result.status === "missing") return { present: false };
    if (result.status !== "data") return { present: true, descriptor: "accessor", valueType: "unavailable" };
    return { present: true, descriptor: "data", valueType: result.value === null ? "null" : typeof result.value, value: result.value };
  };

  const orchestratorSummary = descriptorSummary("__NF_ORCHESTRATOR__");
  const discovered = [];
  if (Object.prototype.hasOwnProperty.call(orchestratorSummary, "value")) {
    const orchestratorValue = orchestratorSummary.value;
    delete orchestratorSummary.value;
    const storage = readData(orchestratorValue, "storage", "__NF_ORCHESTRATOR__.storage");
    const namespaces = storage.status === "data" ? ownKeys(storage.value, "__NF_ORCHESTRATOR__.storage").sort() : [];
    if (namespaces.length > limits.maxNamespaces) {
      addError("probe", "namespace-limit", "__NF_ORCHESTRATOR__.storage", namespaces.length);
    }
    for (let index = 0; index < namespaces.length && index < limits.maxNamespaces; index += 1) {
      const namespace = namespaces[index];
      const path = "__NF_ORCHESTRATOR__.storage.entry";
      const entry = readData(storage.value, namespace, path);
      if (entry.status !== "data") continue;
      const type = readData(entry.value, "type", path + ".type");
      const version = readData(entry.value, "version", path + ".version");
      const info = { namespace: namespace.slice(0, limits.maxStringLength), type: null, version: null };
      if (type.status === "data") info.type = boundedString(type.value, path + ".type");
      if (version.status === "data") info.version = boundedString(version.value, path + ".version");
      discovered.push(info);
    }
    orchestratorSummary.entries = discovered;
  }

  let chosen = null;
  for (let index = 0; index < discovered.length; index += 1) {
    if (discovered[index].namespace === "__NATIVE_FEDERATION__") chosen = discovered[index];
  }
  if (chosen === null && discovered.length > 0) chosen = discovered[0];
  // Without the descriptor there is no registry to read: the panel stays disabled.
  const source = chosen === null ? null : { type: chosen.type, namespace: chosen.namespace };

  const nativeSummary = source !== null && source.type === "globalThis" ? descriptorSummary(source.namespace) : {};
  nativeSummary.source = source;
  if (Object.prototype.hasOwnProperty.call(nativeSummary, "value")) {
    const nativeValue = nativeSummary.value;
    delete nativeSummary.value;
    nativeSummary.repositories = {};
    const repositorySchemas = {
      remotes: schemas.remotes,
      "scoped-externals": schemas.scopedScopes,
      "shared-externals": schemas.externalScopes,
      "shared-chunks": schemas.chunks,
      "cache-state": schemas.cacheState
    };
    // Page-chosen namespaces stay out of error paths, like map keys do.
    const namespacePath = source.namespace === "__NATIVE_FEDERATION__" ? source.namespace : "namespace";
    const names = Object.keys(repositorySchemas);
    for (let index = 0; index < names.length; index += 1) {
      const name = names[index];
      const repository = readData(nativeValue, name, namespacePath + "." + name);
      if (repository.status === "missing") {
        nativeSummary.repositories[name] = { present: false };
        continue;
      }
      if (repository.status !== "data") {
        nativeSummary.repositories[name] = { present: true, descriptor: "accessor", valueType: "unavailable" };
        continue;
      }
      const valueType = repository.value === null ? "null" : typeof repository.value;
      const schema = repositorySchemas[name];
      const path = "repository." + name;
      // One budget per repository, as on the host: a large repository must not starve the next.
      retainedEntries = 0;
      retainedChars = 0;
      unread = [];
      unreadTruncated = false;
      unreadSeen = newCache("set");
      unreadScanned = 0;
      listedKeys = newCache("map");
      if (schema.type !== "map") {
        const projected = project(repository.value, schema, path, 0);
        nativeSummary.repositories[name] = projected === undefined
          ? { present: true, descriptor: "data", valueType }
          : { present: true, descriptor: "data", valueType, value: projected };
        continue;
      }
      const projection = projectRepository(repository.value, schema, path);
      nativeSummary.repositories[name] = projection === undefined
        ? { present: true, descriptor: "data", valueType }
        : {
            present: true,
            descriptor: "data",
            valueType,
            value: projection.value,
            keys: projection.keys,
            partial: projection.partial,
            keysObserved: projection.keysObserved,
            unread,
            unreadTruncated
          };
    }
  }

  const importShimSummary = descriptorSummary("importShim");
  if (Object.prototype.hasOwnProperty.call(importShimSummary, "value")) delete importShimSummary.value;

  // A hostile last repository must not starve the page metadata.
  retainedChars = 0;
  const page = { origin: null, path: null, baseUri: null };
  try {
    page.origin = boundedString(globalThis.location.origin, "page.origin");
    page.path = boundedString(globalThis.location.pathname, "page.path");
  } catch {
    addError("probe", "page-metadata-unavailable", "page");
  }
  try {
    page.baseUri = boundedString(globalThis.document.baseURI, "page.baseUri");
  } catch {
    addError("probe", "page-base-unavailable", "page.baseUri");
  }

  let importMaps = null;
  try {
    const nodes = globalThis.document.querySelectorAll('script[type="importmap"],script[type="importmap-shim"]');
    const observed = typeof nodes.length === "number" && Number.isFinite(nodes.length) ? nodes.length : 0;
    const retained = Math.min(observed, limits.maxImportMaps);
    if (observed > retained) addError("probe", "import-map-count-limit", "importMaps", observed);
    const collected = [];
    let importMapChars = 0;
    for (let index = 0; index < retained; index += 1) {
      const node = nodes[index];
      let type = null;
      let text = null;
      try {
        type = node.getAttribute("type");
        text = node.textContent;
      } catch {
        addError("probe", "import-map-node-unavailable", "importMaps[" + index + "]");
      }
      if (type !== "importmap" && type !== "importmap-shim") continue;
      if (typeof text !== "string") text = "";
      if (text.length > limits.maxImportMapTextLength) {
        addError("probe", "import-map-text-limit", "importMaps[" + index + "]", text.length);
        text = text.slice(0, limits.maxImportMapTextLength);
      }
      const remaining = limits.maxImportMapTotalLength - importMapChars;
      if (text.length > remaining) {
        addError("probe", "import-map-text-limit", "importMaps[" + index + "]", text.length);
        text = text.slice(0, remaining);
      }
      importMapChars += text.length;
      collected.push({ index, type, text });
    }
    importMaps = collected;
  } catch {
    addError("probe", "import-map-inventory-unavailable", "importMaps");
  }

  return {
    schemaVersion: "passive-probe/9",
    page,
    globals: {
      orchestrator: orchestratorSummary,
      nativeFederation: nativeSummary,
      importShim: importShimSummary
    },
    importMaps,
    errors
  };
})()`;
