// Test-only synthetic observation sources.
import type { ObservationSource } from '../../src/index.ts';

export const mirror: ObservationSource = {
  id: 'mirror-test',
  authority: 'MIRROR',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

export const authority: ObservationSource = {
  id: 'authority-test',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};
