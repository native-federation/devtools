/**
 * Standing cost budget of the passive probe on hostile registries, measured as work done (key
 * listings through a counting Proxy), not wall-clock. Each case shares or multiplies objects the
 * way a hostile page can; the probe must list each object's keys at most once per repository and
 * stop at its per-repository entry budget.
 *
 * Measured with node:vm (counting proxies included), before and after this probe's fixes:
 * - case 1 (a 100k-key record in 4 × 4096 exposes slots): the first unread-field probe listed it per
 *   slot (16 380 listings, 16 s already at 2k keys); now 1 listing, 88 ms. Main never lists records.
 * - case 2 (a 10k-key integrity map shared by 4096 remotes): main lists it per remote (4096 listings,
 *   18 s); now 1 listing, 34 ms.
 */
import { describe, expect, it } from 'vitest';
import { PASSIVE_PROBE_SOURCE } from './passive-probe';
import { evaluateProbe, makeBarePage } from '../testing/fixture-pages';

function counted<T extends object>(target: T, calls: { ownKeys: number }): T {
  return new Proxy(target, {
    ownKeys(object) {
      calls.ownKeys += 1;
      return Reflect.ownKeys(object);
    },
  });
}

function probe(registry: Record<string, unknown>): unknown {
  return evaluateProbe(PASSIVE_PROBE_SOURCE, makeBarePage({ __NATIVE_FEDERATION__: registry }));
}

const REMOTES = ['a', 'b', 'c', 'd'];

describe('passive probe cost', () => {
  it('lists a many-keyed record reused in every slot once', () => {
    const calls = { ownKeys: 0 };
    const record: Record<string, unknown> = { moduleName: './A', file: 'a.js' };
    for (let key = 0; key < 10_000; key += 1) record[`${'k'.repeat(65)}${key}`] = 1;
    const expose = counted(record, calls);
    const exposes = Array.from({ length: 4096 }, () => expose);
    probe({
      remotes: Object.fromEntries(
        REMOTES.map((name) => [name, { scopeUrl: './x/', integrity: {}, exposes }]),
      ),
    });

    expect(calls.ownKeys).toBe(1);
  });

  it('lists a large map shared by thousands of remotes once', () => {
    const calls = { ownKeys: 0 };
    const integrity = counted(
      Object.fromEntries(
        Array.from({ length: 10_000 }, (_, key) => [`file-${key}.js`, `sha384-${key}`]),
      ),
      calls,
    );
    probe({
      remotes: Object.fromEntries(
        Array.from({ length: 4096 }, (_, index) => [
          `remote-${index}`,
          { scopeUrl: './x/', integrity, exposes: [] },
        ]),
      ),
    });

    expect(calls.ownKeys).toBe(1);
  });

  // 4 × 4096 distinct records × 3 keys = 49 152 keys; listing stops at the 16 384-key budget.
  it('stops listing distinct records at the entry budget', () => {
    const calls = { ownKeys: 0 };
    const exposesOf = (remote: string) =>
      Array.from({ length: 4096 }, (_, index) =>
        counted({ moduleName: `./${remote}${index}`, file: `m${index}.js`, extra: 1 }, calls),
      );
    probe({
      remotes: Object.fromEntries(
        REMOTES.map((name) => [
          name,
          { scopeUrl: './x/', integrity: {}, exposes: exposesOf(name) },
        ]),
      ),
    });

    expect(calls.ownKeys).toBeLessThanOrEqual(Math.ceil(16_384 / 3));
  });
});
