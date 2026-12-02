import type { RemoteCoverage } from './store/capture-coverage';

export interface CoverageChipVm {
  state: Exclude<RemoteCoverage, 'complete'>;
  label: string;
  tooltip: string;
}

const CHIPS: Record<CoverageChipVm['state'], Omit<CoverageChipVm, 'state'>> = {
  incomplete: {
    label: 'incomplete',
    tooltip: "Some of this remote's data was not captured; the views show what was.",
  },
  unregistered: {
    label: 'not registered',
    tooltip: 'Listed by the registry, but its registration was not captured.',
  },
  unknown: {
    label: 'coverage unknown',
    tooltip: 'This snapshot predates coverage reporting.',
  },
};

/** Null for a completely captured remote: only what is missing gets a chip. */
export function coverageChipOf(state: RemoteCoverage): CoverageChipVm | null {
  return state === 'complete' ? null : { state, ...CHIPS[state] };
}
